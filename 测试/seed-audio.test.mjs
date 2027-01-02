import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {config,validateInputs} from '../源码/catalog.mjs';
import * as eva from '../源码/eva.mjs';
import {seedVoices,defaultVoice} from '../源码/public/seed-audio.js';

const route='eva-seed-audio',model='seed-audio-1.5';
const read=config({route,scenario:'text-reading'}),dub=config({route},{newNode:true});
const reference=(kind,file)=>({role:kind,node:{id:file,kind,file,status:'ready'}});
const image=reference('image','a.png'),video=reference('video','s.mov'),audio=reference('audio','t.wav');
test('Seed Audio 朗读使用字符串音色，保留 Unicode，配音可自动选音色',()=>{
 const ids=Object.values(seedVoices).flat().map(([id])=>id);
 assert.equal(new Set(ids).size,143);
 assert(ids.includes(defaultVoice)&&ids.every(id=>/^\d{19}$/.test(id)));
 assert.deepEqual(eva.preflight(read,' 早安 '),{model,scenario:'text-reading',prompt:'早安',voice_id:defaultVoice});
 assert.equal(eva.preflight(config({...read,voiceId:ids[0]}),'词').voice_id,ids[0]);
 for(const voiceId of [Number(ids[0]),'bad',null])assert.throws(()=>config({...read,voiceId}),/音色/);
 assert.throws(()=>config({...read,scenario:'other'}),/朗读/);
 for(const [cfg,limit] of [[read,300],[dub,10000]]){
  const text='🎙'.repeat(limit);
  assert.equal(eva.preflight(cfg,text).prompt,text);
  assert.throws(()=>eva.preflight(cfg,text+'一'),/最多/);
  assert.throws(()=>eva.preflight(cfg,' '),/请填写/);
 }
 assert.deepEqual(eva.preflight(dub,'气声'),{model,scenario:'omni-dubbing',prompt:'气声'});
 assert.equal(eva.preflight({...dub,voiceId:ids[1]},'慢读').voice_id,ids[1]);
});
test('Seed Audio 检查图像与音视频互斥、输入数量、格式和朗读模式限制',()=>{
 const sounds=Array.from({length:6},(_,i)=>reference('audio',i+'.mp3'));
 validateInputs(dub,[video,...sounds],true);
 validateInputs(dub,[image],true);
 validateInputs(read,[],true);
 assert.throws(()=>validateInputs(read,[audio]),/后期声音/);
 for(const ref of [audio,video])assert.throws(()=>validateInputs(dub,[ref,image]),/同时/);
 for(const refs of [[video,video],[image,image],[...sounds,audio]])assert.throws(()=>validateInputs(dub,refs),/最多/);
 assert.throws(()=>validateInputs(dub,[reference('audio','a.flac')]),/格式/);
});
test('Seed Audio 模拟提交、素材分组、异步转存、签名下载和失败回传',async t=>{
 process.env.EVA_API_KEY='offline-fixture';
 const ev=await import('../源码/eva.mjs?seed-fixture');
 const dir=await mkdtemp(join(tmpdir(),'seed-audio-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const refs=[audio,video,reference('audio','b.mp3'),image];
 for(const r of refs)await writeFile(join(dir,r.node.file),'sample');
 const sent=[],uploads=[];
 const cdn='https://media.eveapis.com/';
 const replies=[{status:'pending'},{status:'processing',progress:95},
  {status:'completed',result:{audios:[{url:cdn+'content?sig=test',duration:13.06}]}},
  {status:'failed',error:{message:'样本错误'}},{status:'completed',result:{audios:[]}}];
 t.mock.method(globalThis,'fetch',async(input,init)=>{
  const url=new URL(input),p=url.pathname;
  if(url.href===cdn+'content?sig=test'){
   assert(!init.headers?.Authorization);
   return new Response(Buffer.from('RIFF....WAVEfmt '),{headers:{'Content-Type':'application/octet-stream'}});
  }
  assert.equal(url.origin,'https://api.eveapis.com');
  if(p==='/v1/video/uploads'){
   uploads.push(JSON.parse(init.body).media_type);
   return Response.json({upload:{id:'part'+uploads.length},chunk_size:1024});
  }
  if(p.includes('/chunks/'))return new Response('');
  if(p.endsWith('/complete'))return Response.json({url:cdn+uploads.length});
  assert.equal(init.headers.Authorization,'Bearer offline-fixture');
  if(p==='/v1/audio/generations'){
   sent.push(JSON.parse(init.body));
   assert.equal(init.headers['Idempotency-Key'],'run'+sent.length);
   return Response.json({code:200,data:[{task_id:'task_seed',status:'submitted'}]});
  }
  assert.equal(p,'/v1/audio/tasks/task_seed');
  assert.equal(init.method,'GET');
  return Response.json({code:200,data:{task_id:'task_seed',...replies.shift()}});
 });
 const n={config:read,kind:'audio',runKey:'run1',text:'低声读'};
 const submit=inputs=>ev.submit(n,inputs,dir,null,()=>{});
 await assert.rejects(submit([video]),/后期声音/);
 assert.equal(uploads.length,0);
 n.remote=(await submit([])).id;
 assert.deepEqual(sent[0],{model,scenario:'text-reading',voice_id:defaultVoice,prompt:n.text});
 assert.equal((await ev.query(n)).status,'running');
 assert.equal((await ev.query(n)).progress,95);
 const done=await ev.query(n);assert.equal(done.status,'succeeded');
 assert.equal((await ev.saveResult(done.results[0],'audio',dir)).kind,'audio');
 await assert.rejects(ev.query(n),/样本错误/);
 await assert.rejects(ev.query(n),/有效音频/);
 n.config=dub;n.text='甲用 @音频1，乙用 @音频2';n.runKey='run2';await submit(refs.slice(0,3));
 assert.deepEqual(sent[1],{model,scenario:dub.scenario,prompt:'甲用 @音频1，乙用 @音频2',audio_urls:[cdn+'1',cdn+'3'],video_urls:[cdn+'2']});
 n.runKey='run3';await submit([image]);
 assert.deepEqual(sent[2].image_urls,[cdn+'4']);
 assert.deepEqual(uploads,['audio','video','audio','image']);
 assert.equal(sent.length,3);
});

test('新建后期声音直接接受视频和声音脚本，旧朗读保留原始配置',()=>{
 assert.equal(dub.scenario,'omni-dubbing');
 validateInputs(dub,[video],true);
 const script='[0.0s:2.0s] 清脆的雨滴打在瓦片上。';
 assert.deepEqual(eva.preflight(dub,script),{model,scenario:'omni-dubbing',prompt:script});
 assert.equal(config({...read},{newNode:true}).scenario,'text-reading');
});
