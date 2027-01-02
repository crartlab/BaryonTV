import {isDeepStrictEqual as equal} from 'node:util';

// Keep only the fields changed by each gesture. A task can finish, or another
// window can edit an unrelated field, between the gesture and its undo.
const limit=10, budget=48*1024*1024;
const fields=node=>Object.keys(node).filter(k=>k!=='version');
function difference(before,after){
 if(!before||!after)return {before,after};
 const keys=[...new Set([...fields(before),...fields(after)])].filter(k=>!equal(before[k],after[k]));
 if(!keys.length)return;
 const pick=n=>Object.fromEntries(keys.map(k=>[k,n[k]]));
 return {before:pick(before),after:pick(after)};
}
function matches(current,expected){
 if(!expected)return !current;
 if(!current)return false;
 if(expected.id&&fields(current).length!==fields(expected).length)return false;
 return fields(expected).every(k=>k==='cut'&&current.cut&&expected.cut
   ?equal({...current.cut,revision:expected.cut.revision},expected.cut)
   :equal(current[k],expected[k]));
}
function conflict(message='相关节点已更新，未覆盖较新的修改'){
 throw Object.assign(Error(message),{status:409});
}

export function canvasHistory({db,readNode,save,transaction,working}){
 const histories=new Map();
 const row=db.prepare('SELECT rowid,body FROM nodes WHERE id=?');
 const node=id=>{const r=row.get(id);return r&&readNode(r.body);};
 const counter=db.prepare('SELECT last_number FROM output_counters WHERE generator=?');
 const prompts=db.prepare('SELECT * FROM prompt_optimizations WHERE node=? ORDER BY id');
 const rough=db.prepare('SELECT body FROM roughcuts WHERE board=?');
 const insertPrompt=db.prepare(`INSERT INTO prompt_optimizations
  (id,node,created,model,target,original,instruction,shots,reply,usage,parent_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
 const key=(client,board)=>client+':'+board;
 let recording,bytes=0;
 function touch(id,board){
  if(!recording||recording.nodes.has(id))return;
  recording.board=board;
  const before=row.get(id);
  recording.nodes.set(id,{before:before&&readNode(before.body),rowid:before?.rowid});
 }
 function deleting(board,ids){
  if(!recording)return;
  recording.rough=rough.get(board)?.body;
  for(const id of ids){
   touch(id,board);
   const entry=recording.nodes.get(id);
   entry.prompts=prompts.all(id);
   entry.counter=counter.get(id)?.last_number;
  }
 }
 function drop(k){
  const stack=histories.get(k);
  for(const step of [...stack.undo,...stack.redo])bytes-=step.bytes;
  histories.delete(k);
 }
 // Wrap only synchronous database edits, never the asynchronous processing
 // before them. This excludes polling, other tabs and generator submissions.
 function record(client,label,change){
  if(!client)return change();
  const edit={nodes:new Map()};
  recording=edit;
  let result;
  try{result=change();}finally{recording=null;}
  const changes=[];
  for(const [id,entry] of edit.nodes){
   const after=node(id),delta=difference(entry.before,after);
   if(!delta)continue;
   const change={id,...delta};
   if(!entry.before||!after){
    change.rowid=entry.rowid??row.get(id).rowid;
    change.counter=entry.before?entry.counter:counter.get(id)?.last_number;
    change.prompts=entry.prompts||[];
   }
   changes.push(change);
  }
  if(!changes.length)return result;
  const step={label,changes};
  if(edit.rough!==undefined){
   const after=rough.get(edit.board)?.body;
   if(after!==edit.rough)step.rough={before:edit.rough,after};
  }
  step.bytes=Buffer.byteLength(JSON.stringify(step));
  const k=key(client,edit.board),stack=histories.get(k)||{board:edit.board,undo:[],redo:[]};
  histories.delete(k);histories.set(k,stack);
  for(const old of stack.redo)bytes-=old.bytes;
  stack.redo.length=0;
  bytes+=step.bytes;stack.undo.push(step);
  if(stack.undo.length>limit)bytes-=stack.undo.shift().bytes;
  while(histories.size>48||bytes>budget)drop(histories.keys().next().value);
  return result;
 }
 function restore(entry,n){
  // Preserve output order when possible. SQLite can reuse the last rowid.
  const free=!db.prepare('SELECT 1 FROM nodes WHERE rowid=?').get(entry.rowid);
  db.prepare('INSERT INTO nodes(rowid,id,board,body) VALUES(?,?,?,?)')
    .run(free?entry.rowid:null,n.id,n.board,JSON.stringify({...n,version:(n.version||0)+1}));
  if(entry.counter!=null)db.prepare('INSERT INTO output_counters VALUES(?,?)').run(n.id,entry.counter);
  for(const r of entry.prompts){
   if(db.prepare('SELECT 1 FROM prompt_optimizations WHERE id=?').get(r.id))conflict('优化记录编号已被占用，已保留当前画布');
   insertPrompt.run(r.id,r.node,r.created,r.model,r.target,r.original,r.instruction,r.shots,r.reply,r.usage,r.parent_id);
  }
 }
 function checkLinks(board,changes,to,removed){
  const graph=new Map(db.prepare('SELECT id,body FROM nodes WHERE board=?').all(board).map(r=>{
   const n=JSON.parse(r.body),refs=(n.inputs||[]).map(e=>e.source);
   if(n.parent)refs.push(n.parent);
   return [r.id,refs];
  }));
  if(removed.size){
   for(const refs of graph.values())if(refs.some(id=>removed.has(id)))conflict('该节点已有新的连线或输出，已保留当前画布');
   const cut=rough.get(board);
   if(cut&&JSON.parse(cut.body).clips.some(c=>removed.has(c.source)))conflict('该素材正在粗剪中使用');
  }
  for(const change of changes){
   const n=change[to];
   if(!n||!('inputs' in n||'parent' in n))continue;
   const seen=new Set(),queue=[...graph.get(change.id)];
   while(queue.length){
    const id=queue.pop();
    if(id===change.id||!graph.has(id))conflict('原连线已无法安全恢复，请检查相关节点');
    if(seen.has(id))continue;
    seen.add(id);queue.push(...graph.get(id));
   }
  }
 }
 function apply(board,step,from,to,dirty){
  const removed=new Set();
  for(const entry of step.changes){
   const {id}=entry,current=node(id),expected=entry[from],next=entry[to];
   if((current&&current.board!==board)||!matches(current,expected))conflict();
   if(!next){
    if(dirty.has(id))conflict('节点有未保存的编辑，请先保存');
    if(working(id)||['submitting','running'].includes(current.status))conflict('请等待生成任务完成');
    if(counter.get(id)?.last_number!==entry.counter||!equal(prompts.all(id),entry.prompts))conflict();
    // Repeated undo/redo must not revive a version held by a stale editor.
    expected.version=current.version;
    db.prepare('DELETE FROM nodes WHERE board=? AND id=?').run(board,id);
    removed.add(id);
   }else if(!current)restore(entry,next);
   else{
    const updated={...current,...next};
    if(next.cut)updated.cut={...next.cut,revision:current.cut.revision+1};
    save(updated);
   }
  }
  if(step.rough){
   if(rough.get(board)?.body!==step.rough[from])conflict('粗剪已更新，未覆盖较新的修改');
   db.prepare('UPDATE roughcuts SET version=version+1,body=? WHERE board=?').run(step.rough[to],board);
  }
  if(removed.size||step.changes.some(c=>c[to]&&('inputs' in c[to]||'parent' in c[to])))
   checkLinks(board,step.changes,to,removed);
 }
 function replay(client,board,action,dirty=[]){
  if(!client||!['undo','redo'].includes(action)||!Array.isArray(dirty))conflict('无效的画布操作');
  const stack=histories.get(key(client,board)),step=stack?.[action].at(-1);
  if(!step)return {changed:false};
  const back=action==='undo';
  transaction(()=>apply(board,step,back?'after':'before',back?'before':'after',new Set(dirty)));
  stack[action].pop();
  stack[back?'redo':'undo'].push(step);
  return {changed:true,label:step.label};
 }
 function forget(board){for(const [k,s] of histories)if(s.board===board)drop(k);}
 return {touch,deleting,record,replay,forget};
}
