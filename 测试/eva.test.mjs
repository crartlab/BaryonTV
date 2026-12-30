import {V9,JM,X,mjLines,mjEstimate} from '../源码/public/mj-lines.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {config,validateInputs} from '../源码/catalog.mjs';
import {mjReview,outputs,requestBody,saveResult} from '../源码/eva.mjs';
import {mjTaskCaption} from '../源码/public/eva-editor.js';

test('V9 按 UTF-16 验证正文，拒绝混用旧速度、版本和分辨率',()=>{
  for(const model of [V9]){
    const cfg=config({route:'midjourney',model});
    const limit=mjLines[model].limit;
    const full='灯'.repeat(limit-2)+'🏮';
    assert.equal(requestBody(cfg,full).prompt.length,limit);
    assert.throws(()=>requestBody(cfg,full+'影'),/UTF-16/);
    for(const suffix of ['--v 9','--niji 8','--hd','--ar 1:1','--sref 123'])assert.throws(()=>requestBody(cfg,'灯 '+suffix),/手写/);
    assert.throws(()=>config({...cfg,speed:'relax'}),/旧版/);
    assert.throws(()=>config({...cfg,resolution:'HD'}),/分辨率/);
  }
});
test('MJ 区分未提交、已受理、查询重试、普通失败、上游失败',()=>{
  const job={config:{route:'midjourney',variant:'8.2'},status:'running',progress:0};
  assert.equal(mjTaskCaption(job),'');
  assert.match(mjTaskCaption({...job,status:'submitting'}),/提交/);
  job.remote='task_fixture';
  assert.match(mjTaskCaption(job),/已受理/);
  assert.match(mjTaskCaption({...job,evaRetries:1}),/重试查询/);
  assert.equal(mjTaskCaption({...job,progress:77}),'');
  const failed={...job,status:'failed',error:'EVA · [upstream] task failed'};
  assert.match(mjTaskCaption(failed),/上游失败/);
  assert.equal(mjTaskCaption({...failed,error:'参数无效'}),'');
  assert.equal(mjTaskCaption({...failed,config:{route:'suno'}}),'');
});

