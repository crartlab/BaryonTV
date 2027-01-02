import {attachOptimizer} from './prompt-optimizer.js';
import {stitchOptions,gridShape,stitchIssue,stitchBands} from './stitch-layout.js';
import {allCinemaSkillIds,cinemaSkills,composeVideoPrompt} from './cinema-skills.js';
import {evaEditor} from './eva-editor.js';
import {musicEditor} from './music-editor.js';
import {videoPrompt,videoPromptBody,videoPromptPrefix} from './video-prompt.js';
const roles={prompt:'提示词',image:'参考图',video:'参考视频',audio:'参考音频',firstFrame:'首帧',lastFrame:'尾帧'};
export function sourceKind(node,catalog){
 return node.kind==='generator'?catalog[node.config.route].kind:node.kind;
}
export function inputRoles(node,route,catalog){
 const kind=sourceKind(node,catalog), options=[];
 if(route.singleImage)return kind==='image'?['image']:[];
 if(kind==='note')return route.noPrompt?[]:['prompt'];
 if(route[kind])options.push(kind);
 if(kind==='image'&&route.frames)options.push('firstFrame','lastFrame');
 return options;
}
export function availableRoles(node,route,catalog,edges){
 const frames=route.exclusiveFrames&&route.frames&&edges.some(e=>['firstFrame','lastFrame'].includes(e.role));
 if(route.klingReferences&&sourceKind(node,catalog)==='image'){
  if(edges.some(e=>e.source===node.id))return [];
  if(!frames)return edges.filter(e=>e.role==='image').length<route.image?['image']:[];
 }
 return inputRoles(node,route,catalog).filter(role=>
  (!frames||role==='prompt'||role==='firstFrame'||role==='lastFrame')&&
  !edges.some(e=>e.role===role&&(e.source===node.id||(frames&&role!=='prompt'))));
}
// The editor stays attached to its node draft when the user selects another card.
export function generatorEditor(node, {state,safe,request,mutate,focusNode,remove,toast,close,position,smallPreview}){
 const form=document.createElement('form');
 form.className='nodeEditor'; form.noValidate=true;
 const q=s=>form.querySelector(s);
 const options=(values,current)=>values.map(v=>'<option '+(v===current?'selected':'')+' value="'+safe(v)+'">'+safe(v)+'</option>').join('');
 let base=node,edges=node.inputs.map(edge=>({...edge})),busy=false,conflict=false,retry=null;
 // The parameter panel edits a draft. Undo its connections locally until Save
 // commits the whole form as one canvas edit.
 const inputUndo=[],inputRedo=[];
 form.tabIndex=-1;
 function changeInputs(change){
  inputUndo.push(structuredClone(edges));
  if(inputUndo.length>10)inputUndo.shift();
  inputRedo.length=0;
  change();
  renderInputs();
  form.focus({preventScroll:true});
 }
 function inputHistory(action){
  const back=action==='undo',from=back?inputUndo:inputRedo;
  if(busy||conflict)return true;
  if(!from.length)return false;
  (back?inputRedo:inputUndo).push(edges);
  edges=from.pop();
  renderInputs();
  toast(back?'已撤销输入调整':'已重做输入调整');
  return true;
 }
 const routeOptions=Object.entries(state.catalog).filter(([id,c])=>!c.retired||id===node.config.route).map(([id,c])=>'<option value="'+safe(id)+'">'+safe(c.label)+(c.retired?'（已停用）':'')+'</option>').join('');
 form.innerHTML=`<div class="editorTop"><div class="modeTabs" role="group" aria-label="节点编辑">
   <button type="button" class="promptMode" aria-pressed="true">提示词</button>
   <button type="button" class="settingsMode" aria-expanded="false">参数</button></div>
   <span class="editorModel"></span><button type="button" class="dismiss" aria-label="收起节点编辑器">×</button></div>
   <div class="editorScroll"><div class="editorPrompt"><div class="stitchTool" hidden>
   <div class="stitchModes">
    <div class="stitchChoice" role="group" aria-label="成图比例">
     <button type="button" data-ratio="16:9">横版 16:9</button><button type="button" data-ratio="9:16">竖版 9:16</button>
     <button type="button" data-ratio="auto" title="按输入图等比拼接，无背景、无间隙">原图直拼</button>
    </div>
    <button type="button" class="reverseStitch">交换位置</button>
    <button type="button" class="editStitch">接入图片</button>
   </div>
   <div class="stitchModes stitchLayout">
    <div class="stitchChoice" role="group" aria-label="拼图布局">
     <button type="button" data-layout="strip">单排</button><button type="button" data-layout="grid3">三宫格</button>
     <button type="button" data-layout="grid4">四宫格</button><button type="button" data-layout="grid6">六宫格</button>
    </div>
    <div class="stitchChoice stitchAxis" role="group" aria-label="排列方向">
     <button type="button" data-axis="horizontal">横向排布</button><button type="button" data-axis="vertical">竖向排布</button>
    </div>
    <select class="stitchFit" aria-label="格内图片显示方式"><option value="contain">完整显示</option><option value="cover">铺满裁切</option></select>
    <span class="stitchTip">不补底，保留透明</span>
   </div>
   <div class="stitchView" aria-label="拼接预览"></div></div><div class="referenceStrip" aria-label="已接入素材" hidden></div><div class="audioTools" role="group" aria-label="声音选项" hidden></div><textarea name="text" aria-label="提示词" maxlength="12000" rows="3" placeholder="描述这个镜头，或接入一张提示词便签"></textarea>
   <details class="cinemaDirection" hidden><summary>摄影指导 <span class="cinemaChoice"></span></summary>
   <div class="cinemaMode"><label>应用方式<select class="cinemaSelect" aria-label="摄影指导应用方式"><option value="auto">自动匹配</option><option value="manual">手动多选</option><option value="off">使用原词</option></select></label><button type="button" class="toggleCinemaChecks" hidden>全选</button></div>
   <div class="cinemaChecks" role="group" aria-label="选择摄影指导" hidden>${cinemaSkills.map(skill=>'<label title="'+safe(skill.guide)+'"><input type="checkbox" value="'+skill.id+'">'+safe(skill.name)+'</label>').join('')}</div>
   <p class="cinemaGuide"></p><div class="cinemaPreviewLabel">实际提交提示词</div><pre class="cinemaPreview" tabindex="0" aria-label="实际提交提示词"></pre></details>
   <p class="boardPromptRule" hidden></p></div><div class="editorSettings" hidden><div class="row"><label>接口<select name="route">${routeOptions}</select></label><label><span class="modelCaption">模型</span><span class="modelField"></span></label></div>
   <div class="row parameters"></div><label>节点名称<input name="title" required maxlength="160"></label>
   <fieldset class="edgeList"><legend>输入连线</legend><div class="connections"></div><div class="row"><select aria-label="选择输入素材" class="source"></select><button type="button" class="action addInput">接入</button></div></fieldset>
   <button type="button" class="danger removeRecipe">移除节点</button></div></div>
   <div class="editorConflict" hidden>这项内容已在其他窗口修改。<button type="button" class="useRemote">载入新版</button><button type="button" class="keepDraft">保留草稿</button></div>
   <div class="editorError" role="alert"></div><div class="editorFooter"><small class="editorSummary"></small><button type="submit" value="save" class="saveRecipe">保存</button>
   <button type="submit" value="run" class="runRecipe" title="通过 GRS AI 计费生成">运行生成 ↗</button></div>`;
 const text=form.elements.text,title=form.elements.title;
 text.value=node.text||'';title.value=node.title;form.elements.route.value=node.config.route;
 const equal=(a,b)=>a&&b&&typeof a==='object'&&typeof b==='object'&&!Array.isArray(a)&&!Array.isArray(b)
  ?Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&equal(a[k],b[k])):JSON.stringify(a)===JSON.stringify(b);
 const kindFor=()=>state.catalog[form.elements.route.value];
 function optimizationContext(cfg=values().config){
  const route=kindFor();
  if(!state.claudeModels?.length||route.retired||route.noPrompt||route.defaultPrompt||text.hidden||text.readOnly||
     cfg.route==='suno-extend'||cfg.route==='speech'||cfg.route==='eva-indextts2'||cfg.route==='eva-seed-audio'||(cfg.route==='midjourney'&&!form.elements.model.value))return null;
  const target=cfg.route==='midjourney'?'midjourney':route.kind==='note'?'text':route.kind==='audio'?'music':route.kind;
  const limit=target==='video'?(route.promptLimit??12000):target==='midjourney'?(route.lines?.[cfg.model]?.limit??5000):text.maxLength;
  return {key:cfg.route+'|'+cfg.model+'|'+limit,label:q('.editorModel').textContent,target,limit,duration:cfg.duration,muted:cfg.audio===false,linked:edges.some(e=>e.role==='prompt')};
 }
 const optimize=attachOptimizer({form,text,node,state,request,toast,context:optimizationContext});
 function renderInputs(){
  const c=kindFor(), boardNodes=state.nodes;
  const route=form.elements.route.value==='muse'?{...c,frames:c.lines[form.elements.model.value].frames}:c;
  const convert=q('.klingConvert');
  if(convert){
   const images=edges.filter(e=>['image','firstFrame','lastFrame'].includes(e.role));
   const frames=images.some(e=>e.role!=='image');
   convert.hidden=!route.klingReferences||!images.length||images.length>(frames?route.image:2);
   convert.textContent=frames?'全部改为参考图':images.length===1?'改为首帧':'按顺序改为首尾帧';
   convert.onclick=()=>changeInputs(()=>{
    images.forEach((edge,i)=>{edge.role=frames?'image':i?'lastFrame':'firstFrame';});
   });
  }
  q('.connections').innerHTML=edges.map((e,i)=>{
    const src=boardNodes.find(n=>n.id===e.source);
    const valid=src?inputRoles(src,route,state.catalog):[];
    const opts=valid.includes(e.role)?valid:[e.role,...valid];
    return '<div class="edgeRow"><span>'+safe(src?.title||'已移除')+'</span><select aria-label="输入用途" data-index="'+i+'">'+opts.map(role=>'<option value="'+role+'" '+(role===e.role?'selected':'')+'>'+(form.elements.route.value==='eva-indextts2'&&role==='audio'?(edges.slice(0,i).some(t=>t.role==='audio')?'情绪参考':'音色参考'):roles[role])+(valid.includes(role)?'':'（不兼容）')+'</option>').join('')+'</select><button class="action" aria-label="提前该输入" data-up="'+i+'" type="button" '+(i===0?'disabled':'')+'>↑</button><button class="action" aria-label="断开该连线" type="button" data-cut="'+i+'">断开</button></div>';
  }).join('')||'<p class="muted">可从素材右侧接点拖线，也可在下方选择素材。</p>';
  const previous=q('.source').value;
  const sources=(route.singleImage&&edges.length)||(form.elements.route.value==='stitch'&&edges.length>=route.image)?[]:boardNodes.filter(n=>n.id!==node.id&&(!n.status||n.status==='ready')&&availableRoles(n,route,state.catalog,edges).length);
  q('.source').innerHTML=sources.map(n=>'<option value="'+n.id+'">'+safe(n.title)+'</option>').join('')||'<option value="">没有可接入的素材</option>';
  if(sources.some(n=>n.id===previous))q('.source').value=previous;
  q('.addInput').disabled=!sources.length;renderRefs();summary();
 }
 const thumbAspects=new Map();
 let stitch=stitchOptions(),fixed,straight;
 function setStitch(config){
  stitch=stitchOptions(config);
  if(stitch.ratio==='auto')straight=stitch;else fixed=stitch;
  const grid=gridShape(stitch),natural=stitch.ratio==='auto';
  q('.stitchFit').hidden=natural||!grid;
  q('.stitchFit').value=stitch.fit;
  q('.stitchTip').hidden=!natural;
  q('.stitchAxis').hidden=!natural&&grid?.count===4;
  for(const button of form.querySelectorAll('.stitchTool .stitchChoice button')){
   const {ratio,layout,axis}=button.dataset;
   if(axis){
    const shape=gridShape({...stitch,direction:axis});
    button.textContent=shape&&!natural?shape.columns+'列 × '+shape.rows+'行':axis==='horizontal'?'横向排布':'竖向排布';
    button.title=natural&&grid?(axis==='horizontal'?'先从左到右，再换行':'先从上到下，再换列'):'';
   }
   button.setAttribute('aria-pressed',String(ratio===stitch.ratio||layout===stitch.layout||axis===stitch.direction));
  }
 }
 function stitchPreview(){
  q('.reverseStitch').disabled=edges.length<2;
  q('.reverseStitch').textContent=edges.length>2?'反转顺序':'交换位置';
  const images=edges.map(e=>{
   const n=state.nodes.find(n=>n.id===e.source);
   return n?.kind==='generator'?state.nodes.findLast(v=>v.parent===n.id&&v.kind==='image'&&v.status==='ready'&&v.file):n;
  });
  const box=q('.stitchView'),grid=gridShape(stitch);
  if(grid&&images.length>grid.count){box.textContent=stitchIssue(stitch,images.length)+'，或切换布局';return;}
  if(!images.length&&!grid){box.textContent='从图片右侧拖线接入，或点击「接入图片」';return;}
  const vertical=stitch.direction==='vertical',natural=stitch.ratio==='auto';
  const factors=Array.from({length:grid?.count??images.length},(_,i)=>{
   const n=images[i];
   const aspect=n?.mediaAspect>0?n.mediaAspect:thumbAspects.get(n?.file)||1;
   return vertical?1/aspect:aspect;
  });
  const bands=natural&&grid?stitchBands(factors,grid,stitch.direction):null;
  const length=bands?1/bands.reduce((a,b)=>a+b.depth,0):factors.reduce((a,b)=>a+b,0);
  const aspect=vertical?1/length:length;
  const ratio=natural?aspect:stitch.ratio==='9:16'?9/16:16/9;
  const style=bands?'display:flex;flex-direction:'+(vertical?'row':'column'):
   grid?'display:grid;grid-template:repeat('+grid.rows+',1fr) / repeat('+grid.columns+',1fr)':
   'display:flex;flex-direction:'+(vertical?'column':'row')+';width:'+100*Math.min(1,aspect/ratio)+'%;height:'+100*Math.min(1,ratio/aspect)+'%';
  // Fractional flex values below one leave unallocated space in a flex row.
  const grow=values=>Math.max(1,1/Math.min(...values));
  const cellScale=grow(factors),bandScale=bands?grow(bands.map(b=>b.depth)):1;
  const cells=factors.map((factor,i)=>{
   const n=images[i],thumb=n?.kind==='image'&&n.file;
   const content=thumb?'<img data-index="'+i+'" src="'+smallPreview(n)+'" title="'+safe((i+1)+' · '+n.title)+'" alt="'+safe(n.title)+'">':
    '<span>'+(i>=images.length?i+1:'待就绪')+'</span>';
   const number=bands&&thumb?'<b class="stitchNumber" aria-hidden="true">'+(i+1)+'</b>':'';
   return '<div class="stitchCell"'+(grid&&!bands?'':' style="flex:'+factor*cellScale+' 1 0"')+'>'+content+number+'</div>';
  });
  const body=bands?bands.map(({start,weights,depth})=>
   '<div class="stitchBand" style="flex:'+depth*bandScale+' 1 0;flex-direction:'+(vertical?'column':'row')+'">'+cells.slice(start,start+weights.length).join('')+'</div>'
  ).join(''):cells.join('');
  const html='<div class="stitchCanvas'+(natural?' natural':'')+'" style="--shape:'+ratio+';--fit:'+(natural?'fill':stitch.fit)+'"><div class="stitchRow" style="'+style+'">'+body+'</div></div>';
  if(box._lastPreview===html&&box.firstElementChild)return;
  box.innerHTML=html;box._lastPreview=html;
  if(grid&&!natural)return;
  // Imported files may have no stored dimensions until their thumbnails decode.
  for(const img of box.querySelectorAll('.stitchCell img')){
   const n=images[Number(img.dataset.index)];
   if(n.mediaAspect||thumbAspects.has(n.file))continue;
   img.onload=()=>{
    if(img.naturalHeight&&box.contains(img)){
     thumbAspects.set(n.file,img.naturalWidth/img.naturalHeight);
     if(form.elements.route.value==='stitch')stitchPreview();
    }
   };
  }
 }
 q('.stitchTool').onclick=e=>{
  const button=e.target.closest('button');
  if(!button)return;
  if(button.classList.contains('editStitch')){showSettings(true);return;}
  if(button.classList.contains('reverseStitch')){changeInputs(()=>edges.reverse());return;}
  const {ratio,layout,axis}=button.dataset;
  if(button.getAttribute('aria-pressed')==='true')return;
  if(ratio==='auto')setStitch(straight??{...stitch,ratio});
  else if(ratio)setStitch(ratio===fixed?.ratio?fixed:{...(fixed??stitch),ratio,direction:ratio==='9:16'?'vertical':'horizontal'});
  if(layout)setStitch({...stitch,layout,direction:stitch.ratio==='auto'?stitch.direction:stitch.ratio==='9:16'?'vertical':'horizontal'});
  if(axis)setStitch({...stitch,direction:axis});
  q('.editorError').textContent='';
  stitchPreview();summary();
 };
 q('.stitchFit').onchange=e=>{
  setStitch({...stitch,fit:e.target.value});
  stitchPreview();summary();
 };
 function renderRefs(){
  const strip=q('.referenceStrip');
  if(form.elements.route.value==='stitch'){strip.hidden=true;stitchPreview();return;}
  const counts={};
  const html=edges.map(edge=>{
   const src=state.nodes.find(n=>n.id===edge.source);
   if(!src)return '';
   const seedVoice=form.elements.route.value==='eva-seed-audio'&&edge.role==='audio';
   const ref=(seedVoice||form.elements.route.value==='muse'||kindFor().exclusiveFrames)&&{image:'@图片',video:'@视频',audio:'@音频'}[edge.role];
   counts[edge.role]=(counts[edge.role]||0)+1;
   const voice=form.elements.route.value==='eva-indextts2'&&edge.role==='audio';
   const name=(voice?(counts.audio===1?'音色':'情绪'):ref?ref+counts[edge.role]:roles[edge.role])+' · '+src.title;
   const thumb=src.file&&['image','video'].includes(src.kind)?'<img alt="" decoding="async" src="'+smallPreview(src)+'">':'';
   return '<span class="referenceChip" title="'+safe(name)+'">'+thumb+'<span>'+safe(seedVoice||voice||kindFor().exclusiveFrames?name:src.title)+'</span></span>';
  }).join('');
  if(strip.innerHTML!==html)strip.innerHTML=html;
  strip.hidden=!html;
 }
 const direction=q('.cinemaDirection'), choice=q('.cinemaSelect');
 const checks=q('.cinemaChecks'), toggleChecks=q('.toggleCinemaChecks');
 let manualSkills=[];
 function setManualSkills(ids){
  manualSkills=ids.slice();
  for(const field of checks.querySelectorAll('input'))field.checked=manualSkills.includes(field.value);
 }
 toggleChecks.onclick=()=>{
  setManualSkills(manualSkills.length===allCinemaSkillIds.length?[]:allCinemaSkillIds);
  renderDirection();
 };
 function directionValue(){
  if(choice.value!=='manual')return choice.value;
  if(manualSkills.length===1 && base.config.cinemaSkill===manualSkills[0])return manualSkills[0];
  return manualSkills.slice();
 }
 function renderDirection(){
  if(direction.hidden)return;
  toggleChecks.hidden=checks.hidden=choice.value!=='manual';
  toggleChecks.textContent=manualSkills.length===allCinemaSkillIds.length?'全不选':'全选';
  const chosen=manualSkills.map(id=>cinemaSkills.find(skill=>skill.id===id)).filter(Boolean);
  q('.cinemaChoice').textContent=checks.hidden?choice.selectedOptions[0].textContent
    :chosen.length>2?'已选 '+chosen.length+' 项':chosen.map(s=>s.name).join('、')||'手动多选';
  if(!direction.open)return;
  const notes=edges.filter(edge=>edge.role==='prompt').map(edge=>state.nodes.find(src=>src.id===edge.source)?.text);
  const prompt=[...notes,text.value].filter(Boolean).join('\n\n');
  const result=composeVideoPrompt(prompt,values().config,edges.map(edge=>edge.role),state.visualPromptRule);
  q('.cinemaGuide').textContent=!checks.hidden?chosen.map(s=>s.name+' · '+s.guide).join('\n')
    :choice.value==='auto'&&result.notes.length?'本镜选用'+result.notes.map(note=>note.name).join('、'):'';
  q('.cinemaPreview').textContent=result.text;
 }
 direction.ontoggle=renderDirection;
 choice.onchange=renderDirection;
 checks.onchange=event=>{
  const field=event.target;
  if(field.checked)manualSkills.push(field.value);
  else manualSkills=manualSkills.filter(id=>id!==field.value);
  renderDirection();
 };
 const tools=q('.audioTools');
 tools.onclick=event=>{
  const button=event.target.closest('button');
  if(!button||busy)return;
  if(button.dataset.sound){
   const sample=evaEditor.soundTemplate(button.dataset.sound);
   const insert=(text.value?'\n\n':'')+sample;
   if(text.value.length+insert.length>text.maxLength)return toast('文字过长，请先精简内容');
   text.focus({preventScroll:true});
   text.setRangeText(insert,text.value.length,text.value.length,'end');
   text.dispatchEvent(new Event('input',{bubbles:true}));
   text.scrollTop=text.scrollHeight;
   return;
  }
  const field=form.elements.route.value==='suno'?form.elements.musicMode:form.elements.model;
  if(field.value!==button.dataset.choice){
   field.value=button.dataset.choice;
   field.dispatchEvent(new Event('change',{bubbles:true}));
   summary();
  }
  if(button.dataset.choice==='lyrics'){showSettings(true);form.elements.lyrics.focus();}
 };
 const voiceDrafts=new Map();
 function renderParams(initial){
  const c=kindFor(),v=initial??c.defaults??(form.elements.route.value==='wan-auto'&&state.eva&&!state.grs?{resolution:'720p'}:{});
  direction.hidden=c.kind!=='video';
  choice.disabled=direction.hidden;
  const selection=v.cinemaSkill??(initial?'off':allCinemaSkillIds);
  choice.value=selection==='auto'||selection==='off'?selection:'manual';
  // An explicit manual selection (including an empty one) survives mode changes.
  setManualSkills(Array.isArray(selection)?selection:choice.value==='manual'?[selection]:allCinemaSkillIds);
  const stitch=form.elements.route.value==='stitch';
  q('.stitchTool').hidden=!stitch;
  q('.promptMode').textContent=stitch?'拼图':'提示词';
  q('.settingsMode').textContent=stitch?'输入顺序':'参数';
  if(stitch)setStitch(v);
  text.hidden=stitch;text.readOnly=Boolean(c.defaultPrompt);
  if(stitch)text.value='';
  if(c.defaultPrompt)text.value=c.defaultPrompt;
  q('.modelCaption').textContent=c.lines?'线路':'模型';
  const mj=form.elements.route.value==='midjourney';
  const muse=form.elements.route.value==='muse';
  const legacy=(mj||c.klingReferences)&&!c.models.includes(v.model);
  const models=(legacy?'<option selected disabled hidden value="">旧节点 · 请选择线路</option>':'')+c.models.map(id=>'<option '+(id===v.model?'selected':'')+' value="'+safe(id)+'">'+safe(c.lines?.[id]?.label??(id==='auto'?'自动比价 · GRS AI / EVA':id))+'</option>').join('');
  q('.modelField').innerHTML=c.custom?'<input required name="model" maxlength="120" value="'+safe(v.model||c.models[0])+'">':'<select name="model">'+models+'</select>';
  const fields=[];
  if(c.ratios)fields.push('<label>画幅<select name="ratio">'+options(c.modelRatios?.[v.model??c.models[0]]??c.ratios,v.ratio)+'</select></label>');
  if(c.res)fields.push('<label>分辨率<select name="resolution">'+options(c.lines?.[v.model]?.resolutions??c.res,v.resolution)+'</select></label>');
  const seconds=c.lines?.[v.model]?.seconds??c.seconds;
  if(muse)fields.push('<label>时长（秒）<select name="duration">'+options(c.lines[v.model].durations,v.duration)+'</select></label>');
  else if(seconds)fields.push('<label>时长（秒）<input name="duration" type="number" min="'+seconds[0]+'" max="'+seconds[1]+'" step="1" value="'+(v.duration||5)+'" required></label>');
  if(c.provider==='aliyun'){
   fields.push('<label>任务类型<select name="taskType">'+[['auto','生成视频'],['edit','编辑视频'],['extend','延长视频']].map(([key,label])=>'<option value="'+key+'" '+(key===v.taskType?'selected':'')+'>'+label+'</option>').join('')+'</select></label>');
   fields.push('<label>同步声音<select name="audio"><option value="true">生成声音</option><option value="false" '+(v.audio===false?'selected':'')+'>静音</option></select></label>');
  }
  if(form.elements.route.value==='edits')fields.push('<label>已有参考图网址（可选）<input type="url" name="imageUrl" placeholder="https://…" value="'+safe(v.imageUrl||'')+'"></label>');
  if(c.provider==='eva'||c.provider==='compare')fields.push(evaEditor.fields(form.elements.route.value,v,safe,state,edges));
  if(c.provider==='minimax-music')fields.push(musicEditor.fields(v,safe));
  q('.parameters').innerHTML=fields.join('');q('.parameters').hidden=!fields.join('');
  if(form.elements.route.value==='eva-seed-audio'&&q('.seedFilter'))evaEditor.bindVoiceFilter(form);
  if(form.elements.route.value==='eva-indextts2'){
   const current=form.elements.model.value;
   form.elements.model.onchange=()=>{
    const next=form.elements.model.value;
    form.elements.model.value=current;
    voiceDrafts.set(current,values().config);
    renderParams(voiceDrafts.get(next)??{route:'eva-indextts2',model:next});
    if(!q('.editorSettings').hidden)form.elements.model.focus({preventScroll:true});
   };
  }
  if(c.klingReferences)form.elements.model.onchange=()=>{
    const duration=form.elements.duration;
    const [min]=c.seconds;
    if(duration.value&&Number(duration.value)<min){
     duration.value=min;toast('所选线路最短 '+min+' 秒，已调整时长');
    }
    renderInputs();
  };
  else if(c.modelRatios)form.elements.model.onchange=()=>{
   const field=form.elements.ratio, ratios=c.modelRatios[form.elements.model.value]??c.ratios;
   if(muse){
    const {resolution,model,duration}=form.elements,line=c.lines[model.value];
    if(!ratios.includes(field.value))toast('本线路不支持原画幅，已选 16:9');
    if(!line.durations.includes(Number(duration.value)))toast('本线路不支持原时长，已重置为 5 秒');
    duration.innerHTML=options(line.durations,line.durations.includes(Number(duration.value))?Number(duration.value):5);
    resolution.innerHTML=options(line.resolutions,line.frames?resolution.value:'480p');
    field.innerHTML=options(ratios,field.value);
    renderInputs();return;
   }
   if(mj){
    const {resolution,model}=form.elements;
    const line=c.lines[model.value];
    if(!line)return;
    if(!ratios.includes(field.value))toast('本线路不支持原画幅，已选 16:9');
    if(!line.resolutions.includes(resolution.value))toast('本线路不支持原分辨率，已选 1K');
    resolution.innerHTML=options(line.resolutions,resolution.value);
   }
   field.innerHTML=options(ratios,field.value);
   summary();
  };
  if(c.provider==='aliyun'){
   const {taskType,duration,ratio}=form.elements;
   const applyMode=()=>{
    const editing=taskType.value==='edit',fixedRatio=taskType.value!=='auto';
    if(fixedRatio)ratio.value='adaptive';
    ratio.disabled=fixedRatio;
    duration.disabled=editing;
    if(editing)duration.value='-1';else if(Number(duration.value)<2)duration.value='5';
    duration.closest('label').hidden=editing;
    summary();
   };
   taskType.onchange=applyMode;applyMode();
  }
  renderInputs();
 }
 let previousKind=kindFor().kind;
 form.elements.route.onchange=()=>{
  const kind=kindFor().kind;
  voiceDrafts.clear();
  if(text.readOnly&&!text.hidden&&!kindFor().defaultPrompt)text.value='';
  if(kind==='video')text.value=videoPrompt(text.value);
  else if(previousKind==='video')text.value=videoPromptBody(text.value);
  previousKind=kind;
  renderParams();summary();
 };renderParams(node.config);
 q('.addInput').onclick=()=>{
  const src=state.nodes.find(n=>n.id===q('.source').value);
  if(!src)return;
  const role=availableRoles(src,kindFor(),state.catalog,edges)[0];
  if(role)changeInputs(()=>edges.push({source:src.id,role}));
 };
 q('.connections').onchange=e=>{
  if(e.target.matches('[data-index]'))changeInputs(()=>{edges[Number(e.target.dataset.index)].role=e.target.value;});
 };
 q('.connections').onclick=e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.hasAttribute('data-cut'))changeInputs(()=>edges.splice(Number(b.dataset.cut),1));
  if(b.hasAttribute('data-up'))changeInputs(()=>{
   const i=Number(b.dataset.up);if(i>0)[edges[i-1],edges[i]]=[edges[i],edges[i-1]];
  });
 };
 function values(){
  const {title,text,...config}=Object.fromEntries(new FormData(form));
  if(config.route==='stitch'){
   if(base.config.route==='stitch'&&equal(stitchOptions(base.config),stitch))return {title,text,config:base.config,inputs:edges};
   Object.assign(config,stitch);
  }
  if((config.route==='midjourney'||config.route==='kling')&&!config.model)return {title,text,config:base.config,inputs:edges};
  if(kindFor().provider==='eva')evaEditor.normalize(config,kindFor());
  if(config.route==='happywan'){
   config.audio=config.audio==='true';
   if(config.taskType!=='auto')config.ratio='adaptive';
   if(config.taskType==='edit')config.duration=-1;
  }
  if(kindFor().kind==='video' && (choice.value!=='off'||base.config.cinemaSkill!==undefined))config.cinemaSkill=directionValue();
  if(config.duration!==undefined) config.duration=Number(config.duration);
  if(!config.imageUrl)delete config.imageUrl;
  return {title,text,config,inputs:edges};
 }
 function summary(){
  const cfg=values().config;
  const audioTools=evaEditor.audioTools(cfg);
  if(tools.innerHTML!==audioTools)tools.innerHTML=audioTools;
  tools.hidden=!audioTools;
  q('.promptMode').textContent=cfg.route==='eva-indextts2'?'台词':cfg.route==='eva-seed-audio'&&cfg.scenario==='omni-dubbing'?'声音设计':cfg.route==='stitch'?'拼图':'提示词';
  q('.editorModel').textContent=cfg.model==='wan-3.0'?'Wan 3.0':cfg.model;
  q('.editorSummary').textContent=[cfg.ratio==='adaptive'?'自适应画幅':cfg.ratio,cfg.resolution,cfg.duration===-1?'跟随原片':cfg.duration&&cfg.duration+' 秒',edges.length+' 条输入'].filter(Boolean).join(' · ');
  const route=kindFor(),local=route.local;
  if(route.singleImage)q('.editorSummary').textContent=cfg.ratio+' · '+cfg.resolution+' · '+(edges.some(e=>e.role!=='image')?'请断开不兼容的连线':edges.length===1?'已接原图':'请接入一张原图');
  const rule=state.visualPromptRule;
  const hint=q('.boardPromptRule');
  text.maxLength=route.kind==='video'?(route.promptLimit??12000)+videoPromptPrefix.length+1:12000;
  const missingLead=route.kind==='video'&&text.value.split('\n',1)[0]!==videoPromptPrefix;
  const redundantSubtitle=route.kind==='video'&&rule==='画面中不要出现文字字幕。';
  hint.hidden=route.singleImage||(!missingLead&&(!rule || !['image','video'].includes(route.kind) || text.value.includes(rule) || redundantSubtitle));
  hint.textContent=hint.hidden?'':missingLead?'视频生成时首行自动补入「'+videoPromptPrefix+'」':'此画布生成时自动附加「'+rule+'」';
  text.placeholder=local?'写下要朗读的台词，或接入文本节点':'描述这个镜头，或接入一张提示词便签';
  q('.runRecipe').title=local?'在本机生成普通话 M4A 音轨':'通过 GRS AI 计费生成';
  q('.runRecipe').textContent=route.singleImage?'开始放大 ↗':local?'生成配音':'运行生成 ↗';
  let configured=local?state.localSpeech:state.grs;
  if(route.retired){
   configured=false;
   q('.runRecipe').title='直连已停用';
   q('.editorSummary').textContent='直连已停用，请在参数中切换接口';
  }
  if((cfg.route==='banana'||cfg.route==='banana-upscale')&&cfg.model==='nano-banana-3'&&configured)q('.editorSummary').textContent='GRS AI · 约 ¥0.07 / 张 · '+q('.editorSummary').textContent;
  if(route.provider==='eva'||route.provider==='compare')configured=evaEditor.update(form,cfg,state.eva,edges,state);
  const imageUpscale=state.imageUpscale??state.trim;
  if(cfg.route==='stitch'){
   const invalid=edges.some(e=>e.role!=='image');
   const issue=stitchIssue(stitch,edges.length);
   configured=imageUpscale&&!invalid&&!issue;
   hint.hidden=true;
   q('.runRecipe').title='在本机合并为一张 PNG，不计费';
   q('.runRecipe').textContent='拼接图片';
   q('.editorSummary').textContent=!imageUpscale?'本机缺少图像处理组件':invalid?'请断开不兼容的连线':issue||edges.length+' 张 · '+(stitch.ratio==='auto'?'无底直拼':stitch.ratio+(stitch.fit==='cover'?' 居中裁切':' 白底'))+' · 本机 PNG';
  }
  if(route.singleImage){
   if(!imageUpscale)q('.editorSummary').textContent='本机缺少图像处理组件';
   else if(!configured)q('.editorSummary').textContent='请在设置中配置 GRS AI Key';
  }
  q('.runRecipe').disabled=!configured||busy||conflict||Boolean(route.singleImage&&(!imageUpscale||edges.length!==1||edges[0].role!=='image'));
  optimize.hidden=q('.editorPrompt').hidden||!optimizationContext(cfg);
  optimize.disabled=busy||conflict;
  q('.saveRecipe').disabled=busy||conflict||(['midjourney','kling'].includes(cfg.route)&&!form.elements.model.value);
  renderDirection();
 }
 const tabScroll={prompt:0,settings:0};
 function showSettings(open){
  const scroller=q('.editorScroll');
  const previous=q('.editorPrompt').hidden?'settings':'prompt';
  tabScroll[previous]=scroller.scrollTop;
  q('.editorPrompt').hidden=open;
  q('.editorSettings').hidden=!open;
  optimize.hidden=open||!optimizationContext();
  q('.settingsMode').setAttribute('aria-expanded',String(open));
  q('.promptMode').setAttribute('aria-pressed',String(!open));
  if(open)renderInputs();
  scroller.scrollTop=tabScroll[open?'settings':'prompt'];
  position();
 }
 function applyField(key,n){
  if(key==='text')text.value=n.text||'';
  if(key==='title')title.value=n.title;
  if(key==='config'){voiceDrafts.clear();form.elements.route.value=n.config.route;previousKind=kindFor().kind;renderParams(n.config);}
  if(key==='inputs'){inputUndo.length=inputRedo.length=0;edges=n.inputs.map(edge=>({...edge}));renderInputs();}
 }
 let latest=node;
 function sync(next){
  latest=next;
  if(next.version!==base.version){
   const local=values();
   for(const key of ['title','text','config','inputs']){
    if(equal(base[key],next[key]))continue;
    if(equal(local[key],base[key]))applyField(key,next);
    else if(!equal(local[key],next[key]))conflict=true;
   }
   base=next;
   q('.editorConflict').hidden=!conflict;
  }
  if(!q('.editorSettings').hidden)renderInputs();else{renderRefs();summary();}
 }
 q('.useRemote').onclick=()=>{
  for(const key of ['title','text','config','inputs'])applyField(key,latest);
  conflict=false;q('.editorConflict').hidden=true;summary();
 };
 q('.keepDraft').onclick=()=>{conflict=false;q('.editorConflict').hidden=true;summary();};
 q('.promptMode').onclick=()=>{showSettings(false);text.focus({preventScroll:true});};
 q('.settingsMode').onclick=()=>showSettings(true);
 q('.dismiss').onclick=close;
 q('.removeRecipe').onclick=()=>remove(latest);
 q('.parameters').addEventListener('click',async event=>{
  const btn=event.target.closest('.useBoardStyle,.clearBoardStyle');
  if(!btn||busy||conflict)return;
  const clear=btn.classList.contains('clearBoardStyle'),cfg=values().config;
  if(!clear&&(!cfg.sref||cfg.sref==='off'||!form.elements.sw.reportValidity()))return;
  busy=true;form.inert=true;q('.editorError').textContent='';
  try{
   await mutate(()=>request('/api/boards/'+node.board+'/mj-style','PUT',clear?{sref:''}:{sref:cfg.sref,sw:cfg.sw}));
   if(!clear&&form.elements.stylePick)form.elements.stylePick.value='';
   toast(clear?'已清除画布 MJ 风格':'画布默认风格已设置 · 后续 MJ 生成自动采用');
  }catch(e){q('.editorError').textContent=e.message;}
  finally{busy=false;form.inert=false;summary();}
 });
 form.addEventListener('input',event=>{
  q('.editorError').textContent='';
  // The route change handler builds the new fields before reading their values.
  if(event.target!==form.elements.route&&!(event.target===form.elements.model&&form.elements.route.value==='eva-indextts2'))summary();
 });
 form.onsubmit=async event=>{
  event.preventDefault();
  if(busy||conflict)return;
  if(form.elements.route.value==='kling'&&!form.elements.model.value){showSettings(true);toast('请先选择可灵线路');return;}
  if(form.elements.route.value==='midjourney'&&!form.elements.model.value){showSettings(true);toast('请先选择 MJ 线路');return;}
  if(!form.checkValidity()){showSettings(true);form.reportValidity();return;}
  const run=event.submitter?.value==='run',local=values(),changes={};
  for(const key of Object.keys(local))if(!equal(local[key],base[key]))changes[key]=local[key];
  busy=true;form.inert=true;q('.editorError').textContent='';summary();
  try{
   const result=await mutate(async()=>{
    if(Object.keys(changes).length){
     const saved=await request('/api/generators/'+node.id,'PATCH',{version:base.version,...changes});
     for(const key of Object.keys(changes))if(!equal(local[key],saved[key]))applyField(key,saved);
     base=latest=saved;
     inputUndo.length=inputRedo.length=0;
    }
    if(run){
     if(!retry||retry.version!==base.version)retry={version:base.version,runKey:crypto.randomUUID()};
     return request('/api/generators/'+node.id+'/run','POST',retry);
    }
   });
   if(run){retry=null;if(form.isConnected&&state.board===node.board)focusNode(result);toast(local.config.route==='stitch'?'正在本机拼接':'已提交生成');}
   else toast('节点已保存');
  }catch(err){q('.editorError').textContent=err.message;if(!form.isConnected)toast(err.message);}
  finally{busy=false;form.inert=false;summary();}
 };
 return {form,sync,showSettings,inputHistory,draft:values,dirty:()=>Object.entries(values()).some(([key,v])=>!equal(v,base[key]))};
}

