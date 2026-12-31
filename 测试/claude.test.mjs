import test from 'node:test';
import assert from 'node:assert/strict';
import {claudeRequest,claudeModels} from '../源码/eva.mjs';

const sample={text:'A lamp by the book. --no text',target:'midjourney',instruction:'保留英文，强化光影',limit:5000};
test('提示词优化只提供两条 5.6 线路，默认 Opus，价格按百万 Token 展示',()=>{
 assert.deepEqual(claudeModels.map(m=>[m.id,m.input,m.output]),[
  ['claude-opus-5-6',7.30,36.50],['claude-sonnet-5-6',3.65,18.25]
 ]);
 const body=claudeRequest({...sample,system:'ignored',history:['ignored'],images:['ignored'],key:'ignored'});
 assert.equal(body.model,'claude-opus-5-6');
 assert.equal(body.stream,false);
 assert.deepEqual(body.messages.map(m=>m.role),['user']);
 assert.deepEqual(JSON.parse(body.messages[0].content),{original:sample.text,revision:sample.instruction});
 assert.match(body.system,/Midjourney/);
 assert.doesNotMatch(JSON.stringify(body),/ignored/);
 for(const target of ['video','image','text','music'])assert.ok(claudeRequest({...sample,target}));
 for(const opts of [{text:' '},{text:'字'.repeat(20001)},{instruction:'字'.repeat(2001)},{target:'toString'},{limit:-1},{model:'claude-opus-5-5'}])
  assert.throws(()=>claudeRequest({...sample,...opts}));
});
async function fixture(t,dedicated=true){
 const keys=['EVA_API_KEY','EVA_CLAUDE_API_KEY'],old=keys.map(k=>process.env[k]);
 process.env.EVA_API_KEY='fixture-media-only';
 if(dedicated)process.env.EVA_CLAUDE_API_KEY='fixture-claude-only';else delete process.env.EVA_CLAUDE_API_KEY;
 t.after(()=>keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];}));
 return import('../源码/eva.mjs?claude-'+dedicated);
}
test('专属 Key 仅用于 Claude，权限检查只取列表，单次优化返回优化稿和结算用量',async t=>{
 const eva=await fixture(t);
 assert.equal(await eva.apiKey(),'fixture-media-only');
 const model='claude-opus-5-6';
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>{
  assert.equal(init.headers.Authorization,'Bearer fixture-claude-only');
  assert.equal(init.redirect,'error');
  if(init.method==='GET'){
   assert.equal(url,'https://llm.eveapis.com/v1/models');
   return Response.json({data:[{id:model},{id:'unrelated'}]});
  }
  assert.equal(url,'https://llm.eveapis.com/v1/messages');
  assert.equal(init.headers['anthropic-version'],'2023-06-01');
  assert.equal(init.method,'POST');
  assert.deepEqual(JSON.parse(init.body),claudeRequest({...sample,model}));
  return Response.json({content:[{type:'thinking',text:'discard'},{type:'text',text:'  A lamp. --no text '}],stop_reason:'end_turn',
   usage:{input_tokens:110,output_tokens:30,cost_cny:'0.0019'}});
 });
 assert.deepEqual(await eva.checkClaude(true),{available:[model],dedicated:true});
 assert.deepEqual(await eva.optimizePrompt({...sample,model},true),{text:'A lamp. --no text',input:110,output:30,cost:0.0019});
 assert.equal(mock.mock.callCount(),2);
});
test('通用 Key 可复用，拒绝空结果、截断与拒答，权限失败不重试、不切换模型、不返回密钥',async t=>{
 const eva=await fixture(t,false);
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>{
  assert.equal(init.headers.Authorization,'Bearer fixture-media-only');
  return Response.json({content:[{type:'text',text:'仅半段'}],stop_reason:'max_tokens'});
 });
 await assert.rejects(eva.optimizePrompt(sample,false),/上限/);
 mock.mock.mockImplementation(async()=>Response.json({content:[{type:'text',text:'  '}],stop_reason:'end_turn'}));
 await assert.rejects(eva.optimizePrompt(sample,false),/没有返回/);
 mock.mock.mockImplementation(async()=>Response.json({content:[{type:'text',text:'拒答'}],stop_reason:'refusal'}));
 await assert.rejects(eva.optimizePrompt(sample,false),/未完成/);
 mock.mock.mockImplementation(async()=>Response.json({error:{message:'fixture-media-only'}},{status:403}));
 await assert.rejects(eva.optimizePrompt(sample,false),e=>/权限/.test(e.message)&&!e.message.includes('fixture'));
 assert.equal(mock.mock.callCount(),4);
});