test('MJ 原单查询接受缺省进度，尊重真实 0%，保留上游原因，待核实优先',async t=>{
  const old=process.env.EVA_API_KEY;
  process.env.EVA_API_KEY='fixture-mj-key';
  t.after(()=>{if(old===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=old;});
  const eva=await import('../源码/eva.mjs?mjstatus');
  const job={kind:'image',config:{route:'midjourney',variant:'8.2'},progress:67,remote:'task_mj'};
  const replies=[
    {status:'IN_PROGRESS'},
    {status:'IN_PROGRESS',progress:'0%'},
    {status:'FAILURE',progress:'100%',fail_reason:'[upstream] task failed fixture-mj-key https://example.org/?secret=1',error:{message:'generic'}},
    {status:'IN_PROGRESS',progress:'99%',error:{message:'waiting'},requires_review:true},
    {status:'SUCCESS',data:[1,2,3,4].map(i=>({url:'/result/'+i}))}
  ];
  t.mock.method(globalThis,'fetch',async (url,opt)=>{
    assert.equal(opt.method,'GET');
    assert.equal(url,'https://api.eveapis.com/midjourney/tasks/task_mj');
    return Response.json(replies.shift());
  });
  assert.equal((await eva.query(job)).progress,67);
  assert.equal((await eva.query(job)).progress,0);
  await assert.rejects(eva.query(job),e=>e.message.includes('[upstream]')&&!/fixture-mj-key|secret=1/.test(e.message));
  assert.equal((await eva.query(job)).status,'review');
  assert.equal((await eva.query(job)).results.length,4);
  assert.equal(replies.length,0);
});

test('MJ 待核实优先于 99% 进度，保留原任务号',()=>{
  const normal={status:'IN_PROGRESS',progress:'99%'};
  assert.equal(mjReview(normal,'task_123'),null);
  assert.equal(mjReview({...normal,requires_review:false},'task_123'),null);
  const paused=mjReview({...normal,requires_review:true},'task_123');
  assert.equal(paused.status,'review');
  assert.equal(paused.id,'task_123');
  assert.match(paused.error,/勿重复提交/);
});

test('图像默认值、MJ 参数互斥和参考图上限',()=>{
  assert.deepEqual(config({route:'banana'},{newNode:true}),{route:'banana',model:'nano-banana-3',ratio:'auto',resolution:'4K'});
  for(const model of [V9]){
    const cfg=config({route:'midjourney',model});
    const refs=Array.from({length:mjLines[model].images+1},(_,id)=>({node:{id,kind:'image',file:'A.png'},role:'image'}));
    validateInputs(cfg,refs.slice(1),true);
    assert.throws(()=>validateInputs(cfg,refs,true),/上限/);
    assert.throws(()=>requestBody(cfg,'test --repeat 3'),/批量/);
  }
  assert.throws(()=>config({route:'midjourney',model:V9,mjAction:'upsample'}),/出图方式/);
});
test('Suno 不同模式、续写和分离',()=>{
  const make=d=>config({route:'suno',...d});
  assert.deepEqual(requestBody(make(),'钢琴'),{model:'suno-v6-music',action:'generate',mode:'custom',instrumental:true,style:'钢琴'});
  assert.equal(requestBody(make({musicMode:'auto'}),'夜行').description,'夜行');
  assert.equal(requestBody(make({musicMode:'lyrics',lyrics:'歌词'}),'歌剧').lyrics,'歌词');
  assert.throws(()=>requestBody(make({musicMode:'lyrics'}),'歌剧'),/歌词/);
  assert.throws(()=>config({route:'suno-extend',continueAt:0}),/起点/);
  const stems=config({route:'suno-separate'});
  assert.throws(()=>validateInputs(stems,[],true),/音频/);
  assert.deepEqual(requestBody(stems,''),{model:'suno-v6-music',action:'separate'});
  const results=outputs({songs:[{index:1,artifact_key:'b'}],artifacts:[{key:'b',type:'audio',content_url:'/file'},{type:'file',key:'metadata'}]},'audio');
  assert.equal(results.length,1);assert.equal(results[0].evaIndex,1);
  const tracks=outputs({artifacts:['vocals','instrumental'].map(key=>({key,type:'audio',content_url:'/file/'+key}))},'audio');
  assert.deepEqual(tracks.map(a=>a.stem),['人声','伴奏']);
});
test('无后缀的二进制图像可落盘，下载不携带密钥',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'eva-download-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const data=await readFile(new URL('../源码/public/avatar.png',import.meta.url));
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.ok(!init.headers?.Authorization);
    return new Response(data,{headers:{'content-type':'application/octet-stream'}});
  });
  const item={url:'/content?access=test',evaIndex:2};
  const media=await saveResult(item,'image',dir);
  assert.equal(media.evaIndex,2);assert.equal(media.kind,'image');
  assert.deepEqual(await readFile(join(dir,media.file)),data);
  assert.doesNotMatch(JSON.stringify(media),/access=/);
  await assert.rejects(saveResult({...item,url:'http://invalid.test'},'image',dir),/无效/);
});
test('拒绝独立 V9 续作请求，续写复用第二首，查询失败脱敏',async t=>{
  const prev=process.env.EVA_API_KEY;
  process.env.EVA_API_KEY='fixture-token';
  t.after(()=>{if(prev===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=prev;});
  const eva=await import('../源码/eva.mjs?fixture');
  const posted=[];
  t.mock.method(globalThis,'fetch',async(path,options)=>{
    assert.equal(options.headers.Authorization,'Bearer fixture-token');
    if(options.body){
      posted.push(JSON.parse(options.body));
      return Response.json({task_id:'task_2'});
    }
    if(path.endsWith('/task_1'))return Response.json({status:'SUCCESS',mode:'fast',actions:[{id:'u3',label:'U3',operation:'upsample'}]});
    return Response.json({status:'FAILURE',fail_reason:'fixture-token https://media.example/?access=test'});
  });
  const parent={config:config({route:'midjourney',model:V9}),remote:'task_1',evaIndex:2};
  await assert.rejects(eva.submit({config:{...parent.config,mjAction:'upsample'},text:''},[{role:'image',node:parent}],null,null,()=>{}),/续作/);
  assert.equal(posted.length,0);
  await eva.submit({config:config({route:'suno-extend',continueAt:3}),text:'续写歌词'},[{role:'audio',node:{config:config({route:'suno'}),remote:'task_1',evaIndex:1}}],null,null,()=>{});
  assert.equal(posted[0].source_index,1);assert.equal(posted[0].source_task_id,'task_1');
  await assert.rejects(eva.query({kind:'audio',remote:'task_2'}),e=>e.message.includes('EVA')&&!/fixture-token|access=test/.test(e.message));
  assert.equal(posted.length,1);
});

test('MJ 画布风格、节点覆盖、手写参数和续作隔离',async()=>{
 const {styleSettings,resolveStyle,styleSource}=await import('../源码/eva.mjs');
 const board=styleSettings({sref:'--sref 100053',sw:200});
 const node=config({route:'midjourney',model:V9,seed:0});
 const saved=JSON.stringify(node);
 const run=resolveStyle(node,board,'a rooftop');
 assert.deepEqual(requestBody(run,'a rooftop'),{model:V9,prompt:'a rooftop',seed:0,sref:'100053',sw:200,mode:'relax',aspect_ratio:'16:9',resolution:'1K',stylize:100,chaos:0});
 assert.equal(JSON.stringify(node),saved);
 assert.equal(resolveStyle(node,null,'sky').sref,undefined);
 assert.equal(resolveStyle(node,board,'sky --sref 4').sref,undefined);
 const off=config({...node,sref:'off'});
 assert.doesNotMatch(requestBody(resolveStyle(off,board,'sky'),'sky').prompt,/--sref|--sw/);
 const own=config({...node,sref:'888',sw:0});
 assert.equal(requestBody(resolveStyle(own,board,'sky'),'sky').sw,0);
 assert.throws(()=>resolveStyle(own,board,'sky --sref 4'),/重复/);
 for(const mjAction of ['upsample','variation']){
   assert.throws(()=>config({...own,mjAction}),/出图方式/);
 }
 assert.equal(resolveStyle(config({route:'suno'}),board,'song').sref,undefined);
 assert.equal(styleSettings({sref:'https://example.org/sample.png'}).sw,100);
 for(const sref of ['abc','127 --sw 11','https://example.org/a.png?token=xyz','http://example.org/sample.png'])
  assert.throws(()=>styleSettings({sref}),/风格码/);
 assert.throws(()=>styleSettings({sref:'88',sw:1001}),/权重/);
 assert.throws(()=>styleSource({sref:'image:absent'},[]),/原图/);
});
test('第 2 张 MJ 产物只用作风格，签名 URL 不写入节点，失效不提交',async t=>{
 const prev=process.env.EVA_API_KEY;
 process.env.EVA_API_KEY='fixture-token';
 t.after(()=>{if(prev===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=prev;});
 const eva=await import('../源码/eva.mjs?style');
 const id='12345678-ffff-4444-aaa1-123456789012';
 const source={id,config:config({route:'midjourney',model:V9}),remote:'task_a',kind:'image',status:'ready',file:'local.png',evaIndex:1};
 const node={text:'rooftop',config:config({route:'midjourney',model:V9,sref:'image:'+id,sw:200})};
 const selected=eva.styleSource(node.config,[source]);
 const posted=[];let expired=false;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(options.method==='GET'){
   assert.ok(url.endsWith('/tasks/task_a'));
   return Response.json({status:'SUCCESS',data:expired?[]:[1,2,3,4].map(x=>({url:'https://media.example/'+x+'?access=secret'}))});
  }
  posted.push(JSON.parse(options.body));return Response.json({id:'task_b'});
 });
 const job=await eva.submit(node,[],null,null,()=>{},selected);
 assert.equal(posted.length,1);
 assert.equal(posted[0].base64Array,undefined);
 assert.equal(posted[0].sref,'https://media.example/2?access=secret');assert.equal(posted[0].sw,200);
 assert.doesNotMatch(JSON.stringify([node,selected,job]),/access=/);
 expired=true;
 await assert.rejects(eva.submit(node,[],null,null,()=>{},selected),/不可用/);
 assert.equal(posted.length,1);
});

