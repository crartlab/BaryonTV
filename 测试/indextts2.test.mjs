import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {config,validateInputs} from '../源码/catalog.mjs';
import * as eva from '../源码/eva.mjs';
import {evaEditor} from '../源码/public/eva-editor.js';
const cfg=config({route:'eva-indextts2'}),refs=['voice.wav','mood.mp3'].map(file=>({role:'audio',node:{id:file,file,kind:'audio',status:'ready'}}));
test('新增配音默认走 EVA，旧本机配音配置仍可读取',()=>{
 const fresh=config({route:'eva-indextts2'});
 assert.equal(fresh.route,'eva-indextts2');
 assert.equal(fresh.model,'indextts2-v1');
 assert.equal(config({route:'speech'}).route,'speech');
});
test('IndexTTS2 保存草稿不提交，音色必接，强度、互斥、时长及文本边界',()=>{
 assert.equal(cfg.model,'indextts2-v1');assert.equal(cfg.maxSeconds,30);
 validateInputs(cfg,[],false);assert.throws(()=>validateInputs(cfg,[],true),/录音/);
 validateInputs(cfg,refs,true);
 assert.throws(()=>validateInputs(cfg,[...refs,refs[0]],true));
 assert.throws(()=>eva.preflight(cfg,'  '));
 assert.throws(()=>eva.preflight(cfg,'人'.repeat(2049)));
 assert.throws(()=>config({...cfg,maxSeconds:121}));
 assert.throws(()=>config({...cfg,emotionMode:'vector',emotion:[1]}));
 const v=config({...cfg,emotionMode:'vector',emotion:[0,0,0,0,0,0,0,1.4]});
 assert.throws(()=>config({...v,emotion:[0,0,0,0,0,0,0,1.41]}));
 assert.throws(()=>validateInputs(v,refs,true),/第二条/);
 assert.deepEqual(eva.preflight(v,'台词').emotion,v.emotion);
 const form={...cfg,maxSeconds:'30',emotionMode:'vector',mood7:'1.2'};
 for(let i=0;i<7;i++)form['mood'+i]='0';
 evaEditor.normalize(form,{});assert.equal(config(form).emotion[7],1.2);
});
test('IndexTTS2 仅使用模拟接口，上传顺序、去重、轮询、失败和签名 WAV 下载',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'tts-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 for(const r of refs)await writeFile(join(dir,r.node.file),'sample');
 process.env.EVA_API_KEY='offline-fixture';
 const ev=await import('../源码/eva.mjs?offline=1');
 let uploaded=0,paid=0,polls=0;
 t.mock.method(globalThis,'fetch',async(input,init)=>{
  const url=new URL(input),p=url.pathname;
  if(p==='/result.wav'){
   assert(!init.headers?.Authorization);
   return new Response(Buffer.from('RIFF....WAVEfmt '),{headers:{'Content-Type':'audio/wav'}});
  }
  assert.equal(url.origin,'https://api.eveapis.com');
  if(p==='/v1/video/uploads'){
   assert.equal(JSON.parse(init.body).media_type,'audio');return Response.json({upload:{id:'part'+(++uploaded)},chunk_size:1024});
  }
  if(p.includes('/chunks/'))return new Response('');
  if(p.endsWith('/complete'))return Response.json({url:'https://media.eveapis.com/sample'+uploaded});
  if(p==='/senjix/v1/tts'){
   const b=JSON.parse(init.body);
   assert.equal(init.headers['Idempotency-Key'],'unique-tts');
   assert.equal(b.text,'早安，今天是晴天。');assert.equal(b.prompt_simple,'https://media.eveapis.com/sample1');
   assert.equal(b.emo_ref_audio,'https://media.eveapis.com/sample2');assert(!('emotion' in b));
   assert.equal(b.format,'wav');assert.equal(b.maximum_seconds,30);paid++;
   return Response.json({task_id:'task_example',status:'NOT_START'});
  }
  if(p==='/senjix/v1/jobs/task_example'){
   ++polls;return Response.json(polls===1?{status:'IN_PROGRESS',progress:'30%'}:polls===2?{status:'SUCCESS',artifacts:[{key:'metadata',type:'file'},{key:'audio',type:'audio',content_url:'/result.wav'}]}:{status:'FAILURE',fail_reason:'无效样本'});
  }
  throw Error('unexpected mock route');
 });
 const n={config:cfg,kind:'audio',runKey:'unique-tts',text:'早安，今天是晴天。'};
 await assert.rejects(ev.submit(n,[],dir,null,()=>{}));assert.equal(uploaded,0);
 const r=await ev.submit(n,refs,dir,null,()=>{});n.remote=r.id;
 assert.equal((await ev.query(n)).progress,30);
 const done=await ev.query(n);assert.equal(done.status,'succeeded');
 assert.equal((await ev.saveResult(done.results[0],'audio',dir)).kind,'audio');
 await assert.rejects(ev.query(n),/无效样本/);assert.equal(paid,1);
});

