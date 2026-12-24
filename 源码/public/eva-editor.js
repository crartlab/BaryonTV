import {V9,JM,X,mjLines,mjEstimate,mjName,jmSize} from './mj-lines.js';
import {klingFramePrompt,klingPairPrompt,defaultFramePrompt} from './cinema-skills.js';
import {compared,evaVideo,videoQuote,videoIssue} from './video-rates.js';
import {museIssue} from './muse.js';
import {videoPromptBody} from './video-prompt.js';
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
const mjModes={imagine:'生成',variation:'变化 V',upsample:'放大 U'};
const songModes={instrumental:'纯音乐',auto:'歌曲 · 自动作词',lyrics:'歌曲 · 自填歌词'};
function canStyle(n){
 return n.kind==='image'&&n.file&&n.status==='ready'&&n.config?.route==='midjourney'&&n.remote&&Number.isInteger(n.evaIndex);
}
function styleName(style,state){
 if(!style.sref.startsWith('image:'))return style.sref.startsWith('https:')?'图片直链':style.sref;
 return state.nodes.find(n=>n.id===style.sref.slice(6))?.title||'原图不可用';
}
export const evaEditor={
 fields(route,v,safe,state){
  const select=(name,label,options,selected=v[name])=>'<label>'+label+'<select name="'+name+'">'+
    Object.entries(options).map(([key,value])=>'<option value="'+key+'" '+(key===selected?'selected':'')+'>'+value+'</option>').join('')+'</select></label>';
  const number=(name,label,min,max,def,step=1)=>'<label>'+label+'<input name="'+name+'" type="number" min="'+min+'" max="'+max+'" step="'+step+'" value="'+safe(String(v[name]??def))+'" '+(def===''?'placeholder="随机"':'required')+'></label>';
  const title='<label>曲名（可选）<input name="songTitle" maxlength="100" value="'+safe(v.songTitle||'')+'"></label>';
  if(route==='eva-responses')return '<p class="videoPrice">每百万 Token 输入约 ¥0.42，输出约 ¥2.10。图片输入请选 GRS AI 的 Responses 接口。</p>';
  if(route==='eva-music')return select('musicMode','音乐类型',{instrumental:'纯音乐（尽量无人声）',auto:'歌曲 · 自动作词'},v.musicMode??'instrumental')+
    '<p class="videoPrice">每次 1 首，约 ¥0.35。仅使用文字描述，纯音乐仍可能含人声。自填歌词请选择 MiniMax 官方线路。</p>';
  if(route==='eva-banana')return select('thinkingLevel','思考强度',{minimal:'低',medium:'中',high:'高'})+
    select('background','背景',{auto:'自动',opaque:'不透明',transparent:'透明 PNG'})+
    '<p class="bananaInfo" aria-live="polite"></p>';
  if(compared.includes(route)||evaVideo.includes(route))return (route==='eva-happywan'?select('audio','同步声音',{true:'生成声音',false:'静音'},String(v.audio??true)):'')+'<p class="videoPrice" aria-live="polite"></p>';
  if(route==='muse')return '<p class="museInfo" aria-live="polite"></p>';
  if(route==='kling')return select('audio','同步声音',{true:'生成声音',false:'静音'},String(v.audio??true))+
    '<p class="klingInfo" aria-live="polite"></p>';
  if(route==='midjourney'){
   const ref=v.sref||'',image=ref.startsWith('image:'),custom=ref&&!image&&ref!=='off';
   const choices={'':'跟随画布',custom:'输入风格码或链接',off:'本节点关闭'};
   for(const n of state.nodes)if(canStyle(n))choices['image:'+n.id]=n.title;
   if(image&&!choices[ref])choices[ref]='原图不可用，请更换';
   const pick=select('stylePick','风格参考 · --sref',choices,custom?'custom':ref);
   return '<p class="mjLineInfo" aria-live="polite"></p>'+select('mjAction','出图方式',mjModes)+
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
  if(cfg.route==='eva-happywan')cfg.audio=cfg.audio==='true';
  if(cfg.route==='kling'){
   if(!route.lines[cfg.model].audioControl)delete cfg.audio;
   else cfg.audio=cfg.audio==='true';
  }
  if(cfg.route==='midjourney'){
   const line=mjLines[cfg.model];
   if(!line)return;
   cfg.mjTransport=line.transport;
   cfg.variant=line.variant;
   if(cfg.model!==V9)cfg.mjAction='imagine';
   if(cfg.model!==V9||cfg.mjAction!=='imagine'){
    for(const name of ['stylePick','sref','sw','seed','stylize','chaos'])delete cfg[name];
    return;
   }
   const mode=cfg.stylePick;
   delete cfg.stylePick;
   if(!mode||cfg.mjAction!=='imagine'){delete cfg.sref;delete cfg.sw;}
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
  const mj=cfg.route==='midjourney', action=mj&&cfg.mjAction!=='imagine', separate=cfg.route==='suno-separate';
  let ready=true,help='';
  text.readOnly=action||separate;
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
   const info=cfg.route==='eva-happywan'?(cfg.model==='auto'?'自动比较 NV、标准按秒和按条。NV 不接受参考视频。':'本次使用指定线路。'):
    direct?'固定使用 EVA。':lookup.route==='wan-auto'?'720p 可比较 GRS AI 与 EVA AC。其他分辨率使用 GRS AI。':'按时长、画幅和素材比较 GRS AI 与 EVA。';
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
   const line=state.catalog.kling.lines[cfg.model],pair=line.pair;
   form.querySelector('.editorModel').textContent='Kling '+line.label+' · EVA';
   fields.audio.closest('label').hidden=!line.audioControl;
   const draft=cfg.resolution==='480p', label=draft?'样片':'正片';
   const first=edges.filter(e=>e.role==='firstFrame').length, last=edges.filter(e=>e.role==='lastFrame').length;
   const notes=edges.filter(e=>e.role==='prompt').map(e=>state.nodes.find(n=>n.id===e.source)?.text);
   const written=videoPromptBody([...notes,text.value].join('\n'));
   const [min,max]=line.seconds??state.catalog.kling.seconds;
   const durationOK=Number.isInteger(cfg.duration)&&cfg.duration>=min&&cfg.duration<=max;
   const rate=line.rates[cfg.resolution],cost=durationOK?'约 ¥'+(cfg.duration*rate/100).toFixed(2):'请选择 '+min+'–'+max+' 秒';
   const adaptive=Boolean(line.adaptiveFrames&&(first||last));
   // Keep the text ratio selected for when the last image is disconnected.
   fields.ratio.closest('label').hidden=adaptive;
   const mode=(first&&last)?'首尾帧':last?'尾帧':first?'首帧':'文生视频';
   const sound=adaptive?'画幅自适应':!line.audioControl?'声音由平台决定':cfg.audio?'有声':'静音';
   summary.textContent=[cost,mode,cfg.resolution,cfg.duration+' 秒',sound].join(' · ');
   const policy=line.standaloneLast?'特价 A 支持 3–45 秒，纯文字、单首帧、单尾帧或首尾帧。带图时画幅自适应，每帧限一张 JPEG 或 PNG，最大 30 MiB。':pair?'线路 L 支持文生视频，带图时需首尾两张不同图片。声音由平台决定。':'Preview 支持纯文字、单首帧或首尾两帧，第二张图作尾帧。';
   form.querySelector('.klingInfo').textContent=policy+'¥'+(rate/100).toFixed(2)+'/秒，'+cost+'，以 EVA 账单为准。';
   text.placeholder=line.standaloneLast?'描述镜头动作，或连接首帧、尾帧图片':pair?'描述从首帧到尾帧的动作、运镜与光线':'描述镜头动作，或只接一张首帧图';
   btn.textContent=line.standaloneLast?'生成视频 ↗':'生成'+label+' ↗';
   if(edges.some(e=>!['firstFrame','lastFrame','prompt'].includes(e.role)))help='请断开普通参考图、视频或音频，只保留首尾帧与便签。';
   else if(first>1||last>1)help='首帧和尾帧各限一张图片。';
   else if(pair&&first!==last)help=!first?'线路 L 还需一张首帧':'线路 L 还需一张不同的尾帧';
   else if(pair&&first&&last&&edges.find(e=>e.role==='firstFrame').source===edges.find(e=>e.role==='lastFrame').source)help='线路 L 的首帧和尾帧请用不同图片';
   else if(line.standaloneLast&&edges.some(e=>{
    if(e.role==='prompt')return false;
    const src=state.nodes.find(n=>n.id===e.source);
    return src?.file&&(!/\.(png|jpe?g)$/i.test(src.file)||src.size>30*1024*1024);
   }))help='线路 A 请使用每张不超过 30 MiB 的 JPEG 或 PNG 图片。';
   else if(last&&!first&&!line.standaloneLast)help='请连接首帧，或把当前图片的输入用途改为首帧。';
   else if(!written&&!first&&!last)help=line.standaloneLast?'输入提示词，或连接首帧或尾帧图片。':'输入提示词，或连接一张首帧图。';
   ready=!help&&durationOK;
   if(help)summary.textContent=help;
   if(!written&&ready)help='留空时使用默认动作「'+defaultFramePrompt(cfg,edges.map(e=>e.role))+'」输入自己的描述即可替换。';
  }else if(mj){
   const line=mjLines[cfg.model],infoBox=form.querySelector('.mjLineInfo');
   const official=cfg.model===JM;
   if(!line){
    infoBox.textContent='旧版本已停用。请选独立 V9 或官方 8.2 后再保存，旧输出将保留。';
    summary.textContent='请先选择线路';
    return false;
   }
   const count=edges.filter(edge=>edge.role==='image').length;
   const advanced=cfg.model===V9&&!action;
   form.querySelector('.editorModel').textContent=mjName(cfg);
   const cost=mjEstimate(cfg);
   const size=official&&line.ratios.includes(cfg.ratio)&&line.resolutions.includes(cfg.resolution)?jmSize(cfg.ratio,cfg.resolution):'';
   const details=cfg.model===X?'X 按组计费，每组 4 张。仅支持普通参考图，风格参数及续作请选择独立 V9':official?(size+' · 每组预扣 4 张，按实际像素和张数结算'):cfg.resolution==='4K'?'4K 自动放大为单图':'1K / 2K 通常返回 4 张候选';
   infoBox.textContent=action?'按原图序号续作，一次创建一个新任务。':
    details+'。最多 '+line.images+' 张参考图。'+(count?'生成时上传至 EVA 临时图床。':'');
   infoBox.title=cfg.model;
   fields.mjAction.closest('label').hidden=cfg.model!==V9;
   fields.ratio.closest('label').hidden=action;
   for(const name of ['stylize','chaos','seed']){
    fields[name].closest('label').hidden=!advanced;
    fields[name].disabled=!advanced;
   }
   const mode=fields.stylePick.value,block=form.querySelector('.mjStyle');
   block.hidden=!advanced;
   fields.sref.closest('label').hidden=action||mode!=='custom';
   fields.sref.disabled=!advanced||mode!=='custom';
   fields.sref.required=!fields.sref.disabled;
   fields.sw.closest('label').hidden=action||!mode||mode==='off';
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
   apply.hidden=action||!mode||mode==='off';
   apply.disabled=!cfg.sref||!fields.sw.validity.valid;
   if(advanced&&mode==='custom'&&!cfg.sref){ready=false;help='请填写风格码或图片链接。';}
   const active=mode?cfg:current;
   if(advanced&&active?.sref?.startsWith('image:')&&!state.nodes.some(n=>n.id===active.sref.slice(6)&&canStyle(n))){
    help='风格原图不可用，请在参数中更换或关闭。';ready=false;
   }
   btn.textContent=action?mjModes[cfg.mjAction]:'生成图像 ↗';
   text.maxLength=12000;
   text.placeholder='描述画面，可连接 '+line.images+' 张参考图。线路与画幅在参数中选择。';
   btn.title=cfg.model+' · '+cost+'，以 EVA 账单为准';
   if(action){
    const parent=state.nodes.find(n=>n.id===edges[0]?.source);
    ready=edges.length===1&&count===1&&parent?.config?.model===V9&&canStyle(parent);
    help=ready?'使用原始 V9 任务及图序。':'请连接一张本机已有的独立 V9 原始输出图。';
    summary.textContent=mjModes[cfg.mjAction]+' · '+cfg.resolution+' · '+cost;
   }else{
    summary.textContent=[cost,cfg.ratio,cfg.resolution,count+'/'+line.images+' 张参考'].join(' · ');
    const prompt=[...edges.filter(e=>e.role==='prompt').map(e=>state.nodes.find(n=>n.id===e.source)?.text),text.value].filter(Boolean).join('\n\n').trim();
    if(count>line.images){help='此线路最多接入 '+line.images+' 张参考图，现有连线已保留。';ready=false;}
    if(prompt.length>line.limit){help='提示词超过 '+line.limit+' 个 UTF-16 单元，请缩短。';ready=false;}
    if(!prompt)ready=false;
   }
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
   form.querySelector('.musicLyrics').hidden=cfg.musicMode!=='lyrics';
   text.maxLength=cfg.musicMode==='auto'?3000:1000;
   text.placeholder=cfg.musicMode==='auto'?'描述歌曲的主题、情绪和曲风，Suno 会自动作词。':'描述曲风、情绪、速度和配器，或连接文本节点。';
   if(cfg.musicMode==='lyrics'&&!cfg.lyrics.trim())help='请在「参数」中填写歌词。';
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
  if(!mj||action)btn.title='通过个人 EVA 账户计费';
  if(!configured)summary.textContent='请在设置中配置 EVA API Key';
  return configured&&ready;
 }
};
