import { assetsIn, saveAsset } from './assets.mjs';
import { createHmac } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const origin = 'https://omnirouter.omniailabg.com';
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const idOk = v => typeof v === 'string' && /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,190}$/.test(v);
const text = (maxLength = 191) => ({ type: 'string', minLength: 1, maxLength });
const model = { ...text(), description: 'Copy the exact public id from list_models.' };
const order = { ...text(96), pattern: '^[A-Za-z0-9_-]{8,96}$',
  description: 'Stable order id for ONE approved generation. Reuse for the same intent, including after timeout or restart. Never substitute a fresh id on failure.' };
const urls = { type: 'array', maxItems: 16, items: text(2048) };
const fields = {
  order_id: order, model, prompt: text(8000), resolution: text(32), ratio: text(20),
  image_urls: urls, max_cost_points: { type: 'number', exclusiveMinimum: 0, multipleOf: 0.01,
    description: 'User-approved maximum credits for this job. Never infer a higher ceiling.' },
};
const video = { ...fields, video_mode: text(60), duration: { type: 'integer', minimum: 1 },
  first_frame_url: text(2048), last_frame_url: text(2048), video_urls: urls,
  reference_audios: urls, generate_audio: { type: 'boolean' } };
const paid = ['order_id','model','prompt','max_cost_points'];
function tool(name, description, properties = {}, required = [], readOnlyHint = true) {
  return { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: { readOnlyHint, destructiveHint: false, idempotentHint: true, openWorldHint: true } };
}
export const tools = [
  tool('list_models', 'List public OmniRouter image and video models. No charge.', { modality: { type: 'string', enum: ['image','video'] } }),
  tool('get_model', 'Read public options and rate table in points. Check allowed modes and references before generating.', { model }, ['model']),
  tool('get_balance', 'Read available OmniRouter points. Requires account scope.'),
  tool('generate_image', 'Submit one paid image after user approval. Poll get_generation for the original task. Do not resubmit unknown outcomes.', fields, paid, false),
  tool('generate_video', 'Submit one paid video after user approval. Use HTTPS references owned by this account. Poll get_generation.', video, paid, false),
  tool('get_generation', 'Read status and results by task_id OR recover from the original order_id. Never generates.', { task_id: text(), order_id: order }),
  { ...tool('save_result', 'Download one finished image or video by task ID to the local OmniRouter folder. Requires tasks and files. Use only after user consent.', {task_id:text(),index:{ type:'integer',minimum:0,description:'Zero-based index into asset_ids. Defaults to 0.' }}, ['task_id'], false),
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true} },
  tool('list_recent_tasks', 'Look up recent task IDs and statuses for this API key to reconcile unknown submissions. Never generates.'),
];
export class Problem extends Error {
  constructor(code, message, details = {}) { super(message); this.info = {code, message, ...details}; }
}
function check(ok, field) {
  if (!ok) throw new Problem('invalid_argument', 'Check ' + field + ' against get_model and the tool schema.');
}
function validate(value, s, k) {
  if (s.type === 'string') {
    check(typeof value === 'string' && value.trim() && value.length <= (s.maxLength ?? 191), k);
    if (s.enum) check(s.enum.includes(value), k);
    if (s.pattern) check(new RegExp(s.pattern).test(value), k);
  } else if (s.type === 'array') {
    check(Array.isArray(value) && value.length <= s.maxItems, k);
    for (const item of value) validate(item, s.items, k);
  } else if (s.type === 'integer') check(Number.isSafeInteger(value) && value >= s.minimum, k);
  else if (s.type === 'number') check(Number.isFinite(value) && value > 0 && value <= 1e9 && Number(value.toFixed(2)) === value, k);
  else if (s.type === 'boolean') check(typeof value === 'boolean', k);
}
function reference(value, strict) {
  let u;
  try { u = new URL(value); } catch {}
  check(u?.protocol === 'https:' && !u.username && !u.password && !/\s/.test(value)
    && !u.hash && !(strict && u.search), 'HTTPS reference URL');
}
function checkFields(name, args) {
  const s = tools.find(x => x.name === name)?.inputSchema;
  check(s && plain(args), 'tool');
  for (const k of s.required) check(Object.hasOwn(args,k), k);
  for (const [k,v] of Object.entries(args)) {
    check(Object.hasOwn(s.properties,k), 'argument name');
    validate(v, s.properties[k], k);
    if (k.endsWith('_url')) reference(v,true);
    if (Array.isArray(v)) for (const item of v) reference(item,name === 'generate_video');
  }
}
function requestBody(item, args, kind) {
  check(item.modality === kind, 'model');
  const c = item.constraints || {};
  const body = { model: item.id, prompt: args.prompt, max_cost_points: args.max_cost_points };
  const modes = c.generationModes || [];
  const mode = modes.find(x => x.id === (args.video_mode ?? (args.first_frame_url ?
    (args.last_frame_url ? 'first_last_frame' : 'image_to_video') : 'text_to_video')));
  if (modes.length) check(mode && mode.id !== 'finalize_draft', 'video_mode');
  if (kind === 'video' && (mode || args.video_mode)) body.video_mode = mode?.id ?? args.video_mode;
  if (kind === 'image') body.n = 1;
  if (args.last_frame_url) check(args.first_frame_url, 'first_frame_url');
  if (mode?.id === 'image_to_video' || mode?.id === 'first_last_frame') check(args.first_frame_url, 'first_frame_url');
  if (mode?.id === 'first_last_frame') check(args.last_frame_url, 'last_frame_url');
  if (args.first_frame_url && mode) check(['image_to_video','first_last_frame'].includes(mode.id), 'video_mode');
  if (args.last_frame_url && mode) check(mode.id === 'first_last_frame', 'video_mode');
  if (args.image_urls?.length && kind === 'image') check(c.referenceImages && !c.desktopReferenceImagesOnly &&
    args.image_urls.length <= (c.apiMaxReferenceImages ?? c.maxReferenceImages ?? 1), 'image_urls');
  for (const [k,limits] of [['image_urls',mode?.imageReferences],['video_urls',mode?.videoReferences],['reference_audios',mode?.audioReferences]]) {
    const n = args[k]?.length ?? 0;
    if (limits && !args.first_frame_url) check(n >= (limits.min ?? 0) && n <= (limits.max ?? 16), k);
    if (n) body[k] = args[k];
  }
  for (const k of ['generate_audio','first_frame_url','last_frame_url']) if (Object.hasOwn(args,k)) body[k] = args[k];
  for (const [k,opts] of [['duration',mode?.duration?.values ?? c.durations], ['resolution',mode?.resolutions ?? c.resolutions], ['ratio',mode?.ratios ?? c.ratios]]) {
    if (args[k] === undefined) continue;
    if (opts?.length) check(opts.includes(args[k]), k);
    body[k === 'ratio' && mode && !c.routerSeedance && item.id !== 'kling-v4-flash' ? 'aspect_ratio' : k] = args[k];
  }
  return body;
}
function unknown(extra = {}) {
  return new Problem('outcome_unknown','Do not resubmit. Check list_recent_tasks and the original order in the console.', { retryable:false,...extra });
}
function summary(r) {
  check(idOk(r?.id), 'task ID');
  const task = { task_id:r.id, status:r.status, model:r.model };
  if (idOk(r.request_id)) task.request_id = r.request_id;
  if (r.notice?.code) task.notice = {code:r.notice.code,retryable:false};
  if (r.error?.code) task.error_code = r.error.code;
  if (r.deleted) task.deleted = true;
  return task;
}
export function createClient({ key = process.env.OMNI_API_KEY, transport = globalThis.fetch,
  folder = join(homedir(),'OmniRouter'), directory = join(homedir(),'.omnirouter','mcp-orders'), ceiling = process.env.OMNI_MAX_POINTS } = {}) {
  const digest = value => createHmac('sha256',key).update(value).digest('hex');
  function needKey() {
    if (!key || /\s/.test(key)) throw new Problem('missing_key','Set OMNI_API_KEY in the local client environment.');
  }
  async function api(path,signal,body) {
    const headers = { Accept:'application/json' };
    if (path.startsWith('/v1/')) {
      needKey();
      headers.Authorization = 'Bearer ' + key;
    }
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['Idempotency-Key'] = 'omni-mcp-' + body.order;
    }
    const timeout = AbortSignal.timeout(30000);
    let r,data;
    try {
      r = await transport(origin+path, { method:body?'POST':'GET',redirect:'error',headers,
        signal:signal?AbortSignal.any([timeout,signal]):timeout,body:body?JSON.stringify(body.payload):undefined });
      data = await r.json();
    } catch { throw body ? unknown() : new Problem('read_failed','Read failed. Only retry the lookup.'); }
    const trace = idOk(data?.request_id) ? {request_id:data.request_id} : {};
    const code = idOk(data?.error?.code) ? data.error.code : 'http_error';
    if (body && (r.status >= 500 || [408,409].includes(r.status) || /unknown|unconfirmed|in_progress|not_replayable/.test(code))) throw unknown(trace);
    if (!r.ok) throw new Problem(code,'OmniRouter rejected this request. Check scope, budget and parameters.', {http_status:r.status,...trace});
    if (!plain(data) || data.error && !data.id) throw body ? unknown(trace) : new Problem('bad_response','Unexpected response.');
    return data;
  }
  async function catalog(signal) {
    const {data} = await api('/api/developer/catalog',signal);
    check(data?.platformEnabled && Array.isArray(data.models), 'public catalog');
    return data.models.filter(m => ['image','video'].includes(m.modality) && m.routes?.includes('POST:/v1/'+m.modality+'s/generations'));
  }
  function slot(order) { return join(directory,digest('order:'+order)+'.json'); }
  async function recall(order,hash) {
    let saved;
    try { saved=JSON.parse(await readFile(slot(order),'utf8')); } catch { throw unknown(); }
    if (hash && hash !== saved.hash) throw new Problem('order_conflict','Order id already used with different parameters.');
    if (saved.error) throw new Problem(saved.error.code,saved.error.message,saved.error);
    if (!saved.task?.task_id) throw unknown();
    return saved.task;
  }
  async function submit(kind,args,signal) {
    needKey();
    if (ceiling !== undefined) check(Number.isFinite(+ceiling) && args.max_cost_points <= +ceiling,'OMNI_MAX_POINTS');
    const order=args.order_id;
    const hash=digest(JSON.stringify([kind,Object.entries(args).sort(([a],[b])=>a.localeCompare(b,'en'))]));
    const file=slot(order);
    try { await readFile(file); return {...await recall(order,hash),replayed:true}; }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const item=(await catalog(signal)).find(m=>m.id===args.model);
    check(item,'model');
    const payload=requestBody(item,args,kind);
    await mkdir(directory,{recursive:true,mode:0o700});
    // A crash after this exclusive claim can only leave a blocked order, never a second POST.
    try { await writeFile(file,JSON.stringify({hash}),{flag:'wx',mode:0o600}); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      return {...await recall(order,hash),replayed:true};
    }
    let task;
    try {
      const r=await api('/v1/'+kind+'s/generations',signal,{order,payload});
      if (!idOk(r.id) || r.object !== 'task' || !['queued','processing','succeeded','failed','cancelled'].includes(r.status)) throw unknown();
      task=summary(r);
    } catch (e) {
      const failure = e instanceof Problem ? e : unknown();
      await writeFile(file,JSON.stringify({hash,error:failure.info})).catch(()=>{});
      throw failure;
    }
    try { await writeFile(file,JSON.stringify({hash,task})); }
    catch { throw unknown(task); }
    return task;
  }
  return async function call(name,args={},signal) {
    checkFields(name,args);
    if (name==='list_models') return {models:(await catalog(signal)).filter(m=>!args.modality || args.modality===m.modality)
      .map(({id,name,modality})=>({id,name,modality}))};
    if (name==='get_model') {
      const item=(await catalog(signal)).find(m=>m.id===args.model);
      check(item,'model');
      const {id,name,modality,constraints,pricing}=item;
      return {id,name,modality,constraints,pricing};
    }
    if (name==='get_balance') {
      const {points}=await api('/v1/balance',signal);
      check(Number.isFinite(points),'balance');
      return {points};
    }
    if (name==='list_recent_tasks') {
      const {data}=await api('/v1/tasks?limit=20',signal);
      check(Array.isArray(data),'task list');
      return {tasks:data.map(summary)};
    }
    if (name==='get_generation' || name==='save_result') {
      needKey();
      check(Boolean(args.task_id)!==Boolean(args.order_id),'one of task_id or order_id');
      const id=args.task_id ?? (await recall(args.order_id)).task_id;
      check(idOk(id),'task_id');
      const data=await api('/v1/tasks/'+id,signal);
      check(data.id===id,'task response');
      const done=data.status==='succeeded' && !data.deleted;
      const ids=done?assetsIn(data.result,origin):[];
      if(name==='save_result') {
        const asset=ids[args.index ?? 0];
        check(asset,'finished task with downloadable asset');
        try {
          const timeout=AbortSignal.timeout(120000);
          const response=await transport(origin+'/v1/assets/'+asset,{
            method:'GET',headers:{Authorization:'Bearer '+key},redirect:'error',
            signal:signal?AbortSignal.any([signal,timeout]):timeout
          });
          return await saveAsset(response,folder,signal);
        } catch {throw new Problem('download_failed','Check files scope, file type, expiry, disk space and 256 MiB limit. Never repeat generation.');}
      }
      return {...summary(data),...(done ? {result:data.result,asset_ids:ids}: {})};
    }
    return submit(name==='generate_image'?'image':'video',args,signal);
  };
}
