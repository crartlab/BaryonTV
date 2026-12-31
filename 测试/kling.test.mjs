import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,truncate} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {catalog,config,validateInputs} from '../源码/catalog.mjs';
import {klingPreview as preview,klingJ as lineJ} from '../源码/public/kling.js';
import {requestBody} from '../源码/eva.mjs';
import {cinemaSkills,composeVideoPrompt,klingFramePrompt} from '../源码/public/cinema-skills.js';
import {videoPromptPrefix} from '../源码/public/video-prompt.js';
import {inputRoles,availableRoles} from '../源码/public/generator.js';

const preset=opts=>config({route:'kling',model:'kling-4.5-preview',...opts},{newNode:true});
const frame=(role,id=role)=>({node:{kind:'image',id,file:id+'.png'},role});
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),'kling-local-'));
  const prev=process.env.EVA_API_KEY;
  process.env.EVA_API_KEY='fixture-only';
  t.after(async()=>{
    if(prev===undefined)delete process.env.EVA_API_KEY;else process.env.EVA_API_KEY=prev;
    await rm(dir,{recursive:true,force:true});
  });
  const eva=await import('../源码/eva.mjs?only-tests');
  return {dir,eva};
}
test('新视频默认勾选全部摄影指导，预览按目录顺序补充，节点之间互不影响',()=>{
  const ids=cinemaSkills.map(s=>s.id);
  assert.equal(ids.length,12);
  for(const [route,entry] of Object.entries(catalog)){
    if(entry.kind!=='video'||entry.retired)continue;
    const cfg=config({route},{newNode:true});
    assert.deepEqual(cfg.cinemaSkill,ids);
    const result=composeVideoPrompt('她轻轻转身。',cfg);
    assert.deepEqual(result.notes.map(n=>n.id),ids);
    cfg.cinemaSkill.pop();
    assert.deepEqual(config({route},{newNode:true}).cinemaSkill,ids);
  }
  assert.equal(config({route:'banana'},{newNode:true}).cinemaSkill,undefined);
});
test('保留原词、自动、单选、空选择及旧配置，无默认值回写',()=>{
  for(const value of ['off','auto','camera-lighting',[],['camera-lighting','camera-framing']]){
    assert.deepEqual(preset({cinemaSkill:value}).cinemaSkill,value);
    assert.deepEqual(config({route:'wan',cinemaSkill:value}).cinemaSkill,value);
  }
  assert.equal(config({route:'kling'}).cinemaSkill,undefined);
  assert.equal(composeVideoPrompt('她轻轻转身。',preset({cinemaSkill:[]})).notes.length,0);
});
test('可灵 Preview 样片、正片、六种画幅和声音布尔值',()=>{
  const cfg=preset();
  assert.deepEqual(cfg.cinemaSkill,cinemaSkills.map(s=>s.id));
  assert.deepEqual(requestBody(cfg,' 雨夜 '),{model:'kling-4.5-preview',prompt:'雨夜',resolution:'480p',draft:true,ratio:'16:9',duration:5,generate_audio:true});
  for(const ratio of ['9:16','16:9','1:1','21:9','3:4','4:3']){
    const body=requestBody(preset({ratio,audio:false,duration:45,resolution:'1080p'}),'雨夜');
    assert.equal(body.generate_audio,false);assert.equal(body.duration,45);
    assert.equal(body.ratio,ratio);assert.equal(body.draft,undefined);
  }
  assert.equal(preset({duration:4}).duration,4);
  for(const opt of [{duration:3},{duration:46},{duration:4.1},{resolution:'720p'},{model:'happywan'},{ratio:'adaptive'},{audio:'false'}])
    assert.throws(()=>preset(opt));
  assert.throws(()=>requestBody(cfg,videoPromptPrefix),/镜头/);
});
test('指定首帧可独立运行，连线顺序不改变首尾帧的含义',()=>{
  const cfg=preset(),route=catalog.kling,first=frame('firstFrame'),last=frame('lastFrame');
  assert.deepEqual(inputRoles(first.node,route,catalog),['image','firstFrame','lastFrame']);
  const used=[{source:first.node.id,role:first.role}];
  assert.deepEqual(availableRoles(last.node,route,catalog,used),['lastFrame']);
  assert.deepEqual(availableRoles(last.node,route,catalog,[...used,{source:last.node.id,role:last.role}]),[]);
  validateInputs(cfg,[],true);validateInputs(cfg,[first],true);validateInputs(cfg,[last,first],true);
  assert.throws(()=>validateInputs(cfg,[last],true),/首帧/);
  assert.throws(()=>validateInputs(cfg,[first,frame('firstFrame','b')],true),/各限/);
  for(const kind of ['video','audio'])assert.throws(()=>validateInputs(cfg,[{node:{kind,file:'a.mp4'},role:kind}],true),/不支持/);
  const blank=composeVideoPrompt(videoPromptPrefix,cfg,['firstFrame']);
  assert.equal(blank.text,videoPromptPrefix+'\n'+klingFramePrompt);
  assert.equal(requestBody(cfg,blank.text).prompt,blank.text);
  const manual=composeVideoPrompt(videoPromptPrefix+'\n转身\n'+videoPromptPrefix,cfg,['prompt','firstFrame']);
  assert.ok(!manual.text.includes(klingFramePrompt));assert.equal(manual.text.split(videoPromptPrefix).length,2);
});
test('模拟首尾帧分片上传、签名 URL、只读检查与异步进度',async t=>{
  const {dir,eva}=await fixture(t);
  const content=Buffer.from('abcde'),digest=x=>createHash('sha256').update(x).digest('hex');
  await writeFile(join(dir,'firstFrame.png'),content);
  await writeFile(join(dir,'lastFrame.png'),content);
  let current=0,posted=0,parts=0,status='unknown';
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(opts.headers.Authorization,'Bearer fixture-only');assert.equal(opts.redirect,'error');
    const where=new URL(url);assert.equal(where.hostname,'api.eveapis.com');
    if(where.pathname==='/v1/models')return Response.json({data:[{id:'kling-4.5-preview'}]});
    if(where.pathname==='/v1/video/uploads'){
      const metadata=JSON.parse(opts.body);assert.equal(metadata.sha256,digest(content));
      assert.equal(metadata.mime_type,'image/png');assert.equal(metadata.name,'frame.png');
      return Response.json({upload:{id:'upload_'+(++current)},chunk_size:3,upload_endpoint:'https://api.eveapis.com'});
    }
    if(opts.method==='PUT'){
      const chunk=parts++%2;
      assert.ok(where.pathname.endsWith('/chunks/'+chunk));
      assert.deepEqual(opts.body,content.subarray(chunk*3,chunk*3+3));
      assert.equal(opts.headers['X-Chunk-SHA256'],digest(opts.body));
      return new Response(null,{status:204});
    }
    if(where.pathname.endsWith('/complete'))return Response.json({url:'https://cdn.example/frame'+current+'.png?signature=secret'});
    if(where.pathname==='/v1/videos'){
      posted++;const data=JSON.parse(opts.body);
      assert.equal(data.last_frame,'https://cdn.example/frame1.png?signature=secret');
      assert.equal(data.first_frame,'https://cdn.example/frame2.png?signature=secret');
      assert.ok(data.draft);assert.equal(opts.headers['Idempotency-Key'],'test_run_1');
      return Response.json({id:'task_a',status:'queued'});
    }
    assert.equal(where.pathname,'/v1/videos/task_a');assert.equal(opts.method,'GET');
    return Response.json({status,progress:53});
  });
  assert.equal((await eva.check()).kling,true);
  const n={config:preset(),text:'转身',kind:'video',runKey:'test_run_1'};
  const pending=await eva.submit(n,[frame('lastFrame'),frame('firstFrame')],dir,null,()=>{});
  assert.equal(parts,4);assert.doesNotMatch(JSON.stringify([pending,n]),/signature|fixture-only/);
  n.remote=pending.id;
  assert.equal((await eva.query(n)).status,'running');
  status='in_progress';assert.equal((await eva.query(n)).progress,53);
  status='completed';const result=await eva.query(n);
  assert.equal(result.status,'succeeded');assert.equal(result.results[0].task,'task_a');
  assert.equal(posted,1);
});
test('下载使用无密钥直链，过期回退到受控内容接口，拒收 HTML',async t=>{
  const {dir,eva}=await fixture(t);
  const data=Buffer.from('0000ftypisom_simulated_container');
  let calls=0;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    calls++;
    if(String(url)==='https://api.eveapis.com/v1/videos/task_a/content'){
      assert.equal(opts.headers.Authorization,'Bearer fixture-only');assert.equal(opts.redirect,'manual');
      return Response.redirect('https://cdn.example/fresh');
    }
    assert.equal(opts.headers?.Authorization,undefined);
    if(String(url).endsWith('expired'))return new Response(null,{status:403});
    if(String(url).endsWith('bad'))return new Response('<html>login</html>');
    return new Response(data);
  });
  const saved=await eva.saveResult({url:'https://cdn.example/expired',task:'task_a'},'video',dir);
  assert.equal(calls,3);assert.equal(saved.kind,'video');assert.match(saved.file,/\.mp4$/);
  assert.deepEqual(await readFile(join(dir,saved.file)),data);
  await assert.rejects(eva.saveResult({url:'https://cdn.example/bad'},'video',dir),/MP4/);
  await assert.rejects(eva.saveResult({url:'http://insecure.example/path'},'video',dir),/地址/);
});
test('不可信的上传目标不会收到图片或凭据',async t=>{
  const {dir,eva}=await fixture(t);
  await writeFile(join(dir,'firstFrame.png'),'pixel');
  let count=0;
  t.mock.method(globalThis,'fetch',async url=>{
    count++;assert.equal(url,'https://api.eveapis.com/v1/video/uploads');
    return Response.json({upload:{id:'valid'},chunk_size:256,upload_endpoint:'https://api.eveapis.com.example'});
  });
  await assert.rejects(eva.submit({config:preset(),text:'转身'},[frame('firstFrame')],dir,null,()=>{}),/上传地址/);
  assert.equal(count,1);
});

