import {videoGroups,directionSummary} from './video-directions.js';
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
 music:['明确节奏与配器','强化情绪变化','精简风格描述'],
 text:['精简重复描述','梳理表达顺序','保留细节，润色措辞']
};

function videoChoices(intro,summary){
 intro.classList.add('optVideo');
 intro.innerHTML=`
  <div class="optPickBar">
   <b>快捷指令</b><span role="status"></span>
   <button class="optAll">全选</button><button class="optClear">清空</button>
  </div>
  <div class="optGuide"></div>`;
 const all=intro.querySelector('.optAll'),clear=intro.querySelector('.optClear');
 const count=intro.querySelector('[role=status]'),guide=intro.querySelector('.optGuide');
 const help='可多选，按剧情需要取舍。下方可补充具体要求。';
 const buttons=new Map();
 guide.textContent=help;
 let ids=[];
 function set(values=[]){
  const selected=new Set(values);
  ids=[...buttons.keys()].filter(id=>selected.has(id));
  for(const [id,chip] of buttons)chip.setAttribute('aria-pressed',String(selected.has(id)));
  count.textContent=ids.length+' / '+buttons.size;
  clear.disabled=!ids.length;all.disabled=ids.length===buttons.size;
  summary.textContent=ids.length?'已选 '+ids.length+' 项 · 合并为一次优化':'只发送文字，不上传参考素材';
 }
 for(const [name,items] of videoGroups){
  const group=document.createElement('div');
  group.className='optGroup';group.setAttribute('role','group');group.setAttribute('aria-label',name);
  const heading=document.createElement('strong');heading.textContent=name;group.append(heading);
  for(const [id,label,description] of items){
   const chip=document.createElement('button');
   chip.type='button';chip.textContent=label;chip.title=description;
   chip.onclick=()=>set(ids.includes(id)?ids.filter(value=>value!==id):[...ids,id]);
   chip.onfocus=chip.onmouseenter=()=>{guide.textContent=description;};
   chip.onblur=chip.onmouseleave=()=>{guide.textContent=help;};
   buttons.set(id,chip);group.append(chip);
  }
  intro.append(group);
 }
 all.onclick=()=>set(buttons.keys());
 clear.onclick=()=>set();
 set();
 return {set,get:()=>ids};
}