test('EVA 只保留 Midjourney V9，速度、画幅和原生 HD 都使用异步字段',async()=>{
  const {catalog}=await import('../源码/catalog.mjs');
  const {evaEditor}=await import('../源码/public/eva-editor.js');
  assert.deepEqual(catalog.midjourney.models,[V9]);
  assert.deepEqual(Object.keys(catalog.midjourney.lines),[V9]);
  for(const model of [JM,X,'midjourney','midjourney-fast','midjourney-turbo'])assert.throws(()=>config({route:'midjourney',model}));
  for(const ratio of mjLines[V9].ratios)for(const resolution of ['1K','2K'])for(const mode of ['fast','relax']){
    const cfg=config({route:'midjourney',mode,ratio,resolution},{newNode:true});
    assert.deepEqual(requestBody(cfg,'portrait'),{model:V9,prompt:'portrait',mode,aspect_ratio:ratio,resolution,stylize:100,chaos:0});
    const html=evaEditor.fields('midjourney',cfg,x=>x,{catalog,nodes:[]});
    assert.match(html,/name="mode"/);
    assert.doesNotMatch(html,/mjAction|upsample|variation/);
  }
  for(const invalid of [{mode:'turbo'},{resolution:'4K'},{ratio:'auto'}])assert.throws(()=>config({route:'midjourney',...invalid}));
  assert.equal(mjEstimate({model:V9,resolution:'1K'}),'¥0.45 / 4 张');
});
async function fixture(t,name){
  const prev=process.env.EVA_API_KEY; process.env.EVA_API_KEY='fixture-not-a-credential';
  t.after(()=>{if(prev===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=prev;});
  return import('../源码/eva.mjs?'+name);
}
test('本机三图分片上传，V9 生成并兼容旧版回查，临时地址不写入节点',async t=>{
  const {writeFile}=await import('node:fs/promises');
  const eva=await fixture(t,'uploads');
  const dir=await mkdtemp(join(tmpdir(),'eva-mj-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const refs=[];
  for(let i=0;i<3;i++){
    const file='ref'+i+'.png';await writeFile(join(dir,file),Buffer.from([i,9,2]));
    refs.push({role:'image',node:{file}});
  }
  const posted=[],queries=[],seen=[];
  let upload=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const path=new URL(url).pathname;
    if(path==='/v1/video/uploads')return Response.json({upload:{id:'up'+(++upload)},chunk_size:2048});
    if(init.method==='PUT'){seen.push(init.body[0]);return new Response(null,{status:204});}
    if(path.endsWith('/complete'))return Response.json({url:'https://media.example/'+upload+'?sign=secret'});
    if(init.method==='GET'){
      queries.push(path);
      if(path.includes('generations'))return Response.json({status:'succeeded',result:{images:['https://example.org/a.png','https://example.org/b.png']}});
      return Response.json({status:'SUCCESS',data:[{url:'https://example.org/first.png'}]});
    }
    posted.push([path,JSON.parse(init.body)]);
    return Response.json({task_id:'task_'+posted.length},{headers:{'x-request-id':'request_t1'}});
  });
  for(const model of [V9]){
    const cfg=config({route:'midjourney',model,seed:0,ratio:'1:1'});
    const result=await eva.submit({config:cfg,text:'portrait'},refs,dir,null,()=>{});
    assert.equal(result.status,'running');assert.equal(result.evaTrace.requestId,'request_t1');
    assert.doesNotMatch(JSON.stringify(result),/secret|credential/);
    const out=await eva.query({config:cfg,kind:'image',remote:result.id});
    assert.equal(out.status,'succeeded');assert.equal(out.results.length,1);
  }
  const old=await eva.query({config:{route:'midjourney',model:JM},kind:'image',remote:'task_2'});
  assert.equal(old.results.length,2);
  assert.deepEqual(seen,[0,1,2]);
  assert.deepEqual(queries,['/midjourney/tasks/task_1','/v1/images/generations/task_2']);
  const urls=i=>[i,i+1,i+2].map(k=>'https://media.example/'+k+'?sign=secret');
  assert.deepEqual(posted,[['/midjourney/tasks',{model:V9,prompt:'portrait',mode:'relax',aspect_ratio:'1:1',resolution:'1K',seed:0,stylize:100,chaos:0,images:urls(1)}]]);
});
test('V9 接受即时成功或待核实，拒绝失败后自动切线，保留脱敏请求号',async t=>{
  const eva=await fixture(t,'official');
  const replies=[Response.json({status:'SUCCESS',id:'task_v9',data:[{url:'https://media.example/i.png'}]}),
    Response.json({task_id:'task_v9',status:'pending',requires_review:true}),
    Response.json({error:{code:'invalid_request',message:'fixture-not-a-credential',task_id:'task_xyz'}},{status:400,headers:{'x-request-id':'request_400'}})];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,'https://api.eveapis.com/midjourney/tasks');
    assert.equal(init.method,'POST');return replies.shift();
  });
  const start=()=>eva.submit({config:config({route:'midjourney',model:V9}),text:'portrait'},[],null,null,()=>{});
  assert.equal((await start()).status,'succeeded');
  assert.equal((await start()).status,'review');
  await assert.rejects(start(),e=>e.evaTrace.http===400&&e.evaTrace.requestId==='request_400'&&e.evaTrace.task==='task_xyz'&&e.evaTrace.code==='invalid_request'&&!e.message.includes('fixture-not'));
  assert.equal(replies.length,0);
});
test('MJ V9 纯文字只在确定未发出时重连，拒绝重放不确定的提交',async t=>{
  const prev=process.env.EVA_API_KEY;
  process.env.EVA_API_KEY='fixture-only';
  t.after(()=>{if(prev===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=prev;});
  const eva=await import('../源码/eva.mjs?preconnect');
  const received=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    received.push(JSON.parse(init.body));
    if(received.length===1)throw new TypeError('fetch failed',{cause:Object.assign(Error('connect failed'),{syscall:'connect',code:'ECONNREFUSED'})});
    if(received.length===2)return Response.json({id:'task_ok'});
    throw new TypeError('fetch failed',{cause:{code:'ECONNRESET',message:'unknown fixture-only'}});
  });
  const run=()=>eva.submit({text:'Scientist',config:config({route:'midjourney',model:V9,ratio:'3:4',sref:'off',stylize:100,chaos:4})},[],null,null,()=>{});
  assert.equal((await run()).id,'task_ok');
  assert.deepEqual(received[0],received[1]);
  assert.deepEqual(received[0],{model:V9,prompt:'Scientist',mode:'relax',aspect_ratio:'3:4',resolution:'1K',stylize:100,chaos:4});
  await assert.rejects(run(),e=>!e.notSubmitted&&/提交 MJ .*ECONNRESET/.test(e.message)&&!e.message.includes('fixture-only'));
  assert.equal(received.length,3);
});

