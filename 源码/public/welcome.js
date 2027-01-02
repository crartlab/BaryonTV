export function installWelcome({state,request,update,onEnter}){
 const dialog=document.querySelector('#welcome');
 const qr=dialog.querySelector('.supportQR');
 const providers=[...dialog.querySelectorAll('details[data-provider]')].map(details=>{
  const id=details.dataset.provider, form=details.querySelector('form');
  const feedback=details.querySelector('.keyFeedback');
  const saved=document.createElement('div');saved.className='keySaved';saved.hidden=true;
  saved.innerHTML='<span class="keyMask" role="img" aria-label="已隐藏的 API Key">••••••••••••</span><button type="button" class="action copyKey">复制 Key</button><button type="button" class="action replaceKey">更换</button>';
  form.before(saved);form.after(feedback);
  return {id,details,form,key:form.elements.apiKey,label:{claude:'Claude 专属 EVA Key',eva:'EVA API Key',grs:'GRS AI Key'}[id],
    hint:details.querySelector('.keyHint'),feedback,saved,copy:saved.querySelector('.copyKey'),replace:saved.querySelector('.replaceKey'),
    instructions:details.querySelector('.envInstructions'),editing:false};
 });
 const usage=dialog.querySelector('.welcomeUsage'),prompt=usage.querySelector('.setupPrompt');
 const copyStatus=usage.querySelector('.setupFeedback');
 let first=true;
 async function loadCopy(){
  try{
   const response=await fetch('/announcement.json',{cache:'no-cache'});
   if(!response.ok)return;
   const copy=await response.json();
   for(const element of dialog.querySelectorAll('[data-copy]')){
    const field=element.dataset.copy;
    if(typeof copy[field]==='string'&&copy[field].trim())element.textContent=copy[field];
   }
   for(const link of document.querySelectorAll('[data-dashboard]')){
    const url=copy.dashboardURLs?.[link.dataset.dashboard];
    if(typeof url==='string'&&url.startsWith('https://')){
     link.href=url;link.removeAttribute('aria-disabled');
     if(link.hasAttribute('aria-label'))link.title=link.getAttribute('aria-label');
    }
   }
   const img=qr.querySelector('img');
   if(copy.showSupportQR===true){
    img.onload=()=>{qr.hidden=false;};
    img.onerror=()=>{qr.hidden=true;};
    if(!img.hasAttribute('src')||!img.naturalWidth)img.src=qr.href;
    else qr.hidden=false;
   }else qr.hidden=true;
   if(prompt&&typeof copy.setupPrompt==='string'&&copy.setupPrompt.trim()){
    prompt.textContent=copy.setupPrompt.trim();
    usage.hidden=false;
   }
  }catch{/* The announcement also works offline with its built-in copy. */}
 }
 function keyState(){
  for(const p of providers){
   const mode=p.id==='grs'?state.keyMode:state[p.id+'KeyMode'];
   p.hint.textContent=mode==='environment'?'本机通过环境变量配置了 '+p.label:
    !mode?'本机服务需要更新才能配置 '+p.label:(state[p.id]?'本机已配置 ':'本机尚未配置 ')+p.label;
   const configured=Boolean(state[p.id]);
   p.saved.hidden=!configured;
   if(p.id==='eva')p.details.querySelector('.checkEva').hidden=!configured||p.editing;
   if(p.id==='claude')p.details.querySelector('.checkClaude').hidden=!(configured||state.eva)||p.editing;
   p.copy.hidden=p.id==='claude'||!state.workspaceFolders;
   p.replace.hidden=mode!=='keychain';
   p.replace.textContent=p.editing?'取消更换':'更换';
   p.form.hidden=mode!=='keychain'||(configured&&!p.editing);
   p.instructions.hidden=mode!=='environment'&&mode!=='manual';
  }
 }
 function show(){
  if(dialog.open)return;
  for(const p of providers){p.key.value='';p.feedback.textContent='';p.editing=false;p.details.open=false;}
  if(copyStatus)copyStatus.textContent='';keyState();
  dialog.querySelector('.welcomeBody').scrollTop=0;
  dialog.showModal();void loadCopy();
 }
 dialog.querySelector('.enterStudio').onclick=()=>dialog.close();
 const copyButton=usage.querySelector('.copySetup');
 if(copyButton)copyButton.onclick=async()=>{
  try{
   await navigator.clipboard.writeText(prompt.textContent);
  }catch{
   prompt.focus();
   const range=document.createRange();range.selectNodeContents(prompt);
   const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
   let copied=false;
   try{copied=document.execCommand('copy');}catch{}
   if(!copied){copyStatus.textContent='已选中提示词，请使用系统复制命令。';return;}
   selection.removeAllRanges();
  }
  copyStatus.textContent='启动提示词已复制';
 };
 dialog.addEventListener('close',()=>{
  for(const p of providers){p.key.value='';p.feedback.textContent='';}
  if(first){first=false;onEnter();}
 });
 for(const p of providers){
  p.details.addEventListener('toggle',()=>{
   if(!p.details.open&&p.editing){
    p.editing=false;p.key.value='';keyState();
   }
  });
  if(p.id==='eva'){
   const check=p.details.querySelector('.checkEva');
   check.onclick=async()=>{
    check.disabled=true;p.feedback.textContent='正在查询模型列表…';
    try{
     const m=await request('/api/settings/eva-check','POST',{});
     p.feedback.textContent=[['Nano Banana 3',m.banana3],['MAGI 2.5 按次',m.magi],['Muse 2 多分辨率',m.museFlexible],['Muse V2 1080p',m.muse],['Muse V2 720p',m.muse720],['Kling 4.5 Preview 按秒',m.kling],['Kling 4.5 Preview 线路 J',m.klingLineJ],['HappyWan NV',m.happyNV],['HappyWan 按秒',m.happy],['HappyWan 按条',m.happyRequest],['Wan AC',m.wanAC],['H3',m.h3],['H3 帧控制',m.h3Frames],['Muse 2 L',m.museStable],['MJ V9',m.mjV9],['GPT-6.2 Sol',m.sol],['人声克隆 IndexTTS2',m.indexTTS2],['人声克隆 MiMo v2.5',m.mimoAudio],['后期声音 Seed Audio 1.5',m.seedAudio],['MiniMax Music 3',m.music3],['Suno v6',m.suno],['Suno 分轨',m.stems]].map(([name,ok])=>name+(ok?' 已列出':' 未列出')).join(' · ');
    }catch(err){p.feedback.textContent=err.message;}
    finally{check.disabled=false;}
   };
  }
  if(p.id==='claude'){
   const check=p.details.querySelector('.checkClaude');
   check.onclick=async()=>{
    check.disabled=true;p.feedback.textContent='正在查询模型列表…';
    try{
     const {dedicated,available}=await request('/api/settings/claude-check','POST',{});
     const missing=state.claudeModels.filter(m=>!available.includes(m.id)).map(m=>m.name);
     const status=missing.length?'列表暂未显示 '+missing.join('、')+'，仍可发送，以实际调用为准。':
      '已列出 '+state.claudeModels.map(m=>m.name).join('、')+'。';
     p.feedback.textContent=(dedicated?'专属 Key':'通用 Key')+' · '+status;
    }catch(err){p.feedback.textContent=err.message;}
    finally{check.disabled=false;}
   };
  }
  p.copy.onclick=async()=>{
   p.copy.disabled=true;p.feedback.textContent='';
   try{await request('/api/settings/copy-key','POST',{provider:p.id});p.feedback.textContent='API Key 已复制。';}
   catch(error){p.feedback.textContent=error.message;}
   finally{p.copy.disabled=false;}
  };
  p.replace.onclick=()=>{
   p.editing=!p.editing;p.key.value='';p.feedback.textContent='';keyState();
   if(p.editing)(p.form.elements.host||p.key).focus();
  };
  p.form.onsubmit=async e=>{
  e.preventDefault();
  const submit=p.form.querySelector('button');
  if(submit.disabled||!p.form.reportValidity())return;
  submit.disabled=true;
  const key=p.key.value.trim();p.key.value='';p.feedback.textContent='正在保存…';
  try{
   await request('/api/settings/'+p.id+'-key','POST',{key});
   state[p.id]=true;p.editing=false;keyState();p.feedback.textContent='已配置，已保存到本机登录钥匙串。';
   await update(true).then(keyState,()=>{});
   if(p.id==='claude'||p.id==='eva')document.dispatchEvent(new Event('eva-keys-changed'));
  }catch(err){p.feedback.textContent=err.message;}
  finally{submit.disabled=false;}
  };
 }
 document.querySelector('#showWelcome').onclick=show;
 return {show,refreshKeys:keyState};
}
