export function installWelcome({state,request,update,onEnter}){
 const dialog=document.querySelector('#welcome');
 const qr=dialog.querySelector('.supportQR');
 const providers=[...dialog.querySelectorAll('details[data-provider]')].map(details=>{
  const id=details.dataset.provider, form=details.querySelector('form');
  const feedback=details.querySelector('.keyFeedback');
  const saved=document.createElement('div');saved.className='keySaved';saved.hidden=true;
  saved.innerHTML='<span class="keyMask" role="img" aria-label="已隐藏的 API Key">••••••••••••</span><button type="button" class="action copyKey">复制 Key</button><button type="button" class="action replaceKey">更换</button>';
  form.before(saved);form.after(feedback);
  return {id,details,form,key:form.elements.apiKey,label:{eva:'EVA API Key',grs:'GRS AI Key',minimax:'MiniMax API Key',aliyun:'阿里云百炼连接'}[id],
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
   for(const field of ['studio','author','message','contact','recommendation','license']){
    const element=dialog.querySelector('[data-copy="'+field+'"]');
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
   p.copy.hidden=!state.workspaceFolders;
   p.replace.hidden=mode!=='keychain';
   p.replace.textContent=p.editing?'取消更换':'更换';
   p.form.hidden=mode!=='keychain'||(configured&&!p.editing);
   if(p.id==='aliyun'&&mode==='environment'&&!state.aliyun)p.hint.textContent='请检查百炼业务空间专属域名及 API Key';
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
     p.feedback.textContent=[['Nano Banana 3',m.banana3],['Muse 2 多分辨率',m.museFlexible],['Muse V2 1080p',m.muse],['Muse V2 720p',m.muse720],['Kling 4.5 Preview',m.kling],['Kling 4.5 线路 L',m.klingLineL],['Kling 4.5 特价线路 A',m.klingLineA],['HappyWan NV',m.happyNV],['HappyWan 按秒',m.happy],['HappyWan 按条',m.happyRequest],['Wan AC',m.wanAC],['H3',m.h3],['H3 帧控制',m.h3Frames],['Muse 2 L',m.museStable],['MJ V9 X',m.mjX],['MJ V9',m.mjV9],['MJ 8.2 官方',m.mjOfficial],['GPT-6.2 Sol',m.sol],['MiniMax Music 3',m.music3],['Suno v6',m.suno],['Suno 分轨',m.stems]].map(([name,ok])=>name+(ok?' 已列出':' 未列出')).join(' · ');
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
   await request('/api/settings/'+p.id+'-key','POST',{key,...(p.id==='aliyun'?{host:p.form.elements.host.value.trim()}:{})});
   state[p.id]=true;p.editing=false;keyState();p.feedback.textContent='已配置，已保存到本机登录钥匙串。';
   await update(true).then(keyState,()=>{});
  }catch(err){p.feedback.textContent=err.message;}
  finally{submit.disabled=false;}
  };
 }
 document.querySelector('#showWelcome').onclick=show;
 return {show,refreshKeys:keyState};
}