test('素材读取断线后沿原地址恢复，不带凭证且不创建任务',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'eva-download-recover-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const data=await readFile(new URL('../源码/public/avatar.png',import.meta.url));
  let reads=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url.href,'https://cdn.example/asset.png?access=sample');
    assert.equal(init.method??'GET','GET');
    assert.ok(!init.headers?.Authorization);
    if(!reads++)throw new TypeError('fetch failed',{cause:{code:'ECONNRESET'}});
    return new Response(data,{headers:{'content-type':'image/png'}});
  });
  const saved=await saveResult({url:'https://cdn.example/asset.png?access=sample'},'image',dir);
  assert.deepEqual(await readFile(join(dir,saved.file)),data);
  assert.equal(reads,2);
});

test('新 MJ 默认 Relax，历史生成节点按新线路读取，历史输出不改写',async()=>{
  const {readNode,catalog}=await import('../源码/catalog.mjs');
  assert.deepEqual(catalog.midjourney.defaults,{model:V9,ratio:'16:9',resolution:'1K',mode:'relax'});
  for(const newNode of [true,false]){
    const cfg=config({route:'midjourney'},{newNode});
    assert.deepEqual(requestBody(cfg,'portrait'),{model:V9,prompt:'portrait',mode:'relax',aspect_ratio:'16:9',resolution:'1K',stylize:100,chaos:0});
  }
  for(const model of [JM,X,V9]){
    const old={kind:'image',remote:'existing',config:{route:'midjourney',model,ratio:'3:4',resolution:'4K'}};
    assert.deepEqual(readNode(JSON.stringify(old)),old);
    const curr=readNode(JSON.stringify({...old,kind:'generator'})).config;
    assert.equal(config(curr).model,V9);
    assert.equal(curr.ratio,'3:4');assert.equal(curr.resolution,'2K');
  }
});