const lineL='kling-4-5-second-line-l',lineA='kling-4.5-preview-A';
test('仅提供两条 Preview，多图和声音均可用，J 默认，已有 Preview 不替换',()=>{
  const route=catalog.kling;
  assert.deepEqual(route.models,[preview,lineJ]);
  assert.deepEqual(Object.keys(route.lines),route.models);
  assert.equal(config({route:'kling'},{newNode:true}).model,lineJ);
  assert.equal(config({route:'kling'}).model,preview);
  assert.deepEqual(route.lines[preview].rates,{'480p':27,'1080p':70});
  for(const model of route.models){
    const cfg=preset({model,ratio:'4:3',duration:45,audio:false,resolution:'1080p'});
    assert.deepEqual(config(cfg),cfg);
    assert.equal(route.lines[model].referenceImages,9);
    assert.equal(requestBody(cfg,'转身').generate_audio,false);
  }
});

test('旧 A 和 L 不再新建或提交，旧任务仍以原 ID 查询，不能自动换线付费',async t=>{
  const {dir,eva}=await fixture(t);
  let lookups=0;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(opts.method,'GET');
    assert.equal(new URL(url).pathname,'/v1/videos/old-task');
    lookups++;return Response.json({status:'completed'});
  });
  for(const model of [lineA,lineL]){
    const cfg={...preset(),model};
    assert.throws(()=>preset({model}),/已停用/);
    assert.throws(()=>requestBody(cfg,'未发送'),/已停用/);
    const n={config:cfg,remote:'old-task',kind:'video',text:'未发送'};
    await assert.rejects(eva.submit(n,[],dir,null,()=>{}),/已停用/);
    assert.equal((await eva.query(n)).status,'succeeded');
  }
  assert.equal(lookups,2);
});