import {DatabaseSync} from 'node:sqlite';
import {vibeStore} from '../源码/vibe.mjs';
function chatFixture(t,invoke){
 const db=new DatabaseSync(':memory:');
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE boards(id TEXT PRIMARY KEY); INSERT INTO boards(id) VALUES('a'),('b');");
 t.after(()=>db.close());
 return {db,chat:vibeStore(db,invoke)};
}
test('Agent 的默认对话、新对话和其他画布互不串话，重开可续聊，删除画布清理历史',async t=>{
 const calls=[];
 const complete=async messages=>{calls.push(messages);return {text:'灯焰轻跳',cost:0.01};};
 const {db,chat}=chatFixture(t,complete);
 const a=chat.open('a',{}),b=chat.open('b',{});
 assert.equal(a.threads.length,1);assert.notEqual(a.id,b.id);
 assert.equal(chat.open('a',{}).id,a.id);
 const reply=await chat.send('a',{id:a.id,version:0,text:'油灯'});
 assert.equal(reply.turns[0].usage.cost,0.01);
 const next=chat.open('a',{action:'new'});
 assert.equal(next.threads.length,2);assert.equal(next.turns.length,0);
 await chat.send('a',{id:next.id,version:0,text:'竹林'});
 await assert.rejects(chat.send('b',{id:a.id,version:1,text:'跨画布'}),/不在/);
 assert.deepEqual(chat.open('b',{id:a.id}).turns,[]);
 const reopened=vibeStore(db,complete);
 await reopened.send('a',{id:a.id,version:1,text:'特写'});
 assert.deepEqual(calls.map(c=>c.map(m=>m.content)),[['油灯'],['竹林'],['油灯','灯焰轻跳','特写']]);
 assert.deepEqual(calls[2].map(m=>m.role),['user','assistant','user']);
 db.exec("DELETE FROM boards WHERE id='a'");
 assert.equal(db.prepare("SELECT count(*) n FROM vibe_turns").get().n,0);
});
test('Agent 独立走 Opus 5.6，重复发送和旧版本不收费，失败可重试',async t=>{
 const eva=await fixture(t,true);
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>{
  const body=JSON.parse(init.body);
  assert.equal(body.model,'claude-opus-5-6');
  assert.equal(url,'https://llm.eveapis.com/v1/messages');
  assert.equal(init.headers['anthropic-version'],'2023-06-01');
  assert.match(body.system,/影像创作助手/);
  assert.deepEqual(body.messages,[{role:'user',content:'镜头'}]);
  return Response.json({content:[{type:'text',text:'俯拍'}],stop_reason:'end_turn'});
 });
 const {chat}=chatFixture(t,m=>eva.vibeChat(m,true));
 const {id}=chat.open('a',{}),args={id,version:0,text:'镜头'};
 const one=chat.send('a',args);
 assert.equal(chat.busy(),true);
 await assert.rejects(chat.send('a',args),/等待/);
 await one;
 await assert.rejects(chat.send('a',args),/更新/);
 assert.equal(mock.mock.callCount(),1);
 mock.mock.mockImplementation(async()=>Response.json({error:{message:'reject'}},{status:403}));
 await assert.rejects(chat.send('a',{...args,version:1}),/权限/);
 assert.equal(chat.busy(),false);
 assert.equal(chat.open('a',{id}).turns.length,1);
});
test('Agent 仅带入最近 12 轮完整问答，超长输入在请求前拒绝',async t=>{
 let last;
 const {chat}=chatFixture(t,async m=>{last=m;return {text:'OK'};});
 const {id}=chat.open('a',{});
 for(let i=0;i<14;i++)await chat.send('a',{id,version:i,text:String(i)});
 assert.equal(last.length,25);
 assert.equal(last[0].content,'1');
 await assert.rejects(chat.send('a',{id,version:14,text:'文'.repeat(24001)}),/24000/);
});

test('Claude 列表为空时仍能直接发送，Agent 历史仅含 user 与 assistant，通用模型查询仍走原网关',async t=>{
 const eva=await fixture(t);
 const history=[{role:'user',content:'你好'},{role:'assistant',content:'你好！'},{role:'user',content:'继续'}];
 const mock=t.mock.method(globalThis,'fetch',async(url,init)=>{
  if(url==='https://api.eveapis.com/v1/models'){
   assert.equal(init.headers.Authorization,'Bearer fixture-media-only');
   return Response.json({data:[]});
  }
  assert.equal(init.headers.Authorization,'Bearer fixture-claude-only');
  if(url==='https://llm.eveapis.com/v1/models')return Response.json({data:[]});
  assert.equal(url,'https://llm.eveapis.com/v1/messages');
  const b=JSON.parse(init.body);
  assert.ok(b.system);
  if(b.model==='claude-opus-5-6')assert.deepEqual(b.messages,history);
  else assert.equal(b.model,'claude-sonnet-5-6');
  return Response.json({content:[{type:'text',text:'OK'}],stop_reason:'end_turn'});
 });
 await eva.check();
 assert.deepEqual((await eva.checkClaude(true)).available,[]);
 assert.equal((await eva.vibeChat(history,true)).text,'OK');
 assert.equal((await eva.optimizePrompt({...sample,model:'claude-sonnet-5-6'},true)).text,'OK');
 assert.equal(mock.mock.callCount(),4);
});

test('EVA 实际返回分组拒绝时给出分组说明，无重试或降级，不暴露 Key',async t=>{
 const eva=await fixture(t);
 const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({error:{
  code:'model_not_available_in_group',message:'当前令牌的 default 分组不支持模型。或在 claude-standard 分组中查看该模型。fixture-claude-only'
 }},{status:400}));
 await assert.rejects(eva.vibeChat([{role:'user',content:'你好'}],true),e=>
  /default.*Opus 5\.6.*claude-standard/.test(e.message)&&!e.message.includes('fixture'));
 assert.equal(mock.mock.callCount(),1);
});
