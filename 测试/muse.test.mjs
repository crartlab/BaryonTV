import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {catalog,config,validateInputs} from '../源码/catalog.mjs';
import {requestBody} from '../源码/eva.mjs';
import {primary,flexible,hd} from '../源码/public/muse.js';
import {composeVideoPrompt} from '../源码/public/cinema-skills.js';
import {videoPromptPrefix} from '../源码/public/video-prompt.js';
import {inputRoles,availableRoles} from '../源码/public/generator.js';

const preset=(opts={})=>config({route:'muse',...opts},{newNode:true});
const ref=(role,id=role)=>{
 const kind=role.endsWith('Frame')?'image':role;
 return {role,node:{kind,id,file:id+'.'+({image:'png',audio:'wav',video:'mp4'})[kind]}};
};
test('Muse 新建默认低价 720p，旧视频线路不变，保存后参数不变',()=>{
 const c=preset();
 assert.deepEqual(catalog.muse.models,['muse-video-2','muse-video-v2-1080p','muse-video-v2-720p','muse-video-2.0-L']);
 assert.equal(c.model,hd);assert.equal(c.duration,5);assert.equal(c.resolution,'720p');
 assert.equal(c.cinemaSkill.length,12);assert.deepEqual(config(c),c);
 assert.equal(config({route:'muse'}).model,primary);
 assert.equal(config({route:'kling'},{newNode:true}).resolution,'480p');
 assert.deepEqual(requestBody(c,' 追逐 '),{model:hd,seconds:5,ratio:'16:9',resolution:'720p',prompt:'追逐'});
 assert.throws(()=>requestBody(c,videoPromptPrefix),/镜头/);
 assert.match(composeVideoPrompt('',c,['firstFrame']).text,/沿用首帧/);
 assert.deepEqual(inputRoles(ref('image').node,catalog.muse,catalog),['image','firstFrame','lastFrame']);
});
test('Muse V2 仅接受规定时长和分辨率，多分辨率线独立校验',()=>{
 for(const model of [primary,hd]){
  for(let duration=4;duration<=61;duration++){
   if([5,6,7,8,9,10,15,20,30,40,50,60].includes(duration))
    assert.equal(preset({model,duration}).resolution,model===hd?'720p':'1080p');
   else assert.throws(()=>preset({model,duration}),/时长/);
  }
 }
 for(const opts of [{model:primary,resolution:'720p'},{model:hd,resolution:'1080p'},{model:hd,ratio:'3:2'},{model:flexible,duration:31}])assert.throws(()=>preset(opts));
 assert.deepEqual(requestBody(preset({model:flexible,duration:29,ratio:'3:2'}),'雨'),{model:flexible,aspect_ratio:'3:2',resolution:'480p',seconds:29,prompt:'雨'});
});
test('Muse 首尾帧互斥、多素材上限与格式拦截',()=>{
 const first=ref('firstFrame'),last=ref('lastFrame'),c=preset(),multi=preset({model:flexible});
 assert.deepEqual(availableRoles(last.node,catalog.muse,catalog,[{role:'firstFrame',source:'firstFrame'}]),['lastFrame']);
 validateInputs(c,[last,first],true);validateInputs(c,[first],true);
 assert.throws(()=>validateInputs(c,[last],true),/首帧/);
 for(const r of ['image','audio','video'])assert.throws(()=>validateInputs(c,[first,ref(r)],true),/混用/);
 assert.throws(()=>validateInputs(multi,[first],true),/不支持/);
 const make=(kind,n)=>Array.from({length:n},(_,i)=>ref(kind,kind+i));
 const max=[...make('image',20),...make('video',5),...make('audio',5)];
 validateInputs(c,max,true);
 assert.throws(()=>validateInputs(c,[...max,ref('image')],true),/最多/);
 assert.throws(()=>validateInputs(multi,[...make('image',10),ref('video')],true),/合计/);
 const audio=ref('audio');audio.node.file='a.m4a';assert.throws(()=>validateInputs(c,[audio],true),/WAV/);
 const img=ref('image');img.node.size=31*1024*1024;assert.throws(()=>validateInputs(multi,[img],true),/30 MB/);
});
test('Muse 模拟分片上传、三线路字段、幂等、轮询和成片落盘',async t=>{
 const folder=await mkdtemp(join(tmpdir(),'muse-offline-')),old=process.env.EVA_API_KEY;
 process.env.EVA_API_KEY='test-only';
 t.after(async()=>{if(old===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=old;await rm(folder,{recursive:true,force:true});});
 const eva=await import('../源码/eva.mjs?muse-test');
 const refs=[ref('image','a'),ref('audio'),ref('video'),ref('image','b')],frames=[ref('lastFrame'),ref('firstFrame')];
 for(const {node} of [...refs,...frames])await writeFile(join(folder,node.file),node.id);
 const posted=[],types=[],video=Buffer.from('0000ftypisom_test_mp4');
 const remote=i=>'https://cdn.example/ref'+i;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  const path=new URL(url).pathname;
  if(path==='/v1/video/uploads'){
   types.push(JSON.parse(init.body).media_type);
   return Response.json({upload:{id:'upload_'+types.length},chunk_size:100});
  }
  if(init.method==='PUT')return new Response(null,{status:204});
  if(path.endsWith('/complete'))return Response.json({url:remote(types.length)});
  if(path==='/v1/videos'){
   assert.equal(init.headers['Idempotency-Key'],'test-'+posted.length);
   posted.push(JSON.parse(init.body));return Response.json({task_id:'task_'+posted.length,status:'queued'});
  }
  if(path==='/v1/videos/task_1')return Response.json({status:'completed',video_url:'https://cdn.example/final.mp4'});
  assert.equal(String(url),'https://cdn.example/final.mp4');assert.equal(init.headers?.Authorization,undefined);
  return new Response(video);
 });
 for(const [model,inputs] of [[primary,frames],[hd,refs],[flexible,refs]]){
  const n={kind:'video',config:preset({model}),text:'追逐',runKey:'test-'+posted.length};
  const pending=await eva.submit(n,inputs,folder,null,()=>{});
  n.remote=pending.id;
  if(model===primary){
   const done=await eva.query(n);
   const file=await eva.saveResult(done.results[0],'video',folder);
   assert.deepEqual(await readFile(join(folder,file.file)),video);
  }
 }
 assert.deepEqual(types,['image','image','image','audio','video','image','image','audio','video','image']);
 assert.equal(posted.length,3);
 assert.equal(posted[0].first_image,remote(2));assert.equal(posted[0].last_image,remote(1));
 assert.deepEqual(posted[1].images,[remote(3),remote(6)]);
 assert.deepEqual(posted[1].audios,[remote(4)]);assert.deepEqual(posted[1].videos,[remote(5)]);
 assert.deepEqual(posted[2].reference_images,[remote(7),remote(10)]);
 assert.deepEqual(posted[2].reference_audios,[remote(8)]);assert.deepEqual(posted[2].reference_videos,[remote(9)]);
});
