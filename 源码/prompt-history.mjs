import {directionSummary} from './public/video-directions.js';

// Revisions stay local to the node. Only an explicit parent links a new request to earlier turns.
export function promptHistory(db,complete,defaultModel){
 db.exec(`CREATE TABLE IF NOT EXISTS prompt_optimizations(
   id INTEGER PRIMARY KEY, node TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
   created INTEGER NOT NULL, model TEXT NOT NULL, target TEXT NOT NULL,
   original TEXT NOT NULL, instruction TEXT NOT NULL, shots TEXT, reply TEXT NOT NULL, usage TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS prompt_by_node ON prompt_optimizations(node,id DESC);`);
 // Old optimizations were independent. Never infer a parent from time or node order.
 if(!db.prepare('PRAGMA table_info(prompt_optimizations)').all().some(c=>c.name==='parent_id'))
  db.exec('ALTER TABLE prompt_optimizations ADD COLUMN parent_id INTEGER');
 const owner=db.prepare('SELECT 1 FROM nodes WHERE id=? AND board=?');
 const summaries=db.prepare(`SELECT id,parent_id AS parentId,created,model,shots,substr(instruction,1,48) AS caption
   FROM prompt_optimizations WHERE node=? ORDER BY id DESC`);
 function list(node){
  const rows=summaries.all(node),rounds=new Map();
  for(let i=rows.length-1;i>=0;i--){
   const row=rows[i];
   row.round=1+(rounds.get(row.parentId)??0);
   rounds.set(row.id,row.round);
  }
  return rows.map(({shots,caption,...entry})=>({
   ...entry,caption:caption||(shots?directionSummary(JSON.parse(shots).ids):'')
  }));
 }
 const read=db.prepare(`SELECT id,parent_id AS parentId,created,model,target,original,instruction,shots,reply AS text,usage
   FROM prompt_optimizations WHERE node=? AND id=?`);
 const insert=db.prepare(`INSERT INTO prompt_optimizations(node,created,model,target,original,instruction,shots,reply,usage,parent_id)
   VALUES(?,?,?,?,?,?,?,?,?,?)`);
 const pending=new Map();
 function check({board,node}){
  if(typeof board!=='string'||typeof node!=='string'||!owner.get(node,board))
   throw Error('当前画布中找不到该节点');
 }
 function context(node,id,target){
  const turns=[];
  while(id!==null){
   const row=Number.isSafeInteger(id)&&id>0&&read.get(node,id);
   if(!row||row.target!==target||(row.parentId!==null&&row.parentId>=id))
    throw Error('找不到该节点对应的上一稿，请重新选择优化记录。');
   turns.push({original:row.original,instruction:row.instruction,text:row.text,shots:row.shots?JSON.parse(row.shots):undefined});
   id=row.parentId;
  }
  return turns.reverse();
 }
 function open({board,node,id}){
  check({board,node});
  const records=list(node),running=pending.get(node);
  if(running)return {records,running};
  if(id===undefined)id=records[0]?.id;
  if(id===undefined)return {records};
  const record=Number.isSafeInteger(id)&&read.get(node,id);
  if(!record)throw Error('该节点没有这条优化记录');
  const {usage,shots,...entry}=record;
  return {records,record:{...entry,round:records.find(r=>r.id===id).round,shots:shots?JSON.parse(shots):undefined,...JSON.parse(usage)}};
 }
 async function send({board,node,model=defaultModel,target,text,instruction='',limit,shots:options,parentId=null}){
  const shots=options==null?undefined:{ids:options.ids,duration:options.duration,muted:options.muted===true};
  const request={model,target,text,instruction,limit};
  if(shots)request.shots=shots;
  // Older clients have no node identity. Never guess the owner of their result.
  if(node===undefined&&board===undefined&&parentId===null)return complete(request);
  check({board,node});
  if(pending.has(node))throw Error('这个节点正在优化，请勿重复发送');
  const history=parentId===null?[]:context(node,parentId,target);
  // Use the saved reply unless the creator edited it in the review box.
  if(history.length&&text===undefined)request.text=history.at(-1).text;
  const current={model,target,original:request.text,instruction,shots,parentId,round:history.length+1};
  pending.set(node,current);
  try{
   const {text:reply,input,output,cost}=await complete(request,history);
   const usage={input,output,cost},created=Date.now();
   const result={...current,text:reply,created,...usage};
   try{
    check({board,node});
    const {lastInsertRowid:id}=insert.run(node,created,model,target,current.original,instruction,shots?JSON.stringify(shots):null,reply,JSON.stringify(usage),parentId);
    return {...result,id,records:list(node)};
   }catch{
    // A paid result is still useful if the node was removed or local storage failed.
    return {...result,unsaved:true};
   }
  }finally{pending.delete(node);}
 }
 return {open,send,busy:()=>pending.size>0};
}
