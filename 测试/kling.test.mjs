import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,truncate} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {catalog,config,validateInputs} from '../源码/catalog.mjs';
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
test('一张图可独立运行，自动先首后尾，连线顺序不改变帧的含义',()=>{
  const cfg=preset(),route=catalog.kling,first=frame('firstFrame'),last=frame('lastFrame');
  assert.deepEqual(inputRoles(first.node,route,catalog),['firstFrame','lastFrame']);
  const used=[{source:first.node.id,role:first.role}];
  assert.deepEqual(availableRoles(last.node,route,catalog,used),['lastFrame']);
  assert.deepEqual(availableRoles(last.node,route,catalog,[...used,{source:last.node.id,role:last.role}]),[]);
  validateInputs(cfg,[],true);validateInputs(cfg,[first],true);validateInputs(cfg,[last,first],true);
  assert.throws(()=>validateInputs(cfg,[last],true),/首帧/);
  assert.throws(()=>validateInputs(cfg,[first,frame('firstFrame','b')],true),/上限/);
  for(const kind of ['image','video','audio'])assert.throws(()=>validateInputs(cfg,[{node:{kind,file:'a.mp4'},role:kind}],true),/不支持/);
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
test('可灵线路 L 与旧 Preview 配置隔离，按秒估价，限制画幅，切换不复用声音和 draft 字段',()=>{
  const route=catalog.kling;
  assert.deepEqual(route.models,['kling-4.5-preview',lineL,lineA]);
  assert.equal(route.lines[lineL].rates['480p']*45,990);
  assert.equal(route.lines[lineL].rates['1080p']*45,2880);
  assert.equal(route.lines[preset().model].rates['480p']*45,1215);
  assert.deepEqual(config({route:'kling',ratio:'16:9',resolution:'480p',duration:45,audio:true}),
    {route:'kling',model:'kling-4.5-preview',ratio:'16:9',resolution:'480p',duration:45,audio:true});
  for(const ratio of ['9:16','16:9'])for(const resolution of ['480p','1080p']){
    const cfg=preset({model:lineL,ratio,resolution,duration:45,audio:false});
    assert.equal(cfg.audio,undefined);
    assert.deepEqual(requestBody(cfg,'镜头拉远'),{model:lineL,prompt:'镜头拉远',seconds:45,aspect_ratio:ratio,resolution});
    assert.deepEqual(config(cfg),cfg);
  }
  assert.throws(()=>preset({model:lineL,ratio:'1:1'}),/画幅/);
  assert.throws(()=>requestBody({...preset({model:lineL}),duration:46},'转场'),/45/);
  assert.match(composeVideoPrompt('',preset({model:lineL}),['lastFrame','firstFrame']).text,/过渡至尾帧/);
});
test('可灵线路 L 可存草稿，运行前拦截缺帧、同图、重复端口、普通参考图和混用',()=>{
  const c=preset({model:lineL}),f=frame('firstFrame'),l=frame('lastFrame');
  validateInputs(c,[],true);
  validateInputs(c,[{node:{kind:'note',id:'p'},role:'prompt'}],true);
  for(const pair of [[f],[l]]){
    validateInputs(c,pair,false);
    assert.throws(()=>validateInputs(c,pair,true),/首帧和尾帧/);
  }
  assert.throws(()=>validateInputs(c,[f,{role:'lastFrame',node:f.node}],false),/不同图片/);
  assert.throws(()=>validateInputs(c,[f,{role:'lastFrame',node:{...f.node,id:'copy'}}],true),/不同图片/);
  assert.throws(()=>validateInputs(c,[f,l,frame('lastFrame','extra')],true),/上限/);
  for(const kind of ['image','audio','video'])assert.throws(()=>validateInputs(c,[f,l,{role:kind,node:{kind,id:'x',file:'a.png'}}],true),/不支持/);
  validateInputs(c,[l,f],true);
});
test('特价 A 的分辨率、时长、估价与独立尾帧规则不改变 Preview 或 L',()=>{
  const cfg=preset({model:lineA}),end=[frame('lastFrame')];
  assert.deepEqual([cfg.duration,cfg.resolution,cfg.ratio,cfg.audio],[5,'480p','16:9',undefined]);
  assert.deepEqual(config(cfg),cfg);
  assert.deepEqual(catalog.kling.lines[lineA].rates,{'480p':16,'1080p':54});
  assert.equal(preset({model:lineA,ratio:'adaptive'}).ratio,'16:9');
  for(const ratio of catalog.kling.ratios)for(const duration of [3,45])for(const resolution of ['480p','1080p']){
    const c=preset({model:lineA,ratio,duration,resolution,audio:true});
    assert.deepEqual(requestBody(c,'跟拍'),{model:lineA,prompt:'跟拍',seconds:duration,resolution,ratio});
  }
  for(const duration of [2,3.5,46])assert.throws(()=>preset({model:lineA,duration}),/3–45/);
  assert.throws(()=>preset({model:lineA,resolution:'720p'}),/分辨率/);
  assert.throws(()=>preset({model:lineL,duration:3}),/4–45/);
  assert.throws(()=>preset({duration:3}),/4–45/);
  assert.throws(()=>validateInputs(preset(),end,true),/首帧/);
  assert.throws(()=>validateInputs(preset({model:lineL}),end,true),/两张/);
  validateInputs(cfg,end,true);
  assert.match(composeVideoPrompt('',cfg,['lastFrame']).text,/收束到尾帧/);
  assert.doesNotMatch(composeVideoPrompt('自定义动作',cfg,['lastFrame']).text,/收束到尾帧/);
  for(const role of ['image','audio','video'])assert.throws(()=>validateInputs(cfg,[frame(role)],true),/线路 A/);
  assert.throws(()=>validateInputs(cfg,[frame('lastFrame'),frame('lastFrame','two')],true),/上限/);
  const ref=frame('firstFrame');
  ref.node.file='file.webp';assert.throws(()=>validateInputs(cfg,[ref],true),/JPEG/);
  ref.node.file='file.jpeg';ref.node.size=30*1024*1024;
  validateInputs(cfg,[ref],true);ref.node.size++;
  assert.throws(()=>validateInputs(cfg,[ref],true),/30 MiB/);
});
test('特价 A 四种输入，带图自动画幅，无 draft 和音频参数，发单前检查所有本地帧',async t=>{
  const {dir,eva}=await fixture(t);
  const first=frame('firstFrame'),last=frame('lastFrame');
  for(const {node} of [first,last])await writeFile(join(dir,node.file),node.id);
  let uploads=0,orders=0;
  const n={config:preset({model:lineA,resolution:'480p',duration:3,ratio:'3:4'}),kind:'video',text:'回头',runKey:'mock_run'};
  const expected={model:lineA,prompt:'回头',seconds:3,resolution:'480p',ratio:'3:4'};
  const signed=i=>'https://cdn.example/'+i+'.png';
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const {hostname,pathname}=new URL(url);
    assert.equal(hostname,'api.eveapis.com');
    if(pathname==='/v1/models')return Response.json({data:[{id:lineA}]});
    if(pathname==='/v1/video/uploads')return Response.json({upload:{id:'img'+(++uploads)},chunk_size:128});
    if(opts.method==='PUT')return new Response(null,{status:204});
    if(pathname.endsWith('/complete'))return Response.json({url:signed(uploads)});
    if(pathname==='/v1/videos/task_A')return Response.json({status:'completed',video_url:'https://cdn.example/out.mp4'});
    assert.equal(pathname,'/v1/videos');
    assert.equal(opts.headers['Idempotency-Key'],n.runKey);
    assert.deepEqual(JSON.parse(opts.body),expected);
    orders++;
    return Response.json({id:'task_A',status:'queued'});
  });
  const allowed=await eva.check();
  assert.ok(allowed.klingLineA&&!allowed.kling&&!allowed.klingLineL);
  const submit=refs=>eva.submit({...n},refs,dir,null,()=>{});
  await submit([]);
  expected.ratio='adaptive';expected.last_frame=signed(1);n.runKey='last_only';
  await submit([last]);
  delete expected.last_frame;expected.first_frame=signed(2);n.runKey='first_only';
  await submit([first]);
  expected.last_frame=signed(3);expected.first_frame=signed(4);n.runKey='both_frames';
  const task=await submit([last,first]);
  assert.equal((await eva.query({...n,remote:task.id})).results[0].url,'https://cdn.example/out.mp4');
  await truncate(join(dir,last.node.file),30*1024*1024+1);
  await assert.rejects(submit([first,last]),err=>err.notSubmitted&&/30 MiB/.test(err.message));
  assert.equal(uploads,4);assert.equal(orders,4);
});
test('模拟 L 双帧分别上传、鉴权、独立查权与请求参数，地址冲突或缺帧不会建单',async t=>{
  const {dir,eva}=await fixture(t);
  for(const id of ['firstFrame','lastFrame'])await writeFile(join(dir,id+'.png'),id);
  let uploads=0,orders=0,same=false;
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    const {hostname,pathname}=new URL(url);
    assert.equal(hostname,'api.eveapis.com');
    assert.equal(opts.headers.Authorization,'Bearer fixture-only');
    if(pathname==='/v1/models')return Response.json({data:[{id:lineL}]});
    if(pathname==='/v1/video/uploads')return Response.json({upload:{id:'img'+(++uploads)},chunk_size:128});
    if(opts.method==='PUT')return new Response(null,{status:204});
    if(pathname.endsWith('/complete'))return Response.json({url:'https://cdn.example/'+(same?1:uploads)+'.png'});
    assert.equal(pathname,'/v1/videos');
    assert.equal(opts.headers['Idempotency-Key'],'one_run');
    assert.deepEqual(JSON.parse(opts.body),{model:lineL,aspect_ratio:'16:9',resolution:'480p',seconds:5,prompt:'转场',
      first_frame:'https://cdn.example/2.png',last_frame:'https://cdn.example/1.png'});
    orders++;
    return Response.json({id:'task_L',status:'queued'});
  });
  const allowed=await eva.check();assert.equal(allowed.kling,false);assert.equal(allowed.klingLineL,true);
  const n={config:preset({model:lineL}),text:'转场',kind:'video',runKey:'one_run'};
  const post=frames=>eva.submit(n,frames,dir,null,()=>{});
  const f=frame('firstFrame'),l=frame('lastFrame');
  await assert.rejects(post([f]),/首帧和尾帧/);assert.equal(uploads,0);
  assert.equal((await post([l,f])).id,'task_L');
  same=true;await assert.rejects(post([f,l]),/相同/);assert.equal(orders,1);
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
