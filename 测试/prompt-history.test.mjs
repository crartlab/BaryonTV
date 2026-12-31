import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promptHistory} from '../源码/prompt-history.mjs';
import {claudeModels} from '../源码/eva.mjs';

const owner={board:'canvas',node:'video'};
const sample={...owner,text:'雨停了',target:'video',instruction:'拉远',limit:1000};
function setup(db,complete){
 db.exec(`PRAGMA foreign_keys=ON;
  CREATE TABLE IF NOT EXISTS nodes(id TEXT PRIMARY KEY,board TEXT NOT NULL);
  INSERT OR IGNORE INTO nodes VALUES('video','canvas'),('note','canvas'),('other','elsewhere');`);
 return promptHistory(db,complete,claudeModels[0].id);
}
test('优化历史在进程重启后按节点恢复，每次独立发送，默认 Opus，可选 Sonnet',async t=>{
 const folder=mkdtempSync(join(tmpdir(),'prompt-test-')),file=join(folder,'canvas.sqlite');
 let db=new DatabaseSync(file);
 t.after(()=>{db.close();rmSync(folder,{recursive:true,force:true});});
 const calls=[];
 const complete=async request=>{
  calls.push(request);return {text:'回复'+calls.length,input:129,output:80,cost:0.002};
 };
 const store=setup(db,complete);
 const a=await store.send({...sample,history:'不转发',key:'不存储'});
 const b=await store.send({...sample,model:'claude-sonnet-5-6',instruction:'保留雨声',text:'雨后'});
 assert.equal(a.model,'claude-opus-5-6');
 assert.equal(b.model,'claude-sonnet-5-6');
 assert.deepEqual(calls[1],{model:b.model,text:'雨后',instruction:'保留雨声',target:'video',limit:1000});
 assert.deepEqual(b.records.map(r=>r.id),[b.id,a.id]);
 assert.ok(b.records.every(r=>!('text' in r)&&!('original' in r)));
 db.close();db=new DatabaseSync(file);
 const reopened=setup(db,complete);
 const {record,records}=reopened.open(owner);
 assert.equal(record.text,'回复2');assert.equal(record.original,'雨后');
 assert.equal(record.created,b.created);assert.equal(record.instruction,'保留雨声');
 assert.equal(record.input,129);assert.equal(record.cost,0.002);
 assert.equal(records.length,2);
 assert.equal(reopened.open({...owner,id:a.id}).record.text,'回复1');
 assert.equal(reopened.open({...owner,node:'note'}).records.length,0);
 assert.throws(()=>reopened.open({...owner,node:'note',id:a.id}),/没有这条/);
 assert.throws(()=>reopened.open({...owner,board:'elsewhere'}),/找不到/);
 await assert.rejects(reopened.send({...sample,node:'other'}),/找不到/);
 await assert.rejects(reopened.send({...sample,node:undefined}),/找不到/);
 assert.equal(calls.length,2);
 db.exec("DELETE FROM nodes WHERE id='video'");
 assert.equal(db.prepare('SELECT count(*) AS n FROM prompt_optimizations').get().n,0);
});
test('关闭后再打开能读到正在优化，阻止重复请求，完成后仍保存，失败不覆盖旧稿',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 let finish,calls=0;
 const store=setup(db,()=>new Promise((resolve,reject)=>{calls++;finish=calls===1?resolve:reject;}));
 const run=store.send(sample);
 assert.equal(store.busy(),true);
 assert.equal(store.open(owner).running.instruction,'拉远');
 assert.equal(store.open({...owner,node:'note'}).running,undefined);
 await assert.rejects(store.send(sample),/重复发送/);
 assert.equal(calls,1);
 finish({text:'完成'});await run;
 assert.equal(store.busy(),false);
 assert.equal(store.open(owner).record.text,'完成');
 const failed=store.send(sample);
 finish(Error('网络错误'));await assert.rejects(failed,/网络错误/);
 assert.equal(store.open(owner).records.length,1);
 assert.equal(store.open(owner).running,undefined);
 assert.equal(store.open(owner).record.text,'完成');
 assert.equal(calls,2);
});
test('旧客户端不猜节点，优化期间节点移除时保留已付费的返回值且不留下孤立记录',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const store=setup(db,async()=>({text:'已生成'}));
 assert.deepEqual(await store.send({target:'text',text:'旧调用'}),{text:'已生成'});
 assert.deepEqual(store.open(owner).records,[]);
 const run=store.send(sample);
 db.exec("DELETE FROM nodes WHERE id='video'");
 const reply=await run;
 assert.equal(reply.unsaved,true);assert.equal(reply.text,'已生成');
 assert.equal(db.prepare('SELECT count(*) AS n FROM prompt_optimizations').get().n,0);
});

import {videoGroups,videoDirections,directionGuidance,directionSummary} from '../源码/public/video-directions.js';
import {claudeRequest} from '../源码/eva.mjs';
const ids=videoDirections.map(item=>item[0]);
test('六组 30 条视频指令都能独立生效，重复选择只执行一次，限定视频用途',()=>{
 assert.equal(videoGroups.length,6);assert.equal(ids.length,30);assert.equal(new Set(ids).size,30);
 assert.equal(new Set(videoDirections.map(item=>item[1])).size,30);
 for(const [id,label,detail] of videoDirections){
  const {system}=claudeRequest({...sample,shots:{ids:[id,id]}});
  assert.equal(system.split(detail).length,2);
  assert.equal(directionSummary([id]),label);
 }
 for(const shots of [{ids:['invalid']},{ids:[] ,duration:-100,muted:true,evil:true},{ids:'cause'},{ids:[...ids,'trim']},{ids:['cut'],duration:'30秒'}]){
  if(!shots.ids.length)assert.equal(directionGuidance('video',shots),'');
  else assert.throws(()=>claudeRequest({...sample,shots}));
 }
 assert.throws(()=>claudeRequest({...sample,target:'image',shots:{ids}}),/视频快捷/);
 const silent=directionGuidance('video',{ids,muted:true,duration:-1});
 assert.match(silent,/跟随原片/);assert.match(silent,/节点静音/);assert.doesNotMatch(silent,/有声时选择/);
});
test('全选只提交一次 Opus，保留 2000 字自定义要求，记录还原选项，下一次不串用',async t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 const calls=[];
 const store=setup(db,async req=>{calls.push(claudeRequest(req));return {text:'成稿'};});
 const shots={ids,duration:30,muted:false},instruction='静'.repeat(2000);
 const result=await store.send({...sample,shots:{...shots,ignored:'忽略'},instruction});
 assert.equal(calls.length,1);
 const [{system,messages,model}]=calls;
 assert.equal(model,'claude-opus-5-6');
 assert.equal(messages.length,1);
 assert.deepEqual(JSON.parse(messages[0].content),{original:sample.text,revision:instruction});
 for(const [,,detail] of videoDirections)assert.ok(system.includes(detail));
 assert.match(system,/30 秒/);assert.match(system,/叙事需要取舍/);
 assert.doesNotMatch(system,/忽略/);
 assert.deepEqual(store.open(owner).record.shots,shots);
 assert.equal(store.open(owner).record.instruction,instruction);
 await store.send({...sample,shots,instruction:''});
 assert.match(store.open(owner).records[0].caption,/全部 30 项/);
 await store.send(sample);
 assert.doesNotMatch(calls.at(-1).system,/叙事需要取舍/);
 assert.equal(store.open(owner).record.shots,undefined);
 assert.deepEqual(store.open({...owner,id:result.id}).record.shots,shots);
});