export function attachOptimizer({form,text,node,state,request,toast,context}){
 const button=document.createElement('button');
 button.type='button';button.className='optimizePrompt';button.setAttribute('aria-haspopup','dialog');
 button.innerHTML=icon('spark')+'提示词优化';
 form.querySelector('.saveRecipe').before(button);
 button.onclick=()=>{
  const ctx=context();
  if(!ctx||button.disabled||form.inert)return;
  const snapshot=text.value;
  const original=ctx.target==='video'?videoPromptBody(snapshot):snapshot.trim();
  const owner={board:node.board,node:node.id};
  openOptimizer({state,request,ctx,owner,original,sourceField:text,apply(value){
   const current=context();
   if(state.board!==owner.board||!form.isConnected||form.inert||button.disabled||current?.key!==ctx.key||text.value!==snapshot){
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

// showModal sends wheel events over the inert editor to the dialog backdrop.
// Scroll only the source editor, keeping focus and all edits in the optimizer.
export function scrollOptimizerSource(event,field){
 const {currentTarget:dialog,clientX:x,clientY:y,deltaMode,deltaY}=event;
 if(event.target!==dialog||event.ctrlKey||event.metaKey||!deltaY||!field.isConnected)return;
 const inside=({left,right,top,bottom})=>x>=left&&x<right&&y>=top&&y<bottom;
 if(inside(dialog.getBoundingClientRect())||!inside(field.form.getBoundingClientRect()))return;
 let pixels=deltaY;
 if(deltaMode===1)pixels*=parseFloat(getComputedStyle(field).lineHeight);
 if(deltaMode===2)pixels*=field.clientHeight;
 event.preventDefault();
 field.scrollTop+=pixels;
}

function openOptimizer({state,request,ctx,owner,original,sourceField,apply}){
 const dialog=document.createElement('dialog');
 dialog.className='optimizer';dialog.setAttribute('aria-labelledby','optTitle');
 dialog.addEventListener('wheel',event=>scrollOptimizerSource(event,sourceField),{passive:false});
 dialog.innerHTML=`
  <div class="optHead"><strong id="optTitle">${icon('spark')}提示词优化</strong><span>Claude · EVA</span>
   <button type="button" class="optClose" aria-label="关闭提示词优化">${icon('close')}</button></div>
  <div class="optBody">
   <div class="optHistory" hidden>
    <label for="optRecords">优化记录 <span></span></label>
    <select id="optRecords" aria-label="该节点的优化记录"></select>
    <button class="optNew">新优化</button>
   </div>
   <div class="optThread" hidden><strong></strong><button class="optBack">返回上一稿</button></div>
   <div class="optRateHead"><b>模型</b><span>每百万 Token · 人民币</span></div>
   <div class="optRates" role="radiogroup" aria-label="Claude 模型"></div>
   <div class="optConnection"><span role="status"></span><button class="optSetup">配置专属 Key</button></div>
   <details class="optQuote"><summary><b>原提示词</b><span></span></summary><div></div></details>
   <div class="optNotice" hidden></div>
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
    <div class="optActions"><span>只发送文字，不上传参考素材</span><button class="primary optSend">发送 ↗</button></div>
   </div>
   <div class="optActions optReview" hidden>
    <button class="optAgain" title="修改本轮要求，重新生成这一轮">调整要求</button>
    <button class="optContinue" title="保留这份稿件和此前的对话，继续修改">继续优化</button>
    <button class="primary optApply">采用优化稿</button>
   </div>
   <div class="optFine">结果自动保存在本机。查看记录免费，发送按 EVA 实际用量计费。</div>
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
 const modelName=id=>state.claudeModels.find(model=>model.id===id)?.name??id;
 const picker=q('#optRecords'),notice=q('.optNotice');
 const empty=ctx.linked?'正文来自连线，请在上游文本节点优化。':'请先在编辑框里填写提示词。';
 function quote(entry){
  const source=entry?.original??original;
  q('.optQuote').open=false;
  q('.optQuote summary b').textContent=entry?.parentId?'上一稿':'原提示词';
  q('.optQuote summary span').textContent=(entry&&entry.target!==ctx.target?'历史原文':ctx.label)+' · '+source.length+' 字';
  q('.optQuote div').textContent=source;
  const changed=entry?.text&&((source!==original&&entry.text!==original)||entry.target!==ctx.target);
  notice.textContent=changed?'当前草稿与记录不同，采用后会替换当前草稿。':!entry&&!original?empty:'';
  notice.hidden=!notice.textContent;
 }
 const choices=ctx.target==='video'?videoChoices(q('.optIntro'),q('.optCompose span')):null;
 for(const hint of suggested[ctx.target]??[]){
  const chip=document.createElement('button');chip.textContent=hint;
  chip.onclick=()=>{
   const next=(input.value.trim()?input.value.trim()+'，':'')+hint;
   if(next.length<=input.maxLength)input.value=next;
   input.focus();
  };
  q('.optHints').append(chip);
 }
 let loading=false,running=null,answer=null,base=null,timer;
 function continuationIssue(){
  if(!answer?.id)return '请先保存优化记录。';
  if(answer.target!==ctx.target)return '提示词类型已变更，请切回原类型再继续优化。';
  const value=draft();
  if(!value)return '优化稿不能为空。';
  if(value.length>20000)return '请将优化稿精简到 20000 个字符以内再继续。';
  return '';
 }
 function update(){
  const configured=state.claude||state.eva,locked=loading||!!running;
  const continuing=base&&!running&&!answer;
  send.disabled=locked||!!answer||!configured||!(base?.original??original);
  q('.optThread').hidden=!continuing;
  q('.optBack').disabled=locked;
  q('.optFine').textContent=continuing
   ?'发送时带上原稿和前 '+(base.round-1)+' 轮要求与回复，按 EVA 实际用量计费。'
   :'结果自动保存在本机。查看记录免费，发送按 EVA 实际用量计费。';
  picker.disabled=q('.optNew').disabled=locked;
  result.readOnly=loading;
  inputs.forEach(el=>el.disabled=locked);
  q('.optSetup').disabled=locked;
  q('.optRateHead').hidden=rates.hidden=q('.optConnection').hidden=!!answer;
  info.textContent=claudeKeyLabel(state);
  info.classList.toggle('warn',!configured);
  q('.optCompose').hidden=q('.optIntro').hidden=!!running||!!answer;
  q('.optMessage').hidden=!running&&!answer;
  q('.optStatus').hidden=!running;
  q('.optReply').hidden=q('.optReview').hidden=!answer;
  q('.optAgain').disabled=loading;
  q('.optContinue').disabled=loading||!answer||!!continuationIssue();
  q('.optApply').disabled=loading||!answer||!!issue();
 }
 function showRecords(records,id){
  picker.replaceChildren(new Option('当前草稿',''));
  for(const item of records){
   const date=new Date(item.created).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
   const title=(item.round>1?'第 '+item.round+' 轮 · ':'')+date+' · '+(item.caption||'整体优化')+' · '+modelName(item.model);
   picker.add(new Option(title,String(item.id)));
  }
  picker.value=id?String(id):'';
  q('.optHistory span').textContent=records.length;
  q('.optHistory').hidden=!records.length;
 }
 function compose(instruction='',shots,source){
  base=source?.parentId?{parentId:source.parentId,round:source.round,original:source.original,target:ctx.target}:null;
  if(source?.model)(inputs.find(el=>el.value===source.model)??inputs[0]).checked=true;
  choices?.set(shots?.ids);
  answer=null;picker.value=base?String(base.parentId):'';input.value=instruction;
  input.placeholder=base?'接着上一稿修改，例如「只改结尾，保留前面的节奏」':'输入修改要求，留空则整体优化';
  q('.optThread strong').textContent=base?'继续优化 · 第 '+base.round+' 轮':'';
  if(choices)q('.optPickBar b').textContent=base?'追加快捷指令':'快捷指令';
  else q('.optIntro b').textContent=base?'这次还想改哪里？':'想怎么改这段提示词？';
  quote(base);message('');update();input.focus();q('.optBody').scrollTop=0;
 }
 function display(entry,pending=false){
  base=null;
  running=pending?entry:null;
  answer=pending?null:entry;
  quote(entry);
  const summary=directionSummary(entry.shots?.ids);
  q('.optMessage').textContent=[summary,entry.instruction].filter(Boolean).join('\n')||'整体优化，保留原意';
  if(pending){
   q('.optStatus').textContent=modelName(entry.model)+' 正在优化… 关闭侧栏后，结果仍会保存到这个节点。';
  }else{
   result.value=entry.text;
   result.scrollTop=0;
   q('.optReplyHead b').textContent=modelName(entry.model)+' · '+(entry.round>1?'第 '+entry.round+' 轮':'优化稿');
   q('.optCopy').textContent='复制';
   q('.optUsage').textContent=usageLabel(entry);
   validate();
  }
  update();
 }
 // Reopening a running optimization only polls the local store, never the paid endpoint.
 async function load(id){
  const waiting=running;
  loading=true;message('');update();
  try{
   const data=await request('/api/prompt/history','POST',{...owner,id});
   if(!dialog.open)return;
   showRecords(data.records,data.record?.id);
   if(data.running){
    picker.value=data.running.parentId?String(data.running.parentId):'';
    display({...data.running,previous:data.records[0]?.id},true);
    timer=setTimeout(()=>load(),1200);
   }else if(waiting&&data.record?.id===waiting.previous){
    running=null;compose(waiting.instruction,waiting.shots,waiting);
    message('本次优化没有返回新稿，请检查连接或模型权限。');
   }else if(data.record)display(data.record);
   else quote();
  }catch(err){
   running=null;picker.value=answer?String(answer.id):base?String(base.parentId):'';
   if(waiting)compose(waiting.instruction,waiting.shots,waiting);
   message('读取优化记录失败，'+err.message);
  }finally{
   loading=false;if(dialog.open)update();
  }
 }
 function startNew(){inputs[0].checked=true;compose();}
 picker.onchange=()=>picker.value?load(Number(picker.value)):startNew();
 q('.optNew').onclick=startNew;
 q('.optBack').onclick=async()=>{
  const {parentId,original}=base;
  await load(parentId);
  if(answer?.id===parentId&&draft()!==original){
   result.value=original;validate();
  }
 };
 function message(value){error.textContent=value;error.hidden=!value;}
 function draft(){return ctx.target==='video'?videoPromptBody(result.value):result.value.trim();}
 function issue(){
  const value=draft(),over=value.length-limit;
  return !value?'优化稿不能为空。':over>0?'优化稿超出 '+over+' 个字符，请精简后再采用。':'';
 }
 function validate(){
  const reason=issue(),blocked=continuationIssue();
  q('.optContinue').disabled=loading||!!blocked;
  q('.optContinue').title=blocked||'保留这份稿件和此前的对话，继续修改';
  q('.optApply').disabled=loading||!!reason;
  message(reason||(answer?.unsaved?'优化稿未能保存到本机，请先复制再关闭。':''));
 }
 result.oninput=validate;
 rates.onchange=update;
 q('.optClose').onclick=()=>dialog.close();
 q('.optSetup').onclick=()=>{
  dialog.close();
  configureClaude();
 };
 q('.optAgain').onclick=()=>compose(answer.instruction,answer.shots,answer.target===ctx.target?answer:null);
 q('.optContinue').onclick=()=>{
  if(loading||continuationIssue())return;
  compose('',null,{parentId:answer.id,round:answer.round+1,original:draft(),model:answer.model});
 };
 q('.optCopy').onclick=async()=>{
  try{await navigator.clipboard.writeText(result.value);q('.optCopy').textContent='已复制';}
  catch{result.focus();result.select();message('已选中优化稿，请使用系统复制快捷键。');}
 };
 q('.optApply').onclick=()=>{
  if(!answer||loading||issue())return;
  const error=apply(draft());
  if(error)message(error);else dialog.close();
 };
 send.title='发送（⌘ / Ctrl + Enter）';
 input.onkeydown=e=>{
  if(!e.isComposing&&e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();send.click();}
 };
 send.onclick=async()=>{
  if(send.disabled||running||answer||loading)return;
  const model=selected(),instruction=input.value.trim();
  const shots=choices?.get().length?{ids:choices.get(),duration:ctx.duration,muted:ctx.muted}:undefined;
  message('');
  const turn={model:model.id,target:ctx.target,original:base?.original??original,parentId:base?.parentId,round:base?.round??1,instruction,shots};
  display(turn,true);
  try{
   const data=await request('/api/prompt/optimize','POST',{...owner,model:model.id,text:turn.original,parentId:turn.parentId,target:ctx.target,instruction,limit,shots});
   if(!dialog.open)return;
   if(data.id)showRecords(data.records,data.id);
   display(data);
   if(dialog.open)q('.optReply').scrollIntoView({block:'nearest'});
  }catch(err){
   if(!dialog.open)return;
   running=null;compose(instruction,shots,turn);
   message(err.message||'暂时无法连接 EVA，请稍后重试。');
  }
 };
 dialog.onclose=()=>{clearTimeout(timer);dialog.remove();};
 document.body.append(dialog);quote();dialog.showModal();load();
}
