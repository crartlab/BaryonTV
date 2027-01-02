import {stitchOptions,stitchIssue} from './public/stitch-layout.js';
import {mjLines,V9,LOCAL_MJ} from './public/mj-lines.js';
import {allCinemaSkillIds,validCinemaSkill} from './public/cinema-skills.js';
import {museCatalog,museIssue,primary,hd,stable,flexible} from './public/muse.js';
import {happyLines,magiModel,magiLimits} from './public/video-rates.js';
import * as eva from './eva.mjs';
import {maxKlingImages,chooseKlingLine} from './public/kling.js';
import {musicConfig} from './minimax-music.mjs';
// The same catalog drives the editor and the server's preflight checks.
const pictures=['gpt-image-2','gpt-image-2-vip','gpt-image-2.5','gpt-image-2.5-flare','gpt-image-2.5-sunburst','gpt-image-2.6','gpt-image-2.6-flare','gpt-image-2.6-sunburst'];
const banana=['nano-banana-2','nano-banana-3','nano-banana','nano-banana-fast','nano-banana-2-cl','nano-banana-2-2k-cl','nano-banana-2-4k-cl','nano-banana-2.1','nano-banana-pro','nano-banana-pro-vt','nano-banana-pro-cl','nano-banana-pro-vip','nano-banana-pro-4k-vip'];
const ratios=['16:9','9:16','1:1','4:3','3:4','21:9'];
const imageRatios=[...ratios,'3:2','2:3','5:4','4:5'];
const wideBananaRatios=[...imageRatios,'auto','1:4','4:1','1:8','8:1'];
const text={kind:'note',image:1e3,custom:true};
const rated={kind:'video',provider:'compare',models:['auto'],exclusiveFrames:true,frames:true,ratios};
const h3={...rated,image:9,video:3,audio:3,res:['480p','720p','768p','960p','1080p']};
const wan={...rated,image:10,video:5,audio:5,res:['480p','720p','1080p'],seconds:[2,30]};
export const catalog={
 'wan-auto':{...wan,label:'Wan 3.0 · 自动比价',title:'Wan 3.0 视频生成'},
 'h3-auto':{...h3,label:'MiniMax H3 · 自动比价',title:'MiniMax H3 视频生成',seconds:[1,30]},
 'eva-wan':{...wan,label:'Wan 3.0 · EVA AC 按条',provider:'eva',models:['wan3-720p-ac'],res:['720p'],ratios:ratios.slice(0,5)},
 'eva-h3':{...h3,label:'MiniMax H3 · EVA',provider:'eva',models:['h3-video','h3-video-frames'],seconds:[4,30]},
 'eva-happywan':{...rated,label:'HappyWan · EVA',title:'HappyWan 视频生成',provider:'eva',models:Object.keys(happyLines),lines:happyLines,
  res:['720p','480p','1080p'],seconds:[4,45],image:50,audio:10,video:10,defaults:{model:'auto',duration:5,resolution:'720p',ratio:'16:9',audio:true}},
 wan:{label:'Wan 3.0 · 视频',kind:'video',models:['wan-3.0'],ratios,res:['480p','720p','1080p'],seconds:[2,30],image:10,audio:5,video:5,frames:true},
 'grs-happywan':{label:'HappyWan · GRS AI 视频',kind:'video',models:['happywan'],ratios:['adaptive',...ratios],res:['720p','480p','1080p'],seconds:[2,45],image:50,audio:10,video:10,frames:true},
 'eva-magi':{...rated,...magiLimits,label:'MAGI 2.5 · EVA',title:'MAGI 2.5 视频生成',provider:'eva',
  models:[magiModel],lines:{[magiModel]:{label:'MAGI 2.5 · 按次'}},ratios:[...ratios,'auto'],res:['1080p'],seconds:[4,30],
  defaults:{model:magiModel,ratio:'16:9',resolution:'1080p',duration:5,audio:true}},
 muse:museCatalog,
 kling:{label:'可灵 Kling 4.5 · EVA 视频',title:'可灵 Kling 4.5 视频生成',kind:'video',provider:'eva',models:Object.keys(eva.klingLines),lines:eva.klingLines,
  ratios,res:['480p','1080p'],seconds:[4,45],frames:true,exclusiveFrames:true,klingReferences:true,image:maxKlingImages,
  defaults:{model:eva.klingLineJ,ratio:'16:9',resolution:'480p',duration:5}},
 happywan:{retired:true,label:'HappyWan · 阿里云视频',kind:'video',provider:'aliyun',models:['happywan','happywan-prime'],ratios:['adaptive',...ratios],res:['720p','480p','1080p'],seconds:[2,45],image:50,audio:10,video:10,frames:true},
 agnes:{label:'Agnes · 视频',kind:'video',models:['agnes-video-2.5'],ratios,res:['720p','1080p','2k'],seconds:[4,12],image:5,audio:3,video:1e3,frames:true},
 minimax:{label:'MiniMax H3 · 视频',kind:'video',models:['minimax-h3'],ratios:['16:9','9:16'],res:['480p','768p','1080p'],seconds:[1,15],image:9,audio:3,frames:true},
 banana:{label:'Nano Banana · GRS AI',kind:'image',models:banana,ratios:[...imageRatios,'auto'],modelRatios:{'nano-banana-3':wideBananaRatios,'nano-banana-2':wideBananaRatios,'nano-banana-2.1':wideBananaRatios},image:1e3,res:['1K','2K','4K'],
  defaults:{model:'nano-banana-3',ratio:'auto',resolution:'4K'}},
 'eva-banana':{label:'Nano Banana 3 · EVA',title:'Nano Banana 3 · EVA',kind:'image',provider:'eva',
  models:[eva.bananaModel],ratios:wideBananaRatios,res:['1K','2K','4K','8K'],image:eva.bananaLimit,
  defaults:{model:eva.bananaModel,ratio:'auto',resolution:'4K',thinkingLevel:'minimal',background:'auto'}},
 stitch:{label:'拼图',title:'拼图',kind:'image',local:true,noPrompt:true,models:['本地拼图'],image:12,defaults:stitchOptions()},
 'banana-upscale':{label:'banana3高清放大',kind:'image',models:['nano-banana-3'],ratios:['auto'],res:['4K'],image:1,singleImage:true,
  defaultPrompt:'仅对输入原图做保真 4K 高清放大与轻度画质修复。将原图视为唯一的像素和构图基准，等比例完整保留四边、留白、主体数量与位置、轮廓、姿态、透视和遮挡关系。锁定原有色相、明暗、光源、反射和景深，保留原有文字、标志和图案的准确形状。仅在已有信息支持的地方改善边缘采样，轻微抑制压缩块、色带和锯齿，保留自然颗粒、细纹与渐变。模糊或缺失处保持原貌。禁止补画、增删元素、重新设计、裁切、扩图、换色、美颜、锐化光晕或添加文字水印。输出同画幅的单张高清图。'},
 gpt:{label:'GPT Image · 图片',kind:'image',models:pictures,ratios:imageRatios,image:1e3},
 images:{label:'OpenAI Images · 生成',kind:'image',models:pictures,ratios:imageRatios,image:1e3},
 edits:{label:'OpenAI Images · 编辑',kind:'image',models:pictures,image:1},
 midjourney:{label:'Midjourney · EVA',title:'Midjourney 图像生成',kind:'image',provider:'eva',
  models:[V9],lines:{[V9]:mjLines[V9]},ratios:mjLines[V9].ratios,res:mjLines[V9].resolutions,image:mjLines[V9].images,
  modelRatios:{[V9]:mjLines[V9].ratios},mjTransports:['tasks'],
  defaults:{model:V9,ratio:'16:9',resolution:'1K',mode:'relax'}},
 suno:{label:'歌曲与纯音乐 · Suno v6 · EVA',title:'歌曲与纯音乐 · Suno',kind:'audio',provider:'eva',models:['suno-v6-music']},
 'suno-extend':{label:'Suno v6 · EVA 音乐续写',title:'Suno 音乐续写',kind:'audio',provider:'eva',models:['suno-v6-music'],audio:1},
 'suno-separate':{label:'Suno v6 · EVA 人声伴奏分离',title:'人声伴奏分离',kind:'audio',provider:'eva',models:['suno-v6-music'],audio:1,noPrompt:true},
 'eva-music':{label:'MiniMax Music 3 · EVA',title:'MiniMax 音乐生成',kind:'audio',provider:'eva',models:['minimax-music-3']},
 music:{retired:true,label:'MiniMax · 官方音乐生成',kind:'audio',provider:'minimax-music',models:['music-3.0','music-2.6']},
 // Keep the original route key for saved boards. The model selects the voice-cloning provider.
 'eva-indextts2':{label:'人声克隆 · EVA',title:'人声克隆',kind:'audio',provider:'eva',audio:2,
   models:['indextts2-v1',eva.mimoModel],lines:{
    'indextts2-v1':{label:'IndexTTS2 · 默认'},[eva.mimoModel]:{label:'MiMo v2.5 · 备选'}}},
 'eva-seed-audio':{label:'后期声音 · Seed Audio 1.5 · EVA',title:'后期声音 · Seed Audio 1.5',kind:'audio',provider:'eva',
   models:['seed-audio-1.5'],defaults:{scenario:'omni-dubbing'},audio:6,image:1,video:1},
 speech:{label:'本机配音 · 普通话',kind:'audio',local:true,models:['系统语音 · 婷婷']},
 chat:{...text,label:'Chat Completions · 对话',models:['gemini-3.1-pro']},
 'eva-responses':{label:'GPT-6.2 Sol · EVA 纯文本',kind:'note',provider:'eva',models:['gpt-6.2-sol']},
 responses:{...text,label:'Responses · GRS AI 文本与图片',models:['gpt-6.2-sol']},
 gemini:{...text,label:'Gemini · 内容生成',models:['gemini-3.8-flash']},
 geminiStream:{...text,label:'Gemini · 流式内容',models:['gemini-3.8-flash']}
};
// Retired recipes are available only on boards that contain them, for inspection and manual switching.
export function visibleCatalog(nodes){
 const used=new Set(nodes.filter(n=>n.kind==='generator').map(n=>n.config.route));
 return Object.fromEntries(Object.entries(catalog).filter(([id,c])=>!c.retired||used.has(id)));
}
// Project a saved generator onto the current line. Never rewrite outputs or pending task metadata.
export function readNode(body){
 const node=JSON.parse(body),c=node.config;
 if(node.kind==='generator'&&c?.route==='midjourney'&&c.model!==LOCAL_MJ&&(!c.mjAction||c.mjAction==='imagine')){
  const line=mjLines[V9];
  node.config={...c,model:V9,variant:line.variant,mjTransport:line.transport,mjAction:'imagine',
   ratio:line.ratios.includes(c.ratio)?c.ratio:'16:9',resolution:c.resolution==='4K'?'2K':c.resolution??'1K',
   mode:c.mode==='fast'?'fast':'relax',stylize:c.stylize??100,chaos:c.chaos??0};
  delete node.config.speed;
 }
 return node;
}
export const models=Object.values(catalog).filter(c=>!c.local&&!c.provider).flatMap(c=>c.models).filter((x,i,a)=>a.indexOf(x)===i);
export const nativeRoutes=['wan','grs-happywan','agnes','minimax','banana','gpt'];
export function config(d={}, {newNode=false}={}) {
 const route=d.route??(newNode&&!d.model?'wan-auto':'wan'), c=Object.hasOwn(catalog,route)&&catalog[route];
 if(!c)throw Error('接口无效');
 // The preset also accepts saved recipes from older clients, without reviving their Pro settings.
 if(route==='banana-upscale')return {route,model:c.models[0],ratio:c.ratios[0],resolution:c.res[0]};
 const defaults=newNode||route==='eva-banana'?c.defaults:undefined;
 if(newNode&&c.retired)throw Error('此直连平台已停用，请选择 EVA 或 GRS AI');
 let fallback=defaults?.model??(route==='muse'?primary:c.models[0]);
 if(newNode&&!d.model){
  if(route==='muse'){
   if(d.resolution==='480p'||(d.ratio&&!c.ratios.includes(d.ratio)))fallback=flexible;
   else if(d.resolution==='1080p')fallback=c.lines[primary].durations.includes(d.duration??5)?primary:flexible;
   else if(!c.lines[hd].durations.includes(d.duration??5))fallback=stable;
  }
 }
 const model=String(d.model??fallback).trim();
 if(route==='kling'&&!c.models.includes(model))throw Error(chooseKlingLine);
 if(!(c.custom?/^[a-zA-Z0-9][A-Za-z0-9._:-]{0,119}$/.test(model):c.models.includes(model)))throw Error('模型名称无效');
 const cfg={route,model};
 const line=c.lines?.[model];
 const defaultParams=model===defaults?.model?defaults:(line?.defaults??{});
 if(c.kind==='video' && (newNode || d.cinemaSkill!==undefined)){
  cfg.cinemaSkill=d.cinemaSkill??allCinemaSkillIds;
  if(!validCinemaSkill(cfg.cinemaSkill))throw Error('请选择已内置的摄影指导');
  if(Array.isArray(cfg.cinemaSkill))cfg.cinemaSkill=[...new Set(cfg.cinemaSkill)];
 }
 if(route==='stitch')Object.assign(cfg,stitchOptions(d));
 if(c.provider==='eva')Object.assign(cfg,eva.settings({...(route==='eva-seed-audio'?defaults:null),...d,model}));
 if(route==='music')Object.assign(cfg,musicConfig(d));
 if(route==='happywan'){
  cfg.taskType=d.taskType??'auto';cfg.audio=d.audio??true;
  if(!['auto','edit','extend'].includes(cfg.taskType)||typeof cfg.audio!=='boolean')throw Error('HappyWan 任务类型或声音参数无效');
 }
 const allowedRatios=c.modelRatios?.[model]??c.ratios;
 if(allowedRatios){cfg.ratio=line?.adaptiveFrames&&d.ratio==='adaptive'?'16:9':d.ratio??defaultParams.ratio??allowedRatios[0];if(!allowedRatios.includes(cfg.ratio))throw Error('画幅无效');}
 if(route==='edits'&&d.imageUrl){const url=new URL(d.imageUrl);if(url.protocol!=='https:')throw Error('参考图地址需要 HTTPS');cfg.imageUrl=url.href;}
 if(c.res){
  const res=c.lines?.[model]?.resolutions??c.res;
  cfg.resolution=d.resolution??defaultParams.resolution??res[0];
  if(!res.includes(cfg.resolution))throw Error('分辨率无效');
 }
 if(c.seconds){
  const [min,limit]=line?.seconds??c.seconds;
  cfg.duration=Number(d.duration??defaultParams.duration??5);const max=route==='minimax'&&cfg.resolution==='1080p'?10:limit;
  if(cfg.taskType==='edit')cfg.duration=-1;
  if(cfg.taskType==='edit'||cfg.taskType==='extend')cfg.ratio='adaptive';
  if(cfg.taskType!=='edit'&&(!Number.isInteger(cfg.duration)||cfg.duration<min||cfg.duration>max))throw Error('当前模型时长须为 '+min+'–'+max+' 秒');
 }
 if(route==='muse'){const issue=museIssue(cfg,[],false);if(issue)throw Error(issue);}
 return cfg;
}
export function validateInputs(cfg,refs,submit=false){
 const c=catalog[cfg.route],counts={},unique=new Set();
 if(c.provider==='eva')eva.validate(cfg,refs,submit);
 if(cfg.route==='stitch'){
  if(refs.some(r=>r.role!=='image')||refs.length>c.image)throw Error('拼图需要 2 至 '+c.image+' 张图片，请按拼接顺序接入');
  const issue=stitchIssue(stitchOptions(cfg),refs.length);
  if(submit&&issue)throw Error(issue);
 }
 if(c.singleImage&&(refs.length>1||refs.some(r=>r.role!=='image')||(submit&&!refs.length)))throw Error(c.label+'需要连接一张原图');
 for(const {node,role} of refs){
  const key=node.id+'/'+role;
  if(unique.has(key))throw Error('这条连线已存在');unique.add(key);
  const upstream=node.kind==='generator';
  const kind=upstream?catalog[node.config.route].kind:node.kind;
  if((!upstream&&kind!=='note'&&!node.file)||['failed','running','submitting'].includes(node.status))throw Error('输入素材尚未就绪');
  if(role==='prompt'){if(kind!=='note')throw Error('提示词端口需要文本');continue;}
  const frame=['firstFrame','lastFrame'].includes(role);
  if(frame?(!c.frames||kind!=='image'):(!['image','video','audio'].includes(role)||kind!==role||!c[role]))throw Error('该接口不支持此输入类型');
  counts[role]=(counts[role]||0)+1;
  if(counts[role]>(frame?1:c[role]))throw Error('当前接口的 '+role+' 输入已达上限');
  if(role==='video'&&!upstream&&!node.file.endsWith('.mp4')){
   if(!['happywan','eva-magi','eva-seed-audio'].includes(cfg.route))throw Error('参考视频须为 MP4');
   if(!node.file.endsWith('.mov'))throw Error(c.label+' 参考视频须为 MP4 或 MOV');
  }
 }
 if((counts.firstFrame||counts.lastFrame)&&(counts.image||counts.audio))throw Error('首尾帧与参考图、参考音频不能混用');
 if(cfg.route==='grs-happywan' && counts.video && (counts.firstFrame||counts.lastFrame))throw Error('HappyWan 首尾帧不能与参考视频混用');
 if(cfg.route==='happywan'){
  if((counts.firstFrame||counts.lastFrame)&&(counts.video||cfg.taskType!=='auto'))throw Error('首尾帧只适用于生成模式，无法与参考视频混用');
  if(cfg.taskType==='extend'&&(counts.image||counts.audio))throw Error('视频延长只接受参考视频');
  if(submit&&cfg.taskType!=='auto'&&!counts.video)throw Error('请连接需要编辑或延长的参考视频');
 }
 if(submit&&cfg.route==='minimax'&&Boolean(counts.firstFrame)!==Boolean(counts.lastFrame))throw Error('MiniMax 首尾帧须成对接入');
 if(submit&&cfg.route==='edits'&&!counts.image&&!cfg.imageUrl)throw Error('图像编辑接口需要一张输入图片');
}