test('直连平台不再出现在新画布、密钥设置或仪表盘，保留第三方模型',async()=>{
  const {visibleCatalog}=await import('../源码/catalog.mjs');
  const routes=visibleCatalog([]);
  const html=await readFile(new URL('../源码/public/index.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/data-(dashboard|provider)="(minimax|aliyun)"|data-create="(music|happywan)"/);
  for(const route of ['music','happywan']){
    assert.throws(()=>config({route},{newNode:true}),/停用/);
    assert.equal(routes[route],undefined);
    assert.equal(visibleCatalog([{kind:'generator',config:{route}}])[route].retired,true);
  }
  for(const route of ['minimax','eva-h3','eva-music','grs-happywan','eva-happywan'])assert.ok(routes[route]);
});

test('Nano Banana 3 · EVA 与 GRS AI 互不改写，校验分辨率、参考图和参数',async()=>{
 const {catalog,models}=await import('../源码/catalog.mjs');
 const route='eva-banana';
 const cfg=config({route},{newNode:true});
 assert.deepEqual(cfg,{route,model:'gemini-nano-banana-3',resolution:'4K',ratio:'auto',thinkingLevel:'minimal',background:'auto'});
 assert.deepEqual(config({route:'banana'},{newNode:true}),{route:'banana',model:'nano-banana-3',ratio:'auto',resolution:'4K'});
 assert.equal(config({route:'banana-upscale'}).model,'nano-banana-3');
 assert.equal(catalog[route].provider,'eva');
 assert.equal(models.includes(cfg.model),false);
 for(const ratio of catalog[route].ratios)for(const resolution of ['1K','2K','4K','8K']){
  const custom=config({route,ratio,resolution,background:'transparent',thinkingLevel:'medium'});
  assert.deepEqual(requestBody(custom,'  测试图  '),{model:cfg.model,resolution,size:ratio,prompt:'测试图',n:1,background:'transparent',thinking_level:'medium',response_format:'url'});
 }
 for(const bad of [{resolution:'512'},{ratio:'123:1'},{model:'nano-banana-3'},{background:'black'},{thinkingLevel:'ultra'}])assert.throws(()=>config({route,...bad}));
 assert.throws(()=>requestBody(cfg,'  '),/画面/);
 const refs=Array.from({length:15},(_,i)=>({node:{kind:'image',id:String(i),file:i+'.png'},role:'image'}));
 const note={node:{kind:'note',id:'text'},role:'prompt'};
 validateInputs(cfg,[note,...refs.slice(0,14)],true);
 assert.throws(()=>validateInputs(cfg,refs,true),/14/);
 assert.throws(()=>validateInputs(cfg,[{role:'image',node:{file:'a.png',size:20971521}}],true),/20 MiB/);
 assert.throws(()=>validateInputs(cfg,[{role:'image',node:{file:'a.gif'}}],true),/PNG/);
 assert.throws(()=>validateInputs(cfg,[{role:'firstFrame',node:refs[0].node}],true),/参考图/);
});

test('Nano Banana 3 · EVA 查询权限、文生图、按序上传、异步轮询与无凭据回图',async t=>{
 const prev=process.env.EVA_API_KEY;
 process.env.EVA_API_KEY='banana-test-only';
 t.after(()=>{if(prev===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=prev;});
 const eva=await import('../源码/eva.mjs?banana');
 const {writeFile}=await import('node:fs/promises');
 const folder=await mkdtemp(join(tmpdir(),'eva-banana-'));
 t.after(()=>rm(folder,{recursive:true,force:true}));
 const refs=['b','a'].map(id=>({node:{id,file:id+'.png',kind:'image'},role:'image'}));
 for(const {node} of refs)await writeFile(join(folder,node.file),node.id);
 const cfg=config({route:'eva-banana'},{newNode:true});
 const posted=[],files=[],results=[],queries=[];
 const out='https://images.example/output.png?sig=placeholder';
 const bytes=Buffer.from('89504e470d0a1a0a','hex');
 let checks=0;
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  if(String(url)===out){
   assert.equal(init.headers?.Authorization,undefined);
   assert.equal(init.credentials,'omit');
   return new Response(bytes,{headers:{'content-type':'image/png'}});
  }
  const u=new URL(url);
  assert.equal(u.origin,'https://api.eveapis.com');
  assert.equal(init.headers.Authorization,'Bearer banana-test-only');
  if(u.pathname==='/v1/models')return Response.json({data:[{id:cfg.model}]});
  if(u.pathname==='/v1/video/uploads')return Response.json({upload:{id:'up_'+files.length},chunk_size:64});
  if(init.method==='PUT'){files.push(init.body.toString());return new Response(null,{status:204});}
  if(u.pathname.endsWith('/complete'))return Response.json({url:'https://images.example/'+files.at(-1)+'.png'});
  if(u.pathname==='/v1/images/generations'){
   assert.equal(init.headers.Prefer,'respond-async');
   assert.equal(init.headers['Idempotency-Key'],'example-'+posted.length);
   posted.push(JSON.parse(init.body));
   if(posted.length===1)return Response.json({data:[{url:out}]});
   return Response.json({task_id:'task_'+posted.length,status:'SUBMITTED'},{status:202,headers:{'x-request-id':'req123'}});
  }
  assert.equal(init.method,'GET');
  assert.equal(init.headers.Prefer,undefined);
  queries.push(u.pathname);
  if(u.pathname==='/v1/tasks/task_2')return Response.json({status:'FAILURE',fail_reason:'上游失败'});
  assert.equal(u.pathname,'/v1/tasks/task_3');
  if(checks++===0)return Response.json({status:'IN_PROGRESS',progress:'43%'});
  return Response.json({status:'SUCCESS',data:[{url:out}]});
 });
 assert.equal((await eva.check()).banana3,true);
 const n={kind:'image',text:'两只杯子',config:cfg};
 for(const input of [[],refs.slice(0,1),[refs[0],{role:'prompt',node:{kind:'note'}},refs[1]]])
  results.push(await eva.submit({...n,runKey:'example-'+posted.length},input,folder,null,()=>{}));
 assert.equal(results[0].status,'succeeded');
 assert.equal(results[0].results[0].url,out);
 assert.deepEqual(files,['b','b','a']);
 assert.equal(posted[0].image,undefined);assert.equal(posted[0].images,undefined);
 assert.equal(posted[1].image,'https://images.example/b.png');assert.equal(posted[1].images,undefined);
 assert.deepEqual(posted[2].images,['https://images.example/b.png','https://images.example/a.png']);
 assert.equal(posted[2].image,undefined);
 assert.equal(results[2].evaTrace.requestId,'req123');
 assert.equal(results[2].id,'task_3');assert.equal(results[2].status,'running');
 await assert.rejects(eva.query({...n,remote:results[1].id}),/上游失败/);
 n.remote=results[2].id;
 assert.equal((await eva.query(n)).progress,43);
 const done=await eva.query(n);
 assert.equal(done.status,'succeeded');
 const media=await eva.saveResult(done.results[0],'image',folder);
 assert.deepEqual(await readFile(join(folder,media.file)),bytes);
 assert.doesNotMatch(JSON.stringify([media,results[2]]),/placeholder|images\.example|banana-test-only/);
 assert.deepEqual(queries,['/v1/tasks/task_2','/v1/tasks/task_3','/v1/tasks/task_3']);
 assert.equal(posted.length,3);
});

test('Nano Banana 3 · 受理状态未知时停止，未收到回执不重复提交',async t=>{
 const prev=process.env.EVA_API_KEY;process.env.EVA_API_KEY='offline-fixture';
 t.after(()=>{if(prev===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=prev;});
 const eva=await import('../源码/eva.mjs?banana-lost');
 const n={kind:'image',text:'试片',runKey:'test-key-1',config:config({route:'eva-banana'},{newNode:true})};
 let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{
  calls++;
  throw new TypeError('connection reset',{cause:{code:'ECONNRESET'}});
 });
 await assert.rejects(eva.submit(n,[],null,null,()=>{}),/Nano Banana 3.*尚未确认/);
 assert.equal(calls,1);
});
