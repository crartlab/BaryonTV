import {icon} from './icons.js';
import {claudeKeyLabel,configureClaude,usageLabel} from './prompt-optimizer.js';

export function installVibe({state,request,toast,selectedText}){
 const toggle=document.querySelector('#vibeToggle');
 const panel=document.createElement('aside');
 panel.id='vibePanel';panel.hidden=true;panel.className='optimizer';
 panel.setAttribute('aria-label','Agent');
 panel.innerHTML=`
  <div class="optHead"><strong>${icon('spark')}Agent</strong><span class="chatBoard"></span>
   <button class="optClose" aria-label="关闭 Agent">${icon('close')}</button></div>
  <div class="chatNav">
   <select aria-label="画布对话"></select><button class="chatNew">${icon('plus')}新对话</button>
  </div>
  <div class="chatModel"><b></b><span></span></div>
  <div class="optConnection"><span role="status"></span><button class="optSetup">配置专属 Key</button></div>
  <div class="chatLog" role="log" aria-label="对话记录"></div>
  <div class="optBottom">
   <div class="optError" role="alert" hidden></div>
   <div class="optCompose">
    <textarea maxlength="24000" rows="4" aria-label="给 Agent 发消息" placeholder="说说你的创作想法，或引用节点提示词…"></textarea>
    <div class="optActions"><button class="chatQuote">${icon('link')}引用当前提示词</button><button class="primary optSend">发送 ↗</button></div>
   </div>
   <div class="optFine">对话保存在本机。仅发送本对话文字，最多带入最近 12 轮。</div>
  </div>`;
 document.body.append(panel);
 const q=s=>panel.querySelector(s);
 const select=q('select'),log=q('.chatLog'),input=q('textarea'),send=q('.optSend'),error=q('.optError');
 const drafts=new Map(),sending=new Map();
 let board='',current=null,revision=0,timer;
 const path=id=>'/api/boards/'+encodeURIComponent(id)+'/vibe';
 const storage=id=>'ztv-agent:'+id;
 function message(text){error.hidden=!text;error.textContent=text||'';}
 function controls(){
  const pending=current?.pending||sending.has(current?.id);
  send.disabled=!(state.claude||state.eva)||!current||pending||!input.value.trim()||state.board!==board;
  input.disabled=q('.chatQuote').disabled=!current||!!pending;
  select.disabled=q('.chatNew').disabled=!current;
 }
 function showKey(){
  const info=q('.optConnection span');
  info.textContent=claudeKeyLabel(state);
  info.classList.toggle('warn',!(state.claude||state.eva));
  controls();
 }
 function line(cls,text){
  const block=document.createElement('div');block.className=cls;block.textContent=text;log.append(block);return block;
 }
 function render(){
  log.replaceChildren();
  for(const {prompt,reply,usage} of current.turns){
   line('optMessage',prompt);
   const head=line('optReplyHead','Claude Opus 5.6');
   const copy=document.createElement('button');copy.className='optCopy';copy.textContent='复制';
   copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(reply);copy.textContent='已复制';}catch{toast('请选中回复，使用系统复制命令。');}
   };
   head.append(copy);
   line('chatReply',reply);
   const label=usageLabel(usage);if(label)line('optUsage',label);
  }
  const prompt=sending.get(current.id);
  if(current.pending||prompt){
   if(prompt)line('optMessage',prompt);
   line('optStatus','Opus 5.6 正在回复…');
  }else if(!current.turns.length){
   const intro=line('chatIntro','');
   intro.innerHTML=`<span>${icon('spark')}</span><b>这张画布，想从哪里开始？</b>
    <p>一起推敲分镜、改写提示词，或聊聊剪辑节奏。</p>`;
  }
  input.value=drafts.get(current.id)||'';
  controls();log.scrollTop=log.scrollHeight;
 }
 function show(data){
  current=data;
  select.replaceChildren(...data.threads.map((t,i)=>new Option(t.caption||(i?'新对话 '+(i+1):'默认对话'),t.id)));
  select.value=data.id;
  try{localStorage.setItem(storage(board),data.id);}catch{}
  render();
  clearTimeout(timer);
  if(data.pending&&!sending.has(data.id))timer=setTimeout(()=>load('open',data.id),1800);
 }
 async function load(action,id){
  clearTimeout(timer);
  const token=++revision,previous=current;
  current=null;controls();message('');
  try{
   const data=await request(path(board),'POST',{action,id});
   if(token!==revision)return;
   show(data);
   if(!data.pending)input.focus({preventScroll:true});
  }catch(e){
   if(token!==revision)return;
   current=previous;
   if(previous)select.value=previous.id;
   controls();message(e.message);
  }
 }
 function switchBoard(){
  ++revision;clearTimeout(timer);current=null;board='';
  log.replaceChildren();select.replaceChildren();input.value='';q('.chatBoard').textContent='';
  message('');controls();
 }
 function sync(){
  const model=state.claudeModels?.find(m=>m.id===state.vibeModel);
  toggle.hidden=!model;
  if(panel.hidden)return;
  if(!model||!state.board){hide();return;}
  if(board!==state.board)switchBoard();
  q('.chatBoard').textContent=state.boards.find(b=>b.id===state.board)?.title||'';
  q('.chatModel b').textContent='Claude '+model.name+' · EVA';
  q('.chatModel span').textContent='每百万 Token　输入 ¥'+model.input.toFixed(2)+' / 输出 ¥'+model.output.toFixed(2);
  showKey();
  if(board===state.board)return;
  board=state.board;
  let id;try{id=localStorage.getItem(storage(board));}catch{}
  load('open',id);
 }
 function hide(){
  switchBoard();panel.hidden=true;toggle.setAttribute('aria-expanded','false');
  document.body.classList.remove('vibeOpen');
 }
 toggle.onclick=()=>{
  if(!panel.hidden){hide();return;}
  if(!state.board){toast('请先打开或新建一张画布');return;}
  panel.hidden=false;toggle.setAttribute('aria-expanded','true');
  document.body.classList.add('vibeOpen');sync();
 };
 send.title='发送（⌘ / Ctrl + Enter）';
 q('.optClose').onclick=hide;
 q('.optSetup').onclick=configureClaude;
 document.addEventListener('eva-keys-changed',()=>{if(!panel.hidden)showKey();});
 select.onchange=()=>load('open',select.value);
 q('.chatNew').onclick=()=>load('new');
 input.oninput=()=>{
  if(current){
   if(input.value)drafts.set(current.id,input.value);else drafts.delete(current.id);
   message('');controls();
  }
 };
 q('.chatQuote').onclick=()=>{
  const text=selectedText();
  if(!text){message('请先打开有文字的节点编辑框。');return;}
  const quote=(input.value?'\n\n':'')+'【当前提示词】\n'+text+'\n\n';
  if(input.value.length+quote.length>input.maxLength){message('文字太长，请选取需要的部分粘贴。');return;}
  input.value+=quote;input.oninput();input.focus();input.scrollTop=input.scrollHeight;
 };
 panel.onkeydown=e=>{
  e.stopPropagation();
  if(e.isComposing)return;
  if(e.key==='Escape'){hide();toggle.focus();}
  if(e.target===input&&e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();send.click();}
 };
 send.onclick=async()=>{
  if(send.disabled||!current||sending.has(current.id)||state.board!==board)return;
  const {id,turns}=current,text=input.value.trim(),owner=board;
  sending.set(id,text);drafts.delete(id);message('');render();
  try{
   const data=await request(path(owner),'POST',{action:'send',id,text,version:turns.length});
   sending.delete(id);
   if(board===owner&&current?.id===id)show(data);
  }catch(e){
   sending.delete(id);drafts.set(id,text);
   if(board===owner&&current?.id===id){current.pending=false;render();message(e.message);}
   else toast('Agent 请求失败，已保留未发送的文字');
  }
 };
 return {sync,switchBoard};
}
