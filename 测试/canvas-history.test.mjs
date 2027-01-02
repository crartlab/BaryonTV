import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {canvasHistory} from '../源码/canvas-history.mjs';
import {promptHistory} from '../源码/prompt-history.mjs';

function setup(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE nodes(id TEXT PRIMARY KEY,board TEXT NOT NULL,body TEXT NOT NULL);
 CREATE TABLE output_counters(generator TEXT PRIMARY KEY REFERENCES nodes(id) ON DELETE CASCADE,last_number INTEGER);
 CREATE TABLE roughcuts(board TEXT PRIMARY KEY,version INTEGER,body TEXT);`);
 promptHistory(db);
 const get=id=>JSON.parse(db.prepare('SELECT body FROM nodes WHERE id=?').get(id)?.body??'null');
 function save(n){
  history.touch(n.id,n.board);
  db.prepare('INSERT INTO nodes VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body')
   .run(n.id,n.board,JSON.stringify({...n,version:(n.version||0)+1}));
 }
 function transaction(fn){
  db.exec('BEGIN');
  try{fn();db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
 }
 const history=canvasHistory({db,readNode:JSON.parse,save,transaction,working:()=>false});
 const patch=(id,attrs)=>save({...get(id),...attrs});
 const record=(fn,client='tab')=>history.record(client,'编辑',fn);
 const replay=(action='undo',board='one',client='tab',dirty=[])=>history.replay(client,board,action,dirty).changed;
 const init=(id,attrs={})=>save({id,board:'one',x:0,y:0,...attrs});
 return {db,get,patch,init,record,replay,history};
}

test('撤销断线还原输入用途和顺序，保留其他窗口的移动，与输出父连线分别重做',t=>{
 const {init,patch,get,record,replay}=setup(t);
 const inputs=['start','middle','end'].map(source=>({source,role:'image'}));
 for(const e of inputs)init(e.source);
 init('g',{inputs});init('out',{parent:'g',status:'ready'});
 record(()=>patch('g',{inputs:inputs.filter(e=>e.source!=='middle')}));
 record(()=>patch('out',{parent:null}));
 record(()=>patch('g',{x:17}),'other');
 assert.ok(replay());assert.equal(get('out').parent,'g');
 assert.ok(replay());assert.deepEqual(get('g').inputs,inputs);assert.equal(get('g').x,17);
 assert.ok(replay('redo'));assert.deepEqual(get('g').inputs,[inputs[0],inputs[2]]);
 assert.ok(replay('redo'));assert.equal(get('out').parent,null);
});

test('按窗口和画布分别保存 10 次手势，空修改与失败不占步，新操作清除重做',t=>{
 const {init,patch,get,record,replay}=setup(t);
 init('a');init('b');init('c',{board:'two'});
 for(let i=1;i<=11;i++)record(()=>{patch('a',{x:i});patch('b',{x:i});});
 record(()=>patch('a',{x:11}));assert.throws(()=>record(()=>{throw Error('失败');}));
 record(()=>patch('c',{x:1}));assert.equal(replay('undo','one','other'),false);
 for(let i=10;i>=1;i--){assert.ok(replay());assert.equal(get('a').x,i);assert.equal(get('b').x,i);}
 assert.equal(replay(),false);assert.equal(get('c').x,1);assert.ok(replay('undo','two'));
 assert.ok(replay('redo'));record(()=>patch('b',{y:23}));assert.equal(replay('redo'),false);
 assert.ok(get('a').version>20);
});

test('移除节点可恢复优化历史、输出编号、剪辑台片段及粗剪，版本继续增长',t=>{
 const {db,history,init,patch,get,record,replay}=setup(t);
 init('g');init('pic',{parent:'g'});
 const cut={revision:4,picture:[{source:'pic',start:2,end:4}]};
 init('desk',{inputs:[{source:'pic',role:'image'}],cut});
 db.exec(`INSERT INTO output_counters VALUES('g',3);
 INSERT INTO prompt_optimizations(node,created,model,target,original,instruction,reply,usage) VALUES('g',1,'model','image','in','edit','out','{}');
 INSERT INTO roughcuts VALUES('one',1,'{"clips":[{"source":"pic"}]}');`);
 record(()=>{
  history.deleting('one',new Set(['g','pic']));
  patch('desk',{inputs:[],cut:{revision:5,picture:[]}});
  db.exec(`DELETE FROM nodes WHERE id IN ('g','pic');UPDATE roughcuts SET version=2,body='{"clips":[]}';`);
 });
 assert.ok(replay());assert.equal(get('pic').parent,'g');
 assert.equal(db.prepare('SELECT reply FROM prompt_optimizations').get().reply,'out');
 assert.equal(db.prepare('SELECT last_number FROM output_counters').get().last_number,3);
 assert.equal(db.prepare('SELECT version FROM roughcuts').get().version,3);
 assert.deepEqual(get('desk').cut,{...cut,revision:6});
 const restoredVersion=get('g').version;
 assert.ok(replay('redo'));assert.equal(get('g'),null);assert.equal(get('desk').cut.revision,7);
 assert.ok(replay());assert.equal(get('desk').cut.revision,8);
 assert.ok(get('g').version>restoredVersion);
});

test('并发编辑、未保存草稿、后续输出和失效连线均不能被历史覆盖',t=>{
 const {init,patch,get,record,replay,history}=setup(t);
 init('a');init('b');
 record(()=>{patch('a',{x:7});patch('b',{x:8});});
 patch('b',{x:9});assert.throws(()=>replay(),{status:409});assert.equal(get('a').x,7);
 record(()=>init('g'));assert.throws(()=>replay('undo','one','tab',['g']),{status:409});
 init('out',{parent:'g'});assert.throws(()=>replay(),{status:409});assert.ok(get('g'));
 history.forget('one');assert.equal(replay(),false);
 init('n',{inputs:[{source:'a',role:'prompt'}]});record(()=>patch('n',{inputs:[]}));
 patch('a',{inputs:[{source:'n',role:'prompt'}]});
 assert.throws(()=>replay(),{status:409});assert.deepEqual(get('n').inputs,[]);
});
