import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import path from 'node:path';
import {extOf,types,storeMedia} from './media.mjs';

export {models} from './catalog.mjs';
import {catalog,nativeRoutes} from './catalog.mjs';
export function apiKey() {
  if(process.env.GRSAI_API_KEY) return process.env.GRSAI_API_KEY;
  try {return execFileSync('/usr/bin/security',['find-generic-password','-s','重子TV.GRS','-a','local','-w'],{encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:4000}).trim();}
  catch {return '';}
}
export const configured=()=>Boolean(apiKey());
export async function saveResult(url,kind,folder) {
  const remote=new URL(url);
  if(remote.protocol!=='https:') throw Error('生成结果地址无效');
  const res=await fetch(remote,{signal:AbortSignal.timeout(300000)});
  if(!res.ok) throw Error('生成结果下载失败');
  const type=res.headers.get('content-type')?.split(';')[0];
  const ext=Object.keys(types).find(k=>types[k]===type) || extOf(remote.pathname);
  return storeMedia(folder,Readable.fromWeb(res.body),Object.hasOwn(types,ext)?ext:kind==='video'?'mp4':'png');
}

const base='https://grsaiapi.com';
async function request(endpoint,body){
 const key=apiKey();if(!key)throw Error('GRS AI 密钥尚未配置');
 const form=body instanceof FormData;
 const headers={Authorization:'Bearer '+key};
 if(!form&&body)headers['Content-Type']='application/json';
 const res=await fetch(base+endpoint,{method:body?'POST':'GET',headers,redirect:'error',signal:AbortSignal.timeout(600000),body:form?body:body&&JSON.stringify(body)});
 if(!res.ok){
  const data=await res.json().catch(()=>({}));
  const e=Error('GRS AI '+res.status+' · '+String(data.error?.message||data.error||data.message||'请求失败').slice(0,300));
  e.transient=res.status===429||res.status>=500;throw e;
 }
 return res;
}
export const query=async id=>(await request('/v1/api/result?id='+encodeURIComponent(id))).json();
const pixels={'16:9':'1280x720','9:16':'720x1280','1:1':'1024x1024','4:3':'1152x864','3:4':'864x1152','21:9':'1456x624','3:2':'1248x832','2:3':'832x1248','5:4':'1120x896','4:5':'896x1120'};
async function loadMedia(refs,folder){
 const inputs=refs.filter(r=>r.role!=='prompt');
 if(inputs.reduce((s,r)=>s+r.node.size,0)>180*1024**2)throw Error('本机单次参考素材合计上限 180 MB，请先裁剪或压缩素材');
 return Promise.all(inputs.map(async({role,node})=>{
  const bytes=await readFile(path.join(folder,node.file)),type=types[extOf(node.file)];
  return {role,bytes,type,node,url:'data:'+type+';base64,'+bytes.toString('base64')};
 }));
}
async function geminiParts(res){
 const raw=await res.text();
 const events=raw.trimStart().startsWith('data:')?raw.split(/\r?\n\r?\n/).map(block=>block.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trim()).join('\n')).filter(s=>s&&s!=='[DONE]').map(s=>JSON.parse(s)):JSON.parse(raw);
 const chunks=Array.isArray(events)?events:[events];
 return chunks.flatMap(e=>{if(e.error)throw Error(e.error.message||'Gemini 请求失败');return e.candidates?.[0]?.content?.parts||[];});
}
export async function submit(job,inputs,folder){
 const cfg=job.config||{route:nativeRoutes.find(r=>catalog[r].models.includes(job.model)),model:job.model,ratio:job.ratio,resolution:job.resolution,duration:job.duration};
 const refs=Array.isArray(inputs)?inputs:(inputs?[{node:inputs,role:'image'}]:[]);
 const parts=await loadMedia(refs,folder),imgs=parts.filter(p=>p.role==='image');
 const {route,model,ratio}=cfg,prompt=job.text;
 if(nativeRoutes.includes(route)){
  const body={model,prompt,replyType:'async',aspectRatio:ratio};
  if(route==='minimax')body.aspectRatio=ratio==='9:16'?'portrait':'landscape';
  if(route==='gpt'&&/(vip|flare|sunburst)$/.test(model))body.aspectRatio=pixels[ratio];
  if(route==='banana')body.imageSize=cfg.resolution||'1K';
  if(catalog[route].seconds)Object.assign(body,{resolution:cfg.resolution,duration:cfg.duration});
  if(imgs.length)body.images=imgs.map(p=>p.url);
  const audio=parts.filter(p=>p.role==='audio'),videos=parts.filter(p=>p.role==='video');
  if(audio.length)body.audios=audio.map(p=>p.url);
  if(videos.length)body.videos=videos.map(p=>route==='agnes'?{url:p.url,requireAudio:'false',startSeconds:0}:{url:p.url});
  for(const p of parts)if(['firstFrame','lastFrame'].includes(p.role))body[p.role]=p.url;
  return (await request('/v1/api/generate',body)).json();
 }
 if(route==='images'||route==='edits'){
  let body;
  if(route==='images'){
   body={model,prompt,size:pixels[ratio],output_format:'png'};
   if(imgs.length)body.image=imgs.map(p=>p.url);
  }else{
   body=new FormData();body.set('model',model);body.set('prompt',prompt);
   const p=imgs[0];if(!p&&!cfg.imageUrl)throw Error('图像编辑需要输入图片');
   if(cfg.imageUrl||p?.node.originUrl)body.set('image',cfg.imageUrl||p?.node.originUrl);
   else body.set('image',new Blob([p.bytes],{type:p.type}),p.node.file);
   body.set('output_format','png');
  }
  const r=await(await request('/v1/images/'+(route==='edits'?'edits':'generations'),body)).json();
  return {status:'succeeded',results:r.data,usage:r.usage};
 }
 if(route==='chat'){
  const content=imgs.length?[{type:'text',text:prompt},...imgs.map(p=>({type:'image_url',image_url:{url:p.url}}))]:prompt;
  const r=await(await request('/v1/chat/completions',{model,stream:false,messages:[{role:'user',content}]})).json();
  return {status:'succeeded',outputText:r.choices?.[0]?.message?.content};
 }
 if(route==='responses'){
  const content=[{type:'input_text',text:prompt},...imgs.map(p=>({type:'input_image',image_url:p.url}))];
  const r=await(await request('/v1/responses',{model,input:[{role:'user',content}],stream:false})).json();
  if(r.error)throw Error(r.error.message);
  return {status:'succeeded',outputText:r.output_text||r.output?.flatMap(o=>o.content||[]).filter(p=>p.type==='output_text').map(p=>p.text).join('\n')};
 }
 const stream=route==='geminiStream';
 const endpoint='/v1beta/models/'+encodeURIComponent(model)+':'+(stream?'streamGenerateContent?alt=sse':'generateContent');
 const content=[{text:prompt},...imgs.map(p=>({inlineData:{mimeType:p.type,data:p.url}}))];
 const output=await geminiParts(await request(endpoint,{contents:[{role:'user',parts:content}],generationConfig:{}}));
 return {status:'succeeded',outputText:output.filter(p=>p.text&&!p.thought).map(p=>p.text).join('')};
}
