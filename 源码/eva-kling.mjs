// EVA Kling 4.5 Preview, Line L and promotional Line A. Only an explicit run uploads frames or creates a video.
import {createHash} from 'node:crypto';
import {open,stat} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {extOf,types,storeMedia} from './media.mjs';
import {klingLineA as lineA} from './public/cinema-skills.js';
export {lineA};
import {videoPromptBody} from './public/video-prompt.js';
import {evaFetch} from './eva-network.mjs';

export const model='kling-4.5-preview';
export const lineL='kling-4-5-second-line-l';
// The generic /v1/videos examples mention reference_images. These Kling listings
// set max_images=0. Only L requires two distinct frame URLs. Rates in fen/s.
export const lines={
  [model]:{label:'4.5 Preview',pair:false,audioControl:true,rates:{'480p':27,'1080p':70}},
  [lineL]:{label:'4.5 线路 L',pair:true,rates:{'480p':22,'1080p':64}},
  [lineA]:{label:'4.5 特价 · 线路 A',pair:false,standaloneLast:true,adaptiveFrames:true,
    seconds:[3,45],defaults:{duration:10,resolution:'1080p'},rates:{'480p':16,'1080p':54}}
};
export const lineLRatios=['16:9','9:16'];
export const videos='/v1/videos';
export const origin='https://api.eveapis.com';
const uploads='/v1/video/uploads';

export function body(cfg,prompt){
  if(!videoPromptBody(prompt))throw Error('请写下镜头内容，或接入提示词便签');
  const [min,max]=lines[cfg.model]?.seconds??[4,45];
  if(!['480p','1080p'].includes(cfg.resolution)||!Number.isInteger(cfg.duration)||cfg.duration<min||cfg.duration>max)
    throw Error('可灵支持 480p / 1080p 和 '+min+'–'+max+' 秒整数时长');
  if(cfg.model===lineA){
    if(!['16:9','9:16','4:3','3:4','1:1','21:9'].includes(cfg.ratio))throw Error('可灵线路 A 画幅无效');
    return {model:lineA,prompt,seconds:cfg.duration,ratio:cfg.ratio,resolution:cfg.resolution};
  }
  if(cfg.model===lineL){
    if(!lineLRatios.includes(cfg.ratio))throw Error('可灵线路 L 请选择 16:9 或 9:16');
    return {model:lineL,prompt,seconds:cfg.duration,aspect_ratio:cfg.ratio,resolution:cfg.resolution};
  }
  if(cfg.model!==model||typeof cfg.audio!=='boolean')
    throw Error('请检查 Kling 4.5 模型、画质和声音参数');
  return {model,prompt,duration:cfg.duration,ratio:cfg.ratio,resolution:cfg.resolution,
    ...(cfg.resolution==='480p'?{draft:true}:{}),generate_audio:cfg.audio};
}

function uploadOrigin(value){
  if(!value)return origin;
  const u=new URL(value);
  if(u.protocol!=='https:'||u.port||u.username||u.password||!u.hostname.endsWith('.eveapis.com'))
    throw Error('EVA 上传地址无效，未发送素材');
  return u.origin;
}

function httpsUrl(value){
  let url;
  try{url=new URL(value,origin);}catch{throw Error('EVA 媒体地址无效');}
  if(!value||typeof value!=='string'||url.protocol!=='https:'||url.username||url.password)
    throw Error('EVA 媒体地址无效');
  return url;
}

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
async function readChunk(file,size,offset){
  const bytes=Buffer.alloc(size);
  for(let read=0;read<size;){
    const {bytesRead}=await file.read(bytes,read,size-read,offset+read);
    if(!bytesRead)throw Error('素材读取中断，请检查源文件');
    read+=bytesRead;
  }
  return bytes;
}

