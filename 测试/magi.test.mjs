import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {catalog,config,validateInputs} from '../源码/catalog.mjs';
import {requestBody} from '../源码/eva.mjs';
import {videoQuote} from '../源码/public/video-rates.js';
import {composeVideoPrompt} from '../源码/public/cinema-skills.js';

const route='eva-magi',model='magi-2.5-request';
const make=(opts={})=>config({route,...opts},{newNode:true});
const ref=(role,id=role)=>({role,node:{id,kind:role.endsWith('Frame')?'image':role,file:id+({video:'.mp4',audio:'.wav'}[role]||'.png')}});
test('MAGI 按次固定 1080p，首尾帧、声音、画幅和时长不改变价格',()=>{
 const cfg=make();
 assert.equal(catalog[route].provider,'eva');
 assert.deepEqual(requestBody(cfg,'雨落'),{model,prompt:'雨落',resolution:'1080p',seconds:5,aspect_ratio:'16:9',generate_audio:true});
 for(const ratio of ['16:9','9:16','1:1','4:3','3:4','21:9','auto']){
  const c=make({duration:30,ratio,audio:false});
  assert.deepEqual(requestBody(c,'风起'),{model,prompt:'风起',resolution:'1080p',seconds:30,aspect_ratio:ratio,generate_audio:false});
  assert.equal(videoQuote(c,[ref('video')],{eva:true},29).cost,'¥2.50');
 }
 assert.equal(videoQuote(make({duration:4}),[],{}).unit,'¥2.50/条');
 for(const opts of [{duration:3},{duration:31},{duration:4.5},{ratio:'adaptive'},{resolution:'720p'},{audio:1},{model:'magi-2.5-video'}])assert.throws(()=>make(opts));
 for(const roles of [['firstFrame'],['firstFrame','lastFrame']]){
  validateInputs(cfg,roles.map(r=>ref(r)),true);
  assert.match(requestBody(cfg,composeVideoPrompt('',cfg,roles).text).prompt,/首帧/);
 }
 assert.throws(()=>requestBody(cfg,''),/提示词|镜头/);
 assert.equal(requestBody(cfg,'雾'.repeat(20000)).prompt.length,20000);
 assert.throws(()=>requestBody(cfg,'雾'.repeat(20001)),/20000/);
});

test('MAGI 限制帧控制、参考格式和分类型数量，按类型编号',()=>{
 const cfg=make(),check=refs=>validateInputs(cfg,refs,true);
 for(const roles of [['lastFrame'],['firstFrame','image'],['firstFrame','video'],['firstFrame','audio'],['audio']])
  assert.throws(()=>check(roles.map(r=>ref(r))));
 const wrong=ref('audio');wrong.node.file='ref.m4a';
 assert.throws(()=>check([ref('image'),wrong]),/mp3/i);
 const refs=[['image',50],['video',10],['audio',10]].flatMap(([kind,n])=>Array.from({length:n},(_,i)=>ref(kind,kind+i)));
 check(refs);
 for(const kind of ['video','audio','image'])assert.throws(()=>check([...refs,ref(kind,'too-many')]),/最多/);
});

test('MAGI 离线上传、分组排序、双帧、幂等、回片落盘和超时长拦截',async t=>{
 const folder=await mkdtemp(join(tmpdir(),'magi-check-')),old=process.env.EVA_API_KEY;
 process.env.EVA_API_KEY='fixture-only';
 t.after(async()=>{if(old===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=old;await rm(folder,{recursive:true,force:true});});
 const eva=await import('../源码/eva.mjs?magi-test');
 const ffmpeg=join(folder,'probe');
 await writeFile(ffmpeg,'#!/bin/sh\necho "Duration: 00:00:15.00" >&2\n',{mode:0o700});
 const refs=[ref('image','i1'),ref('audio','a1'),ref('video','v1'),ref('image','i2'),ref('audio','a2'),ref('video','v2')];
 refs[2].node.file='v1.mov';
 const frames=[ref('lastFrame'),ref('firstFrame')];
 for(const {node} of [...refs,...frames])await writeFile(join(folder,node.file),node.id);
 const posts=[],movie=Buffer.from('0000ftypisom_test_mp4');
 let uploads=0;
 const cdn=i=>'https://cdn.example/'+i;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  const path=new URL(url).pathname;
  if(path==='/v1/models')return Response.json({data:[{id:model}]});
  if(path==='/v1/video/uploads')return Response.json({upload:{id:'upload_'+(++uploads)},chunk_size:100});
  if(init.method==='PUT')return new Response(null,{status:204});
  if(path.endsWith('/complete'))return Response.json({url:cdn(uploads)});
  if(path==='/v1/videos'){
   assert.equal(init.headers['Idempotency-Key'],'magi-test-00'+posts.length);
   posts.push(JSON.parse(init.body));return Response.json({id:'task_'+posts.length,status:'queued'});
  }
  if(path==='/v1/videos/task_1')return Response.json({status:'completed',video_url:cdn('done.mp4')});
  assert.equal(String(url),cdn('done.mp4'));assert.equal(init.headers?.Authorization,undefined);
  return new Response(movie);
 });
 assert.equal((await eva.check()).magi,true);
 const n={kind:'video',config:make({audio:false}),text:'雨夜 @图片1',runKey:'magi-test-000'};
 for(const role of ['audio','video']){
  await assert.rejects(eva.submit(n,[...refs,ref(role,'extra')],folder,ffmpeg,()=>{}),/累计不能超过 30 秒/);
  assert.equal(uploads,0);assert.equal(posts.length,0);
 }
 const task=await eva.submit(n,refs,folder,ffmpeg,()=>{});
 assert.equal(posts[0].model,model);
 assert.deepEqual(posts[0].reference_images,[cdn(1),cdn(4)]);
 assert.deepEqual(posts[0].reference_audios,[cdn(2),cdn(5)]);
 assert.deepEqual(posts[0].reference_videos,[cdn(3),cdn(6)]);
 const result=await eva.query({...n,remote:task.id});
 const saved=await eva.saveResult(result.results[0],'video',folder);
 assert.deepEqual(await readFile(join(folder,saved.file)),movie);
 await eva.submit({...n,runKey:'magi-test-001'},frames,folder,null,()=>{});
 assert.equal(posts[1].first_frame_image,cdn(8));assert.equal(posts[1].last_frame_image,cdn(7));
 assert.equal(posts.length,2);
});
