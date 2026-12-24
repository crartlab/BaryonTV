const editorSelector='input,textarea,select,[contenteditable]:not([contenteditable="false"]),audio[controls],video[controls]';
const fileExtensions={
 'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/avif':'avif','image/gif':'gif',
 'video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm','audio/mpeg':'mp3','audio/mp4':'m4a',
 'audio/x-m4a':'m4a','audio/wav':'wav','audio/x-wav':'wav','audio/ogg':'ogg'
};
const mediaName=/\.(png|jpe?g|webp|avif|gif|mp4|m4v|mov|webm|mp3|wav|m4a|ogg)$/i;

function clipboardFiles(data){
 const files=Array.from(data?.files||[]);
 if(!files.length)for(const entry of data?.items||[]){
  if(entry.kind==='file'){const file=entry.getAsFile();if(file)files.push(file);}
 }
 return files.map(file=>{
  const ext=fileExtensions[file.type.toLowerCase()];
  if(!ext||mediaName.test(file.name))return file;
  return new File([file],(file.name||'剪贴板素材')+'.'+ext,{type:file.type});
 });
}

export function installCanvasActions({stage,state,at,request,mutate,choose,copyNodes,selectCopies,openNote,generate,createDesk,upload,pickFiles,openAudio,closeDrawer,toast}){
 const menu=document.querySelector('#createMenu'),trigger=document.querySelector('#addNode');
 const drawer=document.querySelector('#drawer'),dialog=document.querySelector('#dialog');
 const mac=/Mac/.test(navigator.platform);
 let anchor=null,lastPointer=null,gesture=null,clipboardQueue=Promise.resolve(),repeatSpot=null;
 if(!mac)menu.querySelector('[data-create="paste"] small').textContent='Ctrl+V';

 function activeCanvas(target){
  return Boolean(state.board)&&!document.querySelector('dialog[open],#projectMenu:not([hidden])')&&drawer.hidden&&
   !target?.closest?.(editorSelector+',#nodeComposer,.deskPanel')&&!document.activeElement?.matches(editorSelector);
 }
 function point(client){
  const r=stage.getBoundingClientRect();
  if(client&&client.x>=r.left&&client.x<r.right&&client.y>=r.top&&client.y<r.bottom)
   return {x:client.x-r.left,y:client.y-r.top};
  return {x:r.width/2,y:r.height/2};
 }
 function context(p){return {board:state.board,pos:at(p.x,p.y)};}
 const root=menu.querySelector('.createRoot');
 const categories=new Map([...root.querySelectorAll('[aria-controls]')].map(button=>[
  button,document.getElementById(button.getAttribute('aria-controls'))
 ]));
 const enabled=panel=>[...panel.querySelectorAll('button:not([hidden]):not(:disabled)')];
 const back=document.createElement('button');
 back.type='button';back.className='menuBack';back.setAttribute('role','menuitem');
 let current=null,hoverTimer;
 function fold(restore=false){
  clearTimeout(hoverTimer);
  if(!current)return;
  const button=current;
  categories.get(button).hidden=true;
  button.setAttribute('aria-expanded','false');
  current=null;
  if(restore)button.focus({preventScroll:true});
 }
 function expand(button,focus=false){
  clearTimeout(hoverTimer);
  const panel=categories.get(button);
  if(!panel||button.hidden||menu.hidden)return;
  if(current!==button){
   fold();
   current=button;button.setAttribute('aria-expanded','true');
   back.hidden=!menu.classList.contains('stacked');
   if(!back.hidden){
    back.replaceChildren(button.lastElementChild.firstElementChild.cloneNode(true),panel.getAttribute('aria-label'));
    panel.prepend(back);
   }
   panel.hidden=false;panel.scrollTop=0;
   const top=back.hidden?button.offsetTop-root.scrollTop-6:0;
   panel.style.top=Math.max(8-menu.offsetTop,Math.min(top,stage.clientHeight-menu.offsetTop-panel.offsetHeight-8))+'px';
  }
  if(focus)(panel.querySelector('[data-create]:not([hidden]):not(:disabled)')||button).focus({preventScroll:true});
 }
 function close(focus=false){
  if(menu.hidden)return;
  fold();menu.hidden=true;anchor=null;trigger.setAttribute('aria-expanded','false');
  if(focus)stage.focus({preventScroll:true});
 }
 function open(p,source=null,routes=null,keyboard=false){
  if(!state.board||document.querySelector('dialog[open]'))return;
  if(!drawer.hidden)closeDrawer();
  fold();menu.classList.toggle('keyboard',keyboard);
  anchor={...context(p),source};menu.hidden=false;trigger.setAttribute('aria-expanded','true');
  menu.querySelector('.menuHeading span').textContent=source?'连接到新节点':'添加节点';
  menu.querySelector('.menuHeading kbd').hidden=Boolean(source);
  for(const button of menu.querySelectorAll('[data-create]'))button.hidden=Boolean(routes&&!routes.includes(button.dataset.create));
  menu.querySelector('[data-create="speech"]').disabled=!state.localSpeech;
  for(const [button,panel] of categories)button.hidden=!panel.querySelector('[data-create]:not([hidden])');
  for(const group of root.querySelectorAll('.quickTools,.addAssets'))group.hidden=!group.querySelector('[data-create]:not([hidden])');
  const left=Math.max(8,Math.min(p.x+3,stage.clientWidth-menu.offsetWidth-8));
  const right=stage.clientWidth-left-menu.offsetWidth;
  const sideSpace=parseFloat(getComputedStyle(menu).getPropertyValue('--flyout-width'))+4+8;
  menu.classList.toggle('openLeft',right<sideSpace&&left>=sideSpace);
  menu.classList.toggle('stacked',Math.max(left,right)<sideSpace);
  menu.style.setProperty('--menu-height',Math.max(0,stage.clientHeight-16)+'px');
  menu.style.left=left+'px';
  menu.style.top=Math.max(8,Math.min(p.y+3,stage.clientHeight-menu.offsetHeight-8))+'px';
  root.scrollTop=0;
  enabled(root)[0]?.focus({preventScroll:true});
 }
 // Give a diagonal pointer path into the flyout time to cross a neighboring item.
 root.addEventListener('pointerover',e=>{
  if(e.pointerType==='touch'||menu.classList.contains('stacked'))return;
  const button=e.target.closest('button');
  if(!button||button.contains(e.relatedTarget))return;
  clearTimeout(hoverTimer);
  if(button===current)return;
  const change=()=>{
   button.focus({preventScroll:true});
   if(categories.has(button))expand(button);
   else fold();
  };
  if(current)hoverTimer=setTimeout(change,160);
  else change();
 });
 root.addEventListener('pointerleave',()=>clearTimeout(hoverTimer));
 root.addEventListener('scroll',()=>fold());
 function pasteContext(ctx){
  const {x,y}=ctx.pos;
  if(repeatSpot?.board===ctx.board&&Math.abs(repeatSpot.x-x)<8&&Math.abs(repeatSpot.y-y)<8)repeatSpot.count++;
  else repeatSpot={board:ctx.board,x,y,count:0};
  const offset=repeatSpot.count*30;
  const result={...ctx,pos:{x:x+offset,y:y+offset}};
  if(lastCopy?.board===ctx.board&&Math.hypot(x-lastCopy.pointer.x,y-lastCopy.pointer.y)<10){
   // Without pointer movement, cascade from the original selection instead of covering it.
   result.copyPos={x:lastCopy.x+32+offset,y:lastCopy.y+32+offset};
   result.copyToken=lastCopy.token;
  }
  return result;
 }
 function enqueue(fn){clipboardQueue=clipboardQueue.then(fn).catch(e=>toast(e.message));}
 let lastCopy;
 function copySelection(target){
  if(!activeCanvas(target)||!menu.hidden||!window.getSelection()?.isCollapsed)return null;
  const snapshot=copyNodes();
  if(!snapshot)return null;
  const token=crypto.randomUUID(),board=state.board;
  const pointer=context(point(lastPointer)).pos;
  repeatSpot=null;
  lastCopy={token,board,pointer,x:snapshot.x,y:snapshot.y};
  enqueue(async()=>{
   const nodes=await snapshot.entries();
   const result=await request('/api/boards/'+board+'/selection/copy','POST',{token,nodes});
   if(state.board===board)toast('已复制 '+result.count+' 个节点');
  });
  return 'baryontv://nodes/'+token;
 }
 // WebKit can disable the native Copy command when no DOM text is selected.
 window.baryonCopySelection=()=>copySelection(document.activeElement);
 window.addEventListener('copy',e=>{
  if(e.defaultPrevented||!e.clipboardData)return;
  const handle=copySelection(e.target);
  if(!handle)return;
  e.preventDefault();e.clipboardData.setData('text/plain',handle);
 });
 async function pasteText(text,ctx){
  if(!text?.trim())return toast('剪贴板里没有可导入的素材或文字');
  const {board,pos}=ctx;
  const copied=/^baryontv:\/\/nodes\/([a-f0-9-]{36})$/.exec(text.trim());
  if(copied){
   const token=copied[1];
   const destination=ctx.copyToken===token?ctx.copyPos:pos;
   const result=await mutate(()=>request('/api/boards/'+board+'/selection/paste','POST',{token,...destination}));
   if(state.board===board){
    stage.focus({preventScroll:true});selectCopies(result.ids);
    toast('已粘贴 '+result.ids.length+' 个节点');
   }
   return;
  }
  let last,count=0;
  await mutate(async()=>{
   for(let start=0;start<text.length;){
    let end=Math.min(start+20000,text.length);
    if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]))end--;
    const chunk=text.slice(start,end),title=chunk.trim().split(/\r?\n/,1)[0].slice(0,38)||'剪贴板文本';
    last=await request('/api/note','POST',{board,title,text:chunk,x:pos.x+count%3*395,y:pos.y+Math.floor(count/3)*310});
    start=end;count++;
   }
  });
  if(state.board===board){choose(last.id);toast(count===1?'已粘贴文本':'已粘贴 '+count+' 个文本节点');}
 }
 async function nativePaste(ctx,fallback=''){
  if(!mac)return fallback?pasteText(fallback,ctx):toast('请在画布上按 Ctrl+V 粘贴');
  let result;
  try{result=await mutate(()=>request('/api/clipboard','POST',{board:ctx.board,...ctx.pos}));}
  catch(e){if(fallback)return pasteText(fallback,ctx);throw Error('系统剪贴板读取失败，可将文件直接拖入画布');}
  if(result.count||result.issues.length){
   if(state.board===ctx.board){
    if(result.last)choose(result.last);
    toast([result.count?'已粘贴 '+result.count+' 个素材':'',...result.issues].filter(Boolean).join(' · '));
   }
   return;
  }
  return pasteText(fallback||result.text,ctx);
 }
 function handlePaste(e){
  if(!activeCanvas(e.target)||e.defaultPrevented)return;
  const intent=gesture;
  if(intent){clearTimeout(intent.timer);gesture=null;}
  e.preventDefault();
  if(intent?.handled)return;
  const ctx=intent?.ctx??pasteContext(anchor??context(point(lastPointer)));
  close(true);
  const data=e.clipboardData,files=clipboardFiles(data);
  if(files.length){
   if(mac&&e.isTrusted&&files.every(f=>!f.size||f.type==='image/tiff'))return enqueue(()=>nativePaste(ctx));
   return enqueue(()=>upload(files,ctx.pos,ctx.board));
  }
  let text=data?.getData('text/plain')||data?.getData('text/uri-list')||'';
  if(!text&&data?.types.includes('text/html')){
   const template=document.createElement('template');template.innerHTML=data.getData('text/html');
   text=template.content.textContent||'';
  }
  const fileHint=text.length<4096&&text.trim().split(/\r?\n/).every(s=>s.startsWith('file://')||mediaName.test(s));
  if(mac&&e.isTrusted&&(!text||fileHint))enqueue(()=>nativePaste(ctx,text));
  else enqueue(()=>pasteText(text,ctx));
 }
 stage.addEventListener('pointermove',e=>{if(e.pointerType!=='touch')lastPointer={x:e.clientX,y:e.clientY};});
 stage.addEventListener('pointerleave',()=>{lastPointer=null;});
 stage.addEventListener('dblclick',e=>{
  if(e.button!==0||e.target.closest('.card,#createMenu,#nodeComposer,.dock,canvas,button,input,textarea'))return;
  e.preventDefault();open(point({x:e.clientX,y:e.clientY}));
 });
 trigger.onclick=e=>menu.hidden?open(point(null),null,null,!e.detail):close(true);
 menu.addEventListener('pointermove',()=>menu.classList.remove('keyboard'));
 menu.onclick=async e=>{
  const button=e.target.closest('button');
  if(button===back)return fold(true);
  if(categories.has(button))return expand(button,true);
  const action=button?.dataset.create,ctx=anchor;
  if(!action||!ctx)return;
  close(true);
  try{
   if(action==='desk')return await createDesk(ctx.source?[ctx.source]:[],ctx.pos);
   if(action==='upload')return pickFiles(ctx.pos);
   if(action==='openAudio')return openAudio(ctx.pos);
   if(action==='paste')return enqueue(()=>nativePaste(pasteContext(ctx)));
   if(action==='note'){
    const n=await mutate(()=>request('/api/note','POST',{board:ctx.board,...ctx.pos,title:'文本节点',text:''}));
    if(state.board===ctx.board)openNote(n);
   }else await generate(ctx.source||'',action,ctx.pos);
  }catch(err){toast(err.message);}
 };
 menu.addEventListener('keydown',e=>{
  menu.classList.add('keyboard');
  const inSubmenu=current&&categories.get(current).contains(e.target);
  if(e.key==='Escape'||e.key==='ArrowLeft'){
   e.preventDefault();
   if(current)fold(true);
   else if(e.key==='Escape')close(true);
   return;
  }
  if(e.key==='ArrowRight'&&categories.has(e.target)){e.preventDefault();expand(e.target,true);return;}
  if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
  e.preventDefault();
  if(!inSubmenu)fold();
  const buttons=enabled(inSubmenu?categories.get(current):root),i=buttons.indexOf(document.activeElement);
  const next=e.key==='Home'?0:e.key==='End'?buttons.length-1:(i+(e.key==='ArrowUp'?-1:1)+buttons.length)%buttons.length;
  buttons[next]?.focus();
 });
 document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target)&&!trigger.contains(e.target))close();},true);
 document.addEventListener('focusin',e=>{if(!menu.contains(e.target)&&e.target!==trigger)close();});
 stage.addEventListener('wheel',e=>{if(!menu.contains(e.target))close();},{passive:true});
 window.addEventListener('resize',()=>close());
 window.addEventListener('paste',handlePaste);
 window.addEventListener('keydown',e=>{
  if(!activeCanvas(e.target)||e.isComposing||e.defaultPrevented)return;
  if((e.metaKey||e.ctrlKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='v'){
   if(!mac||!e.isTrusted||e.repeat)return;
   if(gesture)clearTimeout(gesture.timer);
   const intent={ctx:pasteContext(anchor??context(point(lastPointer))),handled:false};
   gesture=intent;
   // Some embedded webviews send the key without exposing a DOM paste event.
   intent.timer=setTimeout(()=>{
    if(gesture!==intent||!document.hasFocus()||!activeCanvas(document.activeElement)||state.board!==intent.ctx.board)return;
    intent.handled=true;close(true);enqueue(()=>nativePaste(intent.ctx));
    intent.timer=setTimeout(()=>{if(gesture===intent)gesture=null;},1000);
   },500);
  }else if(!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==='n'&&!e.repeat){
   e.preventDefault();open(point(lastPointer),null,null,true);
  }
 });
 window.addEventListener('blur',()=>{if(gesture)clearTimeout(gesture.timer);gesture=null;close();});
 return {close,fromWire:(e,source,routes)=>open(point({x:e.clientX,y:e.clientY}),source,routes)};
}
