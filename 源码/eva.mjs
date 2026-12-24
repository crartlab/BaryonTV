import {mjLines,V9,JM,X,jmSize} from './public/mj-lines.js';
import {execFile,spawnSync} from 'node:child_process';
import {promisify} from 'node:util';
import {stat,readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';
import {setTimeout as sleep} from 'node:timers/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {storeMedia,types,extOf,durationOf} from './media.mjs';
import {flexible,primary,hd,stable,museIssue} from './public/muse.js';
import {videoPromptBody} from './public/video-prompt.js';
import {evaVideo,videoIssue} from './public/video-rates.js';
import * as kling from './eva-kling.mjs';
import {evaFetch} from './eva-network.mjs';
export {model as klingModel,lineL as klingLineL,lineA as klingLineA,lines as klingLines,lineLRatios} from './eva-kling.mjs';

const exec=promisify(execFile);
const origin=kling.origin;
const musicTasks='/music/v1/tasks';
const mj=mjLines[V9].endpoint, official=mjLines[JM].endpoint, suno='/senjix/suno/v1/tasks';
export const bananaModel='gemini-nano-banana-3',bananaLimit=14;
const bananaEndpoint='/v1/images/generations',bananaTasks='/v1/tasks';
const authArgs=['find-generic-password','-s','studio.zhongzi.eva','-a','api'];
export const keyMode=process.env.EVA_API_KEY?.trim()?'environment':process.platform==='darwin'?'keychain':'manual';
export const configured=()=>keyMode==='environment'||(keyMode==='keychain'&&
  spawnSync('/usr/bin/security',authArgs,{stdio:'ignore',timeout:4000}).status===0);
export async function apiKey(){
  if(keyMode==='environment')return process.env.EVA_API_KEY.trim();
  if(keyMode==='keychain'){
    try{
      const helper=fileURLToPath(new URL('./configure-key.py',import.meta.url));
      const {stdout}=await exec('python3',['-B','-E',helper,'--read-eva'],{timeout:20000});
      if(stdout.trim())return stdout.trim();
    }catch{}
  }
  throw Error('请在设置中配置 EVA API Key，或检查本机钥匙串');
}

function choice(value,allowed,label){
  if(!allowed.includes(value))throw Error(label+'无效');
  return value;
}
function integer(value,min,max,label){
  if(!Number.isInteger(value)||value<min||value>max)throw Error(label+'应为 '+min+'–'+max+' 的整数');
  return value;
}
function limited(value,max,label){
  if(typeof value!=='string'||Array.from(value).length>max)throw Error(label+'最多 '+max+' 个字符');
  return value;
}
// The board and recipe store a code, a public image URL or a local node ID.
// Gateway download credentials are resolved in memory only when submitting.
export function styleSettings(d,allowOff=false){
  if(d?.sref==null||d.sref==='')return {};
  if(d.sref==='off'&&allowOff)return {sref:'off'};
  if(typeof d.sref!=='string'&&!Number.isSafeInteger(d.sref))throw Error('风格参考无效');
  const sref=String(d.sref).trim().replace(/^--sref\s+/i,'').trim();
  if(!/^\d{1,30}$/.test(sref)&&!/^image:[a-f0-9-]{36}$/.test(sref)){
    let url;
    try{url=new URL(sref);}catch{}
    if(!url||url.protocol!=='https:'||url.username||url.password||url.search||url.hash||
      !/\.(png|jpe?g|gif|webp)$/i.test(url.pathname)||sref.length>1800||/[\s{}]/.test(sref))
      throw Error('请填写数字风格码或不带签名的 HTTPS 图片直链');
  }
  return {sref,sw:integer(d.sw??100,0,1000,'风格权重')};
}
export function styleSource(style,nodes){
  if(!style?.sref?.startsWith('image:'))return null;
  const n=nodes.find(item=>item.id===style.sref.slice(6));
  if(!n||n.kind!=='image'||!n.file||n.config?.route!=='midjourney'||!validId(n.remote)||
    !Number.isInteger(n.evaIndex)||n.evaIndex<0||n.evaIndex>3||n.status!=='ready')
    throw Error('MJ 风格原图已移除或缺少原任务，请重新指定风格图或选择关闭');
  return n;
}
export function resolveStyle(cfg,boardStyle,prompt){
  if(cfg.route!=='midjourney'||cfg.model!==V9||cfg.mjAction!=='imagine')return cfg;
  const manual=/(?:^|\s)--(?:sref|sw)(?=\s|=|$)/i.test(prompt);
  if(manual&&cfg.sref&&cfg.sref!=='off')throw Error('提示词和节点参数重复设置了风格参考，请只保留一处');
  if(manual||cfg.sref)return cfg;
  return {...cfg,...styleSettings(boardStyle)};
}

export function settings(d){
  if(d.route==='eva-banana')return {
    thinkingLevel:choice(d.thinkingLevel??'minimal',['minimal','medium','high'],'思考强度'),
    background:choice(d.background??'auto',['auto','opaque','transparent'],'背景')
  };
  if(d.route==='eva-responses')return {};
  if(d.route==='eva-music'){
    if(d.lyrics||d.tags)throw Error('EVA Music 3 只接收描述，自填歌词请选 MiniMax 官方线路');
    return {musicMode:choice(d.musicMode??'instrumental',['instrumental','auto'],'音乐类型')};
  }
  if(d.route==='eva-happywan')return {audio:choice(d.audio??true,[true,false],'同步声音')};
  if(evaVideo.includes(d.route)||d.route==='muse')return {};
  if(d.route==='kling')return !kling.lines[d.model]?.audioControl?{}:{audio:choice(d.audio??true,[true,false],'可灵同步声音')};
  if(d.route==='midjourney'){
    const line=mjLines[d.model];
    if(!line||(d.variant!=null&&d.variant!==line.variant)||d.speed!=null)
      throw Error('请选择独立 V9 或官方 8.2，移除旧版速度与版本参数');
    const cfg={variant:line.variant,mjTransport:line.transport,
      mjAction:choice(d.mjAction??'imagine',d.model===V9?['imagine','variation','upsample']:['imagine'],'出图方式')};
    if(d.model===V9&&cfg.mjAction==='imagine'){
      cfg.stylize=integer(d.stylize??100,0,1000,'风格化');
      cfg.chaos=integer(d.chaos??0,0,100,'变化度');
      Object.assign(cfg,styleSettings(d,true));
      if(d.seed!=null&&d.seed!=='')cfg.seed=integer(d.seed,0,4294967295,'种子');
    }
    return cfg;
  }
  if(d.route==='suno-separate')return {};
  const title=limited(d.songTitle??'',100,'曲名');
  if(d.route==='suno-extend'){
    const continueAt=d.continueAt??30;
    if(!Number.isFinite(continueAt)||continueAt<=0||continueAt>3600)throw Error('续写起点须大于 0 秒且不超过 3600 秒');
    return {songTitle:title,continueAt,style:limited(d.style??'',1000,'曲风')};
  }
  return {songTitle:title,musicMode:choice(d.musicMode??'instrumental',['instrumental','auto','lyrics'],'音乐类型'),
    lyrics:limited(d.lyrics??'',5000,'歌词')};
}

const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(id);
const continuation=cfg=>cfg.route==='midjourney'&&cfg.mjAction!=='imagine';
export function validate(cfg,refs,submit){
  const media=refs.filter(r=>r.role!=='prompt');
  if(cfg.route==='eva-banana'){
    if(media.length>bananaLimit)throw Error('EVA Nano Banana 3 最多接入 '+bananaLimit+' 张参考图');
    for(const {role,node} of media){
      if(role!=='image'||(node.file&&!['png','jpg','jpeg','webp'].includes(extOf(node.file))))
        throw Error('EVA Nano Banana 3 参考图请使用 PNG、JPG 或 WebP');
      if(node.size>20*1024*1024)throw Error('EVA Nano Banana 3 单张参考图不能超过 20 MiB');
    }
  }
  if(evaVideo.includes(cfg.route)){
    const issue=videoIssue(cfg,media,submit);
    if(issue)throw Error(issue);
    for(const {node,role} of media){
      if(!node.file)continue;
      const valid=role==='video'?['mp4']:role==='audio'?['wav','mp3']:['png','jpg','jpeg','webp'];
      if(!valid.includes(extOf(node.file)))throw Error('EVA 视频参考素材请选择 '+valid.join(' / ')+' 文件');
    }
  }
  if(cfg.route==='muse'){
    const issue=museIssue(cfg,media,submit);
    if(issue)throw Error(issue);
    for(const {role,node} of media){
      if(!node.file)continue;
      const ext=extOf(node.file);
      if(role==='audio'&&!['mp3','wav'].includes(ext))throw Error('Muse 参考音频请使用 MP3 或 WAV');
      if(role==='video'&&ext!=='mp4')throw Error('Muse 参考视频请使用 MP4');
      if(['firstFrame','lastFrame','image'].includes(role)&&!['png','jpg','jpeg','webp'].includes(ext))throw Error('Muse 图片请使用 PNG、JPG 或 WebP');
      if(cfg.model===flexible&&node.size>30*1024*1024)throw Error('Muse 2 多分辨率线路单个素材不能超过 30 MB');
    }
  }
  if(cfg.route==='kling'&&cfg.model===kling.lineA){
    for(const {node,role} of media){
      if(!['firstFrame','lastFrame'].includes(role))throw Error('可灵线路 A 仅支持首帧、尾帧和提示词');
      if(node.file)kling.validateAFrame(node.file,node.size);
    }
  }
  if(cfg.route==='kling'&&cfg.model===kling.lineL)kling.validatePair(media,submit);
  if(cfg.route==='midjourney'){
    if(!Object.hasOwn(mjLines,cfg.model)){
      if(submit)throw Error('请先为旧节点选定 V9 或官方 8.2 线路并保存');
      return;
    }
    const line=mjLines[cfg.model];
    if(media.length>line.images)throw Error(line.label+' 参考图上限为 '+line.images+' 张，请调整连线');
  }
  if(continuation(cfg)){
    if(media.length!==refs.length||media.length>1||(submit&&!media.length))throw Error('MJ 续作只需连接一张 Midjourney 输出图');
    if(submit&&(media[0].node.config?.model!==V9||!validId(media[0].node.remote)||!Number.isInteger(media[0].node.evaIndex)||media[0].node.evaIndex<0||media[0].node.evaIndex>3))throw Error('请连接本机生成的独立 V9 输出图，普通图片请选择「生成」');
  }else if(cfg.route==='suno-separate'||cfg.route==='suno-extend'){
    if(cfg.route==='suno-separate'&&media.length!==refs.length)throw Error('人声分离只接受音频');
    if(submit&&!media.length)throw Error('请接入一段待处理的音频');
  }
}
export function preflight(cfg,raw){
  // Only the live request can obtain the time-limited image URL.
  const needsUrl=cfg.route==='midjourney'&&cfg.sref?.startsWith('image:');
  return requestBody(cfg,raw,needsUrl?cfg.sref:undefined);
}
export function requestBody(cfg,raw,imageStyleUrl){
  const prompt=raw.trim();
  if(cfg.route==='eva-responses'){
    if(!prompt)throw Error('请输入文本，或连接一张提示词便签');
    return {model:cfg.model,input:prompt,stream:false};
  }
  if(cfg.route==='eva-music'){
    if(!prompt||Array.from(prompt).length>3000)throw Error('请填写 1–3000 字的音乐描述');
    return {model:cfg.model,prompt,instrumental:cfg.musicMode==='instrumental'};
  }
  if(cfg.route==='eva-banana'){
    if(cfg.model!==bananaModel)throw Error('EVA Nano Banana 3 模型无效');
    if(!prompt)throw Error('请描述画面或接入文本节点');
    return {model:cfg.model,prompt,n:1,size:cfg.ratio,resolution:cfg.resolution,response_format:'url',
      thinking_level:cfg.thinkingLevel,background:cfg.background};
  }
  if(evaVideo.includes(cfg.route)){
    if(cfg.model==='auto')throw Error('请先确定本次 EVA 线路');
    if(!videoPromptBody(prompt))throw Error('请写下镜头内容，或连接首帧图片');
    const {model,resolution,duration,ratio}=cfg;
    if(cfg.route==='eva-h3'){
      if(Array.from(prompt).length>8000)throw Error('H3 提示词和摄影指导合计最多 8000 字符');
      return {model,prompt,resolution,seconds:duration,aspect_ratio:ratio};
    }
    return {model,prompt,resolution,duration,ratio,...(cfg.route==='eva-happywan'?{generate_audio:cfg.audio}:{})};
  }
  if(cfg.route==='muse'){
    const issue=museIssue(cfg,[],true);
    if(issue)throw Error(issue);
    if(!videoPromptBody(prompt))throw Error('请写下镜头内容，或连接首帧图片');
    return {model:cfg.model,prompt,resolution:cfg.resolution,seconds:cfg.duration,
      [[flexible,stable].includes(cfg.model)?'aspect_ratio':'ratio']:cfg.ratio};
  }
  if(cfg.route==='kling')return kling.body(cfg,prompt);
  if(cfg.route==='midjourney'){
    if(!Object.hasOwn(mjLines,cfg.model))throw Error('不支持的 MJ 线路，请重新选择');
    const line=mjLines[cfg.model];
    if(continuation(cfg))return null;
    if(!prompt)throw Error('请描述画面或接入文本节点');
    if(prompt.length>line.limit)throw Error('MJ 提示词超过 '+line.limit+' 个 UTF-16 单元');
    if(/(?:^|\s)--(?:fast|turbo|relax|r|repeat|video|quality|q|hd|sd|v|version|niji|ar|aspect|s|stylize|c|chaos|seed|sref|sw)(?=\s|=|$)|\{[^}]*,[^}]*\}/i.test(prompt))
      throw Error('请移除手写版本、速度、画幅、风格或批量指令，改用节点参数');
    if(cfg.model===X)return {model:X,prompt,n:1,aspect_ratio:cfg.ratio,resolution:cfg.resolution};
    if(cfg.model===JM)return {model:JM,prompt,size:jmSize(cfg.ratio,cfg.resolution),n:4};
    const body={model:V9,prompt,ratio:cfg.ratio,resolution:cfg.resolution,stylize:cfg.stylize,chaos:cfg.chaos};
    if(cfg.seed!==undefined)body.seed=cfg.seed;
    if(cfg.sref&&cfg.sref!=='off'){
      const {sref,sw}=styleSettings(cfg);
      body.sref=sref.startsWith('image:')?imageStyleUrl:sref;
      if(!body.sref)throw Error('未读取到 MJ 风格参考图');
      body.sw=sw;
    }
    return body;
  }
  const body={model:cfg.model,action:'generate'};
  if(cfg.songTitle?.trim())body.title=cfg.songTitle.trim();
  if(cfg.route==='suno-separate')return {...body,action:'separate'};
  if(cfg.route==='suno-extend'){
    if(!prompt)throw Error('请在提示词中填写续写歌词，或连接歌词便签');
    return {...body,action:'extend',continue_at:cfg.continueAt,lyrics:limited(prompt,5000,'续写歌词'),...(cfg.style?.trim()?{style:cfg.style.trim()}:{})};
  }
  if(!prompt)throw Error('请填写音乐描述或连接文本节点');
  if(cfg.musicMode==='auto')return {...body,mode:'simple',description:limited(prompt,3000,'歌曲描述')};
  body.mode='custom';body.style=limited(prompt,1000,'合并后的曲风描述');
  if(cfg.musicMode==='instrumental')body.instrumental=true;
  else{
    if(!cfg.lyrics.trim())throw Error('请在参数页填写歌词，或切换到自动作词');
    body.lyrics=cfg.lyrics.trim();
  }
  return body;
}

