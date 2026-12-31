import {icon} from './icons.js';
import {videoPrompt,videoPromptBody} from './video-prompt.js';

export function configureClaude(){
 const settings=document.querySelector('#workspaceSettings');
 if(settings.getAttribute('aria-expanded')!=='true')settings.click();
 const section=document.querySelector('#projectMenu [data-provider="claude"]');
 if(section){section.open=true;section.scrollIntoView({block:'nearest'});}
}
// The model catalogue is advisory. Only a user-initiated send tests the route.
export function claudeKeyLabel(state){
 return state.claude?'EVA 文本专线 · 专属 Key':state.eva?'EVA 文本专线 · 通用 Key':'请先配置 EVA Key';
}
export function usageLabel(data){
 const usage=[];
 if(data.input!=null&&data.output!=null)usage.push('输入 '+data.input+' / 输出 '+data.output+' Token');
 if(data.cost!=null)usage.push('本次 ¥'+data.cost.toLocaleString('zh-CN',{maximumFractionDigits:10}));
 return usage.join(' · ');
}

const suggested={
 midjourney:['精简描述，保留参数','强化光影和构图','改为英文提示词'],
 image:['强化主体与构图','细化光影和材质','精简重复描述'],
 video:['让动作更连贯','细化运镜和节奏','精简重复描述'],
 music:['明确节奏与配器','强化情绪变化','精简风格描述'],
 text:['精简重复描述','梳理表达顺序','保留细节，润色措辞']
};

export function attachOptimizer({form,text,state,request,toast,context}){
 const button=document.createElement('button');
 button.type='button';button.className='optimizePrompt';button.setAttribute('aria-haspopup','dialog');
 button.innerHTML=icon('spark')+'提示词优化';
 form.querySelector('.saveRecipe').before(button);
 button.onclick=()=>{
  const ctx=context();
  if(!ctx||button.disabled||form.inert)return;
  const snapshot=text.value;
  const original=ctx.target==='video'?videoPromptBody(snapshot):snapshot.trim();
  if(!original){
   toast(ctx.linked?'正文来自连线，请打开上游文本节点优化。':'请先在编辑框里填写提示词。');
   text.focus();return;
  }
  openOptimizer({state,request,ctx,original,apply(value){
   const current=context();
   if(!form.isConnected||form.inert||button.disabled||current?.key!==ctx.key||text.value!==snapshot){
    return '原编辑框已变化，请复制优化稿后重新核对。';
   }
   const next=ctx.target==='video'?videoPrompt(value):value;
   text.value=next;
   text.dispatchEvent(new Event('input',{bubbles:true}));
   toast('已写入草稿，保存后生效');
   text.focus({preventScroll:true});
  }});
 };
 return button;
}