test('按秒线路的图片格式、文件大小和提示词上限在发单前校验',async t=>{
  const {dir,eva}=await fixture(t);
  const n={config:preset(),kind:'video',text:'向前走'};
  const a=frame('image','start'),b=frame('image','end');
  b.node.file='end.webp';
  assert.throws(()=>validateInputs(n.config,[a,b]),/JPG/);
  validateInputs(preset({model:lineJ}),[a,b]);
  assert.throws(()=>requestBody(n.config,'字'.repeat(22001)),/22000/);
  for(const ref of [a,b])await writeFile(join(dir,ref.node.file),'photo');
  b.node.file='end.png';
  await writeFile(join(dir,b.node.file),'end');
  await truncate(join(dir,b.node.file),30*1024*1024+1);
  const fetch=t.mock.method(globalThis,'fetch',async()=>{throw Error('不应上传');});
  await assert.rejects(eva.submit(n,[a,b],dir,null,()=>{}),e=>e.notSubmitted&&/30 MB/.test(e.message));
  assert.equal(fetch.mock.calls.length,0);
});

test('按秒线路在样片和正片中按连线顺序提交多图，按画幅、声音和时长组装',async t=>{
  const {dir,eva}=await fixture(t);
  const images=Array.from({length:9},(_,i)=>frame('image','image'+(9-i)));
  for(const {node} of images)await writeFile(join(dir,node.file),node.id);
  const payloads=[],uploads=[];
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const {pathname}=new URL(url);
    if(pathname==='/v1/video/uploads')return Response.json({upload:{id:'photo'+uploads.length},chunk_size:128});
    if(opts.method==='PUT'){uploads.push(opts.body.toString());return new Response(null,{status:204});}
    if(pathname.endsWith('/complete'))return Response.json({url:'https://example.org/'+uploads.at(-1)+'.png'});
    assert.equal(pathname,'/v1/videos');
    payloads.push(JSON.parse(opts.body));return Response.json({id:'task_preview',status:'queued'});
  });
  for(const resolution of ['480p','1080p']){
    const config=preset({resolution,duration:45,ratio:'21:9',audio:false});
    const n={config,kind:'video',text:'@图片1 站在 @图片9 门前',runKey:'kling_preview_'+resolution};
    await eva.submit(n,[images[0],{role:'prompt',node:{kind:'note'}},...images.slice(1)],dir,null,()=>{});
    assert.deepEqual(payloads.at(-1),{model:preview,prompt:n.text,ratio:'21:9',duration:45,generate_audio:false,
      resolution,...(resolution==='480p'?{draft:true}:{}),reference_images:images.map(r=>'https://example.org/'+r.node.id+'.png')});
  }
  assert.equal(uploads.length,18);
  assert.equal(payloads.length,2);
});

