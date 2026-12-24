import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {config,validateInputs} from '../源码/catalog.mjs';
import {requestBody} from '../源码/eva.mjs';
import {videoQuote} from '../源码/public/video-rates.js';
import {mjEstimate,X,V9,JM} from '../源码/public/mj-lines.js';

const both={eva:true,grs:true};
const make=(route,opts={})=>config({route,...opts},{newNode:true});
const ref=role=>({role,node:{id:role,kind:role.endsWith('Frame')?'image':role,file:role+({video:'.mp4',audio:'.wav'}[role]||'.png')}});
const quote=(route,resolution,duration,roles=[],keys=both,seconds=0)=>videoQuote(make(route,{resolution,duration}),roles.map(ref),keys,seconds);

test('新节点优先低价线，旧节点、主动指定的画质和声音控制不被替换',()=>{
 const k=make('kling');
 assert.deepEqual([k.model,k.duration,k.resolution],['kling-4.5-preview-A',5,'480p']);
 assert.equal(make('kling',{audio:false}).model,'kling-4.5-preview');
 assert.equal(config({route:'kling'}).model,'kling-4.5-preview');
 assert.equal(make('banana').resolution,'4K');
 assert.equal(make('midjourney').model,X);
 assert.equal(make('midjourney',{sref:'123'}).model,V9);
 assert.equal(make('midjourney',{variant:'8.2'}).model,JM);
 assert.equal(mjEstimate(make('midjourney')),'¥0.45 / 4 张');
 assert.equal(make('muse',{resolution:'1080p'}).model,'muse-video-v2-1080p');
 assert.equal(make('muse',{duration:11}).model,'muse-video-2.0-L');
 assert.equal(make('muse',{duration:4}).resolution,'720p');
 assert.throws(()=>validateInputs(make('muse',{duration:4}),[ref('firstFrame')],true),/不支持/);
});
test('HappyWan 逐秒穷举普通、首帧和参考视频模式，长片转按条，两线同价时只选一条',()=>{
 const prices={'480p':[105,140,2800],'720p':[238,250,4500],'1080p':[434,440,8000]};
 for(const [r,[nv,base,flat]] of Object.entries(prices))for(let sec=4;sec<=45;sec++){
  for(const roles of [[],['image'],['firstFrame','lastFrame'],['video']]){
   const q=quote('eva-happywan',r,sec,roles);
   const v=roles.includes('video');
   assert.equal(q.amount,Math.min((v?base:nv)*sec,flat)*1000);
   assert.equal(q.model,(v?base:nv)*sec>flat?'happywan-request':v?'happywan':'happywan-nv');
  }
 }
 assert.equal(quote('eva-happywan','720p',5).cost,'¥1.19');
 assert.equal(quote('eva-happywan','720p',45).cost,'¥4.50');
 assert.equal(quote('eva-happywan','1080p',5).cost,'¥2.17');
 const cfg=make('eva-happywan',{model:'happywan-request',audio:false});
 assert.equal(videoQuote(cfg,[],both).model,cfg.model);
 assert.deepEqual(requestBody(cfg,'拍摄'),{model:cfg.model,prompt:'拍摄',resolution:'720p',ratio:'16:9',duration:5,generate_audio:false});
 assert.throws(()=>requestBody(make('eva-happywan'),'拍摄'),/确定/);
 assert.throws(()=>validateInputs(make('eva-happywan',{model:'happywan-nv'}),[ref('video')],true),/NV/);
 assert.throws(()=>validateInputs(cfg,[ref('lastFrame')],true),/首帧/);
 assert.throws(()=>validateInputs(cfg,[ref('firstFrame'),ref('video')],true),/混用/);
});
test('Wan 和 H3 只在相同规格、已配置平台间比较，不降级或丢弃输入',()=>{
 const wan=(...args)=>quote('wan-auto',...args)?.model;
 assert.equal(wan('720p',12),'wan-3.0');
 assert.equal(wan('720p',13),'wan3-720p-ac');
 assert.equal(wan('720p',5,['video'],both,8),'wan3-720p-ac');
 assert.equal(wan('720p',30,[],{grs:true}),'wan-3.0');
 assert.equal(wan('480p',30,[],{eva:true}),undefined);
 assert.equal(wan('720p',5,[],{eva:true}),'wan3-720p-ac');
 assert.equal(wan('1080p',30),'wan-3.0');
 const h3=(...args)=>quote('h3-auto',...args)?.model;
 assert.equal(h3('480p',5),'h3-video');
 assert.equal(h3('480p',5,['firstFrame']),'h3-video-frames');
 assert.equal(h3('768p',5),'h3-video');
 assert.equal(h3('1080p',5),'minimax-h3');
 assert.equal(h3('1080p',11),'h3-video');
 assert.equal(h3('480p',3),'minimax-h3');
 assert.equal(h3('480p',3,[],{eva:true}),undefined);
 assert.equal(h3('1080p',5,['video']),'h3-video');
});
test('模拟 EVA 异步视频、MJ X 和 Music 3，验证上传字段、回查和无重复请求',async t=>{
 const old=process.env.EVA_API_KEY;process.env.EVA_API_KEY='fixture-only';
 const dir=await mkdtemp(join(tmpdir(),'eva-rates-'));
 t.after(async()=>{if(old===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=old;await rm(dir,{recursive:true,force:true});});
 const eva=await import('../源码/eva.mjs?price-fixture');
 const urls=[],requests=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  assert.equal(opts.headers.Authorization,'Bearer fixture-only');
  const path=new URL(url).pathname;
  if(path==='/v1/video/uploads')return Response.json({upload:{id:'temp'},chunk_size:4000000});
  if(opts.method==='PUT')return new Response(null,{status:204});
  if(path.endsWith('/complete'))return Response.json({url:'https://cdn.example/ref.png'});
  urls.push(path);
  if(opts.method==='GET'){
   if(path.startsWith('/music/'))return Response.json({status:'succeeded',audio_url:'https://cdn.example/music.mp3'});
   if(path.startsWith('/midjourney/'))return Response.json({status:'SUCCESS',data:Array.from({length:4},()=>({url:'https://cdn.example/image.png'}))});
   return Response.json({status:'in_progress'});
  }
  requests.push(JSON.parse(opts.body));return Response.json({id:'job',status:'queued'});
 });
 for(const [route,model,role,field] of [
  ['eva-happywan','happywan-nv','firstFrame','first_frame_image'],
  ['eva-wan','wan3-720p-ac','image','reference_images'],
  ['eva-h3','h3-video-frames','firstFrame','first_frame'],
  ['muse','muse-video-2.0-L','image','reference_images'],
  ['midjourney',X,'image','images'],
  ['eva-music','minimax-music-3']]){
  const cfg=make(route,{model}),refs=role?[ref(role)]:[];
  if(role)await writeFile(join(dir,refs[0].node.file),'fixture');
  const n={config:cfg,kind:route==='midjourney'?'image':route==='eva-music'?'audio':'video',text:'薄雾',runKey:'fixture-unique'};
  const result=await eva.submit(n,refs,dir,null,()=>{});
  assert.equal(result.id,'job');const body=requests.at(-1);
  assert.equal(body.model,model);
  if(field)assert.equal([body[field]].flat()[0],'https://cdn.example/ref.png');
  else assert.deepEqual(body,{model,prompt:'薄雾',instrumental:true});
  const done=await eva.query({...n,remote:result.id});
  const endpoint=n.kind==='audio'?'/music/v1/tasks':n.kind==='image'?'/midjourney/tasks':'/v1/videos';
  assert.deepEqual(urls.slice(-2),[endpoint,endpoint+'/job']);
  if(n.kind==='image')assert.equal(done.results.length,4);
  if(n.kind==='audio')assert.equal(done.results[0].url,'https://cdn.example/music.mp3');
 }
 assert.equal(requests.length,6);
 assert.throws(()=>make('eva-music',{lyrics:'歌词'}),/自填歌词/);
});

test('Sol 纯文本使用 EVA Responses，图像输入保留在 GRS API',async t=>{
 const old=process.env.EVA_API_KEY;process.env.EVA_API_KEY='fixture-only';
 t.after(()=>{if(old===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=old;});
 const eva=await import('../源码/eva.mjs?text-fixture');
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  assert.equal(new URL(url).pathname,'/v1/responses');
  assert.deepEqual(JSON.parse(init.body),{model:'gpt-6.2-sol',input:'测试',stream:false});
  return Response.json({output:[{content:[{type:'output_text',text:'回信'}]}]});
 });
 const cfg=make('eva-responses');
 assert.throws(()=>validateInputs(cfg,[ref('image')],true),/不支持/);
 validateInputs(make('responses'),[ref('image')],true);
 const result=await eva.submit({config:cfg,text:'测试'},[],null,null,()=>{});
 assert.equal(result.outputText,'回信');
});
