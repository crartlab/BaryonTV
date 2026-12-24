import {boardMarks,boardColors} from './public/icons.js';
import {resolveFinish} from './public/node-finish.js';

// These preferences belong to the local workspace, not to exported projects.
export function workspaceLayout(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS board_layout(
      board TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
      position INTEGER, pin INTEGER
    );
    CREATE TABLE IF NOT EXISTS board_parents(
      board TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
      parent TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
      CHECK(board<>parent)
    );
    CREATE INDEX IF NOT EXISTS board_parents_by_parent ON board_parents(parent);
    -- A child rank is meaningful only inside its former group. Keep its pin.
    CREATE TRIGGER IF NOT EXISTS reset_child_order AFTER DELETE ON board_parents
    BEGIN UPDATE board_layout SET position=NULL WHERE board=OLD.board; END;
    CREATE TABLE IF NOT EXISTS board_markers(
      board TEXT PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
      icon TEXT NOT NULL, color TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_appearance(
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), finish TEXT NOT NULL
    );
  `);
  const read=db.prepare(`SELECT b.id AS board, b.rowid AS initial, l.position, l.pin, p.parent, m.icon, m.color
    FROM boards b LEFT JOIN board_layout l ON l.board=b.id LEFT JOIN board_parents p ON p.board=b.id
    LEFT JOIN board_markers m ON m.board=b.id`);
  const mark=db.prepare('INSERT OR REPLACE INTO board_markers(board,icon,color) VALUES(?,?,?)');
  const removeMark=db.prepare('DELETE FROM board_markers WHERE board=?');
  function setMarker(id,marker){
    if(marker===null){removeMark.run(id);return;}
    if(typeof marker?.icon!=='string'||typeof marker?.color!=='string'||
       !Object.hasOwn(boardMarks,marker.icon)||!Object.hasOwn(boardColors,marker.color))
      throw Object.assign(Error('请选择有效的画布标记和颜色'),{status:400});
    mark.run(id,marker.icon,marker.color);
  }
  const setParent=db.prepare(`INSERT INTO board_parents(board,parent) VALUES(?,?)
    ON CONFLICT(board) DO UPDATE SET parent=excluded.parent`);
  const unsetParent=db.prepare('DELETE FROM board_parents WHERE board=?');
  const clearGroup=db.prepare('DELETE FROM board_parents WHERE board=? OR parent=?');
  const hasParent=db.prepare('SELECT parent FROM board_parents WHERE board=?');
  const hasChildren=db.prepare('SELECT 1 FROM board_parents WHERE parent=? LIMIT 1');
  const exists=db.prepare('SELECT 1 FROM boards WHERE id=?');
  const readFinish=db.prepare('SELECT finish FROM workspace_appearance');
  const pin=db.prepare(`INSERT INTO board_layout(board,pin) VALUES(?,(SELECT coalesce(min(pin),0)-1 FROM board_layout))
    ON CONFLICT(board) DO UPDATE SET pin=excluded.pin`);
  const unpin=db.prepare('UPDATE board_layout SET pin=NULL WHERE board=?');
  const setPinRank=db.prepare('UPDATE board_layout SET pin=? WHERE board=?');
  const setPosition=db.prepare(`INSERT INTO board_layout(board,position) VALUES(?,?)
    ON CONFLICT(board) DO UPDATE SET position=excluded.position`);
  const positions=()=>new Map(read.all().map(item=>[item.board,item]));
  const byRank=(ranks,key)=>(a,b)=>{
    const left=ranks.get(a.id),right=ranks.get(b.id);
    return ((left?.[key]??Infinity)-(right?.[key]??Infinity))||(key==='position'?left?.initial-right?.initial:0);
  };
  function order(boards){
    const ranks=positions(),groups=new Map(),byId=new Map(boards.map(b=>[b.id,b]));
    for(const b of boards){
      if(!groups.has(b.category))groups.set(b.category,[]);
      const rank=ranks.get(b.id),parent=byId.get(rank?.parent);
      // An orphan or a moved directory must never hide its canvas from the picker.
      const parentId=parent&&parent.category===b.category&&!ranks.get(parent.id)?.parent?parent.id:null;
      const marker=rank?.icon?{icon:rank.icon,color:rank.color}:null;
      groups.get(b.category).push({...b,pinned:rank?.pin!=null,parentId,marker});
    }
    // Keep the two directory tabs independent, including their original interleaving.
    for(const [category,group] of groups){
      group.sort(byRank(ranks,'position')).sort(byRank(ranks,'pin'));
      const children=new Map();
      for(const b of group){
        if(!children.has(b.parentId))children.set(b.parentId,[]);
        children.get(b.parentId).push(b);
      }
      groups.set(category,children.get(null).flatMap(b=>[b,...(children.get(b.id)||[])]).reverse());
    }
    return boards.map(b=>groups.get(b.category).pop());
  }
  function conflict(){
    throw Object.assign(Error('列表已变动，请在最新列表中重新排序'),{status:409});
  }
  function attach(id,parentId){
    if(!exists.get(parentId)||id===parentId||hasParent.get(parentId)||hasChildren.get(id))
      throw Object.assign(Error('画布只支持两层，请选择另一张主画布'),{status:409});
    setParent.run(id,parentId);
  }
  // The caller wraps this synchronous operation in a single write transaction.
  function change(boards,id,data){
    const current=order(boards),target=current.find(b=>b.id===id);
    if(!target||target.category!==data.category||typeof data.pinned!=='boolean')conflict();
    if((data.parentId??null)!==target.parentId)conflict();
    if(Object.hasOwn(data,'moveTo')){
      if(data.pinned!==target.pinned||data.moveTo===target.parentId||Object.hasOwn(data,'before'))conflict();
      if(data.moveTo===null)unsetParent.run(id);
      else{
        const parent=current.find(b=>b.id===data.moveTo);
        if(!parent||parent.category!==target.category)conflict();
        attach(id,parent.id);
      }
      // Place a moved board after its new peers without disturbing other groups.
      const siblings=current.filter(b=>b.category===target.category&&b.parentId===data.moveTo);
      const ranks=positions();
      siblings.sort(byRank(ranks,'position')).forEach((b,i)=>setPosition.run(b.id,i));
      setPosition.run(id,siblings.length);
      if(target.pinned)setPinRank.run(1+Math.max(0,...siblings.map(b=>ranks.get(b.id)?.pin??0)),id);
    }else if(!Object.hasOwn(data,'before')){
      if(data.pinned!==target.pinned)(data.pinned?pin:unpin).run(id);
    }else{
      if(data.pinned!==target.pinned||data.before===id)conflict();
      const category=current.filter(b=>b.category===target.category&&b.parentId===target.parentId);
      const peers=category.filter(b=>b.pinned===target.pinned&&b.id!==id);
      const index=data.before===null?peers.length:peers.findIndex(b=>b.id===data.before);
      if(index<0)conflict();
      peers.splice(index,0,target);
      if(target.pinned)peers.forEach((b,i)=>setPinRank.run(i,b.id));
      else{
        // Keep each pinned board's ordinary slot, so unpinning restores its place.
        let next=0;
        category.sort(byRank(positions(),'position')).forEach((b,i)=>setPosition.run(b.pinned?b.id:peers[next++].id,i));
      }
    }
    return order(boards);
  }
  function setFinish(value){
    db.prepare('INSERT OR REPLACE INTO workspace_appearance VALUES(1,?)').run(value);
  }
  return {order,change,attach,setMarker,ungroup:id=>clearGroup.run(id,id),setFinish,finish:()=>resolveFinish(readFinish.get()?.finish)[0]};
}
