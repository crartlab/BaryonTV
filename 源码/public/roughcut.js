import {icon} from './icons.js';

export function roughcutEditor({state,pop,request,mutate,focusNode,toast,safe,mediaThumb}) {
  const board = state.board;
  const sources = state.nodes.filter(n=>n.file && (n.kind==='image'||n.kind==='video'));
  const nodes = new Map(sources.map(n=>[n.id,n]));
  const route = '/api/boards/'+encodeURIComponent(board)+'/roughcut';
  const initial = state.roughcut || {version:0,ratio:'16:9',clips:[]};
  let version = initial.version;
  let clips = initial.clips.map(clip=>({...clip}));

  pop('粗剪',`<form id="cutForm" class="fields">
    <fieldset class="cutControls">
      <div class="cutHead"><div><strong>镜头顺序</strong><p id="cutStats" class="muted"></p></div>
        <label>输出画幅<select id="cutRatio"><option>16:9</option><option>9:16</option><option>1:1</option></select></label></div>
      <ol id="cutList"></ol>
      <div class="cutAdd"><select id="cutSource" aria-label="画布素材"></select><button type="button" id="cutAdd" class="action">${icon('plus')} 添加镜头</button></div>
      <div class="buttons"><button type="submit" class="action">保存草稿</button><button type="submit" id="cutExport" class="primary">${icon('video')} 导出 MP4</button></div>
    </fieldset></form>`,true);
  const form = document.querySelector('#cutForm');
  const fieldset = form.querySelector('fieldset');
  const list = form.querySelector('#cutList'), stats = form.querySelector('#cutStats');
  const ratio = form.querySelector('#cutRatio'), picker = form.querySelector('#cutSource');
  const add = form.querySelector('#cutAdd'), output = form.querySelector('#cutExport');
  const error = document.querySelector('#formError'), dialog = form.closest('dialog');
  const visible = ()=>form.isConnected && dialog.open && board===state.board;
  ratio.value = initial.ratio;
  picker.innerHTML = sources.map(n=>'<option value="'+safe(n.id)+'">'+safe(n.title)+' · '+(n.kind==='image'?'图片':'视频')+'</option>').join('') || '<option>先向画布导入图片或视频</option>';
  picker.disabled = add.disabled = !sources.length;

  function summarize() {
    let frames=0,unknown=false;
    for (const c of clips) {
      const duration = nodes.get(c.source)?.kind==='image' ? c.duration : c.end==null ? null : c.end-(c.start ?? 0);
      if (duration==null || duration<=0) unknown=true;
      else frames+=Math.max(1,Math.round(duration*25));
    }
    stats.textContent = clips.length+' 镜'+(unknown?' · 保存后计算片长':' · '+Number((frames/25).toFixed(2))+' 秒')+' · 25 fps';
  }
  function seconds(label,key,value,placeholder='') {
    return '<label>'+label+'<input data-time="'+key+'" type="number" min="'+(key==='duration'?0.04:0)+'" step="any" '+(key==='duration'?'required ':'')+'value="'+safe(value)+'" placeholder="'+placeholder+'"></label>';
  }
  function draw() {
    list.innerHTML = clips.map((clip,index)=>{
      const n=nodes.get(clip.source);
      const controls=n?.kind==='image'?seconds('停留（秒）','duration',clip.duration):
        seconds('入点（秒）','start',clip.start,'0')+seconds('出点（秒）','end',clip.end,'片尾');
      return `<li data-index="${index}"><div class="cutShot"><span class="cutNumber">${String(index+1).padStart(2,'0')}</span>
        ${n?mediaThumb(n):''}<strong>${safe(n?.title||'素材已移除')}</strong>
        <div class="cutOrder"><button type="button" data-move="-1" aria-label="上移第 ${index+1} 镜" ${index===0?'disabled':''}>↑</button>
        <button type="button" data-move="1" aria-label="下移第 ${index+1} 镜" ${index===clips.length-1?'disabled':''}>↓</button>
        <button type="button" data-remove aria-label="移除第 ${index+1} 镜">${icon('close')}</button></div></div>
        <div class="cutTimes">${controls}</div></li>`;
    }).join('') || '<li class="cutEmpty">从画布素材中添加第一个镜头</li>';
    output.disabled = !clips.length || !state.trim;
    output.title = state.trim?'':'导出需要 FFmpeg';
    summarize();
  }
  add.onclick=()=>{
    const n=nodes.get(picker.value);
    if (!n) return;
    clips.push(n.kind==='image'?{source:n.id,duration:3}:{source:n.id,start:0,end:null});
    draw();
  };
  list.oninput=e=>{
    const key=e.target.dataset.time;
    if (!key) return;
    clips[Number(e.target.closest('li').dataset.index)][key]=e.target.value===''?null:e.target.valueAsNumber;
    summarize();
  };
  list.onclick=e=>{
    const button=e.target.closest('button');
    if (!button) return;
    const i=Number(button.closest('li').dataset.index);
    if (button.hasAttribute('data-remove')) clips.splice(i,1);
    else {
      const j=i+Number(button.dataset.move);
      [clips[i],clips[j]]=[clips[j],clips[i]];
    }
    draw();
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if (fieldset.disabled) return;
    const exporting=e.submitter===output;
    fieldset.disabled=true;error.textContent='';
    if (exporting) output.textContent='本机渲染中…';
    try {
      const saved=await mutate(()=>request(route,'PUT',{version,ratio:ratio.value,clips}));
      version=saved.version; clips=saved.clips;
      if (exporting) {
        const movie=await mutate(()=>request(route+'/export','POST',{version}));
        if (visible()) {dialog.close();focusNode(movie);}
        toast('粗剪 MP4 已放到画布');
      } else if (visible()) {
        draw();
        toast('粗剪草稿已保存');
        stats.textContent+=' · 已保存';
      }
    } catch (err) {
      if (visible()) error.textContent=err.message;
      else toast(err.message);
    } finally {
      fieldset.disabled=false;
      output.innerHTML=icon('video')+' 导出 MP4';
    }
  };
  draw();
}
