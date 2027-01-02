import {installVibe} from './vibe.js';
import {stitchLabel} from './stitch-layout.js';
import {mediaBounds} from './output-layout.js';
import {mjName,mjLines} from './mj-lines.js';
import {boardPresence} from './board-presence.js';
import {mjTaskCaption} from './eva-editor.js';
import {installWorkspaceControls} from './workspace-controls.js';
import {workspaceSurface,wirePicker} from './workspace-surface.js';
import {videoPromptBody} from './video-prompt.js';
import {applyNoteSize,installNoteResize} from './note-size.js';
import {installLight} from './light.js';
import {applyFinish,assignFinish} from './node-finish.js';
import {installProjectMenu} from './project-menu.js';
import {installWelcome} from './welcome.js';
import {installCanvasActions} from './canvas-actions.js';
import {openImageViewer} from './image-viewer.js';
import {openAudioModal} from './open-audio.js';
import {mountDesk} from './edit-desk.js';
import {roughcutEditor} from './roughcut.js';
import {icon} from './icons.js';
import {generatorEditor,noteEditor,inputRoles,availableRoles} from './generator.js';
const $=s=>document.querySelector(s);
const stage=$('#stage'),world=$('#world'),dialog=$('#dialog'),drawer=$('#drawer');
const gridLayer=$('#canvasGrid'),mapCanvas=$('#map'),zoomLabel=$('#zoom'),zoomRange=$('#zoomRange');
installWorkspaceControls(quickGenerate);
const desktop=workspaceSurface();
const minimumZoom=.002;
const light=installLight(stage);
const noteResize=installNoteResize({world,getNode:item,select:choose,zoom:()=>cam.z,report:toast,
 save:(node,size)=>mutate(()=>request('/api/nodes/'+node.id,'PATCH',{version:node.version,...size}))
});
const mapBitmap=document.createElement('canvas');
mapBitmap.width=mapCanvas.width;mapBitmap.height=mapCanvas.height;
let boardBounds,mapProjection,cameraFrame=0,saveTimer=0,motionTimer=0;
const composer=$('#nodeComposer'), editors=new Map(), cards=new Map();
let outputs=new Map(),hoverTimer=0;
let selection=new Set();
const edgeIndex=new Map(),edgesByKey=new Map(),svgNS='http://www.w3.org/2000/svg',edgeLayer=world.querySelector('.rel');
let wirePath;
let hovered='',composerId='',editingNote='';
const labels={image:'图片',video:'视频',audio:'音频',note:'便签',generator:'生成节点',desk:'剪辑台'};
const safe=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fileURL=n=>'/media/'+encodeURIComponent(n.file);
// Version the URL: older builds sometimes cached a full PNG as an immutable thumb.
const preview=(n,small=false)=>'/thumb/'+encodeURIComponent(n.file)+(small?'?size=224':'?size=720');
const smallPreview=n=>preview(n,true);
const compactImage=()=>cam.z<.38;
const format=n=>n.file?.split('.').at(-1).toUpperCase()||'';
const size=({size:bytes})=>{
 if(!bytes)return '';
 if(bytes<1024)return bytes+' B';
 return bytes<1048576?(bytes/1024).toFixed(1)+' KB':(bytes/1048576).toFixed(1)+' MB';
};
const escapeId=id=>CSS.escape(id);
const state={board:new URLSearchParams(location.search).get('board')||localStorage.getItem('ztv-board')||'',nodes:[],boards:[]};
let nodeIndex=new Map(), stateTag='', restartingService=false;
let cam={x:20,y:115,z:1},selected='',tool='select',drag,wire=null,space=false,mutation=0,readNo=0,ready=false,mapView,toastTimer,libOpen=false;
for(const el of document.querySelectorAll('[data-icon]'))el.innerHTML=icon(el.dataset.icon);
function toast(message){const el=$('#toast');el.textContent=message;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.hidden=true,3700);}
const presence = boardPresence($('#status'));
const status = presence.status;
const canvasSession=crypto.randomUUID();
async function request(url,method='GET',body,raw=false){
 const options={method,headers:{'X-Canvas-Client':'1'}};
 if(method!=='GET')options.headers['X-Canvas-History']=canvasSession;
 if(body!==undefined){options.body=raw?body:JSON.stringify(body);if(!raw)options.headers['Content-Type']='application/json';}
 const res=await fetch(url,options);
 const data=await res.json();if(!res.ok)throw Object.assign(Error(data.error||'请求失败'),{status:res.status});return data;
}
const releaseBadge=document.createElement('span');
releaseBadge.id='workspaceRelease';releaseBadge.hidden=true;
$('#showWelcome').after(releaseBadge);
async function update(force=false){
 if((mutation||drag||wire||noteResize.active()||restartingService)&&!force)return;
 const ticket=++readNo, id=state.board;
 try {
  const query=new URLSearchParams();if(id)query.set('board',id);
  const response=await fetch('/api/state?'+query,{cache:'no-store',headers:ready&&!force&&stateTag?{'If-None-Match':stateTag}:{}});
  if(response.status===404&&id&&!ready&&ticket===readNo&&id===state.board){
   localStorage.removeItem('ztv-board');state.board='';
   const url=new URL(location.href);url.searchParams.delete('board');history.replaceState(null,'',url);
   return update(force);
  }
  if(response.status===304){if(ticket===readNo&&id===state.board)status('已同步');return;}
  if(!response.ok)throw Error('读取画布失败');
  const data=await response.json();
  if(ticket!==readNo||id!==state.board||(!force&&(mutation||drag||wire||noteResize.active())))return;
  const changed=!ready||id!==data.board||JSON.stringify(state.mjStyle)!==JSON.stringify(data.mjStyle)||data.nodes.length!==state.nodes.length||data.nodes.some((n,i)=>{
   const old=state.nodes[i];
   return n.id!==old.id||(n.version==null?JSON.stringify(n)!==JSON.stringify(old):n.version!==old.version);
  });
  const boardsChanged=data.boards.length!==state.boards.length||data.boards.some((b,i)=>{
   const old=state.boards[i];
   return !old||b.id!==old.id||b.title!==old.title||b.category!==old.category||b.pinned!==old.pinned||b.parentId!==old.parentId||b.marker?.icon!==old.marker?.icon||b.marker?.color!==old.marker?.color||b.folder!==old.folder;
  });
  stateTag=response.headers.get('ETag')||'';
  Object.assign(state,data);applyFinish(data.nodeFinish);presence.select(state.board);ready=true;nodeIndex=new Map(state.nodes.map(n=>[n.id,n]));
  const version=state.release?.version,build=state.release?.build;
  releaseBadge.hidden=!version;
  if(version){releaseBadge.textContent='v'+version;releaseBadge.title='构建 '+build;}
  $('#boardTitle').textContent=state.boards.find(b=>b.id===state.board)?.title||'我的画布';
  $('#boardName').textContent=$('#boardTitle').textContent;
  projectMenu.refreshMarker();
  vibe.sync();
  if(boardsChanged)projectMenu.syncBoards();
  if(changed||force)render();
  status('已同步');
 }catch(e){if(ticket===readNo && id===state.board)status('连接中断',true);if(force)throw e;}
}
const afterSave=[];
async function mutate(fn){
 mutation++;++readNo;status('保存中');
 try{return await fn();}
 finally{
  mutation--;
  if(!mutation){
   try{await update(true);}
   finally{if(!mutation)for(const resolve of afterSave.splice(0))resolve();}
  }
 }
}
// Queue rapid shortcuts behind an in-flight cut/drop, so the first undo
// always addresses the gesture that just ended.
let historyQueue=Promise.resolve();
function canvasShortcut(action,target=document.activeElement){
 const board=state.board;
 if(!board||!ready||restartingService||!drawer.hidden||
    document.querySelector('dialog[open],#projectMenu:not([hidden]),#createMenu:not([hidden])')||
    target?.closest?.('.deskPanel,input,textarea,select,[contenteditable],audio[controls],video[controls],#vibePanel'))return false;
 if(drag||wire||noteResize.active())return true;
 if(target?.closest?.('#nodeComposer')&&editors.get(composerId)?.inputHistory?.(action))return true;
 const verb=action==='undo'?'撤销':'重做';
 historyQueue=historyQueue.then(async()=>{
  while(mutation)await new Promise(resolve=>afterSave.push(resolve));
  if(state.board!==board||drag||wire||noteResize.active()||restartingService)return;
  const dirty=[...editors].filter(([,editor])=>editor.dirty()).map(([id])=>id);
  if([...cards.values()].some(card=>card.desk?.unsaved))return toast('请等待剪辑台保存完成');
  const result=await mutate(()=>request('/api/boards/'+board+'/history','POST',{action,dirty}));
  if(state.board===board)toast(result.changed?'已'+verb+'「'+result.label+'」':'没有可'+verb+'的画布操作');
 }).catch(error=>{if(state.board===board)toast(error.message);});
 return true;
}
async function restartWorkspace(){
 if(restartingService)return;
 if(mutation||drag||wire||noteResize.active())throw Error('请先完成当前画布操作，再重启服务。');
 restartingService=true;
 try{
  flushCameraSave();
  await Promise.all([...cards.values()].filter(card=>card.desk).map(card=>card.desk.flush()));
  let previous;
  try{previous=await request('/api/service/restart','POST');}
  catch(error){if(error.status===404)throw Error('目前运行的是旧版服务。请重新打开新版 Mac 客户端，或从新版目录运行启动脚本。');throw error;}
  status('正在重启服务');
  const until=Date.now()+45000;
  while(Date.now()<until){
   await new Promise(resolve=>setTimeout(resolve,500));
   try{
    const current=await request('/api/runtime');
    if(current.instance===previous.instance||!current.instance)continue;
    await update(true);
    toast('本机服务已重启');return;
   }catch{/* The listener is being replaced. */}
  }
  throw Error('等待服务重新连接超时。可从新版工作台启动脚本重新启动。');
 }finally{restartingService=false;}
}
function item(id){return nodeIndex.get(id);}
function mediaThumb(n){return n.file&&['image','video'].includes(n.kind)?'<img loading="lazy" decoding="async" draggable="false" alt="" src="'+smallPreview(n)+'">':'<span class="sThumb">'+icon(n.kind==='desk'?'scissors':n.kind)+'</span>';}
function titleOf(n){return labels[n.kind]||'素材';}
function generatorVisual(n,outputs){
 const result=outputs.get(n.id);
 if(result)return {file:result.file,label:'输出'};
 for(const edge of n.inputs){
  const source=item(edge.source);
  if(source?.file&&['image','video'].includes(source.kind))return {file:source.file,label:edge.role==='firstFrame'?'首帧':edge.role==='lastFrame'?'尾帧':'参考'};
 }
 return null;
}
function progressLabel(n){
 if(n.config?.route==='stitch')return '正在本机拼接…';
 if(n.config?.route==='music')return '正在生成音乐…';
 return mjTaskCaption(n)||'正在生成 · '+(n.progress||0)+'%';
}
function mediaSize(n){
 return mediaBounds(n,undefined,item(n.parent)?.config?.ratio);
}
function sizeVideoCard(card,aspect){
 card.style.setProperty('--video-aspect',String(aspect));
 card.style.width=mediaBounds({kind:'video'},aspect).width+'px';
}
function nodeHTML(n,visual){
 const pending=['submitting','running'].includes(n.status);
 const dots='<button class="more" aria-label="编辑'+safe(n.title)+'" title="节点详情">'+icon('more')+'</button>';
 const heading='<div class="cardTag">'+icon(n.kind==='desk'?'scissors':n.kind==='generator'?'spark':n.kind)+'<strong>'+safe(n.title)+'</strong></div>';
 const quick=(action,label,symbol)=>'<button type="button" data-quick="'+action+'" aria-label="'+label+'" title="'+label+'">'+icon(symbol)+'</button>';
 let actions='',content='';
 if(n.kind==='desk'){
  content='<section class="deskPanel" tabindex="0" aria-label="画布剪辑台"><button type="button" class="deskWake" data-quick="open-desk">打开剪辑台</button></section>';
 }else if(n.kind==='generator'){
  const cfg=n.config;
  const frame=visual?'<div class="recipeFrame"><img alt="" loading="lazy" decoding="async" src="'+smallPreview(visual)+'"><span>'+visual.label+'</span></div>':'';
  const action=cfg.route==='midjourney'&&cfg.mjAction!=='imagine';
  const stitch=cfg.route==='stitch';
  const klingLine=cfg.route==='kling'&&state.catalog.kling?.lines?.[cfg.model];
  const adaptiveFrames=klingLine?.adaptiveFrames&&n.inputs.some(e=>e.role==='firstFrame'||e.role==='lastFrame');
  const excerpt=stitch?(n.inputs.length<2?'接入两张或更多图片':stitchLabel(cfg)):(cfg.route==='kling'||cfg.route==='eva-magi'||(cfg.route==='muse'&&state.catalog.muse.lines[cfg.model]?.frames))&&!videoPromptBody(n.text)?
   (n.inputs.some(e=>e.role==='prompt')?'使用已连接的提示词便签':n.inputs.some(e=>e.role==='lastFrame')?(cfg.route==='kling'&&!n.inputs.some(e=>e.role==='firstFrame')?'请补充首帧或调整图片用途':'由首帧自然过渡到尾帧'):n.inputs.some(e=>e.role==='firstFrame')?'按首帧自然运动':klingLine?.referenceImages?'填写镜头提示词，可接入 1–9 张参考图':'填写提示词，或接入首帧图片'):
   cfg.route==='suno-separate'?'连接歌曲，分别输出人声与伴奏':action?'沿用所接图片的原任务参数':state.catalog[cfg.route]?.kind==='video'?videoPromptBody(n.text):n.text;
  const clone=cfg.route==='eva-indextts2',seedSound=cfg.route==='eva-seed-audio'&&cfg.scenario==='omni-dubbing';
  const model=cfg.route==='eva-seed-audio'?(seedSound?'后期声音':'朗读')+' · Seed Audio 1.5':
   clone?'人声克隆 · '+(cfg.model==='mimo-v2.5-audio'?'MiMo v2.5':'IndexTTS2'):
   cfg.route==='suno'?(cfg.musicMode==='instrumental'?'纯音乐':'人声歌曲')+' · Suno v6':cfg.model==='auto'||['eva-happywan','eva-magi','eva-banana'].includes(cfg.route)?state.catalog[cfg.route].label:cfg.route==='muse'?(state.catalog.muse.lines[cfg.model]?.label??cfg.model)+' · EVA':cfg.route==='kling'?'Kling '+(klingLine?.label??'4.5 · 请选择线路')+' · EVA':cfg.route==='midjourney'?(mjName(cfg)+(action?' · 续作':'')):cfg.route.startsWith('suno')?'Suno v6':cfg.route==='banana-upscale'?state.catalog[cfg.route].label:cfg.model==='wan-3.0'?'Wan 3.0':cfg.model;
  content='<div class="recipeBody"><div class="recipeOverview">'+frame+'<div class="recipeCopy"><div class="recipeModel">'+icon(stitch?'stitch':clone?'microphone':seedSound?'waveform':cfg.route==='suno'?'audio':'spark')+'<strong>'+safe(model)+'</strong></div><p>'+safe(excerpt||(clone?'接入音色录音，填写台词':seedSound?'描述环境声、音效和配乐，可接入视频':cfg.route==='suno'?'描述曲风、情绪和乐器':'填写提示词，或连接文本节点'))+'</p></div></div><div class="recipeStrip"><span class="recipeInputs">'+n.inputs.length+' 条输入</span><button type="button" data-mode="prompt">'+(stitch?'拼图':'提示词')+'</button><button type="button" data-mode="params">'+(stitch?'输入顺序':'参数')+'</button><small>'+safe(stitch?((cfg.ratio==='auto'?'直拼':cfg.ratio||'16:9')+' · PNG'):[cfg.route==='midjourney'&&!action&&cfg.speed,adaptiveFrames||cfg.ratio==='adaptive'?'自适应':cfg.ratio,cfg.resolution,cfg.duration===-1?'跟随原片':cfg.duration&&cfg.duration+' 秒'].filter(Boolean).join(' · '))+'</small></div></div>';
 }else if(n.kind==='note'&&!pending&&n.status!=='failed'){
  content='<p class="noteCopy">'+safe(n.text||'双击编辑文本')+'</p>'+
    '<button type="button" class="noteResize" title="拖动调整大小，点击展开全文" aria-label="展开全文或拖动调整文本节点大小"></button>';
  actions=quick('note','编辑文本','note')+quick('copy','复制正文','copy');
 }else if(n.file&&n.kind==='video'){
  content='<div class="videoSurface"><img class="still" draggable="false" alt="" decoding="async" src="'+preview(n)+'"><button class="playOnCard" data-quick="play" aria-label="播放视频">'+icon('play')+'</button><span class="videoTime" hidden></span></div>';
  actions=quick('preview','预览视频','fit')+(state.trim?quick('extract','提取音轨','audio'):'');
 }else if(n.file&&n.kind==='audio'){
  content='<div class="audioSurface"><span>'+icon('audio')+safe(n.stem?n.stem+' · '+format(n):format(n))+'</span><audio controls preload="none" src="'+fileURL(n)+'" aria-label="'+safe(n.title)+'"></audio></div>';
  actions=quick('generate','用作参考音频','spark');
 }else if(n.file&&n.kind==='image'){
  content='<img class="still" loading="lazy" decoding="async" draggable="false" alt="'+safe(n.title)+'" src="'+preview(n,compactImage()||!!motionTimer)+'">';
  actions=quick('preview','预览图片','fit')+quick('generate','用作生成参考图','spark');
  if(n.config?.route==='midjourney'&&n.remote&&Number.isInteger(n.evaIndex)){
   const chosen=state.mjStyle?.sref==='image:'+n.id;
   actions+=quick('mjstyle',chosen?'取消本画布 MJ 风格参考':'设为本画布 MJ 风格参考','palette');
   if(chosen)content+='<span class="mjStyleFlag">MJ 风格 · '+safe(String(state.mjStyle.sw))+'</span>';
  }
  if(state.catalog['banana-upscale'])actions+=quick('upscale',state.catalog['banana-upscale'].label,'upscale');
 }else{
  const label=safe(pending?progressLabel(n):n.status==='review'?'EVA 待核实 · 已暂停查询':n.status==='failed'?(mjTaskCaption(n)||'生成失败 · 查看详情'):'音频预览');
  content=pending
    ? '<div class="placeholder"><canvas class="workingWave" width="1" height="1" aria-hidden="true"></canvas><div class="workingCaption">'+icon(n.kind)+'<span>'+label+'</span></div></div>'
    : '<div class="placeholder">'+icon(n.kind)+'<span>'+label+'</span></div>';
 }
 if(state.projectFolders||state.workspaceFolders){
  const target=n.file?({image:'图像',video:'视频',audio:'音频'})[n.kind]||'文件':
   n.kind==='generator'||n.kind==='desk'?'最新输出或画布文件':'画布文件';
  actions+=quick('reveal','在文件夹中显示'+target,'folder');
 }
 const tools='<div class="nodeTools">'+actions+dots+'</div>';
 const port=(side,label)=>'<button class="socket '+side+'" title="'+label+'" aria-label="'+label+' · '+safe(n.title)+'"></button>';
 const inPort=(n.kind==='generator'||n.kind==='desk')?port('in','接入素材'):'';
 const outPort=(!n.status||n.status==='ready')&&(n.file||n.kind==='note'||n.kind==='generator')?port('out','连接输出'):'';
 return inPort+outPort+heading+'<div class="tile">'+content+'</div>'+tools;
}
// Keep the last frame during a gesture. Upgrade only mounted cards after it settles.
let settledSmall;
function settlePreviews(){
 const small=compactImage();
 if(small===settledSmall)return;
 settledSmall=small;
 for(const im of world.querySelectorAll('.kind-image .still')){
  const n=item(im.closest('.card').dataset.id);
  if(!n?.file)continue;
  const src=preview(n,small);
  if(im.getAttribute('src')!==src)im.src=src;
 }
}
const cardObserver=new ResizeObserver(entries=>{
 const edges=new Set();let changed=false;
 for(const entry of entries){
  const card=entry.target,box=entry.borderBoxSize?.[0];
   if(!card.isConnected||!card.hasChildNodes())continue;
  const w=box?.inlineSize??card.offsetWidth,h=box?.blockSize??card.offsetHeight;
  if(w!==card.nodeWidth||h!==card.nodeHeight){
   card.nodeWidth=w;card.nodeHeight=h;changed=true;
   if(card.classList.contains('working'))light.resize(card);
   for(const edge of edgeIndex.get(card.dataset.id)||[])edges.add(edge);
  }
 }
 if(changed){wireTool.invalidate();desktop?.layout();for(const edge of edges)positionEdge(edge);boardBounds=null;applyCamera();}
});
function geometry(n){
 const card=cards.get(n.id);
 if(card?.nodeWidth&&card.nodeHeight)return {w:card.nodeWidth,h:card.nodeHeight};
 if(n.kind==='video'||n.kind==='image'){
  const {width:w,height:h}=mediaSize(n);
  return {w,h};
 }
 if(n.kind==='desk')return {w:n.width??Math.max(380,Math.min(780,(stageSize?.w??820)-40)),h:27+(n.height??Math.max(320,Math.min(500,(stageSize?.h??600)-100)))};
 if(n.kind==='note')return {w:n.width||340,h:25+(Number.isFinite(n.height)?n.height:150)};
 return {w:340,h:n.kind==='generator'?178:n.kind==='audio'?125:217};
}
function sizeFromVideo(e){
 const video=e.target;
 if(video.matches?.('.videoSurface video')&&video.videoWidth&&video.videoHeight){
  const card=video.closest('.card');card.aspect=video.videoWidth/video.videoHeight;sizeVideoCard(card,card.aspect);
 }
}
world.addEventListener('loadedmetadata',sizeFromVideo,true);
world.addEventListener('resize',sizeFromVideo,true);
world.addEventListener('error',e=>{
 const poster=e.target;
 if(!poster.matches?.('.videoSurface img'))return;
 const card=poster.closest('.card'),n=item(card.dataset.id);
 if(n?.file){
  const fallback=cardPlayer(card,n);fallback.removeAttribute('poster');fallback.hidden=false;
 }
},true);
world.addEventListener('load',e=>{
 const im=e.target;
 if(im.matches?.('.videoSurface img')&&im.naturalWidth){
  const card=im.closest('.card');card.aspect=im.naturalWidth/im.naturalHeight;sizeVideoCard(card,card.aspect);return;
 }
 if(!im.matches?.('.kind-image .still')||!im.naturalWidth)return;
 const card=im.closest('.card');if(!card||card.aspect)return;
 // Rounding a second thumbnail to whole pixels must not move a card or its ports.
 const aspect=im.naturalWidth/im.naturalHeight,known=item(card.dataset.id)?.mediaAspect;
 card.aspect=known&&Math.abs(known-aspect)<.01?known:aspect;
 card.style.width=mediaBounds({kind:'image'},card.aspect).width+'px';
 im.style.aspectRatio=String(card.aspect);
},true);
function reserveCard(card,n){
 const {w,h}=geometry(n);
 card.style.width=w+'px';card.style.height=h+'px';
}
function releaseMedia(card){
 for(const player of card.querySelectorAll('.videoSurface video,.audioSurface audio')){
  player.pause();player.removeAttribute('src');player.load();
 }
}
function mountCard(card,n,openDesk=false){
 if(card.desk){card.desk.sync(n);return;}
 const visual=n.kind==='generator'?generatorVisual(n,outputs):null;
 const pending=n.kind!=='generator'&&!n.file&&['submitting','running'].includes(n.status);
 const signature=pending?JSON.stringify(['pending',n.title,mediaSize(n).aspect]):JSON.stringify([n.version??n,visual,state.mjStyle?.sref==='image:'+n.id?state.mjStyle.sw:null]);
 if(card.nodeSignature!==signature){
  const glint=n.status==='ready'&&card.matches('.working.inView');
  if(card.classList.contains('working'))light.unobserve(card);
  releaseMedia(card);
  card.style.height='';card.style.width='';
  card.classList.toggle('working',pending);card.classList.remove('playing','inView');
  assignFinish(card,n,state.catalog);
  card.innerHTML=nodeHTML(n,visual);
  if(n.kind==='note')applyNoteSize(card,n);
  if(n.kind==='video')sizeVideoCard(card,card.aspect||mediaSize(n).aspect);
  if(n.kind==='image'){
   const {width,aspect}=mediaBounds(n,card.aspect);
   card.style.width=width+'px';
   card.querySelector('.still,.placeholder').style.aspectRatio=String(aspect);
  }
  if(n.kind==='desk'){
   const box=geometry(n);card.style.width=box.w+'px';card.style.setProperty('--desk-height',(box.h-27)+'px');
  }
  card.nodeSignature=signature;cardObserver.observe(card);
  if(pending)light.observe(card);
  if(glint)light.showResult(card);
 }else if(pending){
  const label=card.querySelector('.workingCaption span'),text=progressLabel(n);
  if(label.textContent!==text)label.textContent=text;
 }
 if(n.kind==='desk'&&(cam.z>=.35||openDesk)){
  card.desk=mountDesk(card,n,{state,request,mutate,focusNode,choose,find:item,safe,zoom:()=>cam.z});
 }
}
function parkCard(card,n){
 // Keep local timeline edits, the active player and keyboard/drag targets alive.
 if(!card.hasChildNodes()||card.desk||n.kind==='note'||card.contains(document.activeElement)||drag?.items?.has(n.id)||wire?.source===n.id)return;
 const player=card.querySelector('.videoSurface video');
 if(player&&!player.paused)return;
 const audio=card.querySelector('audio');
 if(audio&&(!audio.paused||(audio.currentTime&&!audio.ended)))return;
 if(player?.controls)card.resumeTime=player.ended?0:player.currentTime;
 reserveCard(card,n);cardObserver.unobserve(card);light.unobserve(card);
 releaseMedia(card);card.replaceChildren();card.nodeSignature=null;
}
const nearObserver=new IntersectionObserver(entries=>{
 for(const {target:card,isIntersecting} of entries){
  const n=item(card.dataset.id);if(!n||cards.get(n.id)!==card)continue;
  card.near=isIntersecting;
  if(isIntersecting&&!desktop?.compact)mountCard(card,n);else parkCard(card,n);
 }
},{root:stage,rootMargin:'200px'});
world.addEventListener('focusin',e=>{
 const card=e.target.closest('.card');
 if(card&&!card.hasChildNodes())mountCard(card,item(card.dataset.id));
});
function render(){
 boardBounds=null;
 if([...selection].some(id=>!item(id)))setSelection(new Set([...selection].filter(id=>item(id))),false);
 for(const [id,card] of cards)if(!item(id)){
  card.desk?.dispose();nearObserver.unobserve(card);cardObserver.unobserve(card);light.unobserve(card);
  releaseMedia(card);card.remove();cards.delete(id);editors.delete(id);
 }
 outputs.clear();
 for(const n of state.nodes)if(n.parent&&n.status==='ready'&&n.file&&['image','video'].includes(n.kind))outputs.set(n.parent,n);
 const fragment=document.createDocumentFragment();
 for(const n of state.nodes){
  let card=cards.get(n.id);
  if(!card){
   card=document.createElement('article');card.tabIndex=0;card.setAttribute('role','group');
   card.className='card kind-'+n.kind;card.dataset.id=n.id;cards.set(n.id,card);
   reserveCard(card,n);fragment.append(card);nearObserver.observe(card);
  }
  const sizeKey=[n.file,n.width,n.height,n.config?.ratio,n.ratio].join('/');
  if(card.sizeKey!==sizeKey){
   card.sizeKey=sizeKey;card.aspect=null;card.resumeTime=0;card.nodeWidth=card.nodeHeight=0;
   if(!card.hasChildNodes())reserveCard(card,n);
  }
  card.setAttribute('aria-label',n.title);card.style.left=n.x+'px';card.style.top=n.y+'px';
  card.classList.toggle('selected',selection.has(n.id));
  if(card.hasChildNodes()||n.kind==='note')mountCard(card,n);
 }
 world.append(fragment);desktop?.layout();
 syncComposer();
 drawEdges();
 $('#empty').hidden=!state.board||state.nodes.length>0;
 const counts=Object.keys(labels).map(k=>[k,state.nodes.filter(n=>n.kind===k).length]).filter(p=>p[1]);
 $('#summary').textContent=counts.map(([k,num])=>num+' '+({image:'张图片',note:'张便签',video:'段视频',audio:'段音频',generator:'个生成节点',desk:'个剪辑台'})[k]).join('   ·   ')||'空白画布';
 if(libOpen)library();applyCamera();
}
function bound(){
 if(boardBounds)return boardBounds;
 mapProjection=null;
 if(!state.nodes.length)return boardBounds={x:0,y:0,w:740,h:565};
 let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
 for(const n of state.nodes){
  const {w,h}=geometry(n);x=Math.min(x,n.x);y=Math.min(y,n.y);
  right=Math.max(right,n.x+w);bottom=Math.max(bottom,n.y+h);
 }
 return boardBounds={x,y,w:right-x,h:bottom-y};
}
function cameraKey(){return 'ztv-camera:'+state.board;}
function flushCameraSave(){
 if(!saveTimer)return;
 clearTimeout(saveTimer);saveTimer=0;
 if(state.board)localStorage.setItem(cameraKey(),JSON.stringify(cam));
}
function remember(){
 clearTimeout(saveTimer);saveTimer=setTimeout(flushCameraSave,160);
}
window.addEventListener('pagehide',flushCameraSave);
document.addEventListener('visibilitychange',()=>{document.documentElement.classList.toggle('pageHidden',document.hidden);if(document.hidden)flushCameraSave();else update();});
function applyCamera(){
 if(!cameraFrame)cameraFrame=requestAnimationFrame(paintCamera);
}
function movingCamera(){
 wireTool.hide();
 if(!motionTimer){stage.classList.add('cameraMoving');settledSmall=undefined;}
 clearTimeout(motionTimer);
 motionTimer=setTimeout(()=>{
  stage.classList.remove('cameraMoving');motionTimer=0;applyCamera();
 },160);
 applyCamera();
}
function paintCamera(){
 cameraFrame=0;
 if(desktop){
  const compact=cam.z<.10;
  if(desktop.compact!==compact){
   desktop.compact=compact;
   stage.classList.toggle('metalOverview',compact);
   for(const card of cards.values())if(card.near){
    const n=item(card.dataset.id);
    if(compact){if(!motionTimer)parkCard(card,n);}else mountCard(card,n);
   }
  }
  if(compact&&!motionTimer&&settledSmall===undefined){
   for(const card of cards.values())if(card.near)parkCard(card,item(card.dataset.id));
  }
  desktop.paint();
 }
 if(!motionTimer)settlePreviews();
 world.style.transform='translate('+cam.x+'px,'+cam.y+'px) scale('+cam.z+')';
 // Keep the repeated grid tile within one octave, including at full-board zoom.
 const scale=cam.z*Math.pow(2,-Math.floor(Math.log2(cam.z))),step=22*scale;
 if(!desktop)gridLayer.style.transform='translate('+((cam.x+48)%step)+'px,'+((cam.y+48)%step)+'px) scale('+scale+')';
 const overview=cam.z<.35;
 if(stage.classList.contains('overview')!==overview){
  stage.classList.toggle('overview',overview);stage.dispatchEvent(new Event('desk-detail'));
  if(!overview)for(const n of state.nodes){
   const card=cards.get(n.id);
   if(n.kind==='desk'&&card?.near&&!card.desk)mountCard(card,n);
  }
 }
 const label=(cam.z<.01?Number((cam.z*100).toFixed(1)):Math.round(cam.z*100))+'%';
 if(zoomLabel.textContent!==label){zoomLabel.textContent=label;zoomRange.setAttribute('aria-valuetext',label);}
 zoomRange.value=1000*Math.log(cam.z/minimumZoom)/Math.log(4/minimumZoom);
 drawMap();positionComposer();
}
function fit(save=true){
 wireTool.hide();
 const b=bound(),w=stage.clientWidth,h=stage.clientHeight,top=w<600?91:115,bottom=79;
 cam.z=Math.max(minimumZoom,Math.min(1.16,(w-45)/b.w,(h-top-bottom)/b.h));
 cam.x=(w-b.w*cam.z)/2-b.x*cam.z;cam.y=top+(h-top-bottom-b.h*cam.z)/2-b.y*cam.z;
 applyCamera();if(save)remember();
}
function restore(){let saved;try{saved=JSON.parse(localStorage.getItem(cameraKey()));}catch{}
 if(saved&&[saved.x,saved.y,saved.z].every(Number.isFinite)&&saved.z>0){cam=saved;applyCamera();}else fit(false);
}
function zoom(z,x=stage.clientWidth/2,y=stage.clientHeight/2){
 const next=Math.min(4,Math.max(minimumZoom,z));
 if(next===cam.z)return;
 cam.x=x-(x-cam.x)*next/cam.z;cam.y=y-(y-cam.y)*next/cam.z;cam.z=next;movingCamera();remember();
}
function drawMap(){
 const c=mapCanvas;if(!c.clientWidth)return;
 const ctx=c.getContext('2d'),b=bound(),x=-cam.x/cam.z,y=-cam.y/cam.z,w=stage.clientWidth/cam.z,h=stage.clientHeight/cam.z;
 if(!mapProjection){
  mapProjection=Math.min((c.width-20)/b.w,(c.height-16)/b.h);
  const bitmap=mapBitmap.getContext('2d');bitmap.clearRect(0,0,c.width,c.height);bitmap.fillStyle='#59667e';
  for(const n of state.nodes){const box=geometry(n);bitmap.fillRect((n.x-b.x)*mapProjection,(n.y-b.y)*mapProjection,box.w*mapProjection,box.h*mapProjection);}
 }
 const minX=Math.min(x,b.x),minY=Math.min(y,b.y),maxX=Math.max(x+w,b.x+b.w),maxY=Math.max(y+h,b.y+b.h);
 const scale=Math.min((c.width-20)/(maxX-minX||1),(c.height-16)/(maxY-minY||1));
 const ox=(c.width-(maxX-minX)*scale)/2-minX*scale,oy=(c.height-(maxY-minY)*scale)/2-minY*scale;mapView={scale,ox,oy};
 ctx.clearRect(0,0,c.width,c.height);
 ctx.drawImage(mapBitmap,ox+b.x*scale,oy+b.y*scale,c.width*scale/mapProjection,c.height*scale/mapProjection);
 ctx.strokeStyle='#7aa5fb';ctx.lineWidth=2;ctx.strokeRect(ox+x*scale,oy+y*scale,w*scale,h*scale);
}
$('#map').onclick=e=>{const r=e.target.getBoundingClientRect(),c=e.target;const x=((e.clientX-r.left)*c.width/r.width-mapView.ox)/mapView.scale,y=((e.clientY-r.top)*c.height/r.height-mapView.oy)/mapView.scale;cam.x=cx()-x*cam.z;cam.y=cy()-y*cam.z;applyCamera();remember();};
const cx=()=>stage.clientWidth/2,cy=()=>stage.clientHeight/2;
function at(x=cx(),y=cy()){return {x:Math.round((x-cam.x)/cam.z-170),y:Math.round((y-cam.y)/cam.z-125)};}
function positionComposer(){
 if(composer.hidden||drag?.mode==='nodes')return;
 const node=item(composerId);if(!node)return;
 const pos=positionOf(node),box=geometry(node),gap=10;
 const left=cam.x+pos.x*cam.z,top=cam.y+pos.y*cam.z,width=box.w*cam.z,bottom=top+box.h*cam.z;
 const frameW=stageSize?.w??stage.clientWidth,frameH=stageSize?.h??stage.clientHeight;
 const visible=bottom>0&&top<frameH&&left+width>0&&left<frameW;
 composer.style.visibility=visible?'':'hidden';
 if(!visible&&!composer.classList.contains('expandedComposer'))return;
 if(resizingComposer)return;
 const maxBottom=frameH-65,h=composerSize?.h||composer.offsetHeight,w=composerSize?.w||composer.offsetWidth;
 if(composer.classList.contains('expandedComposer')){
  composer.style.visibility='';
  composer.style.transform='translate('+Math.max(gap,(frameW-w)/2)+'px,'+Math.max(gap,(maxBottom-h)/2)+'px)';
  return;
 }
 let x=left,y=bottom+gap;
 if(y+h>maxBottom){
  if(left+width+gap+w<=frameW-gap){x=left+width+gap;y=top;}
  else if(left-gap-w>=gap){x=left-gap-w;y=top;}
  else if(top-gap-h>=gap)y=top-gap-h;
 }
 x=Math.max(gap,Math.min(x,frameW-w-gap));
 y=Math.max(gap,Math.min(y,maxBottom-h));
 composer.style.transform='translate('+x+'px,'+y+'px)';
}
let composerSize,resizingComposer;
const editorSizeKey='zhongzi:node-editor-size:v1';
function setEditorSize(width,height){
 composer.style.setProperty('--editor-w',Math.round(width)+'px');
 composer.style.setProperty('--editor-h',Math.round(height)+'px');
}
try{
 const saved=JSON.parse(localStorage.getItem(editorSizeKey));
 if(saved&&[saved.width,saved.height].every(n=>Number.isFinite(n)&&n>0))setEditorSize(saved.width,saved.height);
}catch{}
function setExpandedEditor(open){
 composer.classList.toggle('expandedComposer',open);
 const toggle=composer.querySelector('.expandEditor');
 if(toggle){
  toggle.setAttribute('aria-pressed',String(open));
  toggle.title=open?'还原编辑器尺寸':'展开编辑器';
  toggle.lastElementChild.textContent=open?'还原':'展开';
 }
 positionComposer();
}
function addEditorControls(form){
 const expand=document.createElement('button');
 expand.type='button';expand.className='expandEditor';expand.title='展开编辑器';
 expand.setAttribute('aria-pressed','false');expand.innerHTML=icon('fit')+'<span>展开</span>';
 expand.onclick=()=>setExpandedEditor(!composer.classList.contains('expandedComposer'));
 form.querySelector('.dismiss').before(expand);
 const grip=document.createElement('span');
 grip.className='editorResize';grip.title='拖动调整编辑器宽度和高度';grip.setAttribute('aria-hidden','true');
 form.append(grip);
 grip.onpointerdown=e=>{
  if(e.button!==0||!e.isPrimary)return;
  e.preventDefault();e.stopPropagation();
  const box=composer.getBoundingClientRect(),stageBox=stage.getBoundingClientRect();
  resizingComposer={id:e.pointerId,x:e.clientX,y:e.clientY,width:box.width,height:box.height,left:box.left-stageBox.left,top:box.top-stageBox.top};
  grip.setPointerCapture(e.pointerId);
 };
 grip.onpointermove=e=>{
  const start=resizingComposer;
  if(!start||start.id!==e.pointerId)return;
  const width=Math.min(stage.clientWidth-20,Math.max(300,start.width+e.clientX-start.x));
  const height=Math.min(stage.clientHeight-75,Math.max(200,start.height+e.clientY-start.y));
  setEditorSize(width,height);
  const x=Math.max(10,Math.min(start.left,stage.clientWidth-width-10));
  const y=Math.max(10,Math.min(start.top,stage.clientHeight-height-65));
  composer.style.transform='translate('+x+'px,'+y+'px)';
 };
 grip.onlostpointercapture=()=>{
  if(!resizingComposer)return;
  resizingComposer=null;
  const width=composer.offsetWidth,height=composer.offsetHeight;
  if(width&&height)try{localStorage.setItem(editorSizeKey,JSON.stringify({width,height}));}catch{}
  positionComposer();
 };
 form.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!e.isComposing&&composer.classList.contains('expandedComposer')){
   e.preventDefault();e.stopPropagation();setExpandedEditor(false);expand.focus({preventScroll:true});
  }
 });
}
new ResizeObserver(([entry])=>{
 const box=entry.borderBoxSize?.[0];
 composerSize=box?{w:box.inlineSize,h:box.blockSize}:null;
 positionComposer();
}).observe(composer);
function syncComposer(){
 const n=item(selected);
 if(!n||(n.kind!=='generator'&&editingNote!==n.id)){
  composer.hidden=true;composer.replaceChildren();
  if(composerId&&!editors.get(composerId)?.dirty())editors.delete(composerId);
  composerId='';return;
 }
 let editor=editors.get(n.id);
 if(!editor){
  const create=n.kind==='note'?noteEditor:generatorEditor;
  editor=create(n,{state,safe,request,mutate,focusNode,remove:removeNode,toast,smallPreview,position:positionComposer,close:()=>choose('')});
  addEditorControls(editor.form);
  editors.set(n.id,editor);
 }
 if(composerId!==n.id){
  if(composerId&&!editors.get(composerId)?.dirty())editors.delete(composerId);
  composer.classList.toggle('generatorComposer',n.kind==='generator');
  composer.replaceChildren(editor.form);composerId=n.id;setExpandedEditor(false);
 }
 composer.hidden=false;editor.sync(n);positionComposer();
}
function setSelection(next, openEditor=true){
 const changed=[];
 for(const id of selection)if(!next.has(id)){cards.get(id)?.classList.remove('selected');changed.push(id);}
 for(const id of next)if(!selection.has(id)){cards.get(id)?.classList.add('selected');changed.push(id);}
 selection=next;
 const single=next.size===1?next.values().next().value:'';
 if(selected!==single)editingNote='';
 selected=single;
 if(changed.length){
  stage.classList.toggle('multiSelection',next.size>1);
  selectionCount.hidden=next.size<2;
  if(next.size>1)selectionCount.querySelector('span').textContent='已选 '+next.size+' 个节点';
  $('#stitchSelected').hidden=next.size<2||![...next].every(id=>item(id)?.kind==='image'&&item(id).file);
  for(const id of changed)refreshHighlights(id);
 }
 if(openEditor)syncComposer();
}
function choose(id){setSelection(new Set(id?[id]:[]));}
function openNote(n){choose(n.id);editingNote=n.id;syncComposer();composer.querySelector('textarea').focus({preventScroll:true});}
function focusNode(n){
 choose(n.id);const {w,h}=geometry(n);
 cam.z=Math.max(minimumZoom,Math.min(1,(stage.clientWidth-36)/w,(stage.clientHeight-96)/h));
 cam.x=cx()-(n.x+w/2)*cam.z;cam.y=cy()-(n.y+h/2)*cam.z;applyCamera();remember();
 const card=cards.get(n.id);if(card)mountCard(card,n,true);
}
function setTool(t){tool=t;$('#pointer').setAttribute('aria-pressed',String(t==='select'));$('#hand').setAttribute('aria-pressed',String(t==='hand'));$('#pointer').classList.toggle('on',t==='select');$('#hand').classList.toggle('on',t==='hand');stage.classList.toggle('hand',t==='hand'||space);}
const selectionBox=$('#selectionBox'),selectionCount=$('#selectionCount');
$('#stitchSelected').onclick=()=>quickGenerate('stitch');
let gestureFrame=0;
stage.onpointerdown=e=>{
 if(wire&&!e.target.closest('.socket'))cancelWire();
 if(e.target.closest('button,input,textarea,select,video[controls],audio[controls],#nodeComposer,#createMenu,.dock,#map,#empty')||e.button>1||drag||noteResize.active())return;
 const node=item(e.target.closest('.card')?.dataset.id);
 const selecting=tool==='select'&&!space&&e.button===0;
 const additive=e.shiftKey||e.metaKey||e.ctrlKey;
 if(node&&selecting&&mutation)return;
 if(node&&selecting&&additive){
  const next=new Set(selection);
  if(next.has(node.id))next.delete(node.id);else next.add(node.id);
  setSelection(next);stage.focus({preventScroll:true});e.preventDefault();return;
 }
 const blankSelect=selecting&&!node;
 const box=blankSelect&&(e.metaKey||e.ctrlKey)&&e.pointerType!=='touch';
 const mode=selecting&&node?'nodes':box?'box':'pan';
 drag={mode,pointer:e.pointerId,mx:e.clientX,my:e.clientY,dx:0,dy:0,moved:false,
   camera:{...cam},clearOnClick:blankSelect&&!additive};
 if(mode==='pan')desktop?.beginPan(e.clientX,e.clientY,cam);
 if(box){drag.stageRect=stage.getBoundingClientRect();drag.previous=new Set(selection);drag.append=e.shiftKey;}
 if(mode==='nodes'){
  if(node.kind==='desk'){stage.focus({preventScroll:true});e.preventDefault();}
  stage.classList.add('draggingNodes');
  if(!selection.has(node.id))choose(node.id);
  drag.anchor=node.id;
  drag.items=new Map([...selection].map(id=>[id,item(id)]));
  drag.copy=e.altKey;
  if(!drag.copy)drag.edges=new Set([...selection].flatMap(id=>edgeIndex.get(id)||[]));
 }else if(blankSelect)stage.focus({preventScroll:true});
};
function paintDrag(){
 gestureFrame=0;
 if(!drag?.moved)return;
 const d=drag;
 if(d.copy){
  d.preview.style.transform='translate3d('+Math.round(d.dx/d.camera.z)+'px,'+Math.round(d.dy/d.camera.z)+'px,0)';
  return;
 }
 if(d.mode==='pan'){
  cam.x=d.camera.x+d.dx;cam.y=d.camera.y+d.dy;movingCamera();
  if(desktop&&cameraFrame){cancelAnimationFrame(cameraFrame);paintCamera();}
  return;
 }
 if(d.mode==='nodes')desktop?.paint();
 if(d.mode==='box'){
  const x=d.mx-d.stageRect.left,y=d.my-d.stageRect.top;
  const l=Math.min(x,x+d.dx),t=Math.min(y,y+d.dy),w=Math.abs(d.dx),h=Math.abs(d.dy);
  selectionBox.style.cssText='left:'+l+'px;top:'+t+'px;width:'+w+'px;height:'+h+'px';
  selectionBox.hidden=false;
  const left=(l-d.camera.x)/d.camera.z,top=(t-d.camera.y)/d.camera.z;
  const right=left+w/d.camera.z,bottom=top+h/d.camera.z,next=new Set(d.append?d.previous:[]);
  for(const n of state.nodes){
   const box=geometry(n);
   if(n.x<right&&n.x+box.w>left&&n.y<bottom&&n.y+box.h>top)next.add(n.id);
  }
  setSelection(next,false);return;
 }
 const shift='translate3d('+Math.round(d.dx/d.camera.z)+'px,'+Math.round(d.dy/d.camera.z)+'px,0)';
 for(const card of d.movingCards)card.style.transform=shift;
 for(const edge of d.edges)positionEdge(edge);
}
function trackDrag(e){
 if(!drag||e.pointerId!==drag.pointer)return;
 drag.dx=e.clientX-drag.mx;drag.dy=e.clientY-drag.my;
 if(!drag.moved){
  if(Math.hypot(drag.dx,drag.dy)<4)return;
  drag.moved=true;stage.setPointerCapture(e.pointerId);
  if(drag.mode==='nodes'&&!drag.copy){
   drag.movingCards=[...drag.items.keys()].map(id=>cards.get(id)).filter(Boolean);
  }
  stage.classList.add(drag.copy?'copyingNodes':drag.mode==='box'?'selectingBox':'grabbing');
  if(drag.copy){
   const group=document.createElement('div');group.className='nodeCopyPreview';group.setAttribute('aria-hidden','true');
   for(const n of drag.items.values()){
    const {w,h}=geometry(n),outline=document.createElement('div');
    Object.assign(outline.style,{left:n.x+'px',top:n.y+'px',width:w+'px',height:h+'px'});
    group.append(outline);
   }
   drag.preview=group;world.append(group);
  }
  if(drag.mode==='box'){composer.hidden=true;selectionBox.hidden=false;}
 }
 if(!gestureFrame)gestureFrame=requestAnimationFrame(paintDrag);
}
function restorePositions(d){
 for(const id of d.items.keys()){
  const n=item(id),card=cards.get(id);
  if(n&&card){card.style.left=n.x+'px';card.style.top=n.y+'px';}
 }
 for(const edge of d.edges)positionEdge(edge);
 positionComposer();
}
async function endDrag(e){
 if(!drag||(e.pointerId!==undefined&&e.pointerId!==drag.pointer))return;
 const d=drag,commit=e.type==='pointerup';
 if(commit&&d.moved){d.dx=e.clientX-d.mx;d.dy=e.clientY-d.my;}
 cancelAnimationFrame(gestureFrame);gestureFrame=0;
 if(commit&&d.moved)paintDrag();
 // Commit layout just once. Keep the optimistic position during the save;
 // cancellation and failed saves restore the original geometry.
 if(d.movingCards)for(const card of d.movingCards){
  if(commit){
   const p=positionOf(d.items.get(card.dataset.id));
   card.style.left=p.x+'px';card.style.top=p.y+'px';
  }
  card.style.transform='';
 }
 drag=null;
 d.preview?.remove();
 if(d.mode==='pan')desktop?.endPan();
 if(desktop&&d.mode==='nodes'&&!d.copy&&d.moved&&!commit)desktop.paint();
 stage.classList.remove('grabbing','selectingBox','draggingNodes','copyingNodes');selectionBox.hidden=true;
 if(stage.hasPointerCapture(d.pointer))stage.releasePointerCapture(d.pointer);
 if(!commit){
  if(d.mode==='nodes'&&d.moved&&!d.copy)restorePositions(d);
  else if(d.mode==='nodes')positionComposer();
  if(d.mode==='box')setSelection(d.previous);
  if(d.mode==='pan'&&d.moved)remember();
  return;
 }
 if(d.mode==='box'){
  if(d.moved)syncComposer();
 }else if(d.mode==='pan'){
  if(d.moved)remember();else if(d.clearOnClick)choose('');
 }else if(!d.moved){
  choose(d.anchor);
 }else{
  const dx=Math.round(d.dx/d.camera.z),dy=Math.round(d.dy/d.camera.z);
  if(!dx&&!dy){positionComposer();return;}
  if(d.copy){
   const board=state.board,source=copyNodes([...d.items.values()]);
   if(!source)return;
   try{
    const {ids}=await mutate(async()=>request('/api/boards/'+board+'/selection/duplicate','POST',{nodes:await source.entries(),dx,dy}));
    if(state.board===board)setSelection(new Set(ids));
   }catch(error){toast(error.message);}
   return;
  }
  const nodes=[...d.items.values()].map(n=>({id:n.id,x:n.x,y:n.y}));
  try{await mutate(()=>request('/api/boards/'+state.board+'/selection/move','POST',{nodes,dx,dy}));}
  catch(err){restorePositions(d);toast(err.message);}finally{desktop?.layout();}
 }
}
window.addEventListener('pointermove',trackDrag);
window.addEventListener('pointerup',endDrag);window.addEventListener('pointercancel',endDrag);
stage.addEventListener('lostpointercapture',e=>{if(e.target===stage)endDrag(e);});
window.addEventListener('blur',endDrag);
world.onclick=async e=>{
 const socket=e.target.closest('.socket');
 if(socket){
   const n=item(socket.closest('.card').dataset.id);
   if(socket.classList.contains('in')&&wire)finishWire(n);
   else if(socket.classList.contains('out')&&e.detail===0)startWire(n);
   else if(socket.classList.contains('in')&&!wire&&e.detail===0)edit(n);
   return;
 }
 const card=e.target.closest('.card');if(!card)return;
 const n=item(card.dataset.id),mode=e.target.closest('[data-mode]')?.dataset.mode;
 if(mode){choose(n.id);editors.get(n.id).showSettings(mode==='params');if(mode==='prompt')composer.querySelector('textarea').focus({preventScroll:true});return;}
 const action=e.target.closest('[data-quick]')?.dataset.quick;

 if(action==='mjstyle')return toggleMJStyle(n,e.target.closest('button'));
 if(action==='generate')return generate(n.id);
 if(action==='upscale')return generate(n.id,'banana-upscale');
 if(action==='open-desk')return edit(n);
 if(action==='reveal'){
  const button=e.target.closest('button');button.disabled=true;
  try{await request('/api/nodes/'+n.id+'/reveal','POST',{});}
  catch(error){toast(error.message);}
  finally{button.disabled=false;}
  return;
 }
 if(action==='extract'){
  const btn=e.target.closest('button');btn.disabled=true;
  try{
   const audio=await mutate(()=>request('/api/nodes/'+n.id+'/audio','POST',{}));
   if(state.board===n.board)focusNode(audio);
   toast('音轨已放入画布');
  }catch(err){toast(err.message);}finally{btn.disabled=false;}
  return;
 }
 if(action==='copy'){navigator.clipboard.writeText(n.text||'').then(()=>toast('正文已复制')).catch(()=>toast('复制失败'));return;}
 if(action==='play'){
  const v=cardPlayer(card,n);v.hidden=false;v.controls=true;card.classList.add('playing');
  v.play().catch(()=>{v.controls=false;card.classList.remove('playing');edit(n);});
  v.onended=()=>{card.resumeTime=0;v.controls=false;card.classList.remove('playing');if(!card.near)parkCard(card,n);};return;
 }
 if(action==='note')return openNote(n);
 if(action==='preview'||e.target.closest('.more'))edit(n);
};
function cardPlayer(card,n){
 const surface=card.querySelector('.videoSurface');
 let video=surface.querySelector('video');
 if(!video){
  video=document.createElement('video');video.className='still';video.playsInline=true;
  video.preload='metadata';video.hidden=true;video.setAttribute('aria-label',n.title);
  video.onloadedmetadata=()=>{
   if(!Number.isFinite(video.duration))return;
   if(card.resumeTime>0)video.currentTime=Math.min(video.duration,card.resumeTime);
   const value=Math.floor(video.duration),label=surface.querySelector('.videoTime');
   label.textContent=Math.floor(value/60)+':'+String(value%60).padStart(2,'0');label.hidden=false;
  };
  video.poster=preview(n);surface.querySelector('img').after(video);video.src=fileURL(n);
 }
 return video;
}
world.addEventListener('pointerover',e=>{
 const id=e.target.closest('.card')?.dataset.id||'';
 if(id!==hovered){
  const previous=hovered;hovered=id;refreshHighlights(previous,id);
  clearTimeout(hoverTimer);
  const card=cards.get(id);
  if(card?.querySelector('.videoSurface'))hoverTimer=setTimeout(()=>{
   if(hovered===id&&card.isConnected&&card.near&&card.querySelector('.videoSurface')&&!drag&&!stage.classList.contains('cameraMoving'))cardPlayer(card,item(id));
  },320);
 }
});
world.addEventListener('pointerout',e=>{
 if(!e.relatedTarget?.closest?.('.card')&&hovered){const previous=hovered;hovered='';refreshHighlights(previous);}
});
world.ondblclick=e=>{const card=e.target.closest('.card');if(card&&!e.target.closest('button,input,textarea,video[controls],audio[controls]')){const n=item(card.dataset.id);if(n.kind==='note'&&(!n.status||n.status==='ready'))openNote(n);else edit(n);}};
world.onkeydown=e=>{if(e.key==='Enter'&&e.target.matches('.card'))edit(item(e.target.dataset.id));};
stage.addEventListener('wheel',e=>{if(noteResize.active()||drag){e.preventDefault();return;}if(e.target.closest('.dock,#createMenu,#nodeComposer,textarea,video[controls],audio[controls]')||(!e.ctrlKey&&e.target.matches('.selected .noteCopy')&&e.target.scrollHeight>e.target.clientHeight))return;e.preventDefault();const r=stage.getBoundingClientRect();
 const factor=e.deltaMode===1?16:e.deltaMode===2?stage.clientHeight:1;
 if(e.ctrlKey||e.metaKey||(!e.shiftKey&&Math.abs(e.deltaY)>=Math.abs(e.deltaX)*2)){
  const delta=Math.max(-180,Math.min(180,e.deltaY*factor));
  zoom(cam.z*Math.exp(-delta*(e.ctrlKey?.009:.0023)),e.clientX-r.left,e.clientY-r.top);
 }else{cam.x-=(e.shiftKey?e.deltaY:e.deltaX)*factor;cam.y-=e.shiftKey?0:e.deltaY*factor;movingCamera();remember();}
},{passive:false});
// Two fingers pan and zoom around the same world point.
const touches=new Map();let pinch;
function touchPair(){
 const [a,b]=touches.values(),r=stage.getBoundingClientRect();
 return {x:(a.x+b.x)/2-r.left,y:(a.y+b.y)/2-r.top,length:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
}
stage.addEventListener('pointerdown',e=>{
 if(noteResize.active()||e.pointerType!=='touch'||e.target.closest('.deskPanel,#nodeComposer,#createMenu,.dock,button,input,textarea,video[controls],audio[controls]'))return;
 touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(touches.size!==2)return;
 const t=touchPair();pinch={...t,z:cam.z,worldX:(t.x-cam.x)/cam.z,worldY:(t.y-cam.y)/cam.z};
 if(drag)endDrag({type:'pinch'});
 cancelWire();
 for(const id of touches.keys())stage.setPointerCapture(id);
 e.stopImmediatePropagation();
},true);
window.addEventListener('pointermove',e=>{
 if(!touches.has(e.pointerId))return;
 touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(!pinch||touches.size<2)return;
 const t=touchPair();cam.z=Math.max(minimumZoom,Math.min(4,pinch.z*t.length/pinch.length));
 cam.x=t.x-pinch.worldX*cam.z;cam.y=t.y-pinch.worldY*cam.z;movingCamera();
});
function endTouch(e){touches.delete(e.pointerId);if(pinch&&touches.size<2){pinch=null;remember();}}
window.addEventListener('pointerup',endTouch);window.addEventListener('pointercancel',endTouch);
$('#zoomRange').oninput=e=>zoom(minimumZoom*Math.pow(4/minimumZoom,Number(e.target.value)/1000));
$('#pointer').onclick=()=>setTool('select');$('#hand').onclick=()=>setTool('hand');$('#fit').onclick=()=>fit();
$('#zoomOut').onclick=()=>zoom(cam.z/1.2);$('#zoomIn').onclick=()=>zoom(cam.z*1.2);$('#zoom').onclick=()=>zoom(1);
function pop(title,body,wide=false){
 $('#modalTitle').textContent=title;$('#modalContent').innerHTML=body+'<div class="error" id="formError" role="alert"></div>';
 dialog.classList.toggle('wide',wide);if(!dialog.open)dialog.showModal();
}
$('#close').onclick=()=>dialog.close();dialog.onclick=e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}};
function formAction(fn){
 const f=$('#modalContent form');
 f.onsubmit=async e=>{e.preventDefault();if(f.dataset.busy)return;f.dataset.busy='1';const btn=f.querySelector('[type=submit]');btn.disabled=true;
 try{await fn(Object.fromEntries(new FormData(f)));}catch(err){if($('#formError'))$('#formError').textContent=err.message;else toast(err.message);}
 finally{btn.disabled=false;delete f.dataset.busy;}};
}
function closeDrawer(){drawer.hidden=true;libOpen=false;$('#navCanvas').classList.add('active');$('#navLib').classList.remove('active');}
function library(){
 const term=drawer.querySelector('input')?.value||'';
 libOpen=true;drawer.hidden=false;$('#navCanvas').classList.remove('active');$('#navLib').classList.add('active');
 drawer.innerHTML='<div class="modalHead"><h2>画布素材</h2><button class="iconBtn" aria-label="关闭素材库">'+icon('close')+'</button></div><input placeholder="查找素材或便签" aria-label="查找素材"><div class="items"></div>';
 drawer.querySelector('button').onclick=closeDrawer;const input=drawer.querySelector('input');input.value=term;
 function results(){const nodes=state.nodes.filter(n=>n.title.toLowerCase().includes(input.value.toLowerCase()));
 drawer.querySelector('.items').innerHTML=nodes.map(n=>'<button class="listBtn" data-id="'+n.id+'">'+mediaThumb(n)+'<span>'+safe(n.title)+'</span><small>'+titleOf(n)+'</small></button>').join('')||'<p class="muted">没有匹配的素材</p>';}
 input.oninput=results;results();drawer.querySelector('.items').onclick=e=>{const el=e.target.closest('[data-id]');if(el){closeDrawer();focusNode(item(el.dataset.id));}};
}
$('#navCanvas').onclick=closeDrawer;$('#navLib').onclick=()=>libOpen?closeDrawer():library();
async function switchBoard(id){
 await Promise.all([...cards.values()].filter(c=>c.desk).map(c=>c.desk.flush()));
 flushCameraSave();
 canvasActions.close();cancelWire();closeDrawer();if(drag)endDrag({type:'boardchange'});choose('');presence.select('');status('正在连接');state.board=id;vibe.switchBoard();ready=false;localStorage.setItem('ztv-board',id);history.replaceState(null,'','?board='+encodeURIComponent(id));
 await update(true);restore();
}
// Preferences don't change any nodes. Keep media, editors and the camera mounted.
async function saveLayout(url,body){
 ++readNo;
 try{
  const result=await request(url,'PUT',body);
  ++readNo;
  if(result.boards)state.boards=result.boards;
  if(result.finish)state.nodeFinish=result.finish;
 }catch(e){
  await update();
  throw e;
 }
}
const vibe=installVibe({state,request,toast,selectedText:()=>{
 const editor=editors.get(composerId);
 const field=editor?.form.elements.text||editor?.form.querySelector('textarea');
 if(!field||!editor.form.isConnected||field.readOnly||field.hidden)return '';
 const cfg=editor.draft().config;
 return cfg&&state.catalog[cfg.route]?.kind==='video'?videoPromptBody(field.value):field.value.trim();
}});
const projectMenu=installProjectMenu({state,request,saveLayout,switchBoard,toast,restartWorkspace,refreshKeys:()=>welcome.refreshKeys()});
function boards(){projectMenu.open(state.boards.length?'boards':'create');}
function note(){
 if(!state.board)return boards();
 pop('添加创作便签','<form class="fields"><label>标题<input name="title" required value="创作便签" maxlength="160"></label><label>内容<textarea name="text" rows="5" placeholder="写下镜头、对白或修改意见…" autofocus></textarea></label><div class="buttons"><button type="submit" class="primary">放到画布</button></div></form>');
 formAction(async d=>{const n=await mutate(()=>request('/api/note','POST',{...d,board:state.board,...at()}));choose(n.id);dialog.close();});
}
$('#navNote').onclick=note;
async function createDesk(sources=[],pos=at()){
 const b=state.board;
 const desk=await mutate(()=>request('/api/desks','POST',{board:b,sources,...pos}));
 if(state.board===b){dialog.close();edit(desk);}
}
function legacyCut(){
 roughcutEditor({state,pop,request,mutate,focusNode,toast,safe,mediaThumb});
}
$('#navCut').onclick=()=>{
 if(!state.board)return boards();
 closeDrawer();
 const desks=state.nodes.filter(n=>n.kind==='desk');
 const sources=[...selection].map(item).filter(n=>n?.file&&['video','image','audio'].includes(n.kind)).map(n=>n.id);
 if(!state.roughcut?.clips.length&&!sources.length&&desks.length===1)return edit(desks[0]);
 if(!state.roughcut?.clips.length&&!desks.length)return createDesk(sources).catch(e=>toast(e.message));
 pop('剪辑台','<div class="deskList">'+desks.map(n=>'<button class="action" data-desk="'+n.id+'">'+icon('scissors')+safe(n.title)+' · '+n.cut.picture.length+' 镜</button>').join('')+
 '<button class="primary" id="createDesk">'+icon('plus')+(sources.length?'用所选 '+sources.length+' 项素材新建':'新建剪辑台')+'</button>'+
 (state.roughcut?.clips.length?'<button class="action" id="legacyCut">打开原粗剪草稿</button>':'')+'</div>');
 for(const btn of dialog.querySelectorAll('[data-desk]'))btn.onclick=()=>{dialog.close();edit(item(btn.dataset.desk));};
 $('#createDesk').onclick=()=>createDesk(sources).catch(e=>toast(e.message));
 if($('#legacyCut'))$('#legacyCut').onclick=legacyCut;
};
async function toggleMJStyle(n,button){
 const ref='image:'+n.id,clear=state.mjStyle?.sref===ref;
 button.disabled=true;
 try{
  await mutate(()=>request('/api/boards/'+n.board+'/mj-style','PUT',{sref:clear?'':ref,sw:state.mjStyle?.sw??100}));
  toast(clear?'已取消画布 MJ 风格':'已设为画布 MJ 风格 · 后续生成自动引用，可在参数中调整');
 }catch(e){toast(e.message);}finally{button.disabled=false;}
}
function edit(n){
 if(!n)return;choose(n.id);
 if(n.kind==='desk'){focusNode(n);cards.get(n.id)?.desk.focus();return;}
 if(n.kind==='generator'){dialog.close();editors.get(n.id).showSettings(n.config.route!=='stitch');return;}
 const media=n.file?(n.kind==='image'?'<button type="button" class="detailImage" title="点击查看原图" aria-label="预览原始大小"><img class="detailMedia" alt="'+safe(n.title)+'" src="'+fileURL(n)+'"></button>':'<'+n.kind+' class="detailMedia" id="player" controls preload="metadata" src="'+fileURL(n)+'"></'+n.kind+'>'):'';
 const mj=n.config?.route==='midjourney';
 const trace=n.evaTrace, task=n.remote||trace?.task;
 const upstream=mj&&n.status==='failed'&&mjTaskCaption(n);
 const diagnostics=n.config?.route==='eva-banana'?[
  'EVA',n.config.ratio,n.config.resolution,n.config.background==='transparent'&&'透明背景',
  (n.inputSnapshot||[]).filter(edge=>edge.role==='image').length+' 张参考图',
  trace?.http&&'提交 HTTP '+trace.http,trace?.code&&'错误码 '+trace.code,trace?.requestId&&'请求 '+trace.requestId
 ]:mj?[
  mjName(n.config),
  n.config.mjAction!=='imagine'?'原任务操作':mjLines[n.config.model]?.endpoint??(['web','images'].includes(n.config.mjTransport)?'/v1/images/generations':'/midjourney/tasks'),
  n.evaSpeed||n.config.speed,n.config.ratio,n.config.resolution,
  (n.inputSnapshot||[]).filter(edge=>edge.role==='image').length+' 张输入图',
  trace?.http&&'提交 HTTP '+trace.http,trace?.code&&'错误码 '+trace.code,trace?.requestId&&'请求 '+trace.requestId,
  upstream&&'EVA 报告上游生成失败。请在 EVA 任务日志核对原单和退款记录。重新生成将创建新任务。'
 ]:[];
 const info=[titleOf(n),format(n),size(n),n.model,...diagnostics,task?'任务 '+task:'',n.credits!=null?n.credits+' 积分':''].filter(Boolean).map(safe).join(' · ');
 pop(n.kind==='note'?'编辑便签':'素材详情','<form class="fields">'+media+'<p class="muted">'+info+'</p>'+(n.error?'<p class="error">'+safe(n.error)+'</p>':'')+'<label>名称<input name="title" required maxlength="160" value="'+safe(n.title)+'"></label><label>'+(n.kind==='note'?'内容':'创作记录')+'<textarea name="text" rows="3">'+safe(n.text)+'</textarea></label><div class="buttons"><button type="button" class="danger left" id="remove">移除节点</button>'+(n.file?'<a class="action" download="'+safe(n.title)+'.'+safe(format(n).toLowerCase())+'" href="'+fileURL(n)+'">下载原文件</a>':'')+'<button type="submit" class="primary">保存修改</button></div></form>'+(n.kind==='image'&&n.file?'<hr class="rule"><button class="action" id="fromImage">'+icon('spark')+'用作生成参考图</button>':'')+(n.kind==='video'&&n.file&&state.trim?'<hr class="rule"><h3>裁剪片段</h3><div class="row"><label>入点（秒）<input id="start" type="number" step="0.01" min="0" value="0"></label><label>出点（秒）<input id="end" type="number" step="0.01" min="0"></label><button class="action" id="trim">'+icon('scissors')+'裁成新片段</button></div>':''),n.kind!=='note');
 formAction(async d=>{await mutate(()=>request('/api/nodes/'+n.id,'PATCH',{...d,version:n.version}));dialog.close();});
 $('#remove').onclick=()=>removeNode(n);
 if($('#fromImage')){
  const ref=$('#fromImage'),preview=dialog.querySelector('.detailImage');
  const original=document.createElement('button');
  original.type='button';original.className='action';original.id='viewOriginal';
  original.innerHTML=icon('search')+'查看原图';
  dialog.querySelector('a[download]').before(original);
  original.onclick=preview.onclick=()=>openImageViewer(preview.querySelector('img'),format(n),size(n));
  ref.onclick=()=>generate(n.id);
  if(n.config?.route==='midjourney'){
   const style=n.config.sref||n.text?.match(/(?:^|\s)--sref\s+(\d+)(?=\s|$)/i)?.[1];
   const code=/^\d{1,30}$/.test(style);
   if(style&&style!=='off'){
    const label=document.createElement('p');label.className='muted';
    const name=code?style:style.startsWith('image:')?(item(style.slice(6))?.title||'原图不可用'):'图片直链';
    label.textContent='风格参考 · '+name+'  /  权重 '+(n.config.sw??n.text?.match(/(?:^|\s)--sw\s+(\d+)/i)?.[1]??100);
    dialog.querySelector('.fields .muted').after(label);
    if(code){
     const copy=document.createElement('button');copy.type='button';copy.className='action';copy.textContent='复制风格码';
     copy.onclick=async()=>{try{await navigator.clipboard.writeText(style);copy.textContent='已复制';}catch{copy.textContent='复制失败';}};
     label.append(' ',copy);
    }
   }
   if(n.remote&&Number.isInteger(n.evaIndex)){
    const button=document.createElement('button');button.type='button';button.className='action';
    const refresh=()=>{button.innerHTML=icon('palette')+(state.mjStyle?.sref==='image:'+n.id?'取消本画布 MJ 风格参考':'设为本画布 MJ 风格参考');};
    refresh();button.onclick=async()=>{await toggleMJStyle(n,button);refresh();};
    dialog.querySelector('.fields .muted').after(button);
   }
  }
  if(state.catalog['banana-upscale']){
   const button=document.createElement('button');button.type='button';button.className='action';
   button.innerHTML=icon('upscale')+safe(state.catalog['banana-upscale'].label);
   button.onclick=()=>generate(n.id,'banana-upscale');ref.after(button);
  }
 }
 if(n.modelOriginal){
  const link=document.createElement('a');link.className='action';link.textContent='下载模型原版';
  link.href=fileURL(n.modelOriginal);link.download=n.title+' · 模型原版.'+n.modelOriginal.file.split('.').pop();
  dialog.querySelector('a[download]')?.after(link);
 }
 if($('#trim')){
  $('#player').onloadedmetadata=e=>{if(Number.isFinite(e.target.duration))$('#end').value=Math.floor(e.target.duration*100)/100;};
  $('#trim').onclick=async e=>{const btn=e.currentTarget;btn.disabled=true;btn.textContent='正在裁剪…';try{const clip=await mutate(()=>request('/api/nodes/'+n.id+'/trim','POST',{start:Number($('#start').value),end:Number($('#end').value)}));dialog.close();focusNode(clip);toast('新片段已放到画布');}catch(err){$('#formError').textContent=err.message;}finally{btn.disabled=false;btn.textContent='裁成新片段';}};
 }
}
function deleteNode(n){
 return mutate(()=>request('/api/nodes/'+n.id,'DELETE'));
}
function removeNode(n){pop('从画布移除','<div class="fields"><p>从当前画布移除「'+safe(n.title)+'」？</p><div class="buttons"><button class="action" id="cancelRemove">取消</button><button class="primary" id="confirmRemove">移除</button></div></div>');$('#cancelRemove').onclick=()=>edit(n);$('#confirmRemove').onclick=async()=>{try{await deleteNode(n);dialog.close();}catch(e){$('#formError').textContent=e.message;}};}
function curve(x,y,ex,ey){
 const dx=Math.max(44,Math.abs(ex-x)*.46);
 return 'M'+x+' '+y+' C'+(x+dx)+' '+y+' '+(ex-dx)+' '+ey+' '+ex+' '+ey;
}
const wireTool=wirePicker({stage,layer:edgeLayer,icon,curve,
 read:()=>({nodes:state.nodes,geometry,item,camera:cam,
  enabled:ready&&!drag&&!mutation&&!wire&&!space&&tool==='select'&&!noteResize.active()&&
   !stage.classList.contains('cameraMoving')&&!document.querySelector('dialog[open],#createMenu:not([hidden])')}),
 async disconnect({source,target,role,parent}){
  try{
   const board=state.board;
   stage.focus({preventScroll:true});
   if(target.kind==='desk'&&!parent){
    // Keep this edit in the desk's own undo stack, including trimmed and split clips.
    const card=cards.get(target.id);
    if(!card.desk)mountCard(card,target,true);
    await mutate(()=>card.desk.disconnectSource(source.id));
    if(state.board===board)toast('素材已断开，可在剪辑台撤销');
    return;
   }
   await mutate(()=>request('/api/boards/'+board+'/disconnect','POST',{
    source:source.id,target:target.id,version:target.version,role,parent
   }));
   if(state.board===board)toast('已断开连线，按 '+(/Mac/.test(navigator.platform)?'⌘Z':'Ctrl+Z')+' 撤销');
  }catch(error){toast(error.message);}
 }
});
function positionOf(n){
 const start=drag?.moved&&!drag.copy&&drag.items?.get(n.id);
 return start?{x:start.x+Math.round(drag.dx/drag.camera.z),y:start.y+Math.round(drag.dy/drag.camera.z)}:n;
}
function positionEdge(edge){
 if(desktop)return;
 const {path,source,target}=edge;
 const a=positionOf(source),b=positionOf(target),src=geometry(source),dst=geometry(target);
 const shape=curve(a.x+src.w,a.y+(src.h+25)/2,b.x,b.y+(dst.h+25)/2);
 if(shape!==edge.shape){path.setAttribute('d',shape);edge.shape=shape;}
}
function highlightEdge({path,source,target}){
 const active=selection.has(source.id)||selection.has(target.id)||source.id===hovered||target.id===hovered;
 path.classList.toggle('highlight',active);
}
function refreshHighlights(...ids){
 if(desktop){desktop.emphasis();return;}
 for(const id of ids)for(const edge of edgeIndex.get(id)||[])highlightEdge(edge);
}
function drawEdges(){
 wireTool.invalidate();
 if(desktop){positionWire();return;}
 const fragment=document.createDocumentFragment(),seen=new Set();
 edgeIndex.clear();
 for(const target of state.nodes){
  const refs=(target.inputs||[]).map(edge=>edge.source);
  if(target.parent)refs.push(target.parent);
  for(const [index,id] of refs.entries()){
   const source=item(id);if(!source)continue;
   const key=target.id+':'+index+':'+id;seen.add(key);
   let edge=edgesByKey.get(key);
   if(!edge){
    edge={path:document.createElementNS(svgNS,'path')};edgesByKey.set(key,edge);fragment.append(edge.path);
   }
   edge.source=source;edge.target=target;
   for(const end of [source.id,target.id]){
    if(!edgeIndex.has(end))edgeIndex.set(end,[]);
    edgeIndex.get(end).push(edge);
   }
   positionEdge(edge);highlightEdge(edge);
  }
 }
 for(const [key,edge] of edgesByKey)if(!seen.has(key)){edge.path.remove();edgesByKey.delete(key);}
 edgeLayer.insertBefore(fragment,wirePath||null);positionWire();
}
function positionWire(){
 if(!wire)return;
 const n=item(wire.source);if(!n)return;
 if(!wirePath){wirePath=document.createElementNS(svgNS,'path');wirePath.classList.add('pending');edgeLayer.append(wirePath);}
 const src=positionOf(n),{w,h}=geometry(n);
 wirePath.setAttribute('d',curve(src.x+w,src.y+(h+25)/2,wire.x,wire.y));
}
function cancelWire(){wire=null;stage.classList.remove('wiring');wirePath?.remove();wirePath=null;}
function startWire(n,event){
 wireTool.hide();
 stage.focus({preventScroll:true});
 wire={source:n.id,x:n.x+geometry(n).w+35,y:n.y+(geometry(n).h+25)/2,pointer:event?.pointerId,startX:event?.clientX,startY:event?.clientY};
 stage.classList.add('wiring');choose(n.id);positionWire();
}
async function finishWire(target,laneId){
 if(!wire)return;
 const src=item(wire.source);cancelWire();
 if(!src||!target)return;
 if(target.kind==='desk'){
  try{
    const editor=cards.get(target.id)?.desk;
    await editor?.flush();
    const latest=await request('/api/state?board='+encodeURIComponent(target.board));
    const node=latest.nodes.find(n=>n.id===target.id);
    if(!node)throw Error('剪辑台已移除');
    const selectedTrack=laneId?.replace(/^original-/,'')||editor?.selectedLane;
    const kind=node.cut.lanes?.find(l=>l.id===selectedTrack)?.kind||selectedTrack;
    const compatible=(src.kind==='audio')===(kind==='voice'||kind==='music');
    if(laneId&&!compatible)throw Error('请选择与素材类型相符的轨道');
    const track=compatible?selectedTrack:undefined;
    const result=await mutate(()=>request('/api/desks/'+target.id+'/inputs','POST',{source:src.id,revision:node.cut.revision,track}));
    if(state.board===result.board){
     choose(result.id);cards.get(result.id)?.desk.selectSource(src.id,track);
     stage.focus({preventScroll:true});
    }
  }
  catch(err){toast(err.message);}return;
 }
 if(target.kind!=='generator')return;
 const route=state.catalog[target.config.route];
 if(route.klingReferences&&!route.models.includes(target.config.model))return toast('请在参数中先为旧节点选择可灵线路');
 const roles=inputRoles(src,route,state.catalog);
 if(!roles.length)return toast('当前模型不支持这种输入。可在节点设置中切换接口。');
 const role=route.exclusiveFrames?availableRoles(src,route,state.catalog,target.inputs)[0]:roles[0];
 if(!role&&route.klingReferences){
  if(target.inputs.some(e=>e.source===src.id))return toast('这项输入已经接入');
  return toast(target.inputs.some(e=>e.role==='image')?'可灵最多接入 9 张参考图':'已指定首尾帧，可在参数中改为多图参考');
 }
 if(!role&&route.exclusiveFrames)return toast('请检查输入用途，首尾帧各限一张且不能混用其他参考素材');
 if(!role)return toast('这项输入已经接入');
 if(target.inputs.some(e=>e.source===src.id&&e.role===role))return toast('这项输入已经接入');
 try{
   await mutate(()=>request('/api/generators/'+target.id+'/inputs','POST',{source:src.id,role,version:target.version}));
   toast('已接入「'+target.title+'」');
 }catch(err){toast(err.message);}
}
world.addEventListener('pointerdown',e=>{
 const b=e.target.closest('.socket');if(!b||e.button!==0)return;
 e.stopPropagation();
 if(b.classList.contains('out')){startWire(item(b.closest('.card').dataset.id),e);b.setPointerCapture(e.pointerId);}
});
window.addEventListener('pointermove',e=>{
 if(!wire)return;
 const r=stage.getBoundingClientRect();wire.x=(e.clientX-r.left-cam.x)/cam.z;wire.y=(e.clientY-r.top-cam.y)/cam.z;positionWire();
});
window.addEventListener('pointerup',e=>{
 if(!wire||wire.pointer!==e.pointerId)return;
 const moved=Math.hypot(e.clientX-wire.startX,e.clientY-wire.startY)>5;
 wire.pointer=null;
 if(!moved){toast('点目标节点左侧接点完成连线，Esc 取消');return;}
 const target=document.elementFromPoint(e.clientX,e.clientY),card=target?.closest('.kind-generator,.kind-desk');
 if(card){finishWire(item(card.dataset.id),target.closest('[data-lane]')?.dataset.lane);return;}
 const source=item(wire.source);cancelWire();
 if(source&&target?.closest('#stage')&&!target.closest('.card,.dock,#nodeComposer,#createMenu,button,canvas')){
  const candidates=['wan-auto','h3-auto','eva-happywan','grs-happywan','muse','kling','eva-magi','banana','eva-banana','banana-upscale','stitch','eva-indextts2','eva-seed-audio','eva-music','midjourney','suno','suno-extend','suno-separate'].filter(route=>state.catalog[route]);
  const routes=candidates.filter(route=>inputRoles(source,state.catalog[route],state.catalog).length);
  if(source.file&&['video','image','audio'].includes(source.kind))routes.push('desk');
  canvasActions.fromWire(e,source.id,routes);
 }
});
window.addEventListener('pointercancel',cancelWire);
let creatingNode=false;
async function generate(ref='',route='wan-auto',anchor=null,openPrompt=false){
 if(!state.board)return boards();
 if(creatingNode)return;
 if(!state.catalog[route])return toast('请重新启动新版工作台以使用该节点');
 const b=state.board,src=item(ref), inputs=[];
 if(ref&&!src)return toast('来源节点已移除');
 const batch=route==='stitch'&&selection.size>1&&(!ref||selection.has(ref));
 if(batch){
   for(const id of selection){
    const n=item(id);
    if(n?.kind==='image'&&n.file)inputs.push({source:id,role:'image'});
   }
   if(inputs.length!==selection.size)return toast('请仅选择已就绪的图片');
   if(inputs.length>state.catalog.stitch.image)return toast('一次最多拼接 '+state.catalog.stitch.image+' 张图片');
 }else if(src&&(!src.status||src.status==='ready')){
   const role=inputRoles(src,state.catalog[route],state.catalog)[0];
   if(role)inputs.push({source:src.id,role});
 }
 const images=batch?inputs.map(e=>item(e.source)):[];
 const pos=anchor??(batch?{x:Math.max(...images.map(n=>n.x+geometry(n).w))+90,y:Math.min(...images.map(n=>n.y))}:src?{x:src.x+405,y:src.y}:at());
 if(!anchor)while(state.nodes.some(n=>Math.abs(n.x-pos.x)<355&&Math.abs(n.y-pos.y)<275))pos.y+=295;
 creatingNode=true;
 try{
   const title=anchor||openPrompt?({wan:'视频生成',banana:'图像生成',music:'音乐生成'})[route]:undefined;
   const config={route,...state.catalog[route].defaults};
   if(route==='wan-auto'&&state.eva&&!state.grs)config.resolution='720p';
   if(batch&&[3,4,6].includes(images.length))config.layout='grid'+images.length;
   const node=await mutate(()=>request('/api/generators','POST',{board:b,inputs,...pos,config,title}));
   if(state.board===b){
    dialog.close();
    if(openPrompt)focusPrompt(node);
    else if(anchor)choose(node.id);
    else focusNode(node);
    toast('已添加'+(state.catalog[route].label+'节点'));
   }
 }catch(err){toast(err.message);}finally{creatingNode=false;}
}
function quickGenerate(route,emptyBoard=false){
 if(!ready||creatingNode)return;
 closeDrawer();
 if(emptyBoard&&route==='banana'&&state.eva)route='eva-banana';
 if(route==='eva-happywan'&&!state.eva)route=state.grs?'grs-happywan':route;
 return generate(selected,route,null,true);
}
function focusPrompt(node){
 choose(node.id);
 if(composerId!==node.id)return;
 // Frame the new card together with its editor, even after panning an empty board.
 const {w,h}=geometry(node),room=stage.clientHeight-composer.offsetHeight-75;
 cam.z=Math.min(1,(stage.clientWidth-36)/w,Math.max(.45,(room-40)/h));
 cam.x=Math.max(10,(stage.clientWidth-Math.max(w*cam.z,composer.offsetWidth))/2)-node.x*cam.z;
 cam.y=Math.max(12,(room-h*cam.z)/2)-node.y*cam.z;
 applyCamera();remember();
 composer.querySelector(node.config.route==='stitch'?'.stitchTool .editStitch':'textarea[name="text"]')?.focus({preventScroll:true});
}
async function upload(files,pos,b=state.board){
 if(!state.board){boards();return;}
 let i=0,last;const errors=[];
 await mutate(async()=>{for(const f of files){const col=i%3,row=Math.floor(i/3),q=new URLSearchParams({board:b,name:f.name,x:pos.x+col*395,y:pos.y+row*310});try{last=await request('/api/upload?'+q,'POST',f,true);i++;}catch(e){errors.push(f.name+'：'+e.message);}}});
 if(b!==state.board)return;
 if(last)choose(last.id);toast([i?'已导入 '+i+' 个素材':'',...errors].filter(Boolean).join(' · '));
}
let fileTarget;
function pickFiles(pos=at()){
 if(!state.board)return boards();
 fileTarget={board:state.board,pos};$('#files').click();
}
$('#upload').onclick=()=>pickFiles();
$('#files').onchange=e=>{const files=[...e.target.files];e.target.value='';if(fileTarget&&files.length)upload(files,fileTarget.pos,fileTarget.board).catch(err=>toast(err.message));fileTarget=null;};
stage.ondragover=e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();stage.classList.add('drop');}};
stage.ondragleave=()=>stage.classList.remove('drop');
stage.ondrop=e=>{e.preventDefault();stage.classList.remove('drop');const r=stage.getBoundingClientRect();upload([...e.dataTransfer.files],at(e.clientX-r.left,e.clientY-r.top)).catch(err=>toast(err.message));};
$('#bridge').onclick=()=>pop('Agent 接入','<div class="fields"><p class="muted">在当前项目的 Codex 对话里，可以直接说“把生成的素材放到重子工作台画布”或“找一首科幻悬疑开源配乐直接放进画布”。导入完成后，画布会自动同步。</p><label>本机接口<code>'+safe(location.origin)+'/api/state</code></label><label>当前画布 ID<code>'+safe(state.board)+'</code></label><label>Agent 工具<code>zhongzi-tv / import_asset · search_open_audio · add_open_audio</code></label></div>');
const openAudio=pos=>openAudioModal({state,pop,request,mutate,focusNode,toast,safe,pos});
function copyNodes(nodes=state.nodes.filter(n=>selection.has(n.id))){
 if(!selection.size||drag||wire||noteResize.active()||!ready)return null;
 if(!nodes.length)return null;
 if(nodes.some(n=>['submitting','running'].includes(n.status))){
  toast('请等待生成完成，或只复制生成节点');return null;
 }
 const entries=nodes.map(n=>{
  const editor=editors.get(n.id);
  const draft=editor?.dirty()?editor.draft():undefined;
  return {id:n.id,version:n.version,draft};
 });
 const desks=nodes.map(n=>cards.get(n.id)?.desk).filter(Boolean);
 const board=state.board;
 async function capture(){
  if(desks.length){
   // A desk's autosave may have just finished between two state polls.
   await Promise.all(desks.map(d=>d.flush()));
   const latest=await request('/api/state?board='+encodeURIComponent(board));
   const versions=new Map(latest.nodes.filter(n=>n.kind==='desk').map(n=>[n.id,n.version]));
   for(const entry of entries)if(versions.has(entry.id))entry.version=versions.get(entry.id);
  }
  return entries;
 }
 return {entries:capture,x:Math.min(...nodes.map(n=>n.x)),y:Math.min(...nodes.map(n=>n.y))};
}
const canvasActions=installCanvasActions({stage,state,at,request,mutate,choose,copyNodes,selectCopies:ids=>setSelection(new Set(ids)),openNote,generate,createDesk,upload,pickFiles,openAudio,closeDrawer,toast});
window.addEventListener('keydown',e=>{
 if(e.defaultPrevented||e.isComposing||e.keyCode===229||e.altKey||!(e.metaKey||e.ctrlKey))return;
 const key=e.key.toLowerCase();
 const action=key==='z'?(e.shiftKey?'redo':'undo'):key==='y'&&e.ctrlKey&&!e.shiftKey?'redo':null;
 if(action&&!e.repeat&&canvasShortcut(action,e.target))e.preventDefault();
});
window.addEventListener('keydown',e=>{if(e.defaultPrevented||e.isComposing||document.querySelector('dialog[open],#projectMenu:not([hidden])')||e.target.closest('.deskPanel,input,textarea,select,[contenteditable],audio[controls],video[controls],#createMenu,#nodeComposer'))return;
 if(e.key==='Escape'){if(drag){endDrag({type:'escape'});return;}cancelWire();closeDrawer();choose('');}if(e.code==='Space'&&!e.target.closest('#empty button')){space=true;stage.classList.add('hand');e.preventDefault();}
 if(e.metaKey||e.ctrlKey||e.altKey)return;
 if(e.key==='Backspace'||e.key==='Delete'){
  const card=e.target.closest('.card');
  if(e.shiftKey||e.keyCode===229||!drawer.hidden)return;
  if(e.target!==document.body&&e.target!==stage&&(!card||!selection.has(card.dataset.id)))return;
  e.preventDefault();
  if(!selection.size||e.repeat||mutation||drag||wire)return;
  const nodes=[...selection].map(id=>item(id));
  const removal=nodes.length===1?deleteNode(nodes[0]):mutate(()=>request('/api/boards/'+state.board+'/selection/delete','POST',{nodes:nodes.map(n=>({id:n.id,version:n.version}))}));
  removal.then(()=>toast(nodes.length===1?'已删除「'+nodes[0].title+'」':'已删除 '+nodes.length+' 个节点')).catch(err=>toast(err.message));
  return;
 }
 if(e.key.toLowerCase()==='f')fit();if(e.key.toLowerCase()==='v')setTool('select');if(e.key.toLowerCase()==='h')setTool('hand');
});
window.addEventListener('keyup',e=>{if(e.code==='Space'){space=false;setTool(tool);}});
window.addEventListener('blur',()=>{space=false;setTool(tool);});
let stageSize;
new ResizeObserver(()=>{
 const w=stage.clientWidth,h=stage.clientHeight;
 for(const n of state.nodes)if(n.kind==='desk'&&(!n.width||!n.height)){
  const card=cards.get(n.id);
  if(card?.desk)card.desk.sync(n);
  else if(card&&!card.hasChildNodes()){
   card.nodeWidth=card.nodeHeight=0;
   if(!n.width)card.style.width=Math.max(380,Math.min(780,w-40))+'px';
   if(!n.height)card.style.height=(27+Math.max(320,Math.min(500,h-100)))+'px';
  }
 }
 const previous=stageSize;
 stageSize={w,h};
 if(previous&&ready){cam.x+=(w-previous.w)/2;cam.y+=(h-previous.h)/2;applyCamera();remember();}
 positionComposer();
}).observe(stage);
if(desktop){
 desktop.bind(()=>({stage,nodes:state.nodes,board:state.board,camera:cam,geometry,selected:selection,hover:hovered,drag}));
}
if(!window.webkit?.messageHandlers?.workspaceFolders){
 window.addEventListener('beforeunload',event=>{
  if(mutation||[...editors.values()].some(editor=>editor.dirty())||[...cards.values()].some(card=>card.desk?.unsaved)){
   event.preventDefault();event.returnValue='';
  }
 });
}
if(window.webkit?.messageHandlers||desktop){
 window.canvasShortcut=canvasShortcut;
 window.prepareStudioClose=async()=>{
  flushCameraSave();
  if(mutation)throw Error('操作正在保存，请稍后再关闭。');
  await Promise.all([...cards.values()].filter(card=>card.desk).map(card=>card.desk.flush()));
  return [...editors.values()].some(editor=>editor.dirty());
 };
}
if(desktop){
 // WebKit emits gesture events for Mac trackpad pinch.
 let startZoom;
 stage.addEventListener('gesturestart',e=>{
  if(e.target.closest('.deskPanel,#nodeComposer'))return;
  startZoom=cam.z;e.preventDefault();
 });
 stage.addEventListener('gesturechange',e=>{
  if(startZoom===undefined)return;
  const r=stage.getBoundingClientRect();
  zoom(startZoom*e.scale,e.clientX-r.left,e.clientY-r.top);e.preventDefault();
 });
 stage.addEventListener('gestureend',()=>{startZoom=undefined;});
}
const welcome=installWelcome({state,request,update,onEnter:()=>{
 if(!state.boards.length)boards();else openLinkedCut();
}});
async function boot(){
 try{await update(true);}catch{state.board='';await update(true);}
 restore();welcome.show();
}
function openLinkedCut(){
 if(!state.board||document.querySelector('dialog[open]'))return;
 if(location.hash==='#roughcut')legacyCut();
 const match=/^#(desk|node)=([\w-]+)$/.exec(location.hash);
 if(match){
  const n=item(match[2]);
  if(n&&(match[1]==='node'||n.kind==='desk')){focusNode(n);edit(n);}
 }
}
window.addEventListener('hashchange',openLinkedCut);
dialog.addEventListener('close',()=>{
 if(location.hash==='#roughcut')history.replaceState(null,'',location.pathname+location.search);
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)update();});
boot().catch(err=>toast(err.message));setInterval(()=>{if(!document.hidden)update();},1600);