export function noteEditor(node,{state,request,mutate,toast,close}){
 const form=document.createElement('form');
 form.className='nodeEditor';
 form.innerHTML='<div class="editorTop"><strong>编辑文本</strong><button type="button" class="dismiss" aria-label="收起文本编辑器">×</button></div><div class="editorScroll"><textarea aria-label="正文" maxlength="20000" rows="5"></textarea></div><div class="editorError" role="alert"></div><div class="editorFooter"><small class="editorSummary"></small><button type="button" class="saveRecipe reloadNote" hidden>载入新版</button><button type="submit" class="runRecipe">保存文本</button></div>';
 const text=form.querySelector('textarea'),summary=form.querySelector('small'),error=form.querySelector('.editorError');
 let base=node,latest=node;
 text.value=node.text||'';
 summary.textContent=node.title;
 const reload=form.querySelector('.reloadNote');
 const optimize=attachOptimizer({form,text,node,state,request,toast,context:()=>reload.hidden?
  {key:node.id,target:'text',label:'文本节点',limit:text.maxLength}:null});
 optimize.hidden=!state.claudeModels?.length;
 function accept(n){base=n;latest=n;text.value=n.text||'';reload.hidden=true;optimize.disabled=false;error.textContent='';}
 function sync(n){
  latest=n;summary.textContent=n.title;
  if(n.version===base.version)return;
  if(text.value===(base.text||'')||text.value===(n.text||''))accept(n);
  else if(base.text===n.text)base=n;
  else{error.textContent='正文已在其他窗口修改，请先核对新版。';reload.hidden=false;optimize.disabled=true;}
 }
 reload.onclick=()=>accept(latest);
 form.querySelector('.dismiss').onclick=close;
 form.onsubmit=async e=>{
  e.preventDefault();if(form.inert||!reload.hidden)return;
  form.inert=true;
  try{
   const saved=await mutate(()=>request('/api/nodes/'+node.id,'PATCH',{version:base.version,text:text.value}));
   accept(saved);toast('文本已保存');
   if(form.isConnected)close();
  }catch(err){error.textContent=err.message;}finally{form.inert=false;}
 };
 return {form,sync,draft:()=>({text:text.value}),dirty:()=>text.value!==(base.text||'')};
}