test('人声克隆选 MiMo 时仅接单段授权音色，区分台词与表演指导',()=>{
 const model='mimo-v2.5-audio';
 const mimo=config({...cfg,model,style:'放慢语速',maxSeconds:3600});
 assert.deepEqual(mimo,{route:'eva-indextts2',model,maxSeconds:3600,style:'放慢语速'});
 assert.equal(config({route:mimo.route},{newNode:true}).model,'indextts2-v1');
 assert.throws(()=>config({...mimo,maxSeconds:3601}),/3600/);
 assert.throws(()=>validateInputs(mimo,[],true),/录音/);
 assert.throws(()=>validateInputs(mimo,refs,true),/MiMo/);
 validateInputs(mimo,refs.slice(0,1),true);
 assert.deepEqual(eva.preflight(mimo,'  开门。 '),{model,mode:'voice_clone',style:'放慢语速',format:'wav',maximum_seconds:3600,text:'开门。'});
 assert.throws(()=>eva.preflight(mimo,'问'.repeat(45000)),/128 KiB/);
 assert.deepEqual(config({...mimo,model:'indextts2-v1',maxSeconds:30}),cfg);
});
test('MiMo 仅向所选线路提交一次，音色取临时地址，结果按原任务回收',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'mimo-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 await writeFile(join(dir,refs[0].node.file),'sample');
 process.env.EVA_API_KEY='offline-fixture';
 const ev=await import('../源码/eva.mjs?mimo-fixture');
 let submitted=0,fail=false;
 t.mock.method(globalThis,'fetch',async(input,init)=>{
  const url=new URL(input),p=url.pathname;
  assert.equal(url.origin,'https://api.eveapis.com');
  if(p==='/v1/video/uploads')return Response.json({upload:{id:'voice'},chunk_size:1024});
  if(p.includes('/chunks/'))return new Response('');
  if(p.endsWith('/complete'))return Response.json({url:'https://media.eveapis.com/in.wav'});
  if(p==='/v1/audio/mimo'){
   submitted++;
   assert.equal(init.headers['Idempotency-Key'],'job-mimo');
   assert.deepEqual(JSON.parse(init.body),{model:'mimo-v2.5-audio',mode:'voice_clone',format:'wav',maximum_seconds:30,text:'开门。',sample_url:'https://media.eveapis.com/in.wav'});
   return Response.json({task_id:'task_clone',status:'NOT_START'});
  }
  assert.equal(p,'/senjix/v1/jobs/task_clone');
  return Response.json(fail?{status:'FAILURE',fail_reason:'无效音色'}:{status:'SUCCESS',artifacts:[{key:'audio',content_url:'/speech.wav'}]});
 });
 const n={config:config({route:cfg.route,model:'mimo-v2.5-audio'}),kind:'audio',runKey:'job-mimo',text:'开门。'};
 await assert.rejects(ev.submit(n,refs,dir,null,()=>{}),/MiMo/);
 n.remote=(await ev.submit(n,refs.slice(0,1),dir,null,()=>{})).id;
 assert(!JSON.stringify(n).includes('in.wav'));
 assert.equal((await ev.query(n)).results[0].url,'/speech.wav');
 fail=true;
 await assert.rejects(ev.query(n),/无效音色/);
 assert.equal(submitted,1);
});
