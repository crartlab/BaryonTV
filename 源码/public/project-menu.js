import {finishes,defaultFinish,finishUsage,applyFinish} from './node-finish.js';
import {icon,boardMarks,boardColors} from './icons.js';

// Paths belong to the service host, regardless of the browser's user agent.
export function projectPathParts(folder){
 const windows=/^(?:[a-z]:[\\/]|\\\\)/i.test(folder);
 const sep=windows?'\\':'/';
 const full=(windows?folder.replaceAll('/','\\'):folder).replace(windows?/[\\]+$/:/[/]+$/,'');
 const last=full.lastIndexOf(sep);
 return {full,sep,parent:last<0?'':full.slice(0,last),name:full.slice(last+1)};
}
export function projectPath(root,name){
 const {full,sep}=projectPathParts(root);
 return full+sep+name;
}

export function installProjectMenu({state,request,saveLayout,switchBoard,toast,restartWorkspace,refreshKeys}){
 const panel=document.querySelector('#projectMenu');
 const triggers={boards:document.querySelector('#boards'),create:document.querySelector('#newProject'),settings:document.querySelector('#workspaceSettings')};
 const keys=document.querySelector('#providerKeys'), keyHome=keys.parentNode, afterKeys=keys.nextElementSibling;
 const native=window.webkit?.messageHandlers?.workspaceFolders;
 const hasPicker=()=>Boolean(native||state.projectFolders||state.workspaceFolders);
 const folderAction=action=>native?native.postMessage({action}):request('/api/projects/folder','POST',{action});
 let mode='',generation=0,busy=false,boardTab='custom',sorting=null;
 let picker=null;
 function paintMark(el,marker,fallback='canvas'){
  const glyph=marker&&Object.hasOwn(boardMarks,marker.icon)?marker.icon:fallback;
  const color=boardColors[marker?.color]?.[1]||'';
  if(el.dataset.glyph!==glyph){el.dataset.glyph=glyph;el.innerHTML=icon(glyph);}
  el.style.color=color;
  el.classList.toggle('marked',Boolean(color));
 }
 function refreshMarker(){
  const active=state.boards.find(b=>b.id===state.board);
  paintMark(triggers.boards.firstElementChild,active?.marker,'folder');
 }
 function closeMarker(restore=false){
  if(!picker)return;
  const {anchor,box,board}=picker;
  picker=null;box.remove();
  anchor.setAttribute('aria-expanded','false');
  paintMark(anchor,board.marker);
  if(restore)anchor.focus({preventScroll:true});
 }
 function chooseMarker(anchor,board){
  if(busy||sorting)return;
  if(picker?.anchor===anchor){closeMarker(true);return;}
  closeMarker();
  const box=document.createElement('div');
  box.className='boardMarkerPicker';
  box.setAttribute('role','dialog');box.setAttribute('aria-label','画布标记 · '+board.title);
  box.innerHTML='<div class="markerHead"><strong>画布标记</strong></div><div class="markerColors" role="group" aria-label="颜色"></div><div class="markerIcons" role="group" aria-label="图标"></div><div class="markerFoot"></div>';
  const colors=box.querySelector('.markerColors'),icons=box.querySelector('.markerIcons');
  const draft={icon:board.marker?.icon||'canvas',color:board.marker?.color||'blue'};
  function preview(){
   box.style.setProperty('--mark',boardColors[draft.color][1]);
   for(const btn of colors.children)btn.setAttribute('aria-pressed',String(btn.dataset.color===draft.color));
   for(const btn of icons.children)btn.setAttribute('aria-pressed',String(btn.dataset.glyph===draft.icon));
   paintMark(anchor,draft);
  }
  const dismiss=button('',()=>closeMarker(true));
  dismiss.className='menuClose iconBtn';dismiss.innerHTML=icon('close');dismiss.setAttribute('aria-label','取消设置标记');
  box.querySelector('.markerHead').append(dismiss);
  for(const [key,[label,hex]] of Object.entries(boardColors)){
   const btn=button('',()=>{draft.color=key;preview();});
   btn.className='markerColor';btn.style.setProperty('--swatch',hex);btn.dataset.color=key;
   btn.setAttribute('aria-label',label);btn.title=label;colors.append(btn);
  }
  for(const [key,label] of Object.entries(boardMarks)){
   const btn=button('',()=>{draft.icon=key;preview();});
   btn.className='markerIcon';btn.innerHTML=icon(key);btn.dataset.glyph=key;
   btn.setAttribute('aria-label',label);btn.title=label;icons.append(btn);
  }
  async function commit(marker){
   if(busy)return;
   const ticket=generation;
   closeMarker();busy=true;
   try{
    await saveLayout('/api/boards/'+encodeURIComponent(board.id)+'/marker',{marker});
    refreshMarker();
   }catch(e){if(ticket===generation)message(e);}
   finally{
    busy=false;
    if(ticket===generation){
     syncBoards();
     const row=[...$('.boardPickerList').children].find(el=>el.dataset.board===board.id);
     row?.querySelector('.boardMark')?.focus({preventScroll:true});
    }
   }
  }
  const clear=button('恢复默认',()=>commit(null)),done=button('完成',()=>commit(draft));
  done.className='markerDone';clear.className='markerClear';
  box.querySelector('.markerFoot').append(clear,done);
  picker={anchor,box,board};
  anchor.setAttribute('aria-expanded','true');
  panel.append(box);preview();
  const bounds=panel.getBoundingClientRect(),target=anchor.getBoundingClientRect();
  const room=bounds.bottom-target.bottom;
  const y=room>=box.offsetHeight+12?target.bottom+5:target.top-box.offsetHeight-5;
  box.style.left=Math.max(6,Math.min(target.left-bounds.left-6,panel.clientWidth-box.offsetWidth-7))+'px';
  box.style.top=panel.scrollTop+Math.max(6,Math.min(y-bounds.top,panel.clientHeight-box.offsetHeight-7))+'px';
  icons.querySelector('[aria-pressed=true]').focus({preventScroll:true});
 }
 const prefKey='ztv-board-menu-v1';
 let prefs={};
 try{prefs=JSON.parse(localStorage.getItem(prefKey))||{};}catch{}
 const folded=new Set(Array.isArray(prefs.folded)?prefs.folded:[]);
 function remember(){
  try{localStorage.setItem(prefKey,JSON.stringify({width:prefs.width,height:prefs.height,folded:[...folded]}));}catch{}
 }
 function expand(id){if(folded.delete(id))remember();}
 function installResize(){
  const grip=button('',null);
  grip.className='boardResize';
  grip.title='拖动调整宽高，双击恢复默认大小';
  grip.setAttribute('aria-label','调整画布列表大小，方向键调整，回车恢复默认');
  function resize(width,height){
   const rect=panel.getBoundingClientRect();
   const w=Math.max(420,Math.min(innerWidth-rect.left-8,Math.round(width)));
   const h=Math.max(360,Math.min(innerHeight-rect.top-8,Math.round(height)));
   panel.style.setProperty('--picker-w',w+'px');
   panel.style.setProperty('--picker-h',h+'px');
   prefs.width=w;prefs.height=h;
  }
  function reset(){
   delete prefs.width;delete prefs.height;
   panel.style.removeProperty('--picker-w');
   panel.style.removeProperty('--picker-h');
   position();remember();
  }
  grip.ondblclick=reset;
  grip.onkeydown=e=>{
   if(e.key==='Enter'||e.key===' '){e.preventDefault();reset();return;}
   const delta={ArrowRight:[24,0],ArrowLeft:[-24,0],ArrowUp:[0,-24],ArrowDown:[0,24]}[e.key];
   if(delta){e.preventDefault();resize(panel.offsetWidth+delta[0],panel.offsetHeight+delta[1]);remember();}
  };
  grip.onpointerdown=e=>{
   if(e.button!==0||!e.isPrimary)return;
   const {width,height}=panel.getBoundingClientRect();
   grip.setPointerCapture(e.pointerId);
   grip.onpointermove=event=>{
    if(event.pointerId===e.pointerId)resize(width+event.clientX-e.clientX,height+event.clientY-e.clientY);
   };
   grip.onlostpointercapture=()=>{grip.onpointermove=null;remember();};
  };
  panel.append(grip);
 }
 function close(restore=false){
  if(!mode)return;
  const trigger=triggers[mode]||triggers.boards;
  closeMarker();sorting?.();generation++;mode='';
  if(panel.contains(keys)){
   for(const input of keys.querySelectorAll('input'))input.value='';
   for(const detail of keys.querySelectorAll('details'))detail.open=false;
   for(const status of keys.querySelectorAll('.keyFeedback'))status.textContent='';
   keyHome.insertBefore(keys,afterKeys);
  }
  panel.hidden=true;panel.replaceChildren();
  for(const button of Object.values(triggers))button.setAttribute('aria-expanded','false');
  if(restore)trigger.focus();
 }
 function position(){
  if(!mode)return;
  closeMarker();
  const anchor=(mode==='settings'?triggers.settings:triggers.boards).getBoundingClientRect();
  panel.style.setProperty('--picker-limit',Math.max(0,innerHeight-anchor.bottom-16)+'px');
  panel.style.left=Math.max(8,Math.min(anchor.left,innerWidth-panel.offsetWidth-8))+'px';
  panel.style.top=(anchor.bottom+8)+'px';
 }
 function message(error){const el=panel.querySelector('.projectFeedback');if(el)el.textContent=error.message||error;}
 const $=selector=>panel.querySelector(selector);
 function header(text){
  $('.menuTitle').textContent=text;
  $('.menuClose').innerHTML=icon('close');
  $('.menuClose').onclick=()=>{if(!busy)close(true);};
 }
 function button(text,handler){
  const btn=document.createElement('button');btn.type='button';btn.className='action';btn.textContent=text;btn.onclick=handler;return btn;
 }
 async function info(){return await request('/api/projects'+(state.board?'?board='+encodeURIComponent(state.board):''));}
 function boardGroups(boards){
  return {
   custom:boards.filter(b=>b.category!=='default'),
   default:boards.filter(b=>b.category==='default')
  };
 }
 function renderBoardTabs(tabBar,boards,onSelect){
  const groups=boardGroups(boards);
  tabBar.replaceChildren();
  tabBar.hidden=!boards.length;
  for(const [key,label] of [['custom','自定义目录'],['default','默认目录']]){
   const tab=document.createElement('button');
   tab.type='button';
   tab.className='boardTab';
   tab.setAttribute('role','tab');
   tab.dataset.category=key;
   tab.setAttribute('aria-selected',String(boardTab===key));
   tab.innerHTML='<span></span><span class="boardTabCount"></span>';
   tab.querySelector('span').textContent=label;
   tab.querySelector('.boardTabCount').textContent=String(groups[key].length);
   tab.onclick=()=>{if(!busy&&!sorting&&boardTab!==key){boardTab=key;onSelect();}};
   tabBar.append(tab);
  }
 }
 async function positionBoard(board,change){
  if(busy)return;
  const ticket=generation,region=$('.boardPickerList');
  busy=true;
  try{
   message('');
   await saveLayout('/api/boards/'+encodeURIComponent(board.id)+'/position',{category:boardTab,parentId:board.parentId,...change});
   if(change.moveTo)expand(change.moveTo);
   if(Object.hasOwn(change,'moveTo'))toast(change.moveTo?'已移入主画布，文件位置不变':'已移出为主画布，文件位置不变');
  }catch(e){if(ticket===generation)message(e);}
  finally{
   busy=false;
   if(ticket===generation){
    syncBoards();
    const row=[...region.children].find(el=>el.dataset.board===board.id);
    row?.querySelector('.listBtn')?.focus({preventScroll:true});
    row?.scrollIntoView({block:'nearest'});
   }
  }
 }
 function bindBoardDrag(button,row,board,region){
  button.onpointerdown=e=>{
   if(busy||sorting||e.button!==0||!e.isPrimary)return;
   const visible=[...region.children];
   const rows=visible.filter(r=>r.dataset.parent===row.dataset.parent&&r.dataset.pinned===row.dataset.pinned);
   const parents=visible.filter(r=>!r.dataset.parent&&r!==row&&r.dataset.board!==board.parentId);
   const canGroup=!row.querySelector('.boardFold')&&parents.length>0;
   if(rows.length<2&&!canGroup)return;
   const others=rows.filter(r=>r!==row),start=rows.indexOf(row);
   const endOf=r=>{
    const root=r.dataset.board;
    while(r.nextElementSibling?.dataset.parent===root)r=r.nextElementSibling;
    return r;
   };
   let moveTo=null;
   const initial=row.getBoundingClientRect(),id=e.pointerId,offset=e.clientY-initial.top;
   let ghost=null,frame=0,slot=start,x=e.clientX,y=e.clientY;
   function clearLine(){
    for(const r of visible){delete r.dataset.drop;delete r.dataset.receive;}
    moveTo=null;
   }
   function draw(){
    const rect=region.getBoundingClientRect();
    const inside=x>=rect.left-12&&x<=rect.right+12&&y>=rect.top-24&&y<=rect.bottom+24;
    ghost.style.top=Math.round(Math.min(rect.bottom-initial.height,Math.max(rect.top,y-offset)))+'px';
    ghost.style.opacity=inside?'1':'.4';
    clearLine();slot=-1;
    if(!inside)return;
    // Require a deliberate rightward drag so straight reordering never changes hierarchy.
    if(canGroup&&x-e.clientX>=32){
     const target=parents.find(r=>{const box=r.getBoundingClientRect();return y>=box.top&&y<box.bottom;});
     if(target){
      moveTo=target.dataset.board;
      target.dataset.receive='true';
      ghost.style.opacity='.22';
     }
    }else if(others.length){
     slot=others.findIndex(r=>{
      const box=r.getBoundingClientRect();
      return y<box.top+box.height/2;
     });
     if(slot<0)slot=others.length;
     if(slot!==start)(others[slot]||endOf(others.at(-1))).dataset.drop=others[slot]?'before':'after';
    }
    const delta=y<rect.top+26?-7:y>rect.bottom-26?7:0;
    if(delta&&region.scrollHeight>region.clientHeight&&!frame){
     frame=requestAnimationFrame(()=>{
      frame=0;
      const top=region.scrollTop;
      region.scrollTop+=delta;
      if(top!==region.scrollTop)draw();
     });
    }
   }
   function move(event){
    if(event.pointerId!==id)return;
    x=event.clientX;y=event.clientY;
    if(!ghost){
     if(Math.hypot(x-e.clientX,y-e.clientY)<5)return;
     ghost=row.cloneNode(true);ghost.inert=true;
     ghost.classList.add('boardGhost');
     Object.assign(ghost.style,{width:initial.width+'px',left:initial.left+'px'});
     document.body.append(ghost);row.classList.add('moving');
     region.classList.add('sorting');
     if(canGroup)panel.classList.add('groupDrag');
    }
    draw();
   }
   function cancel(){finish(null);}
   function finish(event){
    if(event&&event.pointerId!==id)return;
    sorting=null;
    button.onpointermove=button.onpointerup=button.onpointercancel=button.onlostpointercapture=null;
    window.removeEventListener('blur',cancel);
    if(button.hasPointerCapture(id))button.releasePointerCapture(id);
    cancelAnimationFrame(frame);
    if(!ghost)return;
    const destination=moveTo;
    panel.classList.remove('groupDrag');
    ghost.remove();row.classList.remove('moving');region.classList.remove('sorting');clearLine();
    // A captured pointer also sends a click on release. Never switch boards on drop.
    const guard=event=>{event.stopImmediatePropagation();event.preventDefault();};
    button.addEventListener('click',guard,true);
    setTimeout(()=>button.removeEventListener('click',guard,true),100);
    if(event&&destination)void positionBoard(board,{pinned:board.pinned,moveTo:destination});
    else if(event&&slot>=0&&slot!==start)void positionBoard(board,{pinned:board.pinned,before:others[slot]?.dataset.board??null});
    else syncBoards();
   }
   sorting=cancel;
   button.setPointerCapture(id);
   button.onpointermove=move;button.onpointerup=finish;
   button.onpointercancel=button.onlostpointercapture=cancel;
   window.addEventListener('blur',cancel);
  };
 }
 function renderBoardList(region,boards){
  region.replaceChildren();
  if(!boards.length){
   region.textContent='还没有画布';
   return;
  }
  const items=boardGroups(boards)[boardTab]||[];
  if(!items.length){
   const empty=document.createElement('p');
   empty.className='boardGroupEmpty';
   empty.textContent=boardTab==='default'?'默认目录下暂无项目':'自定义目录下暂无项目';
   region.append(empty);
   return;
  }
  const counts=new Map();
  for(const b of items)if(b.parentId)counts.set(b.parentId,(counts.get(b.parentId)||0)+1);
  const activeParent=items.find(b=>b.id===state.board)?.parentId;
  for(const board of items){
   if(board.parentId&&folded.has(board.parentId))continue;
   const row=document.createElement('div');
   row.className='boardRow';
   const current=board.id===state.board;
   row.dataset.current=String(current);
   row.dataset.board=board.id;
   row.dataset.parent=board.parentId||'';
   const count=counts.get(board.id);
   if(count){
    const collapsed=folded.has(board.id);
    const fold=button('',()=>{
     if(sorting||busy)return;
     if(collapsed)folded.delete(board.id);else folded.add(board.id);
     remember();syncBoards();
     [...region.children].find(el=>el.dataset.board===board.id)?.querySelector('.boardFold')?.focus({preventScroll:true});
    });
    fold.className='boardFold';fold.innerHTML=icon('down');
    fold.setAttribute('aria-expanded',String(!collapsed));
    fold.title=(collapsed?'展开':'收起')+' '+count+' 张子画布';
    fold.setAttribute('aria-label',fold.title+' · '+board.title);
    if(collapsed&&activeParent===board.id)row.classList.add('containsActive');
    row.append(fold);
   }
   row.dataset.pinned=String(Boolean(board.pinned));
   const b=button('',async()=>{
    if(busy)return;
    busy=true;
    try{if(board.id!==state.board)await switchBoard(board.id);close(true);}
    catch(e){message(e);}finally{busy=false;}
   });
   const marker=button('',()=>chooseMarker(marker,board));
   marker.className='boardMark';paintMark(marker,board.marker);
   marker.title=(board.marker?boardMarks[board.marker.icon]+' · ':'')+'设置画布标记';
   marker.setAttribute('aria-label','设置画布标记 · '+board.title);
   marker.setAttribute('aria-haspopup','dialog');marker.setAttribute('aria-expanded','false');
   row.append(marker);
   b.className='listBtn';b.innerHTML='<span></span>';
   b.querySelector('span').textContent=board.title;
   if(count){
    const total=document.createElement('small');
    total.className='childCount';total.textContent=String(count);total.title=count+' 张子画布';
    b.append(total);
   }
   b.title=board.title+' · '+(board.folder||(boardTab==='default'?'默认目录':'自定义目录'))+' · 拖动排序，或按 Alt / ⌥ ↑ ↓';
   b.setAttribute('aria-keyshortcuts','Alt+ArrowUp Alt+ArrowDown');
   bindBoardDrag(b,row,board,region);
   const top=button('TOP',e=>{
    e.stopPropagation();
    if(!busy&&!sorting)void positionBoard(board,{pinned:!board.pinned});
   });
   top.className='boardPin';
   top.title=board.pinned?'取消置顶':board.parentId?'在组内置顶':'置顶画布';
   top.setAttribute('aria-label',top.title+' '+board.title);
   top.setAttribute('aria-pressed',String(Boolean(board.pinned)));
   if(current)b.setAttribute('aria-current','true');
   const rowActions=document.createElement('span');
   rowActions.className='boardRowActions';
   const renameBtn=button('',e=>{e.stopPropagation();if(!busy)open('rename',board);});
   renameBtn.className='boardRenameBtn';
   renameBtn.innerHTML=icon('edit')+'<span>重命名</span>';
   renameBtn.title='重命名画布';
   renameBtn.setAttribute('aria-label','重命名 '+board.title);
   const deleteBtn=button('',e=>{e.stopPropagation();if(!busy)open('delete',board);});
   deleteBtn.className='boardDeleteBtn';
   deleteBtn.innerHTML=icon('trash')+'<span>删除</span>';
   deleteBtn.title=board.category==='default'?'删除画布及本地目录':'删除画布（保留本地目录）';
   deleteBtn.setAttribute('aria-label','删除 '+board.title);
   const groupBtn=button('',()=>{
    if(busy||sorting)return;
    if(board.parentId)void positionBoard(board,{pinned:board.pinned,moveTo:null});
    else open('child',board);
   });
   groupBtn.className='boardGroupBtn';
   groupBtn.innerHTML=board.parentId?icon('unlink')+'<span>移出</span>':icon('plus')+'<span>子画布</span>';
   groupBtn.title=board.parentId?'移出为主画布，保留文件原位置':'新建子画布';
   groupBtn.setAttribute('aria-label',groupBtn.title+' · '+board.title);
   rowActions.append(groupBtn,renameBtn,deleteBtn);
   row.append(b,top,rowActions);
   if(current){
    const mark=document.createElement('span');
    mark.className='boardCheck';
    mark.setAttribute('aria-hidden','true');
    mark.innerHTML=icon('check');
    row.append(mark);
   }
   region.append(row);
  }
 }
 async function showBoards(ticket){
  header('我的画布');
  installResize();
  const content=$('.projectContent');
  const currentBoard=state.boards.find(b=>b.id===state.board);
  expand(currentBoard?.parentId);
  const initialGroups=boardGroups(state.boards);
  boardTab=currentBoard?.category==='default'?'default':(initialGroups.custom.length?'custom':(initialGroups.default.length?'default':'custom'));
  const tabBar=document.createElement('div');
  tabBar.className='boardTabs';
  tabBar.setAttribute('role','tablist');
  tabBar.setAttribute('aria-label','项目目录分类');
  const region=document.createElement('div');region.className='boardPickerList';
  region.addEventListener('scroll',()=>closeMarker());
  let userPickedTab=false;
  const refreshView=()=>{
   renderBoardTabs(tabBar,state.boards,()=>{userPickedTab=true;refreshView();});
   renderBoardList(region,state.boards);
  };
  content.append(tabBar,region);
  refreshView();
  const emptyCta=!state.boards.length?button('新建项目',()=>open('create')):null;
  if(emptyCta)content.append(emptyCta);
  const folder=document.createElement('section');folder.className='folderInfo';
  folder.innerHTML='<div class="folderHead"><h3>当前项目文件夹</h3><span class="boardMeta" hidden></span></div><p class="folderPath" aria-live="polite">正在读取…</p><div class="folderActions"></div>';
  folder.hidden=!state.boards.length;
  content.append(folder);
  const data=await info();if(ticket!==generation)return;
  if(!sorting&&!busy&&Array.isArray(data.boards)&&JSON.stringify(state.boards)!==JSON.stringify(data.boards)){
   state.boards=data.boards;
   const active=data.boards.find(b=>b.id===state.board);
   if(!userPickedTab&&active?.category)boardTab=active.category;
   const scroll=region.scrollTop;
   const focusId=document.activeElement?.closest('.boardRow')?.dataset.board;
   refreshView();
   region.scrollTop=scroll;
   if(focusId)[...region.children].find(r=>r.dataset.board===focusId)?.querySelector('.listBtn')?.focus({preventScroll:true});
   if(data.boards.length&&emptyCta)emptyCta.remove();
   folder.hidden=!data.boards.length;
  }
  if(!state.boards.length)return;
  const meta=folder.querySelector('.boardMeta');
  if(data.category){
   meta.hidden=false;
   meta.dataset.category=data.category;
   meta.textContent=data.category==='default'?'默认目录':'自定义目录';
  }
  folder.querySelector('.folderPath').textContent=data.folder||'当前画布尚未绑定项目文件夹';
  if(data.folder){
   const actions=folder.querySelector('.folderActions');
   if(data.finder||data.explorer){
    const reveal=button(data.explorer?'在资源管理器中打开':'在 Finder 中打开',async()=>{try{await request('/api/projects/open','POST',{board:state.board});}catch(e){message(e);}});
    reveal.disabled=!data.available;actions.append(reveal);
   }
   if(!data.available&&hasPicker()){
    const rebind=button('重新指定文件夹…',async()=>{
     if(busy)return;
     busy=true;
     try{
      const selected=await folderAction('chooseProject');
      if(!selected||ticket!==generation)return;
      const updated=await request('/api/projects/rebind','POST',{board:state.board,projectFolder:selected});
      if(Array.isArray(updated.boards))state.boards=updated.boards;
      busy=false;
      toast(updated.archiveWarning||'项目文件夹已更新');
      open('boards');
     }catch(e){message(e);}finally{busy=false;}
    });
    actions.append(rebind);
   }
   const add=button('在此项目新建画布',()=>open('attach',data.folder,data.category));
   add.disabled=!data.available;actions.append(add);
   if(!data.available)message('项目文件夹当前无法访问，请检查磁盘是否已连接，或点击「重新指定文件夹…」。');
  }
 }
 async function showChild(ticket,parent){
  header('新建子画布');
  const content=$('.projectContent');
  content.innerHTML='<form class="projectForm"><p class="childParent"></p><div class="boardTabs"></div><label>子画布名称<input name="title" maxlength="100" placeholder="例如，第二场 · 镜头测试" required></label><label hidden>选择已有画布<select name="source"></select></label><p class="projectHint"></p><div class="formFoot"></div></form>';
  const form=$('form'),name=form.elements.title,source=form.elements.source;
  const tabs=$('.boardTabs'),hint=$('.projectHint');
  $('.childParent').textContent='主画布 · '+parent.title;
  const groups=new Set(state.boards.map(b=>b.parentId));
  const byId=new Map(state.boards.map(b=>[b.id,b]));
  const candidates=state.boards.filter(b=>b.category===parent.category&&b.id!==parent.id&&b.parentId!==parent.id&&!groups.has(b.id));
  source.add(new Option('请选择画布',''));
  for(const board of candidates){
   const original=byId.get(board.parentId);
   source.add(new Option(original?original.title+' / '+board.title:board.title,board.id));
  }
  const create=button('新建空白画布',()=>selectMode(false));
  const move=button('移入已有画布',()=>selectMode(true));
  create.className=move.className='boardTab';
  tabs.append(create,move);
  tabs.hidden=!candidates.length;
  const submit=document.createElement('button');
  submit.type='submit';submit.className='primary';
  $('.formFoot').append(button('取消',()=>{if(!busy)open('boards');}),submit);
  function selectMode(moving){
   if(busy)return;
   create.setAttribute('aria-pressed',String(!moving));move.setAttribute('aria-pressed',String(moving));
   name.disabled=name.parentNode.hidden=moving;
   source.disabled=source.parentNode.hidden=!moving;
   source.required=moving;
   submit.textContent=moving?'移入主画布':'创建子画布';
   hint.textContent=moving?'仅调整列表分组，保留原来的文件位置。已有子画布的主画布不能移入。':
    '新画布内容独立，沿用主画布的项目目录。'+(parent.folder?'\n'+parent.folder:'');
   message('');(moving?source:name).focus();
  }
  selectMode(false);
  form.onsubmit=async event=>{
   event.preventDefault();if(busy)return;
   const moving=!source.disabled,title=name.value.trim();
   if(!moving&&!title){message('请填写子画布名称');name.focus();return;}
   busy=true;submit.disabled=true;
   try{
    if(moving){
     const from=candidates.find(b=>b.id===source.value);
     if(!from)throw Error('请选择一张画布');
     await saveLayout('/api/boards/'+encodeURIComponent(from.id)+'/position',{
      category:from.category,parentId:from.parentId,pinned:from.pinned,moveTo:parent.id
     });
     if(ticket!==generation)return;
     expand(parent.id);busy=false;open('boards');
     if(boardTab!==parent.category){boardTab=parent.category;syncBoards();}
     const row=[...$('.boardPickerList').children].find(el=>el.dataset.board===from.id);
     row?.querySelector('.listBtn')?.focus({preventScroll:true});
     row?.scrollIntoView({block:'nearest'});
     toast('已移入「'+parent.title+'」，文件位置不变');
     return;
    }
    const created=await request('/api/boards','POST',{title,parentId:parent.id});
    expand(parent.id);
    try{await switchBoard(created.id);}catch{close(true);toast('子画布已创建，可从「我的画布」重新打开。');return;}
    close(true);toast(created.archiveWarning||'已在「'+parent.title+'」下新建子画布');
   }catch(e){if(ticket===generation)message(e);}
   finally{busy=false;submit.disabled=false;}
  };
 }
 function safeFolderName(value){
  return String(value||'').normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g,' ').trim().replace(/\s+/g,' ').replace(/^[. ]+|[. ]+$/g,'').slice(0,60).replace(/[. ]+$/g,'')||'未命名';
 }
 async function showCreate(ticket,existing,existingCategory=''){
  header(existing?'在此项目新建画布':'新建项目');
  $('.projectContent').innerHTML='<form class="projectForm"><label><span class="nameLabel"></span><input name="title" maxlength="100" required></label><label>项目文件夹<input name="folder" spellcheck="false" placeholder="选择或输入文件夹的完整路径" required></label><div class="chooseRow"></div><p class="projectHint"></p><div class="formFoot"><button class="primary" type="submit"></button></div></form>';
  const form=$('form'),name=form.elements.title,path=form.elements.folder,submit=form.querySelector('[type=submit]');
  $('.nameLabel').textContent=existing?'画布名称':'项目名称';name.placeholder=existing?'为这张画布命名':'为新项目命名';name.focus();
  submit.textContent=existing?'创建画布':'创建项目';
  path.readOnly=Boolean(existing||native);path.value=existing||'';
  const hint=$('.projectHint');
  const customHint='画布和素材会归档到所选项目文件夹内。';
  const defaultHint='将在默认目录下按项目名称新建文件夹，归档画布与素材。';
  let defaultRoot=state.defaultRoot||'',usingDefault=false,customBtn,defaultBtn;
  function syncDefaultPath(){
   if(!usingDefault)return;
   const title=name.value.trim();
   path.value=defaultRoot&&title?projectPath(defaultRoot,safeFolderName(title)):defaultRoot;
   path.title=path.value;
   path.scrollLeft=path.scrollWidth;
  }
  function setMode(useDefault){
   usingDefault=useDefault;
   path.title=path.value;
   syncDefaultPath();
   customBtn?.setAttribute('aria-pressed',String(!usingDefault&&!!path.value));
   defaultBtn?.setAttribute('aria-pressed',String(usingDefault));
   hint.textContent=usingDefault?defaultHint:customHint;
   message('');
  }
  name.addEventListener('input',syncDefaultPath);
  hint.textContent=customHint;
  async function choose(){
   const selected=await folderAction('chooseProject');
   if(!selected||ticket!==generation)return false;
   path.value=selected;
   path.scrollLeft=path.scrollWidth;
   if(!name.value.trim())name.value=projectPathParts(selected).name;
   setMode(false);return true;
  }
  if(!existing){
   // The server supplies the default path even when no native picker is available.
   const loadRoot=async()=>{
    const paths=hasPicker()?await folderAction('settings'):await info();
    if(ticket!==generation)return;
    if(!paths?.defaultRoot)throw Error('无法读取默认目录，请选择文件夹或输入完整路径。');
    state.defaultRoot=defaultRoot=paths.defaultRoot;
    defaultBtn.title='使用默认目录：'+defaultRoot;
    syncDefaultPath();
   };
   customBtn=button(native?'自定义目录…':'选择文件夹…',async()=>{
    if(busy)return;
    busy=true;submit.disabled=true;
    try{
     await choose();
    }catch(e){
     if(ticket!==generation)return;
     path.readOnly=false;path.focus();path.select();
     message('无法打开选择器，请直接输入项目文件夹的完整路径。'+e.message);
    }finally{busy=false;submit.disabled=false;}
   });
   customBtn.dataset.customFolder='true';
   customBtn.title='自定义目录，选择本机或外置盘的文件夹';
   defaultBtn=button('默认目录',async()=>{
    if(busy)return;
    try{
     if(!defaultRoot)await loadRoot();
     if(ticket!==generation)return;
     setMode(true);
     if(!name.value.trim())name.focus();
    }catch(e){if(ticket===generation)message(e);}
   });
   defaultBtn.dataset.defaultFolder='true';
   $('.chooseRow').append(customBtn,defaultBtn);
   path.addEventListener('input',()=>setMode(false));
   setMode(!native);
   loadRoot().catch(e=>{if(ticket===generation&&usingDefault&&!defaultRoot)message(e);});
  }
  form.onsubmit=async event=>{
   event.preventDefault();if(busy||!name.value.trim())return;
   busy=true;submit.disabled=true;
   try{
    if(usingDefault&&!defaultRoot)throw Error('暂时无法读取默认目录，请重新选择目录。');
    syncDefaultPath();
    if(!existing&&native&&!path.value&&!(await choose()))return;
    if(!path.value.trim())throw Error('请选择项目文件夹或输入完整路径。');
    const payload={title:name.value.trim(),projectFolder:path.value};
    if(existing){if(existingCategory)payload.category=existingCategory;}
    else{payload.category=usingDefault?'default':'custom';if(usingDefault)payload.createFolder=true;}
    let created;
    try{created=await request('/api/boards','POST',payload);}
    catch(error){
     if(error.status===404)throw Error('当前服务缺少项目创建接口。请重新打开新版工作台，或运行新版目录里的启动脚本。');
     throw error;
    }
    try{await switchBoard(created.id);}catch{close(true);toast('项目已创建，可从「我的画布」重新打开。');return;}
    close(true);
    toast(created.archiveWarning||(existing?'画布已创建':'项目已创建'));
   }catch(e){message(e);}finally{busy=false;submit.disabled=false;}
  };
 }
 function showFinishes(wrap,ticket){
  const section=document.createElement('section');section.className='finishPicker';
  section.innerHTML='<div class="finishHead"><h3>节点外观</h3></div><div class="finishGrid" role="group" aria-label="统一外观"></div>';
  const grid=section.querySelector('.finishGrid');
  for(const [key,name,file] of [defaultFinish,...finishes]){
   const item=button('',async()=>{
    if(busy||state.nodeFinish===key)return;
    busy=true;applyFinish(key);
    try{await saveLayout('/api/settings/node-finish',{finish:key});}
    catch(e){if(ticket===generation)message(e);}
    finally{busy=false;applyFinish(state.nodeFinish);}
   });
   item.dataset.nodeFinish=key;
   if(key===defaultFinish[0]){
    item.className='finishAuto';
    item.innerHTML=icon('check')+name;
    item.title='文本节点和文本模型用纯雾玻璃，图像用青蓝竖纹，视频用蓝晕柔光，音频与音乐用层叠曲线，拼图和剪辑台用流光飘带';
    section.querySelector('.finishHead').append(item);
    continue;
   }
   item.className='finishChoice';
   item.setAttribute('aria-label',name);
   item.title='所有节点统一使用「'+name+'」';
   item.innerHTML='<span class="finishSample" aria-hidden="true">'+icon('check')+'</span><span></span>';
   item.lastElementChild.textContent=name;
   if(finishUsage[key])item.firstElementChild.dataset.usage=finishUsage[key];
   if(file)item.style.setProperty('--sample','url("/'+file+'")');
   grid.append(item);
  }
  wrap.querySelector('.menuKeys').before(section);
  applyFinish(state.nodeFinish);
 }
 async function showSettings(ticket){
  header('设置');
  const wrap=$('.projectContent');
  wrap.innerHTML='<section class="folderInfo"><h3>本机服务</h3><div class="settingRow"><div><strong>工作台版本</strong><p class="folderPath" data-release></p></div></div></section><div class="menuKeys welcomeBody"><h3>API 密钥</h3></div>';
  $('[data-release]').textContent=state.release?.version?'v'+state.release.version+' · 构建 '+state.release.build:'旧版服务';
  const restart=button('重启服务',async()=>{
   restart.disabled=true;restart.textContent='正在重启…';message('');
   try{await restartWorkspace();}
   catch(error){if(generation===ticket)message(error);}
   finally{restart.disabled=false;restart.textContent='重启服务';}
  });
  $('.settingRow').append(restart);
  showFinishes(wrap,ticket);
  $('.menuKeys').append(keys);refreshKeys();
  if(!hasPicker())return;
  const dirs=document.createElement('div');dirs.className='folderInfo';
  dirs.innerHTML='<h3>目录</h3><div class="settingRow"><strong>工作台安装目录</strong><button class="action" data-install>安装到其他目录…</button><p class="folderPath" data-current></p><p class="projectHint" data-copy-path hidden></p></div><div class="settingRow"><strong>默认项目目录</strong><button class="action" data-default>选择目录…</button><p class="folderPath" data-root></p></div>';
  if(!native&&!state.workspaceFolders)dirs.querySelector('[data-install]').closest('.settingRow').remove();
  wrap.append(dirs);
  function show(paths){
   if(!paths||generation!==ticket)return;
   $('[data-root]').textContent=paths.defaultRoot;
   if($('[data-current]'))$('[data-current]').textContent=paths.install||'';
   state.defaultRoot=paths.defaultRoot;
   const copy=$('[data-copy-path]');if(!copy)return;
   copy.hidden=!paths.installedCopy||paths.installedCopy===paths.install+'/重子工作台.app';
   if(!copy.hidden)copy.textContent='已安装副本，可从此处启动：'+paths.installedCopy;
  }
  for(const [selector,action] of [['[data-install]','install'],['[data-default]','setDefault']])
   if($(selector))$(selector).onclick=async()=>{try{show(await folderAction(action));}catch(e){message(e);}};
  show(await folderAction('settings'));
 }
 async function showRename(ticket,target){
  header('重命名画布');
  const boardObj=typeof target==='object'&&target?target:state.boards.find(b=>b.id===target);
  if(!boardObj){open('boards');return;}
  const isDefault=boardObj.category==='default';
  $('.projectContent').innerHTML='<form class="projectForm"><div class="folderHead"><h3>当前画布</h3><span class="boardMeta"></span></div><label>新名称<input name="title" maxlength="100" required></label><p class="projectHint"></p><div class="renameConfirmBox" hidden><strong>确认同步重命名本地文件夹？</strong><p>在重子工作台重命名「默认目录」下的画布，会同步修改本机对应的文件夹名称。</p><div class="renameConfirmPaths"></div></div><div class="formFoot"></div></form>';
  const form=$('form'),name=form.elements.title,hint=$('.projectHint'),confirmBox=$('.renameConfirmBox'),pathsBox=$('.renameConfirmPaths'),foot=$('.formFoot');
  const meta=$('.boardMeta');
  meta.dataset.category=isDefault?'default':'custom';
  meta.textContent=isDefault?'默认目录':'自定义目录';
  name.value=boardObj.title||'';
  name.focus();name.select();
  let defaultRoot=state.defaultRoot||'';
  let confirming=false;
  const cancelBtn=button('取消',()=>{if(!busy)open('boards');});
  const submitBtn=document.createElement('button');
  submitBtn.type='submit';submitBtn.className='primary';
  foot.append(cancelBtn,submitBtn);
  function computeFolderChange(nextTitle){
   if(!isDefault||!boardObj.folder)return null;
   const clean=safeFolderName(nextTitle);
   const {full:folder,parent}=projectPathParts(boardObj.folder);
   const base=defaultRoot&&parent===projectPathParts(defaultRoot).full?defaultRoot:folder;
   const nextPath=projectPath(base,clean);
   return nextPath===folder?null:{from:folder,to:nextPath};
  }
  function updateState(){
   const nextTitle=name.value.trim();
   confirmBox.hidden=!confirming;
   if(isDefault){
    const change=nextTitle?computeFolderChange(nextTitle):null;
    hint.textContent=change?'确认后将同步重命名本地对应文件夹，保持画布与本机目录一致。':'默认目录下的画布重命名时会同步更新本地文件夹名称。';
    submitBtn.textContent=confirming?'确认并同步重命名':'下一步';
    cancelBtn.textContent=confirming?'返回修改':'取消';
    if(confirming&&change){
     pathsBox.innerHTML='<div><span>原文件夹：</span><strong class="fromPath"></strong></div><div><span>新文件夹：</span><strong class="toPath"></strong></div>';
     pathsBox.querySelector('.fromPath').textContent=change.from;
     pathsBox.querySelector('.toPath').textContent=change.to;
    }else if(confirming){
     pathsBox.textContent='将同步更新画布名称及对应本地文件夹名称。';
    }
   }else{
    hint.textContent='仅修改工作台中的画布名称，不改动本地自定义文件夹名。';
    submitBtn.textContent='保存名称';
    cancelBtn.textContent='取消';
   }
  }
  cancelBtn.onclick=()=>{
   if(busy)return;
   if(confirming){confirming=false;message('');updateState();name.focus();return;}
   open('boards');
  };
  name.addEventListener('input',()=>{
   if(confirming){confirming=false;}
   message('');
   updateState();
  });
  updateState();
  if(isDefault&&hasPicker()&&!defaultRoot){
   folderAction('settings').then(paths=>{
    if(generation===ticket&&paths?.defaultRoot){defaultRoot=paths.defaultRoot;updateState();}
   }).catch(()=>{});
  }
  form.onsubmit=async event=>{
   event.preventDefault();if(busy)return;
   const nextTitle=name.value.trim();
   if(!nextTitle){message('请输入新的画布名称');name.focus();return;}
   if(nextTitle===boardObj.title){open('boards');return;}
   if(isDefault&&!confirming){
    confirming=true;message('');updateState();submitBtn.focus();
    return;
   }
   busy=true;submitBtn.disabled=true;cancelBtn.disabled=true;
   try{
    const result=await request('/api/boards/'+encodeURIComponent(boardObj.id),'PATCH',{title:nextTitle,renameFolder:isDefault});
    if(generation!==ticket)return;
    if(Array.isArray(result.boards))state.boards=result.boards;
    if(boardObj.id===state.board){
     const bName=document.querySelector('#boardName'), bTitle=document.querySelector('#boardTitle');
     if(bName)bName.textContent=result.title;
     if(bTitle)bTitle.textContent=result.title;
    }
    busy=false;
    toast(result.archiveWarning||(result.renamedFolder?'画布与本地文件夹已同步重命名':'画布已重命名'));
    open('boards');
   }catch(e){
    message(e);
    if(confirming){confirming=false;updateState();}
   }finally{busy=false;submitBtn.disabled=false;cancelBtn.disabled=false;}
  };
 }
 async function showDelete(ticket,target){
  header('删除画布');
  const boardObj=typeof target==='object'&&target?target:state.boards.find(b=>b.id===target);
  if(!boardObj){open('boards');return;}
  const isDefault=boardObj.category==='default';
  $('.projectContent').innerHTML='<div class="projectForm"><div class="folderHead"><h3 class="deleteBoardTitle"></h3><span class="boardMeta"></span></div><div class="deleteConfirmBox"><strong class="deleteHeading"></strong><p class="deleteLead"></p><div class="renameConfirmPaths deletePaths">正在检查本地目录…</div></div><div class="formFoot"></div></div>';
  $('.deleteBoardTitle').textContent=boardObj.title;
  const meta=$('.boardMeta'), heading=$('.deleteHeading'), lead=$('.deleteLead'), pathsBox=$('.deletePaths'), foot=$('.formFoot');
  meta.dataset.category=isDefault?'default':'custom';
  meta.textContent=isDefault?'默认目录':'自定义目录';
  const cancelBtn=button('取消',()=>{if(!busy)open('boards');});
  const confirmBtn=document.createElement('button');
  confirmBtn.type='button';confirmBtn.className='dangerBtn';
  confirmBtn.textContent=isDefault?'确认删除画布与本地目录':'确认仅删除画布';
  confirmBtn.disabled=true;
  foot.append(cancelBtn,confirmBtn);
  const plan=await request('/api/boards/'+encodeURIComponent(boardObj.id)+'/delete-plan');
  if(generation!==ticket)return;
  const preserve=Boolean(plan.preserveLocal||plan.category!=='default');
  meta.dataset.category=preserve?'custom':'default';
  meta.textContent=preserve?'自定义目录':'默认目录';
  if(preserve){
   heading.textContent='确认仅删除工作台中的画布？';
   lead.textContent='自定义目录不允许同步删除本地文件。本次仅删除工作台中的画布记录，本地文件夹及所有素材会完整保留。';
   pathsBox.replaceChildren();
   const label=document.createElement('span');label.textContent='以下本地目录将完整保留（不会删除）：';
   const item=document.createElement('strong');item.textContent=plan.folder||'自定义项目目录';
   pathsBox.append(label,item);
   confirmBtn.textContent='确认仅删除画布';
  }else if(plan.paths?.length){
   heading.textContent='确认删除画布并同步删除本地目录？';
   lead.textContent='删除默认目录下的画布会同步删除该画布对应的本地所有目录与素材文件，此操作不可恢复，请确认。';
   pathsBox.replaceChildren();
   const label=document.createElement('span');label.textContent='将同步删除以下本地目录：';
   pathsBox.append(label);
   for(const p of plan.paths){
    const item=document.createElement('strong');item.textContent=p;
    pathsBox.append(item);
   }
   confirmBtn.textContent='确认删除画布与本地目录';
  }else{
   heading.textContent='确认删除此画布？';
   lead.textContent='删除后工作台中的画布记录将被永久移除，此操作不可恢复。';
   pathsBox.textContent=plan.folder?'本地归档目录已不存在（'+plan.folder+'），本次将仅删除工作台中的画布记录。':'该画布暂无本地归档目录，本次将仅删除工作台中的画布记录。';
   confirmBtn.textContent='确认删除画布';
  }
  const count=state.boards.filter(b=>b.parentId===boardObj.id).length;
  if(count)lead.textContent+=' 下属 '+count+' 张子画布将保留，并回到第一层。';
  confirmBtn.disabled=false;
  cancelBtn.focus();
  confirmBtn.onclick=async()=>{
   if(busy)return;
   busy=true;confirmBtn.disabled=true;cancelBtn.disabled=true;
   try{
    const wasCurrent=boardObj.id===state.board;
    const result=await request('/api/boards/'+encodeURIComponent(boardObj.id),'DELETE');
    if(generation!==ticket)return;
    if(Array.isArray(result.boards))state.boards=result.boards;
    busy=false;
    const msg=result.removedPaths?.length?'已删除画布并同步删除本地目录':(result.preserveLocal?'已删除画布（本地自定义目录已保留）':'已删除画布');
    if(wasCurrent){
     const nextId=result.nextBoard||'';
     close(true);
     try{await switchBoard(nextId);}catch{location.href=nextId?'?board='+encodeURIComponent(nextId):'/';return;}
     toast(msg);
     if(!nextId)open('create');
    }else{
     toast(msg);
     open('boards');
    }
   }catch(e){
    message(e);
   }finally{busy=false;confirmBtn.disabled=false;cancelBtn.disabled=false;}
  };
 }
 function open(next,existing='',existingCategory=''){
  if(busy||document.querySelector('dialog[open]'))return;
  close();mode=next;const ticket=++generation;
  panel.classList.toggle('boardManager',next==='boards');
  if(next==='boards'){
   if(Number.isFinite(prefs.width))panel.style.setProperty('--picker-w',prefs.width+'px');
   if(Number.isFinite(prefs.height))panel.style.setProperty('--picker-h',prefs.height+'px');
  }
  (triggers[next]||triggers.boards).setAttribute('aria-expanded','true');
  panel.hidden=false;panel.innerHTML='<div class="projectHead"><h2 class="menuTitle"></h2><button class="menuClose iconBtn" aria-label="关闭"></button></div><div class="projectContent"></div><div class="projectFeedback" role="status"></div>';
  position();(next==='boards'?showBoards(ticket):next==='child'?showChild(ticket,existing):next==='settings'?showSettings(ticket):next==='rename'?showRename(ticket,existing):next==='delete'?showDelete(ticket,existing):showCreate(ticket,existing,existingCategory)).catch(e=>{if(ticket===generation)message(e);});
  panel.setAttribute('aria-label',$('.menuTitle').textContent);
  if(next==='boards'){
   const active=$('.boardPickerList .listBtn[aria-current]');
   (active||$('.boardPickerList .listBtn')||$('.menuClose')).focus({preventScroll:true});
   active?.scrollIntoView({block:'nearest'});
  }
 }
 function syncBoards(){
  if(mode!=='boards'||busy||sorting)return;
  const tabBar=$('.boardTabs'), region=$('.boardPickerList');
  if(!region)return;
  closeMarker();
  const scrollTop=region.scrollTop;
  const refresh=()=>{
   if(tabBar)renderBoardTabs(tabBar,state.boards,refresh);
   renderBoardList(region,state.boards);
  };
  refresh();
  region.scrollTop=scrollTop;
 }
 for(const [key,btn] of Object.entries(triggers))btn.onclick=()=>{if(!busy){if(mode===key)close(true);else open(key);}};
 const exportBtn=document.querySelector('#exportBoard');
 const importBtn=document.querySelector('#importBoard');
 const packageInput=document.querySelector('#boardPackageFile');
 if(exportBtn){
  exportBtn.onclick=()=>{
   if(busy)return;
   if(!state.board){toast('请先打开要导出的画布');return;}
   close();
   const current=state.boards.find(b=>b.id===state.board);
   const filename=safeFolderName(current?.title||'画布')+'.ztv';
   const link=document.createElement('a');
   link.href='/api/boards/'+encodeURIComponent(state.board)+'/export';
   link.download=filename;
   document.body.append(link);
   link.click();
   link.remove();
   toast('正在导出画布包「'+filename+'」…');
  };
 }
 if(importBtn&&packageInput){
  importBtn.onclick=()=>{
   if(busy)return;
   close();
   packageInput.value='';
   packageInput.click();
  };
  packageInput.onchange=async()=>{
   const file=packageInput.files?.[0];
   packageInput.value='';
   if(!file||busy)return;
   busy=true;importBtn.disabled=true;if(exportBtn)exportBtn.disabled=true;
   toast('正在导入画布包「'+file.name+'」…');
   try{
    const res=await fetch('/api/boards/import',{method:'POST',headers:{'X-Canvas-Client':'1'},body:file});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||'导入画布失败');
    if(Array.isArray(data.boards))state.boards=data.boards;
    busy=false;
    try{await switchBoard(data.id);}catch{toast('画布已导入，可从「我的画布」打开。');return;}
    const summary=`已导入画布「${data.title}」（${data.nodeCount||0} 个节点，${data.mediaCount||0} 份素材）`;
    toast(data.archiveWarning||summary);
   }catch(e){
    toast(e.message||'导入画布失败');
   }finally{
    busy=false;importBtn.disabled=false;if(exportBtn)exportBtn.disabled=false;
   }
  };
 }
 window.addEventListener('resize',position);
 document.addEventListener('pointerdown',e=>{
  if(picker&&!picker.box.contains(e.target)&&!picker.anchor.contains(e.target))closeMarker();
  if(mode&&!busy&&!panel.contains(e.target)&&!Object.values(triggers).some(b=>b.contains(e.target)))close();
 },true);
 document.addEventListener('keydown',e=>{
  if(!mode||busy)return;
  if(picker){
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeMarker(true);}
   if(e.key==='Tab'){
    const buttons=[...picker.box.querySelectorAll('button')];
    if(e.shiftKey&&e.target===buttons[0]){e.preventDefault();buttons.at(-1).focus();}
    else if(!e.shiftKey&&e.target===buttons.at(-1)){e.preventDefault();buttons[0].focus();}
   }
   return;
  }
  if(sorting){
   if(e.key==='Escape'){e.preventDefault();e.stopPropagation();sorting();}
   return;
  }
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true);return;}
  if(mode==='boards'&&!e.target.closest('.boardResize')&&['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
   const list=[...panel.querySelectorAll('.boardPickerList .listBtn')];if(!list.length)return;
   const i=list.indexOf(document.activeElement),end=list.length-1;
   if(e.altKey&&i>=0&&['ArrowUp','ArrowDown'].includes(e.key)){
    e.preventDefault();e.stopPropagation();
    const id=list[i].closest('.boardRow').dataset.board;
    const board=state.boards.find(b=>b.id===id);
    if(!board)return;
    const peers=boardGroups(state.boards)[boardTab].filter(b=>b.parentId===board.parentId&&b.pinned===board.pinned);
    const from=peers.indexOf(board),to=from+(e.key==='ArrowUp'?-1:1);
    if(to>=0&&to<peers.length){
     peers.splice(from,1);
     void positionBoard(board,{pinned:board.pinned,before:peers[to]?.id??null});
    }
    return;
   }
   const next=e.key==='Home'?0:e.key==='End'?end:e.key==='ArrowDown'?Math.min(i+1,end):Math.max(i-1,0);
   e.preventDefault();e.stopPropagation();list[next].focus();
  }
 },true);
 document.querySelector('#showWelcome').addEventListener('click',()=>close(),true);
 return {open,syncBoards,refreshMarker};
}
