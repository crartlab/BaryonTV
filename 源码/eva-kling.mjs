// Only an explicit run uploads images or creates a video.
import {klingPreview as model,klingJ as lineJ,maxKlingImages,klingIssue,klingImageIssue,chooseKlingLine} from './public/kling.js';
import {createHash} from 'node:crypto';
import {open,stat} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {extOf,types,storeMedia} from './media.mjs';
export {model,lineJ};
import {videoPromptBody} from './public/video-prompt.js';
import {evaFetch} from './eva-network.mjs';

// Both routes accept ordered references or keyframes. Rates are in fen per second.
export const lines={
  [model]:{label:'4.5 Preview · 按秒',referenceImages:maxKlingImages,rates:{'480p':27,'1080p':70}},
  [lineJ]:{label:'4.5 Preview · 线路 J',referenceImages:maxKlingImages,adaptiveFrames:true,rates:{'480p':16,'1080p':54}}
};
export const videos='/v1/videos';
export const origin='https://api.eveapis.com';
const uploads='/v1/video/uploads';

export function body(cfg,prompt){
  if(!videoPromptBody(prompt))throw Error('请写下镜头内容，或接入提示词便签');
  if(!Object.hasOwn(lines,cfg.model))throw Error(chooseKlingLine);
  if(!['480p','1080p'].includes(cfg.resolution)||!Number.isInteger(cfg.duration)||cfg.duration<4||cfg.duration>45)
    throw Error('可灵支持 480p / 1080p 和 4–45 秒整数时长');
  if(!['16:9','9:16','4:3','3:4','1:1','21:9'].includes(cfg.ratio)||typeof cfg.audio!=='boolean')
    throw Error('请检查可灵的画幅和声音参数');
  if(cfg.model===lineJ)
    return {model:lineJ,prompt,seconds:cfg.duration,aspect_ratio:cfg.ratio,resolution:cfg.resolution,generate_audio:cfg.audio};
  if(Array.from(prompt).length>22000)throw Error('Preview 按秒提示词与摄影指导合计最多 22000 字符');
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

export async function addFrames(payload,key,refs,localFile,request,active){
  const issue=klingIssue(payload.model,refs,true);
  if(issue)throw Error(issue);
  // Check the full set before sending any image. Upload in the user's connection order.
  const files=refs.map(({node})=>localFile(node));
  for(const file of files){
    const info=await stat(file);
    if(!info.isFile())throw Error('可灵图片不可读取');
    const reason=klingImageIssue(payload.model,file,info.size);
    if(reason)throw Error(reason);
  }
  if(refs.length&&lines[payload.model].adaptiveFrames&&refs[0].role!=='image')delete payload.aspect_ratio;
  for(const [i,{role}] of refs.entries()){
    active();
    const label=role==='image'?'参考图 '+(i+1)+'/'+files.length:role==='firstFrame'?'首帧':'尾帧';
    const url=await upload(key,files[i],request,active,label);
    if(role==='image')(payload.reference_images??=[]).push(url);
    else payload[role==='firstFrame'?'first_frame':'last_frame']=url;
  }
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