// The upload service needs a file digest first. Read in chunks on both passes.
export async function upload(key,filename,request,active,label,kind='image'){
  const ext=extOf(filename);
  if(kind==='video'&&!['mp4','mov'].includes(ext))throw Error(label+'请使用 MP4 或 MOV 视频');
  if(kind==='audio'&&!['mp3','wav'].includes(ext))throw Error(label+'请使用 MP3 或 WAV 音频');
  if(kind==='image'&&!['jpg','jpeg','png','webp'].includes(ext))throw Error(label+'请使用 JPG、PNG 或 WebP 图片');
  const file=await open(filename,'r');
  try{
    const {size}=await file.stat();
    if(!size)throw Error(label+'文件为空');
    const hash=createHash('sha256');
    for await(const bytes of file.createReadStream({autoClose:false,start:0}))hash.update(bytes);
    active();
    const session=await request(key,uploads,{name:(kind==='image'?'frame':kind)+'.'+ext,media_type:kind,mime_type:types[ext],size,sha256:hash.digest('hex')},
      {active,uploadStage:'初始化'+label+'上传'});
    const id=session.upload?.id,step=session.chunk_size??session.upload?.chunk_size;
    if(typeof id!=='string'||!/^[-\w]{1,200}$/.test(id)||!Number.isSafeInteger(step)||step<1)
      throw Error('EVA 未返回有效的分片上传参数');
    const host=uploadOrigin(session.upload_endpoint??session.upload?.upload_endpoint);
    const base=host+uploads+'/'+id;
    for(let offset=0,index=0;offset<size;offset+=step,index++){
      active();
      const chunk=await readChunk(file,Math.min(step,size-offset),offset);
      const r=await evaFetch(base+'/chunks/'+index,{method:'PUT',redirect:'error',signal:AbortSignal.timeout(120000),
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/octet-stream','X-Chunk-SHA256':digest(chunk)},body:chunk},
        {stage:label+'上传分片 '+(index+1)+'/'+Math.ceil(size/step),active,chunk:true});
      if(!r.ok)throw Error('EVA '+label+'上传失败（'+r.status+'）');
    }
    active();
    const result=await evaFetch(base+'/complete',{method:'POST',redirect:'error',signal:AbortSignal.timeout(120000),
      headers:{Authorization:'Bearer '+key}},{stage:'合并'+label,active});
    if(!result.ok)throw Error('EVA 合并'+label+'失败（'+result.status+'）');
    return httpsUrl((await result.json().catch(()=>null))?.url).href;
  }finally{await file.close();}
}

export function validatePair(refs,submit){
  const first=refs.find(r=>r.role==='firstFrame')?.node,last=refs.find(r=>r.role==='lastFrame')?.node;
  if(submit&&Boolean(first)!==Boolean(last))throw Error('可灵线路 L 必须接两张不同的图片，首帧和尾帧各一张');
  if(first&&last&&(first===last||(first.id&&first.id===last.id)||(first.file&&first.file===last.file)))
    throw Error('可灵线路 L 的首帧和尾帧须使用不同图片');
}

export function validateAFrame(file,size){
  if(file&&!['jpg','jpeg','png'].includes(extOf(file)))throw Error('可灵线路 A 首帧和尾帧只支持 JPEG 或 PNG');
  if(size>30*1024*1024)throw Error('可灵线路 A 每张图片不能超过 30 MiB');
  if(size===0)throw Error('可灵线路 A 帧图片为空');
}

export async function addFrames(payload,key,refs,localFile,request,active){
  if(payload.model===lineL)validatePair(refs,true);
  const frames=new Map();
  for(const {role,node} of refs){
    if(!['firstFrame','lastFrame'].includes(role)||frames.has(role))throw Error('可灵只接受首帧和尾帧，各限一张');
    frames.set(role,localFile(node));
  }
  if(payload.model===lineA){
    // Check both local files before disclosing either frame to the upload service.
    for(const file of frames.values())validateAFrame(file,(await stat(file)).size);
    if(frames.size)payload.ratio='adaptive';
  }else if(frames.has('lastFrame')&&!frames.has('firstFrame'))throw Error('使用尾帧时请同时连接首帧');
  for(const [role,filename] of frames){
    try{
      payload[role==='firstFrame'?'first_frame':'last_frame']=await upload(key,filename,request,active,role==='firstFrame'?'首帧':'尾帧');
    }catch(error){
      error.notSubmitted=true;
      throw error;
    }
  }
  if(payload.model===lineL&&payload.first_frame&&payload.first_frame===payload.last_frame)
    throw Error('EVA 返回了相同的首尾帧地址，请更换其中一张图片');
}

export function result(data,id){
  const url=data.video_url||data.url;
  return {url,task:id};
}

// Signed media requests never carry the API key. Only the fixed content endpoint can use it.
async function download(item,apiKey){
  const signal=AbortSignal.timeout(300000);
  if(item.url){
    const signed=await evaFetch(httpsUrl(item.url),{credentials:'omit',redirect:'follow',signal},{stage:'下载视频'}).catch(()=>null);
    if(signed?.ok)return signed;
    await signed?.body?.cancel();
  }
  if(typeof item.task!=='string'||!/^[-\w]{1,200}$/.test(item.task))throw Error('EVA 视频任务号无效');
  const res=await evaFetch(origin+videos+'/'+item.task+'/content',{redirect:'manual',signal,headers:{Authorization:'Bearer '+await apiKey()}},{stage:'获取视频下载地址'});
  if([301,302,303,307,308].includes(res.status)){
    await res.body?.cancel();
    return evaFetch(httpsUrl(res.headers.get('location')),{credentials:'omit',signal},{stage:'下载视频'});
  }
  return res;
}

export async function save(item,folder,apiKey){
  const res=await download(item,apiKey);
  if(!res.ok||!res.body)throw Object.assign(Error('EVA 视频下载失败（'+res.status+'）'),{transient:res.status>=500||[403,408,429].includes(res.status)});
  // Some CDNs use application/octet-stream even for MP4. Reject JSON and HTML error pages.
  const stream=Readable.fromWeb(res.body),chunks=[];
  let size=0;
  for await(const chunk of stream.iterator({destroyOnReturn:false})){
    chunks.push(chunk);size+=chunk.length;
    if(size>=12)break;
  }
  const first=Buffer.concat(chunks);
  if(first.length<12||first.toString('ascii',4,8)!=='ftyp'||first.toString('ascii',8,11)==='M4A'){
    stream.destroy();throw Error('EVA 未返回可播放的 MP4 视频');
  }
  return storeMedia(folder,Readable.from((async function*(){yield first;yield* stream;})()),'mp4');
}