const channelReset=(preTLS=false)=>new TypeError('fetch failed',{cause:Object.assign(
  Error(preTLS?'Client network socket disconnected before secure TLS connection was established':'read ECONNRESET'),{code:'ECONNRESET'})});

test('首帧建连失败、分片中断可恢复，原片字节与任务键不变，生成仅一次',async t=>{
  const {dir,eva}=await fixture(t);
  const bytes=Buffer.from('abcdef');
  await writeFile(join(dir,'firstFrame.png'),bytes);
  let starts=0,parts=[],merged=0,jobs=0;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const route=new URL(url).pathname;
    if(route==='/v1/video/uploads'){
      if(!starts++)throw channelReset(true);
      return Response.json({upload:{id:'intact'},chunk_size:3});
    }
    if(opts.method==='PUT'){
      parts.push([route,opts.body.toString(),opts.headers['X-Chunk-SHA256']]);
      if(parts.length===2)throw channelReset();
      return new Response(null,{status:204});
    }
    if(route.endsWith('/complete')){
      merged++;
      return Response.json({url:'https://cdn.example/frame.png'});
    }
    assert.equal(route,'/v1/videos');
    assert.equal(JSON.parse(opts.body).first_frame,'https://cdn.example/frame.png');
    assert.equal(opts.headers['Idempotency-Key'],'fixed-run');
    jobs++;
    return Response.json({id:'task_one'});
  });
  const n={config:preset(),text:'登台',kind:'video',runKey:'fixed-run'};
  const result=await eva.submit(n,[frame('firstFrame')],dir,null,()=>{});
  assert.equal(result.id,'task_one');
  assert.deepEqual([starts,merged,jobs],[2,1,1]);
  assert.deepEqual(parts.map(i=>i[1]),['abc','def','def']);
  assert.deepEqual(parts[1],parts[2]);
});

