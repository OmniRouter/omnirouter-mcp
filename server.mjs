#!/usr/bin/env node
import { createClient, tools, Problem } from './media.mjs';
import { createInterface } from 'node:readline';

const call = createClient();
const versions = ['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
const active = new Map();
const output = obj => process.stdout.write(JSON.stringify({jsonrpc:'2.0',...obj})+'\n');
const error = (id, code, message) => output({id,error:{code,message}});
let ready = false;
async function handle(line) {
  let msg;
  try { msg = JSON.parse(line); } catch { return error(null,-32700,'Parse error'); }
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return error(null,-32600,'Invalid request');
  const {id,method,params} = msg;
  if (id === undefined) {
    if (method === 'notifications/cancelled') active.get(params?.requestId)?.abort();
    return; // Notifications can never start a generation.
  }
  if (!(typeof id==='string' || Number.isSafeInteger(id)) || active.has(id)) return error(null,-32600,'Invalid request id');
  const send = result => output({id,result});
  if (method === 'initialize') {
    ready = true;
    return send({protocolVersion:versions.includes(params?.protocolVersion)?params.protocolVersion:versions[0],
      serverInfo:{name:'omnirouter-mcp',version:'1.0.0'},capabilities:{tools:{listChanged:false}},
      instructions:'Check model options and obtain approval for paid jobs. Keep the order_id for each job. Never replace an uncertain order with a new submission.'});
  }
  if (method === 'ping') return send({});
  if (!ready) return error(id,-32002,'Initialize first');
  if (method === 'tools/list') return send({tools});
  if (method !== 'tools/call') return error(id,-32601,'Method not found');
  if (!tools.some(tool=>tool.name===params?.name)) return error(id,-32602,'Unknown tool');
  const controller = new AbortController();
  active.set(id,controller);
  const result = (data,isError) => {
    if (controller.signal.aborted) return;
    let encoded=JSON.stringify(data);
    if (process.env.OMNI_API_KEY && encoded.includes(process.env.OMNI_API_KEY)) {
      data={code:'sensitive_response_suppressed'};
      encoded=JSON.stringify(data);
      isError=true;
    }
    send({isError,content:[{type:'text',text:encoded}],structuredContent:data});
  };
  try { result(await call(params.name,params.arguments,controller.signal),false); }
  catch (e) { result(e instanceof Problem ? e.info : {code:'local_error',message:'Check local storage and the original order before doing anything else.'},true); }
  finally { active.delete(id); }
}
const input = createInterface({input:process.stdin,crlfDelay:Infinity});
input.on('line', line=>{
  if (Buffer.byteLength(line)>1024*1024) return error(null,-32600,'Request too large');
  void handle(line).catch(()=>error(null,-32603,'Internal error'));
});
input.on('close',()=>{for(const controller of active.values()) controller.abort();});
process.stdout.on('error',()=>process.exit(1));
