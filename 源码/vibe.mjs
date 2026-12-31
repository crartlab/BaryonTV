import {randomUUID} from 'node:crypto';

// Chat stays in the local database, outside node snapshots and shared canvas exports.
export function vibeStore(db,complete){
 db.exec(`CREATE TABLE IF NOT EXISTS vibe_threads(
   id TEXT PRIMARY KEY, board TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE
 );
 CREATE INDEX IF NOT EXISTS vibe_board ON vibe_threads(board);
 CREATE TABLE IF NOT EXISTS vibe_turns(
   thread TEXT NOT NULL REFERENCES vibe_threads(id) ON DELETE CASCADE,
   turn INTEGER NOT NULL, prompt TEXT NOT NULL, reply TEXT NOT NULL, usage TEXT NOT NULL,
   PRIMARY KEY(thread,turn)
 );`);
 const threads=db.prepare(`SELECT t.id,substr(m.prompt,1,32) AS caption FROM vibe_threads t
    LEFT JOIN vibe_turns m ON m.thread=t.id AND m.turn=1 WHERE t.board=? ORDER BY t.rowid`);
 const create=db.prepare('INSERT INTO vibe_threads(id,board) VALUES(?,?)');
 const read=db.prepare('SELECT prompt,reply,usage FROM vibe_turns WHERE thread=? ORDER BY turn');
 const insert=db.prepare('INSERT INTO vibe_turns(thread,turn,prompt,reply,usage) VALUES(?,?,?,?,?)');
 const pending=new Set();
 function open(board,{id,action}){
  let list=threads.all(board);
  if(!list.length||action==='new'){
   id=randomUUID();
   create.run(id,board);
   list=threads.all(board);
  }
  const current=list.find(item=>item.id===id)??list[0];
  const turns=read.all(current.id).map(t=>({...t,usage:JSON.parse(t.usage)}));
  return {threads:list,id:current.id,turns,pending:pending.has(current.id)};
 }
 async function send(board,{id,text,version}){
  if(typeof text!=='string'||!text.trim()||text.length>24000)throw Error('请输入 1–24000 个字符');
  if(!threads.all(board).some(t=>t.id===id))throw Error('对话不在当前画布');
  if(pending.has(id))throw Error('这段对话正在等待回复');
  const history=read.all(id);
  if(history.length!==version)throw Error('对话已在其他窗口更新，请重新打开');
  const recent=[];
  let size=0;
  for(const t of history.slice(-12).reverse()){
   size+=t.prompt.length+t.reply.length;
   if(size>48000)break;
   recent.unshift({role:'user',content:t.prompt},{role:'assistant',content:t.reply});
  }
  const prompt=text.trim();
  pending.add(id);
  try{
   const {text:reply,...usage}=await complete([...recent,{role:'user',content:prompt}]);
   insert.run(id,version+1,prompt,reply,JSON.stringify(usage));
  }finally{pending.delete(id);}
  return open(board,{id});
 }
 return {open,send,busy:()=>pending.size>0};
}