test('合并帧时断开，明确尚未建单；视频提交结果不明确时禁止重发',async t=>{
  const {dir,eva}=await fixture(t);
  await writeFile(join(dir,'firstFrame.png'),'frame');
  let merged=0,jobs=0;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url.endsWith('/uploads'))return Response.json({upload:{id:'one'},chunk_size:16});
    if(opts.method==='PUT')return new Response(null,{status:204});
    if(url.endsWith('/complete')){
      merged++;
      throw channelReset();
    }
    jobs++;
    throw channelReset();
  });
  const n={config:preset(),text:'登台',kind:'video',runKey:'unique_once'};
  await assert.rejects(eva.submit(n,[frame('firstFrame')],dir,null,()=>{}),
    e=>e.notSubmitted&&/合并首帧.*ECONNRESET.*未提交/.test(e.message));
  assert.deepEqual([merged,jobs],[1,0]);
  await assert.rejects(eva.submit(n,[],dir,null,()=>{}),
    e=>!e.notSubmitted&&/提交可灵视频.*平台是否收到尚未确认/.test(e.message));
  assert.equal(jobs,1);
});

test('重连前复查节点，已删除则停止，不因 5xx 或审核失败重复提交',async t=>{
  const {dir,eva}=await fixture(t);
  const n={config:preset(),text:'测试',kind:'video',runKey:'t_no_repeat'};
  let calls=0,alive=true;
  t.mock.method(globalThis,'fetch',async()=>{
    calls++;
    if(calls===1){alive=false;throw channelReset(true);}
    if(calls===2)return Response.json({error:{message:'temporary'}},{status:503});
    return Response.json({status:'FAILED',fail_reason:'content_policy_violation'});
  });
  await assert.rejects(eva.submit(n,[],dir,null,()=>{if(!alive)throw Error('节点不存在');}),/节点不存在/);
  assert.equal(calls,1);
  await assert.rejects(eva.submit(n,[],dir,null,()=>{}),/503/);
  await assert.rejects(eva.submit(n,[],dir,null,()=>{}),/content_policy_violation/);
  assert.equal(calls,3);
});

test('可灵 J 参数与两线多图、首尾帧互斥校验',()=>{
  const cfg=preset({model:lineJ}),route=catalog.kling;
  assert.deepEqual([cfg.duration,cfg.resolution,cfg.audio],[5,'480p',true]);
  assert.deepEqual(route.lines[lineJ].rates,{'480p':16,'1080p':54});
  assert.deepEqual(config(cfg),cfg);
  for(const ratio of catalog.kling.ratios)for(const duration of [4,45])for(const resolution of ['480p','1080p']){
    const c=preset({model:lineJ,ratio,duration,resolution,audio:false});
    assert.deepEqual(requestBody(c,' 雨夜 '),{model:lineJ,prompt:'雨夜',seconds:duration,aspect_ratio:ratio,resolution,generate_audio:false});
  }
  for(const duration of [3,4.5,46])assert.throws(()=>preset({model:lineJ,duration}),/时长/);
  const images=Array.from({length:10},(_,i)=>frame('image','ref'+i));
  const first=frame('firstFrame'),last=frame('lastFrame');
  const edges=images.map(({node,role})=>({source:node.id,role}));
  assert.deepEqual(inputRoles(first.node,route,catalog),['image','firstFrame','lastFrame']);
  assert.deepEqual(availableRoles(first.node,route,catalog,[]),['image']);
  assert.deepEqual(availableRoles(first.node,route,catalog,edges.slice(0,8)),['image']);
  assert.deepEqual(availableRoles(first.node,route,catalog,edges.slice(0,9)),[]);
  assert.deepEqual(availableRoles(last.node,route,catalog,[{source:first.node.id,role:first.role}]),['lastFrame']);
  for(const refs of [[],[first],[last,first],images.slice(0,1),images.slice(0,9)])validateInputs(cfg,refs,true);
  assert.throws(()=>validateInputs(cfg,images),/9 张/);
  assert.throws(()=>validateInputs(cfg,[last],true),/同时连接首帧/);
  for(const role of ['audio','video'])assert.throws(()=>validateInputs(cfg,[frame(role)],true),/不支持/);
  for(const ref of [first,last])assert.throws(()=>validateInputs(cfg,[images[0],ref]),/不能混用/);
  for(const model of [preview,lineJ]){
    validateInputs(preset({model}),images.slice(0,9),true);
    assert.throws(()=>validateInputs(preset({model}),images,true),/9 张/);
    assert.throws(()=>validateInputs(preset({model}),[first,images[0]],true),/不能混用/);
  }
});