// The account key only goes to the fixed API origin. Never save raw response bodies or signed URLs.
function reason(value,key){
  if(typeof value!=='string')return '';
  return value.replaceAll(key,'[已隐藏]').replace(/https?:\/\/\S+|sk-[\w.-]+|[\w+/=]{70,}/gi,'[…]')
    .replace(/[\r\n]+/g,' ').slice(0,150);
}
function traceId(value,key){
  return validId(value)&&!value.includes(key)&&!/^sk-/i.test(value)?value:undefined;
}
async function request(key,endpoint,body,{runKey,active,uploadStage}={}){
  const banana=endpoint===bananaEndpoint&&body?.model===bananaModel;
  const bananaQuery=endpoint.startsWith(bananaTasks+'/');
  const init={method:body?'POST':'GET',redirect:'error',
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',...(runKey?{'Idempotency-Key':runKey}:{}),...(banana?{Prefer:'respond-async'}:{})},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(body?120000:30000)};
  const imagePath=endpoint.startsWith(mj)||endpoint.startsWith(official)||banana||bananaQuery;
  const stage=uploadStage||(!body?(endpoint==='/v1/models'?'检查模型':'查询任务'):
    endpoint==='/v1/responses'?'提交文本':endpoint===kling.videos?(body.model.startsWith('muse-')?'提交 Muse 视频':body.model.startsWith('kling')?'提交可灵视频':'提交 EVA 视频'):banana?'提交 Nano Banana 3 图片':imagePath?'提交 MJ 图片':'提交音频');
  const res=await evaFetch(origin+endpoint,init,{stage,active,createsJob:!!body&&!uploadStage});
  let data=await res.json().catch(()=>null);
  if(endpoint.startsWith(musicTasks)&&data?.data&&typeof data.data==='object'&&!Array.isArray(data.data))
    data={...data,...data.data};
  if((endpoint.startsWith(official)||banana||bananaQuery)&&data&&typeof data==='object'){
    // Support a direct OpenAI image response and nested asynchronous task envelopes.
    const inner=data.data&&!Array.isArray(data.data)&&typeof data.data==='object'?data.data:null;
    if(inner)data={...inner,...data,data:inner.data??inner.images};
    const status=data.status??data.state;
    const list=[data.data,data.images,data.result?.data,data.result?.images,data.output?.images,data.output?.data,data.result,data.output,data.image_urls,data.urls].find(Array.isArray);
    const images=list?.map(v=>typeof v==='string'?{url:v}:v).filter(v=>v?.url);
    data={...data,id:data.task_id??data.id??data.task?.id,status:status??(images?.length?'SUCCESS':undefined),data:images||[]};
  }
  const imageSubmit=body&&imagePath;
  const requestId=imageSubmit?traceId(res.headers.get('x-request-id')||res.headers.get('x-oneapi-request-id')||data?.request_id||data?.error?.request_id,key):undefined;
  const task=imageSubmit?traceId(data?.task_id||data?.error?.task_id||data?.id,key):undefined;
  const code=traceId(data?.error?.code,key);
  const trace=imageSubmit?{http:res.status,requestId,task:task?.startsWith('task_')?task:undefined,...(code?{code}:{})}:undefined;
  const imageReply=imagePath&&res.ok&&data&&typeof data==='object'&&!Array.isArray(data);
  // A review hold can also include an error description. Never turn it into a retry.
  if(imageReply&&data.requires_review===true){
    if(imageSubmit)data.evaTrace=trace;
    return data;
  }
  if(imageReply&&['FAILURE','FAILED','CANCELED','CANCELLED'].includes(String(data.status).toUpperCase())){
    const detail=reason(data.fail_reason,key)||reason(data.error?.message,key)||reason(data.error,key)||reason(data.message,key);
    throw Object.assign(Error('EVA · '+(detail||'图像任务未成功')),{evaTrace:trace});
  }
  if(!res.ok||!data||typeof data!=='object'||Array.isArray(data)||data.error){
    const msg=({401:'密钥无效，请检查 EVA API Key',402:'账户余额不足',403:'请检查密钥分组和模型权限',410:'任务已过期',429:'请求过于频繁'})[res.status];
    const detail=msg||reason(data?.error?.message||data?.error||data?.message,key)||'接口返回异常';
    throw Object.assign(Error('EVA '+res.status+' · '+detail),{transient:res.status===429||res.status>=500,evaTrace:trace});
  }
  if(imageSubmit)data.evaTrace=trace;
  if(['FAILURE','FAILED','CANCELED','CANCELLED'].includes(String(data.status).toUpperCase()))
    throw Object.assign(Error('EVA · '+(reason(data.fail_reason||data.message,key)||'任务未成功')),{evaTrace:trace});
  return data;
}
export async function check(){
  const data=await request(await apiKey(),'/v1/models');
  if(!Array.isArray(data.data))throw Error('EVA 未返回模型列表');
  const ids=new Set(data.data.map(m=>m.id));
  return {banana3:ids.has(bananaModel),midjourney:ids.has(V9)||ids.has(JM)||ids.has(X),mjX:ids.has(X),mjV9:ids.has(V9),mjOfficial:ids.has(JM),suno:ids.has('suno-v6-music'),stems:ids.has('suno-v6-stems'),kling:ids.has(kling.model),klingLineL:ids.has(kling.lineL),klingLineA:ids.has(kling.lineA),
    sol:ids.has('gpt-6.2-sol'),music3:ids.has('minimax-music-3'),happyNV:ids.has('happywan-nv'),happy:ids.has('happywan'),happyRequest:ids.has('happywan-request'),
    wanAC:ids.has('wan3-720p-ac'),h3:ids.has('h3-video'),h3Frames:ids.has('h3-video-frames'),
    muse:ids.has(primary),museStable:ids.has(stable),muse720:ids.has(hd),museFlexible:ids.has(flexible)};
}
function taskId(data){
  const id=data.task_id||data.id;
  if(!validId(id))throw Error('EVA 未返回有效的任务编号');
  return id;
}
export function mjReview(data,id){
  if(data.requires_review!==true)return null;
  if(!validId(id))throw Error('EVA 任务号无效');
  return {id,status:'review',error:'EVA 任务待核实，已暂停自动查询。请保留任务号并联系 EVA 支持，勿重复提交。'};
}
function finished(data){
  const status=String(data.status||'NOT_START').toUpperCase();
  if(['SUCCESS','SUCCEEDED','COMPLETED'].includes(status))return true;
  if(!['NOT_START','QUEUED','IN_PROGRESS','PENDING','RUNNING','PROCESSING','SUBMITTED','CREATED','ACCEPTED','GENERATING','WAITING','QUEUING','IN_QUEUE','IN-PROGRESS'].includes(status))
    throw Error('EVA 返回未知状态，请查看仪表盘');
  return false;
}
function localPath(folder,node){
  if(!node.file||path.basename(node.file)!==node.file||node.file.startsWith('.'))throw Error('素材路径无效');
  return path.join(folder,node.file);
}
async function uploadImages(key,refs,folder,active){
  // Keep the order of the canvas. Temporary signed URLs only exist in memory.
  const urls=[];
  for(const [index,{node}] of refs.entries()){
    active();
    const url=await kling.upload(key,localPath(folder,node),request,active,'参考图 '+(index+1)+'/'+refs.length);
    urls.push(url);
  }
  return urls;
}
async function audioSource(key,node,folder,active){
  if(['suno','suno-extend'].includes(node.config?.route)&&validId(node.remote))
    return {source_task_id:node.remote,source_index:node.evaIndex??0};
  const file=localPath(folder,node),ext=extOf(file);
  if(!['mp3','m4a','wav','ogg'].includes(ext)||(await stat(file)).size>10*1024**2)
    throw Error('Suno 本地源音频支持 MP3、M4A、WAV、OGG，最大 10 MB');
  const data=await request(key,suno,{model:'suno-v6-music',action:'upload',file_base64:(await readFile(file)).toString('base64'),file_name:'source.'+ext});
  const id=taskId(data);
  let upload=data;
  for(let i=0;!finished(upload);i++){
    if(i>=60)throw Error('EVA 音频上传超时，尚未提交处理任务');
    await sleep(4000);
    active();
    upload=await request(key,suno+'/'+id);
  }
  return {source_task_id:id,source_index:0};
}

function followUp(cfg,source){
  if(cfg.model!==V9||source.config?.model!==V9||!validId(source.remote))throw Error('续作需要原始 V9 任务');
  return {endpoint:mj+'/'+source.remote+'/actions',body:{model:V9,
    operation:cfg.mjAction==='variation'?'variation':'upscale',index:source.evaIndex+1,resolution:cfg.resolution}};
}
export async function styleImageUrl(key,node){
  if(!validId(node?.remote)||!Number.isInteger(node.evaIndex)||node.evaIndex<0||node.evaIndex>3)
    throw Error('找不到 MJ 风格原图的任务序号');
  const task=await request(key,(node.config?.model===JM?official:mj)+'/'+node.remote);
  const url=task.data?.[node.evaIndex]?.url;
  if(task.requires_review===true||!finished(task)||typeof url!=='string'||!url||/[\s{}]/.test(url))
    throw Error('风格图任务不可用，请更换风格图或改填数字码');
  const remote=new URL(url,origin);
  if(remote.protocol!=='https:'||remote.username||remote.password)throw Error('风格图链接无效');
  return remote.href;
}
// References keep their per-type order so @图片1 / @视频1 / @音频1 stay reproducible.
async function addVideoMedia(body,key,refs,folder,active,route,ffmpeg){
  const labels={firstFrame:'首帧',lastFrame:'尾帧',image:'参考图',video:'参考视频',audio:'参考音频'};
  const flexibleLine=[flexible,stable].includes(body.model);
  const files=refs.map(({node})=>localPath(folder,node));
  const standard=evaVideo.includes(route);
  if(standard){
    const totals={audio:0,video:0};
    for(const [i,{role}] of refs.entries())if(role==='video'||role==='audio'){
      const length=await durationOf(ffmpeg,files[i]);
      if(!Number.isFinite(length)||length<=0)throw Error('无法读取参考素材时长');
      totals[role]+=length;
      if(route==='eva-h3'&&length>15.01)throw Error('H3 每段参考音视频不能超过 15 秒');
    }
    if(route==='eva-happywan'&&Object.values(totals).some(t=>t&&(t<1.8||t>45.2)))throw Error('参考音视频各自总长须在 1.8–45.2 秒');
  }
  if(flexibleLine)for(const file of files){
    if((await stat(file)).size>30*1024*1024)throw Error('Muse 2 多分辨率线路单个素材不能超过 30 MB');
  }
  for(const [i,{role}] of refs.entries()){
    active();
    const frame=role==='firstFrame'||role==='lastFrame';
    const url=await kling.upload(key,files[i],request,active,labels[role]+' '+(i+1)+'/'+refs.length,frame?'image':role);
    if(frame){
      const suffix=route==='eva-h3'?'_frame':standard?'_frame_image':'_image';
      body[(role==='firstFrame'?'first':'last')+suffix]=url;
    }else (body[(flexibleLine||standard?'reference_':'')+role+'s']??=[]).push(url);
  }
}
export async function submit(n,refs,folder,ffmpeg,active,source){
  const cfg=n.config,input=refs.filter(r=>r.role!=='prompt');
  const banana=cfg.route==='eva-banana',image=banana||cfg.route==='midjourney';
  if(image||evaVideo.includes(cfg.route)||cfg.route==='muse'||cfg.route==='kling')validate(cfg,refs,true);
  const key=await apiKey();
  if(cfg.route==='eva-responses'){
    if(input.length)throw Error('EVA Sol 仅接受文本输入');
    active();
    const result=await request(key,'/v1/responses',requestBody(cfg,n.text),{runKey:n.runKey,active});
    const outputText=result.output_text||result.output?.flatMap(o=>o.content||[]).filter(p=>p.type==='output_text').map(p=>p.text).join('\n');
    return {status:'succeeded',outputText};
  }
  const imageStyleUrl=cfg.route==='midjourney'&&cfg.mjAction==='imagine'&&cfg.sref?.startsWith('image:')
    ?await styleImageUrl(key,source):undefined;
  let endpoint=cfg.route==='midjourney'?mjLines[cfg.model].endpoint:cfg.route==='eva-music'?musicTasks:suno,body=requestBody(cfg,n.text,imageStyleUrl);
  if(banana){
    endpoint=bananaEndpoint;
    // Only an explicit run uploads the ordered files. Never persist the temporary URLs.
    if(!validId(n.runKey)||n.runKey.length>128)throw Error('缺少有效的 EVA 执行标识');
    if(input.length){
      try{
        const urls=await uploadImages(key,input,folder,active);
        if(urls.length===1)body.image=urls[0];
        else body.images=urls;
      }catch(error){error.notSubmitted=true;throw error;}
    }
  }else if(cfg.route==='kling'){
    endpoint=kling.videos;
    try{await kling.addFrames(body,key,input,node=>localPath(folder,node),request,active);}
    catch(error){error.notSubmitted=true;throw error;}
  }else if(cfg.route==='muse'||evaVideo.includes(cfg.route)){
    endpoint=kling.videos;
    try{await addVideoMedia(body,key,input,folder,active,cfg.route,ffmpeg);}
    catch(error){error.notSubmitted=true;throw error;}
  }else if(continuation(cfg)){
    ({endpoint,body}=followUp(cfg,input[0].node));
  }else if(cfg.route==='midjourney'&&input.length){
    body[cfg.model===JM?'image_urls':'images']=await uploadImages(key,input,folder,active);
  }else if(endpoint===suno&&input.length){
    const source=input[0].node;
    if(cfg.route==='suno-extend'&&ffmpeg&&cfg.continueAt>=await durationOf(ffmpeg,localPath(folder,source)))
      throw Error('续写起点必须早于源音乐结束时间');
    Object.assign(body,await audioSource(key,source,folder,active));
  }
  active();
  const data=await request(key,endpoint,body,{runKey:(banana||endpoint===kling.videos||endpoint===musicTasks)?n.runKey:undefined,active});
  const trace=image?data.evaTrace:undefined;
  if(image&&data.requires_review===true)
    return {...mjReview(data,trace?.task||traceId(data.task_id||data.id,key)),evaTrace:trace};
  if(image&&data.data?.length&&finished(data)){
    const id=traceId(data.task_id||data.id,key);
    return {id,status:'succeeded',results:outputs(data,'image'),evaTrace:trace};
  }
  // Persist the provider id before querying or downloading. A retry must never resubmit.
  return {id:taskId(data),status:'running',progress:0,...(trace?{evaTrace:trace}:{})};
}

export function outputs(data,kind){
  if(kind==='image')return (data.data||[]).map((item,index)=>({url:item.url,mime:item.mime_type,evaIndex:index}));
  const songs=Array.isArray(data.songs)?data.songs:[];
  const tracks=(data.artifacts||[]).filter(track=>track.type==='audio'&&track.content_url);
  const list=tracks.length?tracks:songs.filter(song=>song.content_url);
  return list.map((item,index)=>{
    const song=songs.find(s=>s===item||(item.key&&s.artifact_key===item.key)||s.content_url===item.content_url);
    const label=[item.role,item.label,item.name,item.key,song?.stem].filter(Boolean).join(' ').toLowerCase();
    const stem=/instrumental|accompaniment|backing|no[_ -]?vocals|伴奏/.test(label)?'伴奏':/vocal|人声/.test(label)?'人声':undefined;
    return {url:item.content_url,mime:item.mime_type,evaIndex:Number.isInteger(song?.index)?song.index:index,stem};
  }).sort((a,b)=>a.evaIndex-b.evaIndex);
}
export async function query(n){
  if(!validId(n.remote))throw Error('EVA 任务号无效');
  const video=['kling','muse',...evaVideo].includes(n.config?.route);
  const image=n.kind==='image';
  const imagePath=n.config?.route==='eva-banana'?bananaTasks:n.config?.model===JM?official:mj;
  const music=n.config?.route==='eva-music';
  const data=await request(await apiKey(),(video?kling.videos:image?imagePath:music?musicTasks:suno)+'/'+n.remote);
  if(music){
    const url=data.audio_url??data.result?.audio_url??data.output?.audio_url;
    if(url&&(!data.status||finished(data)))return {id:n.remote,status:'succeeded',results:[{url,mime:'audio/mpeg',evaIndex:0}]};
    if(finished(data))throw Error('EVA 音乐已完成但未提供 MP3 地址，请核对任务');
  }
  if(image&&data.requires_review===true)return mjReview(data,n.remote);
  if(video&&String(data.status).toLowerCase()==='unknown')
    return {id:n.remote,status:'running',progress:n.progress||0};
  if(!finished(data)){
    const reported=parseFloat(data.progress);
    const previous=image&&Number.isFinite(n.progress)?n.progress:0;
    return {id:n.remote,status:'running',progress:Math.min(99,Math.max(0,Number.isFinite(reported)?reported:previous))};
  }
  if(video)return {id:n.remote,status:'succeeded',results:[kling.result(data,n.remote)]};
  const results=outputs(data,n.kind);
  if(!results.length||results.some(r=>!r.url))throw Error('EVA 任务完成但未返回可下载的素材，请检查仪表盘');
  return {id:n.remote,status:'succeeded',results};
}
// Some gateways serve signed /content downloads without a suffix or a useful MIME type.
function detectFormat(header){
  if(header.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))return 'png';
  if(header[0]===255&&header[1]===216&&header[2]===255)return 'jpg';
  const sig=header.toString('latin1');
  if(sig.startsWith('RIFF')&&sig.slice(8,12)==='WEBP')return 'webp';
  if(sig.startsWith('RIFF')&&sig.slice(8,12)==='WAVE')return 'wav';
  if(sig.startsWith('ID3')||(header[0]===255&&(header[1]&224)===224))return 'mp3';
  if(sig.startsWith('OggS'))return 'ogg';
  if(sig.slice(4,12)==='ftypM4A ')return 'm4a';
}
export async function saveResult(item,kind,folder){
  if(kind==='video')return kling.save(item,folder,apiKey);
  const remote=new URL(item.url,origin);
  if(remote.protocol!=='https:'||remote.username||remote.password)throw Error('EVA 素材链接无效');
  // Signed GET only, without the gateway key, even on redirects to a CDN.
  const res=await evaFetch(remote,{signal:AbortSignal.timeout(300000),credentials:'omit'},{stage:'取回素材'});
  if(!res.ok||!res.body)throw Object.assign(Error('EVA 取回素材失败（'+res.status+'）'),{transient:[403,408,429].includes(res.status)||res.status>=500});
  const type=res.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  const mime=type==='application/octet-stream'||!type?item.mime:type;
  let ext=({'audio/x-wav':'wav','audio/mp3':'mp3','audio/x-m4a':'m4a'})[mime]||
    Object.keys(types).find(k=>types[k]===mime)||extOf(remote.pathname);
  const stream=Readable.fromWeb(res.body);
  let body=stream;
  if(!ext&&(!type||type==='application/octet-stream')){
    const pieces=[];
    let length=0;
    for await(const chunk of stream.iterator({destroyOnReturn:false})){
      pieces.push(chunk);length+=chunk.length;
      if(length>=12)break;
    }
    const start=Buffer.concat(pieces);
    ext=detectFormat(start);
    body=Readable.from((async function*(){yield start;yield* stream;})());
  }
  if(!types[ext]?.startsWith(kind+'/')){
    stream.destroy();throw Error('EVA 返回的素材格式与节点不匹配');
  }
  const media=await storeMedia(folder,body,ext);
  return {...media,evaIndex:item.evaIndex,...(item.stem?{stem:item.stem}:{})};
}