function openOptimizer({state,request,ctx,original,apply}){
 const dialog=document.createElement('dialog');
 dialog.className='optimizer';dialog.setAttribute('aria-labelledby','optTitle');
 dialog.innerHTML=`
  <div class="optHead"><strong id="optTitle">${icon('spark')}提示词优化</strong><span>Claude · EVA</span>
   <button type="button" class="optClose" aria-label="关闭提示词优化">${icon('close')}</button></div>
  <div class="optBody">
   <div class="optRateHead"><b>模型</b><span>每百万 Token · 人民币</span></div>
   <div class="optRates" role="radiogroup" aria-label="Claude 模型"></div>
   <div class="optConnection"><span role="status"></span><button class="optSetup">配置专属 Key</button></div>
   <details class="optQuote"><summary><b>原提示词</b><span></span></summary><div></div></details>
   <div class="optIntro"><b>想怎么改这段提示词？</b><div class="optHints"></div></div>
   <div class="optMessage" hidden></div>
   <div class="optStatus" role="status" hidden></div>
   <div class="optReply" hidden>
    <div class="optReplyHead"><b></b><button class="optCopy">复制</button></div>
    <textarea aria-label="优化稿" spellcheck="false"></textarea>
    <div class="optUsage"></div>
   </div>
  </div>
  <div class="optBottom">
   <div class="optError" role="alert" hidden></div>
   <div class="optCompose">
    <textarea autofocus maxlength="2000" rows="3" aria-label="修改要求" placeholder="输入修改要求，留空则整体优化"></textarea>
    <div class="optActions"><span>仅发送当前文字，不上传参考素材</span><button class="primary optSend">发送 ↗</button></div>
   </div>
   <div class="optActions optReview" hidden><button class="optAgain">调整要求</button><button class="primary optApply">采用优化稿</button></div>
   <div class="optFine">每次独立优化，按实际用量计费。以 EVA 结算为准。</div>
  </div>`;
 const q=s=>dialog.querySelector(s);
 const input=q('.optCompose textarea'),result=q('.optReply textarea'),send=q('.optSend'),error=q('.optError');
 const info=q('.optConnection span'),rates=q('.optRates');
 const limit=ctx.limit??20000;
 const inputs=state.claudeModels.map((model,i)=>{
  const row=document.createElement('label');
  row.innerHTML='<input type="radio" name="optimizerModel"><b></b><span></span><span></span>';
  const [radio,name,priceIn,priceOut]=row.children;
  radio.value=model.id;radio.checked=i===0;name.textContent=model.name;
  priceIn.textContent='输入 ¥'+model.input.toFixed(2);priceOut.textContent='输出 ¥'+model.output.toFixed(2);
  rates.append(row);return radio;
 });
 const selected=()=>state.claudeModels[inputs.findIndex(el=>el.checked)];
 q('.optQuote summary span').textContent=ctx.label+' · '+original.length+' 字';
 q('.optQuote div').textContent=original;
 for(const hint of suggested[ctx.target]){
  const chip=document.createElement('button');chip.textContent=hint;
  chip.onclick=()=>{
   const next=(input.value.trim()?input.value.trim()+'，':'')+hint;
   if(next.length<=input.maxLength)input.value=next;
   input.focus();
  };
  q('.optHints').append(chip);
 }
 let busy=false,answered=false;
 function update(){
  const configured=state.claude||state.eva;
  send.disabled=busy||answered||!configured;
  inputs.forEach(el=>el.disabled=busy||answered);
  q('.optSetup').disabled=busy||answered;
  info.textContent=claudeKeyLabel(state);
  info.classList.toggle('warn',!configured);
  q('.optCompose').hidden=busy||answered;
  q('.optIntro').hidden=busy||answered;
  q('.optMessage').hidden=!busy&&!answered;
  q('.optStatus').hidden=!busy;
  q('.optReply').hidden=q('.optReview').hidden=!answered;
 }
 function message(value){error.textContent=value;error.hidden=!value;}
 function draft(){return ctx.target==='video'?videoPromptBody(result.value):result.value.trim();}
 function validate(){
  const value=draft(),over=value.length-limit;
  q('.optApply').disabled=!value||over>0;
  message(over>0?'优化稿超出 '+over+' 个字符，请精简后再采用。':'');
 }
 result.oninput=validate;
 rates.onchange=update;
 q('.optClose').onclick=()=>dialog.close();
 q('.optSetup').onclick=()=>{
  dialog.close();
  configureClaude();
 };
 q('.optAgain').onclick=()=>{
  answered=false;message('');update();input.focus();
 };
 q('.optCopy').onclick=async()=>{
  try{await navigator.clipboard.writeText(result.value);q('.optCopy').textContent='已复制';}
  catch{result.focus();result.select();message('已选中优化稿，请使用系统复制快捷键。');}
 };
 q('.optApply').onclick=()=>{
  if(!answered||!draft()||draft().length>limit)return;
  const issue=apply(draft());
  if(issue)message(issue);else dialog.close();
 };
 send.title='发送（⌘ / Ctrl + Enter）';
 input.onkeydown=e=>{
  if(!e.isComposing&&e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();send.click();}
 };
 send.onclick=async()=>{
  if(send.disabled||busy||answered)return;
  const model=selected(),instruction=input.value.trim();
  busy=true;message('');
  q('.optMessage').textContent=instruction||'整体优化，保留原意';
  q('.optStatus').textContent=model.name+' 正在优化… 关闭侧栏不会取消已提交的请求。';
  q('.optCopy').textContent='复制';
  q('.optQuote').open=false;update();
  try{
   const data=await request('/api/prompt/optimize','POST',{model:model.id,text:original,target:ctx.target,instruction,limit});
   if(!dialog.open)return;
   result.value=data.text;
   q('.optReplyHead b').textContent=model.name+' · 优化稿';
   q('.optUsage').textContent=usageLabel(data);
   answered=true;validate();
  }catch(err){message(err.message||'暂时无法连接 EVA，请稍后重试。');}
  finally{
   busy=false;
   if(dialog.open){
    update();
    if(answered){result.scrollTop=0;q('.optReply').scrollIntoView({block:'nearest'});}
    else input.focus();
   }
  }
 };
 dialog.onclose=()=>dialog.remove();
 document.body.append(dialog);update();dialog.showModal();
}
