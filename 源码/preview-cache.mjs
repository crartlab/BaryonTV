import path from 'node:path';
import {access,mkdir,readdir,stat,rm,utimes} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {renderDesk} from './desk-render.mjs';

export function previewCache({mediaDir,ffmpeg,metadata}){
  const dir=path.join(path.dirname(mediaDir),'timeline-previews');
  const jobs=new Map();
  let tail=Promise.resolve();
  const fileFor=key=>path.join(dir,key+'.mp4');
  async function prune(keep){
    const names=(await readdir(dir)).filter(n=>/^[a-f0-9]{64}\.mp4$/.test(n)&&n!==keep+'.mp4');
    const stats=await Promise.all(names.map(async name=>({name,...await stat(path.join(dir,name))})));
    let bytes=(await stat(fileFor(keep))).size;
    for(const f of stats.sort((a,b)=>b.mtimeMs-a.mtimeMs)){
      bytes+=f.size;
      if(bytes>1024**3)await rm(path.join(dir,f.name),{force:true});
    }
  }
  async function prepare(desk,plan,sources,isCurrent,cachedOnly){
    // Reserve headroom before AAC encoding; restore it at playback before the
    // master fader. A loud overlap can then be turned down without clipping.
    const changes=new Map();
    for(const c of [...plan.picture,...plan.sounds]){
      if(!c.gain||sources.get(c.source)?.kind==='image'||c.hasOriginalAudio===false)continue;
      changes.set(c.time,(changes.get(c.time)||0)+c.gain);
      changes.set(c.finish,(changes.get(c.finish)||0)-c.gain);
    }
    let sum=0, headroom=1;
    for(const time of [...changes.keys()].sort((a,b)=>a-b)){
      sum+=changes.get(time);headroom=Math.max(headroom,sum);
    }
    const fingerprint=[headroom===1?'h264-aac-540-v1':'prefader-v2-'+headroom,desk.cut.ratio,plan.picture,plan.sounds,
      [...sources].map(([id,n])=>[id,n.file])];
    const key=createHash('sha256').update(JSON.stringify(fingerprint)).digest('hex');
    const file=fileFor(key),url='/desk-preview/'+key+'.mp4';
    try{await access(file);const now=new Date();await utimes(file,now,now);return {url,headroom};}catch{}
    if(cachedOnly)return {url:null};
    if(!jobs.has(key)){
      const job=tail.then(async()=>{
        if(!isCurrent())throw Error('剪辑已更新');
        await mkdir(dir,{recursive:true});
        await renderDesk(ffmpeg,mediaDir,desk.cut.ratio,plan,id=>sources.get(id),metadata,{file,isCurrent,headroom});
        await prune(key).catch(()=>{});
      });
      tail=job.catch(()=>{});jobs.set(key,job);
      job.finally(()=>jobs.delete(key)).catch(()=>{});
    }
    await jobs.get(key);
    return {url,headroom};
  }
  return {prepare,fileFor};
}
