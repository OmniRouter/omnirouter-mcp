import { open, mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';

const types=new Map([
  ['image/jpeg','jpg'], ['image/png','png'], ['image/webp','webp'], ['image/gif','gif'],
  ['image/avif','avif'], ['video/mp4','mp4'], ['video/webm','webm'], ['video/quicktime','mov'],
]);
const limit=256*1024*1024;

export function assetsIn(result,origin) {
  const ids=new Set();
  function visit(obj,depth) {
    if (!obj || depth>12 || ids.size>=32) return;
    if (typeof obj==='string') {
      const prefix=origin+'/v1/assets/';
      const id=obj.startsWith(prefix)?obj.slice(prefix.length):'';
      if (/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,190}$/.test(id)) ids.add(id);
    } else if (typeof obj==='object') for(const v of Object.values(obj)) visit(v,depth+1);
  }
  visit(result,0);
  return Array.from(ids);
}

// Only verified, same-origin asset ids from the authenticated task enter here.
export async function saveAsset(response,folder,signal) {
  const ext=types.get(response.headers.get('content-type')?.split(';')[0].trim().toLowerCase());
  if (response.status!==200 || !ext || Number(response.headers.get('content-length'))>limit || !response.body) {
    await response.body?.cancel();
    throw Error('invalid download');
  }
  await mkdir(folder,{recursive:true,mode:0o700});
  const path=join(folder,'omni-'+randomUUID()+'.'+ext);
  const file=await open(path,'wx',0o600);
  let bytes=0;
  try {
    await pipeline(response.body,async function* cap(stream) {
      for await (const data of stream) {
        bytes+=data.length;
        if(bytes>limit) throw Error('too large');
        yield data;
      }
    },file.createWriteStream(),{signal});
    if(!bytes) throw Error('empty download');
    return {path,bytes};
  } catch(e) {
    await file.close().catch(()=>{});
    await unlink(path).catch(()=>{});
    throw e;
  } finally { await file.close(); }
}
