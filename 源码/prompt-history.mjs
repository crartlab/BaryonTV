import {directionSummary} from './public/video-directions.js';

// Keep revisions out of canvas snapshots, exports and subsequent Claude requests.
export function promptHistory(db,complete,defaultModel){
 db.exec(`CREATE TABLE IF NOT EXISTS prompt_optimizations(
   id INTEGER PRIMARY KEY, node TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
   created INTEGER NOT NULL, model TEXT NOT NULL, target TEXT NOT NULL,
   original TEXT NOT NULL, instruction TEXT NOT NULL, shots TEXT, reply TEXT NOT NULL, usage TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS prompt_by_node ON prompt_optimizations(node,id DESC);`);
 const owner=db.prepare('SELECT 1 FROM nodes WHERE id=? AND board=?');
 const summaries=db.prepare(`SELECT id,created,model,shots,substr(instruction,1,48) AS caption
   FROM prompt_optimizations WHERE node=? ORDER BY id DESC`);
 const list=node=>summaries.all(node).map(({shots,caption,...entry})=>({
  ...entry,caption:caption||(shots?directionSummary(JSON.parse(shots).ids):'')
 }));
 const read=db.prepare(`SELECT id,created,model,target,original,instruction,shots,reply AS text,usage
   FROM prompt_optimizations WHERE node=? AND id=?`);
 const insert=db.prepare(`INSERT INTO prompt_optimizations(node,created,model,target,original,instruction,shots,reply,usage)
   VALUES(?,?,?,?,?,?,?,?,?)`);
 const pending=new Map();
 function check({board,node}){
  if(typeof board!=='string'||typeof node!=='string'||!owner.get(node,board))
   throw Error('当前画布中找不到该节点');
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
  return {records,record:{...entry,shots:shots?JSON.parse(shots):undefined,...JSON.parse(usage)}};
 }
 async function send({board,node,model=defaultModel,target,text,instruction='',limit,shots:options}){
  const shots=options==null?undefined:{ids:options.ids,duration:options.duration,muted:options.muted===true};
  const request={model,target,text,instruction,limit};
  if(shots)request.shots=shots;
  // Older clients have no node identity. Never guess the owner of their result.
  if(node===undefined&&board===undefined)return complete(request);
  check({board,node});
  if(pending.has(node))throw Error('这个节点正在优化，请勿重复发送');
  pending.set(node,{model,target,original:text,instruction,shots});
  try{
   const {text:reply,input,output,cost}=await complete(request);
   const usage={input,output,cost},created=Date.now();
   const result={model,target,original:text,instruction,shots,text:reply,created,...usage};
   try{
    check({board,node});
    const {lastInsertRowid:id}=insert.run(node,created,model,target,text,instruction,shots?JSON.stringify(shots):null,reply,JSON.stringify(usage));
    return {...result,id,records:list(node)};
   }catch{
    // A paid result is still useful if the node was removed or local storage failed.
    return {...result,unsaved:true};
   }
  }finally{pending.delete(node);}
 }
 return {open,send,busy:()=>pending.size>0};
}