test('可灵 J 在发单前验证全组，按连线顺序提交 1–9 张图，帧模式跟随首帧',async t=>{
  const {dir,eva}=await fixture(t);
  const images=Array.from({length:10},(_,i)=>frame('image','ref'+i));
  const first=frame('firstFrame'),last=frame('lastFrame');
  for(const {node} of [...images,first,last])await writeFile(join(dir,node.file),node.id);
  const payloads=[],uploaded=[];
  const n={config:preset({model:lineJ,duration:45,resolution:'1080p',ratio:'9:16'}),kind:'video',text:'向门外走去',runKey:'kling_j_qa'};
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const {pathname,hostname}=new URL(url);
    assert.equal(hostname,'api.eveapis.com');
    if(pathname==='/v1/models')return Response.json({data:[{id:lineJ}]});
    if(pathname==='/v1/video/uploads')return Response.json({upload:{id:'img'+uploaded.length},chunk_size:128});
    if(opts.method==='PUT'){uploaded.push(opts.body.toString());return new Response(null,{status:204});}
    if(pathname.endsWith('/complete'))return Response.json({url:'https://example.org/'+uploaded.at(-1)+'.png'});
    assert.equal(pathname,'/v1/videos');assert.equal(opts.headers['Idempotency-Key'],n.runKey);
    payloads.push(JSON.parse(opts.body));
    return Response.json({id:'task_J',status:'queued'});
  });
  const allowed=await eva.check();assert.ok(allowed.klingLineJ&&!allowed.kling);
  assert.deepEqual(Object.keys(allowed).filter(key=>key.startsWith('kling')),['kling','klingLineJ']);
  const submit=refs=>eva.submit({...n},refs,dir,null,()=>{});
  await assert.rejects(submit([images[0],first]),/不能混用/);
  await assert.rejects(submit(images),/9 张/);
  await assert.rejects(submit([images[0],frame('image','missing')]),e=>e.notSubmitted===true);
  assert.deepEqual([uploaded.length,payloads.length],[0,0]);
  const ordered=images.slice(0,9).reverse();
  await submit([ordered[0],{role:'prompt',node:{kind:'note'}},...ordered.slice(1)]);
  const expected={model:lineJ,prompt:n.text,seconds:45,aspect_ratio:'9:16',resolution:'1080p',generate_audio:true};
  assert.deepEqual(uploaded,ordered.map(r=>r.node.id));
  assert.deepEqual(payloads[0],{...expected,reference_images:uploaded.map(id=>'https://example.org/'+id+'.png')});
  await submit([images[0]]);assert.deepEqual(payloads[1],{...expected,reference_images:['https://example.org/ref0.png']});
  await submit([]);assert.deepEqual(payloads[2],expected);
  delete expected.aspect_ratio;
  await submit([last,first]);assert.deepEqual(payloads[3],{...expected,first_frame:'https://example.org/firstFrame.png',last_frame:'https://example.org/lastFrame.png'});
  assert.equal(payloads.length,4);
});
