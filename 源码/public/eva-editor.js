import {V9,mjLines,mjEstimate,mjName} from './mj-lines.js';
import {klingIssue,klingImageIssue,chooseKlingLine,klingJ} from './kling.js';
import {klingFramePrompt,klingPairPrompt,defaultFramePrompt,composeVideoPrompt} from './cinema-skills.js';
import {compared,evaVideo,videoQuote,videoIssue} from './video-rates.js';
import {museIssue} from './muse.js';
import {videoPromptBody} from './video-prompt.js';
import {seedVoices,seedModes,seedLimit,defaultVoiceName,seedInputIssue,seedPromptIssue} from './seed-audio.js';
// EVA shares the same node editor, inputs and saved recipes in the two clients.
// Read the output snapshot, never the parent generator's current model.
export function mjTaskCaption(n){
 if(n.config?.route!=='midjourney'&&n.config?.route!=='eva-banana')return '';
 if(n.status==='submitting')return '正在提交至 EVA';
 if(n.status==='running'){
  if(n.evaRetries>0)return '正在重试查询或下载';
  if(n.remote&&!(n.progress>0))return 'EVA 已受理 · 等待进度';
 }
 if(n.status==='failed'&&/\[upstream\]/i.test(n.error||''))return 'EVA 上游失败 · 查看详情';
 return '';
}
const songModes={instrumental:'独立纯音乐',auto:'人声歌曲 · 自动作词',lyrics:'人声歌曲 · 自填歌词'};
// Templates are editable text. Only an explicit click inserts one into the draft.
const soundTemplates={
 '环境声':'只生成环境声。近处雨滴断续敲窗，远处车声从左向右掠过，室内保持安静。不要对白和音乐。',
 '动作拟音':'只生成动作音效。脚跟触地先闷后脆，衣料随转身摩擦，手掌按住木桌时发出短促的轻响。不要对白和音乐。',
 '画面配乐':'只生成原创器乐配乐。开场用低音弦乐铺底，动作加快时加入轻打击乐，转场前收住，留出对白空间。无人声和音效。',
 '综合声音':'环境声保持在远处，动作声贴近画面，器乐配乐轻铺在下方。每次动作接触时突出拟音，配乐随之减弱。留出对白空间，不生成说话声。',
 '时间轴':'[0.0s:6.0s] 风声低而持续。\n[1.0s:2.5s] 两下脚步由远及近。\n[3.0s:3.5s] 门锁咔哒一声。\n[3.5s:6.0s] 房门缓慢推开，风声变近。'
};
function canStyle(n){
 return n.kind==='image'&&n.file&&n.status==='ready'&&n.config?.route==='midjourney'&&n.remote&&Number.isInteger(n.evaIndex);
}
function styleName(style,state){
 if(!style.sref.startsWith('image:'))return style.sref.startsWith('https:')?'图片直链':style.sref;
 return state.nodes.find(n=>n.id===style.sref.slice(6))?.title||'原图不可用';
}
export const evaEditor={
 audioTools(cfg){
  if(cfg.route==='eva-seed-audio'&&cfg.scenario==='omni-dubbing')
   return '<span>插入示例</span>'+Object.keys(soundTemplates).map(label=>'<button type="button" data-sound="'+label+'">'+label+'</button>').join('');
  const clone=cfg.route==='eva-indextts2';
  if(!clone&&cfg.route!=='suno')return '';
  const options=clone?{'indextts2-v1':'IndexTTS2 · 默认','mimo-v2.5-audio':'MiMo v2.5 · 备选'}:songModes;
  const value=clone?cfg.model:cfg.musicMode;
  return '<span>'+(clone?'克隆线路':'音乐类型')+'</span>'+Object.entries(options).map(([key,name])=>
    '<button type="button" data-choice="'+key+'" aria-pressed="'+(key===value)+'">'+name+'</button>').join('');
 },
 soundTemplate(name){return Object.hasOwn(soundTemplates,name)?soundTemplates[name]:'';},
 bindVoiceFilter(form){
  const filter=form.querySelector('.seedFilter'),picker=form.elements.voiceId;
  const groups=[...picker.querySelectorAll('optgroup')].map(group=>[group,[...group.children]]);
  filter.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();picker.focus();}};
  filter.oninput=()=>{
   const term=filter.value.trim().toLowerCase(),selected=picker.value;
   let count=0;
   for(const [group,options] of groups){
    const visible=options.filter(o=>{
     const match=(group.label+o.textContent+o.value).toLowerCase().includes(term);
     if(match)count++;
     return match||o.value===selected;
    });
    group.replaceChildren(...visible);
    if(visible.length)picker.append(group);else group.remove();
   }
   picker.value=selected;
   form.querySelector('.seedCount').textContent=term?'匹配 '+count+' 个':'共 '+count+' 个';
  };
  filter.oninput();
 },
 fields(route,v,safe,state,edges=[]){
  const select=(name,label,options,selected=v[name])=>'<label>'+label+'<select name="'+name+'">'+
    Object.entries(options).map(([key,value])=>'<option value="'+key+'" '+(key===selected?'selected':'')+'>'+value+'</option>').join('')+'</select></label>';
  const number=(name,label,min,max,def,step=1)=>'<label>'+label+'<input name="'+name+'" type="number" min="'+min+'" max="'+max+'" step="'+step+'" value="'+safe(String(v[name]??def))+'" '+(def===''?'placeholder="随机"':'required')+'></label>';
  const title='<label>曲名（可选）<input name="songTitle" maxlength="100" value="'+safe(v.songTitle||'')+'"></label>';
  if(route==='eva-seed-audio'){
   // Older reading/voice recipes keep their original controls and provider payload.
   const scenario=v.scenario??'omni-dubbing';
   if(scenario==='omni-dubbing'&&!v.voiceId)return '<input type="hidden" name="scenario" value="omni-dubbing"><input type="hidden" name="voiceId" value=""><p class="videoPrice seedHelp"></p>';
   const groups=Object.entries(seedVoices).map(([group,list])=>'<optgroup label="'+safe(group)+'">'+
    list.map(([id,label])=>'<option value="'+id+'" '+(id===v.voiceId?'selected':'')+'>'+safe(label)+'</option>').join('')+'</optgroup>').join('');
   return select('scenario','声音模式',seedModes,scenario)+
    '<label>筛选音色<input type="search" class="seedFilter" autocomplete="off" placeholder="名称、性别、风格"></label>'+
    '<label class="seedPicker"><span>音色 · <span class="seedCount"></span></span><select name="voiceId"><option value="">自动匹配</option>'+groups+'</select></label>'+
    '<p class="videoPrice seedHelp"></p>';
  }
  if(route==='eva-indextts2'){
   const levels=['高兴','愤怒','悲伤','恐惧','厌恶','低落','惊讶','平静'];
   if(v.model==='mimo-v2.5-audio')return number('maxSeconds','时长上限（秒）',1,3600,30)+
    '<label class="cloneStyle">表演指导（可选，不朗读）<input name="style" maxlength="1000" placeholder="压低声音，语速放慢，句尾稍停" value="'+safe(v.style??'')+'"></label>'+
    '<p class="videoPrice">接入一段已获授权的音色录音。表演指导控制语气和节奏。EVA 按时长上限预扣，按实际输出结算，¥0.002/秒。输出 WAV。</p>';
   return number('maxSeconds','时长上限（秒）',1,120,30)+
    select('emotionMode','情绪方式',{reference:'跟随录音',vector:'八维手调'},v.emotionMode||'reference')+
    '<div class="voiceLevels" hidden>'+levels.map((label,i)=>number('mood'+i,label,0,1.4,v.emotion?.[i]??0,0.01)).join('')+'</div>'+
    '<p class="videoPrice">第一条音频定音色。跟随录音时可再接一条音频定情绪。拖线顺序决定用途，可用 ↑ 调整。只接入有使用权的录音。运行时上传至 EVA，输出 WAV。¥0.005/秒，每条最低 ¥0.05。</p>';
  }
  if(route==='eva-responses')return '<p class="videoPrice">每百万 Token 输入约 ¥0.42，输出约 ¥2.10。图片输入请选 GRS AI 的 Responses 接口。</p>';
  if(route==='eva-music')return select('musicMode','音乐类型',{instrumental:'纯音乐（尽量无人声）',auto:'歌曲 · 自动作词'},v.musicMode??'instrumental')+
    '<p class="videoPrice">每次 1 首，约 ¥0.35。仅使用文字描述，纯音乐仍可能含人声。自填歌词请选择 Suno。</p>';
  if(route==='eva-banana')return select('thinkingLevel','思考强度',{minimal:'低',medium:'中',high:'高'})+
    select('background','背景',{auto:'自动',opaque:'不透明',transparent:'透明 PNG'})+
    '<p class="bananaInfo" aria-live="polite"></p>';
  if(compared.includes(route)||evaVideo.includes(route))return ((route==='eva-happywan'||route==='eva-magi')?select('audio','同步声音',{true:'生成声音',false:'静音'},String(v.audio??true)):'')+'<p class="videoPrice" aria-live="polite"></p>';
  if(route==='muse')return '<p class="museInfo" aria-live="polite"></p>';
  if(route==='kling')return select('audio','同步声音',{true:'生成声音',false:'静音'},String(v.audio??true))+
    '<p class="klingInfo" aria-live="polite"></p><button type="button" class="action klingConvert" hidden></button>';
  if(route==='midjourney'){
   const ref=v.sref||'',image=ref.startsWith('image:'),custom=ref&&!image&&ref!=='off';
   const choices={'':'跟随画布',custom:'输入风格码或链接',off:'本节点关闭'};
   for(const n of state.nodes)if(canStyle(n))choices['image:'+n.id]=n.title;
   if(image&&!choices[ref])choices[ref]='原图不可用，请更换';
   const pick=select('stylePick','风格参考 · --sref',choices,custom?'custom':ref);
   return '<p class="mjLineInfo" aria-live="polite"></p>'+select('mode','生成速度',{relax:'Relax',fast:'Fast'},v.mode??'relax')+
    number('stylize','风格化',0,1000,100)+number('chaos','变化度',0,100,0)+number('seed','种子',0,4294967295,'')+
    '<section class="mjStyle">'+pick+
    '<label>风格码或公开图片直链<input name="sref" maxlength="1800" placeholder="数字码或 https://…/image.png" value="'+safe(custom?ref:'')+'"></label>'+
    number('sw','风格权重 · --sw',0,1000,v.sw??state.mjStyle?.sw??100)+
    '<span class="mjCurrent"></span><div class="mjStyleActions"><button type="button" class="useBoardStyle">设为画布默认</button><button type="button" class="clearBoardStyle">清除画布风格</button></div></section>';
  }
  if(route==='suno')return select('musicMode','音乐类型',songModes)+title+
    '<label class="musicLyrics">歌词<textarea rows="5" maxlength="5000" name="lyrics" placeholder="可用 [Verse] 和 [Chorus] 分段">'+safe(v.lyrics||'')+'</textarea></label>';
  if(route==='suno-extend')return number('continueAt','续写起点（秒）',0.01,3600,30,0.01)+title+
    '<label class="musicLyrics">曲风（可选）<textarea name="style" rows="3" maxlength="1000" placeholder="描述续写段落的曲风、乐器与情绪">'+safe(v.style||'')+'</textarea></label>';
  return '';
 },
 normalize(cfg,route){
  if(cfg.route==='eva-indextts2'){
   cfg.maxSeconds=Number(cfg.maxSeconds);
   if(cfg.model==='mimo-v2.5-audio')return;
   const values=Array.from({length:8},(_,i)=>{const v=Number(cfg['mood'+i]);delete cfg['mood'+i];return v;});
   if(cfg.emotionMode==='vector')cfg.emotion=values;
   return;
  }
  if(cfg.route==='eva-happywan'||cfg.route==='eva-magi')cfg.audio=cfg.audio==='true';
  if(cfg.route==='kling')cfg.audio=cfg.audio==='true';
  if(cfg.route==='midjourney'){
   const line=mjLines[cfg.model];
   if(!line)return;
   cfg.mjTransport=line.transport;
   cfg.variant=line.variant;
   cfg.mjAction='imagine';
   if(cfg.model!==V9){
    for(const name of ['mode','stylePick','sref','sw','seed','stylize','chaos'])delete cfg[name];
    return;
   }
   const mode=cfg.stylePick;
   delete cfg.stylePick;
   if(!mode){delete cfg.sref;delete cfg.sw;}
   else if(mode==='off'){cfg.sref='off';delete cfg.sw;}
   else {cfg.sref=mode==='custom'?(cfg.sref||'').trim().replace(/^--sref\s+/i,''):mode;cfg.sw=Number(cfg.sw??100);}
  }
  if(cfg.seed==='')delete cfg.seed;
  for(const key of ['seed','stylize','chaos','continueAt'])if(key in cfg)cfg[key]=Number(cfg[key]);
 },
 update(form,cfg,configured,edges,state){
  const fields=form.elements, text=fields.text, btn=form.querySelector('.runRecipe');
  const hint=form.querySelector('.boardPromptRule'),summary=form.querySelector('.editorSummary');
  form.querySelector('.editorModel').textContent=cfg.route==='midjourney'?'Midjourney · EVA':'Suno v6 · EVA';
  const mj=cfg.route==='midjourney', separate=cfg.route==='suno-separate';
  let ready=true,help='';
  text.readOnly=separate;
  text.hidden=text.readOnly;
  if(compared.includes(cfg.route)||evaVideo.includes(cfg.route)){
   const direct=cfg.route==='eva-wan'||cfg.route==='eva-h3';
   const lookup=direct?{...cfg,route:cfg.route==='eva-wan'?'wan-auto':'h3-auto'}:cfg;
   const route=state.catalog[cfg.route],first=edges.some(e=>e.role==='firstFrame');
   const hasVideo=edges.some(e=>e.role==='video');
   const notes=edges.filter(e=>e.role==='prompt').map(e=>state.nodes.find(n=>n.id===e.source)?.text);
   const written=videoPromptBody([...notes,text.value].join('\n'));
   const measure=cfg.route==='wan-auto'&&hasVideo&&cfg.resolution==='720p';
   const quote=videoQuote(lookup,edges,direct?{eva:true}:state);
   const price=quote?(measure?'运行前实测参考视频时长':quote.label+' · 约 '+quote.cost+(hasVideo&&(cfg.route==='eva-happywan'||quote.route==='wan')?' + 参考费':'')):'当前规格无可用线路';
   const [min,max]=route.seconds;
   if(!Number.isInteger(cfg.duration)||cfg.duration<min||cfg.duration>max)help='请选择 '+min+'–'+max+' 秒整数时长';
   else if(!quote)help='请检查已配置的平台、时长、分辨率和参考素材';
   else if(quote.route.startsWith('eva-'))help=videoIssue(direct?cfg:{...cfg,route:quote.route,model:quote.model},edges,true);
   if(!help&&!written&&!(first&&quote?.route.startsWith('eva-')))help='请输入镜头提示词';
   const detail=measure?'按输出与参考视频总秒数比较 GRS AI 按秒价和 EVA AC 按条价。':
    quote?quote.label+' · '+quote.unit+'。':'';
   const info=cfg.route==='eva-magi'?'固定 1080p，4–30 秒，参考视频不加价。首帧可配尾帧，与多模态参考互斥。参考视频与音频（MP3/WAV）各累计最多 30 秒。':
    cfg.route==='eva-happywan'?(cfg.model==='auto'?'自动比较 NV、标准按秒和按条。NV 不接受参考视频。':'本次使用指定线路。'):
    direct?'固定使用 EVA。':lookup.route==='wan-auto'?'720p 可比较 GRS AI 与 EVA AC。其他分辨率使用 GRS AI。':'按时长、画幅和素材比较 GRS AI 与 EVA。';
   if(cfg.route==='eva-magi'){
    const media=edges.filter(e=>e.role!=='prompt');
    // The listing and the API table disagree. Preserve the route's advertised limits and flag the smaller documented range.
    if(!help&&(media.length>20||media.filter(e=>e.role==='video').length>5)){
     hint.hidden=false;hint.textContent='EVA 接口表标注最多 5 段视频、共 20 项素材，超过后可能被拒绝。';
    }
    const prompt=[...notes,text.value].filter(Boolean).join('\n\n');
    if(!help&&Array.from(composeVideoPrompt(prompt,cfg,edges.map(e=>e.role),state.visualPromptRule).text).length>route.promptLimit)
      help='MAGI 2.5 提示词、便签与画布规则合计最多 20000 字';
   }
   form.querySelector('.videoPrice').textContent=detail+info+'按公开标价估算，以实际账单为准。';
   form.querySelector('.editorModel').textContent=route.label;
   summary.textContent=[price,cfg.resolution,cfg.duration+' 秒'].join(' · ');
   if(route.provider==='compare')configured=state.eva||state.grs;
   btn.title=price;btn.textContent='生成视频 ↗';
   if(help){hint.hidden=false;hint.textContent=help;}
   if(!configured)summary.textContent=route.provider==='compare'?'请先配置 EVA 或 GRS AI 密钥':'请先配置 EVA 密钥';
   return configured&&!help;
  }
  if(cfg.route==='eva-banana'){
   const route=state.catalog[cfg.route];
   form.querySelector('.editorModel').textContent=route.label;
   const count=edges.filter(e=>e.role==='image').length;
   const written=text.value.trim()||edges.some(e=>e.role==='prompt'&&state.nodes.find(n=>n.id===e.source)?.text?.trim());
   const cost=cfg.resolution==='8K'?'约 ¥0.18':'约 ¥0.12';
   if(edges.some(e=>!['image','prompt'].includes(e.role)))help='仅支持图片和文本，请调整输入连线。';
   else if(count>route.image)help='最多使用 '+route.image+' 张参考图，请调整连线。';
   ready=Boolean(written)&&!help;
   text.placeholder='描述画面，或接入文本节点。多图参考时可按顺序写明「图 1」「图 2」的用途。';
   form.querySelector('.bananaInfo').textContent='每次生成 1 张，'+cost+'，以 EVA 账单为准。可接入 '+route.image+' 张参考图，单张不超过 20 MiB。点击生成时按输入顺序上传。';
   summary.textContent=[cost,cfg.ratio,cfg.resolution,cfg.background==='transparent'?'透明 PNG':'',count+'/'+route.image+' 张参考'].filter(Boolean).join(' · ');
   btn.textContent='生成图像 ↗';
  }else if(cfg.route==='muse'){
   const line=state.catalog.muse.lines[cfg.model];
   form.querySelector('.editorModel').textContent=line.label+' · EVA';
   const first=edges.some(e=>e.role==='firstFrame'),last=edges.some(e=>e.role==='lastFrame');
   const notes=edges.filter(e=>e.role==='prompt').map(e=>state.nodes.find(n=>n.id===e.source)?.text);
   const written=videoPromptBody([...notes,text.value].join('\n'));
   const cost='约 ¥'+(line.rate*cfg.duration/100).toFixed(2);
   const mode=last?'首尾帧':first?'首帧':edges.some(e=>e.role!=='prompt')?'素材参考':'文生视频';
   const policy=line.frames?'首帧或首尾帧与多素材参考二选一。':'仅支持文字和多素材参考，单文件上限 30 MB。';
   form.querySelector('.museInfo').textContent=policy+'参考图最多 '+line.image+' 张，MP4 视频和 MP3 / WAV 音频各 5 段，合计 '+line.total+' 个。¥'+(line.rate/100).toFixed(2)+'/秒，'+cost+'，以 EVA 账单为准。';
   text.placeholder='描述镜头动作，按接入顺序引用 @图片1、@视频1、@音频1';
   help=museIssue(cfg,edges,true)||(!written&&!first?(line.frames?'输入提示词，或连接首帧图片。':'请输入镜头提示词。'):'');
   ready=!help;
   summary.textContent=[cost,cfg.resolution,cfg.duration+' 秒',mode].join(' · ');
   btn.textContent='生成视频 ↗';
   if(first&&!written&&ready)help='留空时使用默认动作「'+(last?klingPairPrompt:klingFramePrompt)+'」';
  }else if(cfg.route==='kling'){
   const line=state.catalog.kling.lines[cfg.model],info=form.querySelector('.klingInfo');
   if(!line){
    form.querySelector('.editorModel').textContent='Kling 4.5 · 请选择线路';
    info.textContent=summary.textContent=chooseKlingLine;
    btn.textContent='生成视频 ↗';
    return false;
   }
   form.querySelector('.editorModel').textContent='Kling '+line.label+' · EVA';
   const draft=cfg.resolution==='480p', label=draft?'样片':'正片';
   const first=edges.filter(e=>e.role==='firstFrame').length, last=edges.filter(e=>e.role==='lastFrame').length;
   const notes=edges.filter(e=>e.role==='prompt').map(e=>state.nodes.find(n=>n.id===e.source)?.text);
   const written=videoPromptBody([...notes,text.value].join('\n'));
   const [min,max]=state.catalog.kling.seconds;
   const durationOK=Number.isInteger(cfg.duration)&&cfg.duration>=min&&cfg.duration<=max;
   const rate=line.rates[cfg.resolution],cost=durationOK?'约 ¥'+(cfg.duration*rate/100).toFixed(2):'请选择 '+min+'–'+max+' 秒';
   const adaptive=Boolean(line.adaptiveFrames&&(first||last));
   // Keep the text ratio selected for when the last image is disconnected.
   fields.ratio.closest('label').hidden=adaptive;
   const refs=edges.filter(e=>e.role==='image').length;
   const mode=refs?'参考图 '+refs+'/'+line.referenceImages:(first&&last)?'首尾帧':last?'尾帧':first?'首帧':'文生视频';
   summary.textContent=[cost,mode,cfg.resolution,cfg.duration+' 秒',adaptive&&'画幅自适应',cfg.audio?'有声':'静音'].filter(Boolean).join(' · ');
   const guidance=first||last?(adaptive?'画幅跟随首帧。':'')+'改为参考图后可继续接图。':
    '参考图 '+refs+'/'+line.referenceImages+'，按顺序用 @图片1、@图片2 引用。不能与首尾帧混用。';
   const warning=refs>1&&(cfg.model!==klingJ||draft)?'开头可能出现短暂拼图。':'';
   const billing=cfg.model===klingJ?'按请求时长':'按实际成片时长';
   info.textContent=guidance+warning+billing+'计费，¥'+(rate/100).toFixed(2)+'/秒，'+cost+'，以 EVA 账单为准。';
   text.placeholder='描述动作和运镜，用 @图片1、@图片2 指明每张参考图的用途';
   btn.textContent='生成'+label+' ↗';
   help=klingIssue(cfg.model,edges,true);
   if(!help)for(const edge of edges){
    if(edge.role==='prompt')continue;
    const src=state.nodes.find(n=>n.id===edge.source);
    help=klingImageIssue(cfg.model,src?.file,src?.size);
    if(help)break;
   }
   if(!help&&!durationOK)help='请选择 4–45 秒整数时长';
   if(!help&&!written&&!first)help=refs?'已接 '+refs+' 张参考图，请填写镜头提示词或连接文本节点。':'填写镜头提示词，可接入 1–9 张参考图。';
   ready=!help&&durationOK;
   if(help)summary.textContent=help;
   if(!written&&ready)help='留空时使用默认动作「'+defaultFramePrompt(cfg,edges.map(e=>e.role))+'」输入自己的描述即可替换。';
  }else if(mj){
   const line=mjLines[cfg.model],infoBox=form.querySelector('.mjLineInfo');
   if(!line){
    infoBox.textContent='旧版本已停用。请选 Midjourney V9 后再保存，旧输出将保留。';
    summary.textContent='请先选择线路';
    return false;
   }
   const count=edges.filter(edge=>edge.role==='image').length;
   const advanced=cfg.model===V9;
   form.querySelector('.editorModel').textContent=mjName(cfg);
   const cost=mjEstimate(cfg);
   const details=(cfg.resolution==='2K'?'原生 2K HD':'标准 1K')+'，每次生成 4 张';
   infoBox.textContent=details+'。最多 '+line.images+' 张参考图。'+(count?'生成时上传至 EVA 临时图床。':'');
   infoBox.title=cfg.model;
   fields.mode.closest('label').hidden=!advanced;
   for(const name of ['stylize','chaos','seed']){
    fields[name].closest('label').hidden=!advanced;
    fields[name].disabled=!advanced;
   }
   const mode=fields.stylePick.value,block=form.querySelector('.mjStyle');
   block.hidden=!advanced;
   fields.sref.closest('label').hidden=mode!=='custom';
   fields.sref.disabled=!advanced||mode!=='custom';
   fields.sref.required=!fields.sref.disabled;
   fields.sw.closest('label').hidden=!mode||mode==='off';
   fields.sw.disabled=!advanced||!mode||mode==='off';
   const current=state.mjStyle;
   if(!mode&&current)fields.sw.value=String(current.sw);
   if(advanced&&form.querySelector('.editorSettings').hidden===false){
    const images=state.nodes.filter(canStyle);
    const list=fields.stylePick;
    // Refresh only the dynamic choices. A new output can arrive with the panel open.
    const dynamic=[...list.options].slice(3);
    if(dynamic.length!==images.length||images.some((n,i)=>dynamic[i]?.value!=='image:'+n.id||dynamic[i]?.text!==n.title)){
     for(const o of dynamic)o.remove();
     for(const n of images)list.add(new Option(n.title,'image:'+n.id));
     if(mode.startsWith('image:')&&!images.some(n=>'image:'+n.id===mode))list.add(new Option('原图不可用，请更换',mode));
     list.value=mode;
    }
   }
   const info=block.querySelector('.mjCurrent');
   info.textContent=current?'画布默认 · '+styleName(current,state)+' · 权重 '+current.sw:'尚未设置画布风格';
   block.querySelector('.clearBoardStyle').hidden=!current;
   const apply=block.querySelector('.useBoardStyle');
   apply.hidden=!mode||mode==='off';
   apply.disabled=!cfg.sref||!fields.sw.validity.valid;
   if(advanced&&mode==='custom'&&!cfg.sref){ready=false;help='请填写风格码或图片链接。';}
   const active=mode?cfg:current;
   if(advanced&&active?.sref?.startsWith('image:')&&!state.nodes.some(n=>n.id===active.sref.slice(6)&&canStyle(n))){
    help='风格原图不可用，请在参数中更换或关闭。';ready=false;
   }
   btn.textContent='生成图像 ↗';
   text.maxLength=12000;
   text.placeholder='描述画面，可连接 '+line.images+' 张参考图。速度与画幅在参数中选择。';
   btn.title=cfg.model+' · '+cost+'，以 EVA 账单为准';
   {
    summary.textContent=[cost,cfg.ratio,cfg.resolution,count+'/'+line.images+' 张参考'].join(' · ');
    const prompt=[...edges.filter(e=>e.role==='prompt').map(e=>state.nodes.find(n=>n.id===e.source)?.text),text.value].filter(Boolean).join('\n\n').trim();
    if(count>line.images){help='此线路最多接入 '+line.images+' 张参考图，现有连线已保留。';ready=false;}
    if(prompt.length>line.limit){help='提示词超过 '+line.limit+' 个 UTF-16 单元，请缩短。';ready=false;}
    if(!prompt)ready=false;
   }
  }else if(cfg.route==='eva-seed-audio'){
   const reading=cfg.scenario==='text-reading',video=edges.some(e=>e.role==='video');
   form.querySelector('.editorModel').textContent=(reading?'朗读':'后期声音')+' · Seed Audio 1.5';
   const lines=edges.filter(e=>e.role==='prompt').map(e=>state.nodes.find(n=>n.id===e.source)?.text);
   const count=Array.from([...lines,text.value].filter(Boolean).join('\n\n').trim()).length;
   const samples=edges.filter(e=>e.role==='audio').length;
   const picker=fields.voiceId.options;
   if(picker)picker[0].textContent=reading?'默认 · '+defaultVoiceName:samples?'自动匹配参考录音':'自动匹配';
   text.placeholder=reading?'输入要朗读的台词，或接入便签。':video?
    '描述画面中需要发声的动作、环境和配乐转折。例如，窗户关上的一刻，街上的车声突然变闷。':
    '描述场景、动作声或配乐。可连接一段视频按画面设计声音，也可以直接填写时间轴。';
   form.querySelector('.seedHelp').textContent=(reading?'只读文字，最多 300 字。':'按画面或文字合成一条音轨，最多 10000 字。可接 1 张图片，或最多 6 条音频和 1 条视频。仅在生成时上传有权使用的素材。')+
    '按输出时长向上取整到秒，无视频 ¥0.015/秒，含视频 ¥0.065/秒。';
   help=seedInputIssue(cfg,edges)||seedPromptIssue(cfg.scenario,count);
   ready=!help;
   if(!reading&&!seedInputIssue(cfg,edges)){
    if(samples)help='参考录音按 @音频1、@音频2 的顺序引用。'+(cfg.voiceId?'当前保留了预设音色。':'');
    else if(video)help='模型会读取参考画面。描述动作和声音的对应关系，生成单独的音轨。';
    else help='可接视频，也可直接描述声音。示例会追加到文末，时间和内容均可改写。';
   }
   const voice=picker&&(reading||cfg.voiceId)?' · '+fields.voiceId.selectedOptions[0].textContent.replace(/^默认 · /,'').split(' · ')[0]:'';
   summary.textContent=(video?'含视频 ¥0.065/秒':'¥0.015/秒')+' · '+seedModes[cfg.scenario]+voice+' · '+count+'/'+seedLimit(cfg.scenario)+' 字';
   btn.textContent=reading?'生成配音 ↗':'生成音轨 ↗';
  }else if(cfg.route==='eva-indextts2'&&cfg.model==='mimo-v2.5-audio'){
   form.querySelector('.editorModel').textContent='人声克隆 · MiMo v2.5';
   text.placeholder='只输入角色台词。在「参数」的表演指导中填写语气、语速或停顿。';
   const samples=edges.filter(e=>e.role==='audio').length;
   const notes=edges.filter(e=>e.role==='prompt').map(e=>state.nodes.find(n=>n.id===e.source)?.text);
   const script=[...notes,text.value].filter(Boolean).join('\n\n').trim();
   help=!samples?'请接入一段授权的音色录音':samples>1?'MiMo 只接一段录音，请断开情绪参考或选回 IndexTTS2':
    !script?'请填写台词或接入便签':new TextEncoder().encode(script).length>131072?'MiMo 台词含便签超过 128 KiB，请分段':
    !Number.isInteger(cfg.maxSeconds)||cfg.maxSeconds<1||cfg.maxSeconds>3600?'时长上限应为 1–3600 秒':'';
   ready=!help;
   summary.textContent='¥0.002/秒 · '+(help||('上限 '+cfg.maxSeconds+' 秒 · '+Array.from(script).length+' 字'));
   if(!help)help='生成时向 EVA 上传授权录音。表演指导单独提交，输出 WAV。';
   btn.textContent='生成配音 ↗';
  }else if(cfg.route==='eva-indextts2'){
   form.querySelector('.editorModel').textContent='人声克隆 · IndexTTS2';
   const vector=cfg.emotionMode==='vector',levels=form.querySelector('.voiceLevels');
   levels.hidden=!vector;
   for(const field of levels.querySelectorAll('input'))field.disabled=!vector;
   text.placeholder='只填要念的台词。将原声接到第一条音频输入。';
   const samples=edges.filter(e=>e.role==='audio').length;
   const lines=edges.filter(e=>e.role==='prompt').map(e=>state.nodes.find(n=>n.id===e.source)?.text);
   const count=Array.from([...lines,text.value].filter(Boolean).join('\n\n').trim()).length;
   help=samples<1?'请接入音色参考音频':samples>2?'最多接两条参考音频':
    vector&&samples>1?'手动调节情绪时请断开第二条音频':count>2048?'台词超过 2048 字，请分段':!count?'请填写台词或接入便签':'';
   ready=!help&&Number.isInteger(cfg.maxSeconds)&&cfg.maxSeconds>=1&&cfg.maxSeconds<=120;
   summary.textContent=(help||((samples===2?'音色＋情绪':vector?'八维手调':'跟随原声')+' · '+count+' 字'))+' · ¥0.005/秒，最低 ¥0.05';
   if(!help)help='仅在生成时上传参考音频至 EVA。输出 WAV，时长上限 '+cfg.maxSeconds+' 秒。';
   btn.textContent='生成配音 ↗';
  }else if(cfg.route==='eva-responses'){
   form.querySelector('.editorModel').textContent='GPT-6.2 Sol · EVA';
   text.placeholder='输入文字，或连接提示词便签。';
   summary.textContent='输入 ¥0.42 · 输出 ¥2.10 / 百万 Token';
   btn.textContent='生成文本 ↗';
   ready=!!text.value.trim()||edges.some(e=>e.role==='prompt');
  }else if(cfg.route==='eva-music'){
   form.querySelector('.editorModel').textContent='MiniMax Music 3 · EVA';
   text.maxLength=3000;
   text.placeholder='描述风格、配器、速度和情绪，或接入文本节点。';
   summary.textContent='约 ¥0.35 / 首 · '+songModes[cfg.musicMode];
   btn.textContent='生成音乐 ↗';
   ready=!!text.value.trim()||edges.some(e=>e.role==='prompt');
  }else if(cfg.route==='suno'){
   form.querySelector('.editorModel').textContent='歌曲与纯音乐 · Suno v6';
   form.querySelector('.musicLyrics').hidden=cfg.musicMode!=='lyrics';
   text.maxLength=cfg.musicMode==='auto'?3000:1000;
   text.placeholder=cfg.musicMode==='auto'?'描述歌曲的主题、情绪和曲风，Suno 会自动作词。':'描述曲风、情绪、速度和配器，或连接文本节点。';
   const notes=edges.filter(e=>e.role==='prompt').map(e=>state.nodes.find(n=>n.id===e.source)?.text);
   const count=Array.from([...notes,text.value].filter(Boolean).join('\n\n').trim()).length;
   if(cfg.musicMode==='lyrics'&&!cfg.lyrics.trim())help='请在「参数」中填写歌词。';
   else if(!count)help=cfg.musicMode==='auto'?'请填写歌曲主题和曲风，或接入便签。':'请填写曲风描述，或接入便签。';
   else if(count>text.maxLength)help='描述含便签最多 '+text.maxLength+' 字，请缩短后生成。';
   ready=!help;
   summary.textContent='约 ¥1.50 / 批 · '+songModes[cfg.musicMode]+' · '+edges.length+' 条输入';
   btn.textContent='生成音乐 ↗';
  }else{
   ready=edges.filter(e=>e.role==='audio').length===1;
   text.maxLength=5000;text.placeholder='输入续写歌词，或连接歌词便签。在「参数」中调整续写起点和曲风。';
   help=(separate?'连接一段歌曲，分别生成人声和伴奏。':'连接一段歌曲，从指定秒数开始续写。')+'本地音频运行时上传至 EVA，限 10 MB。已生成的 Suno 歌曲优先复用原任务。';
   summary.textContent=(separate?'约 ¥2.80 · ':'约 ¥1.50 · ')+(ready?'已连接音频':'待连接音频')+(separate?'':' · 从 '+cfg.continueAt+' 秒续写');
   btn.textContent=separate?'分离人声与伴奏 ↗':'续写音乐 ↗';
  }
  if(help){hint.hidden=false;hint.textContent=help;}
  if(!mj)btn.title='通过个人 EVA 账户计费';
  if(!configured)summary.textContent='请在设置中配置 EVA API Key';
  return configured&&ready;
 }
};
