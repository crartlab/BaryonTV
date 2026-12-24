// EVA Muse 2 generation lines. Editing and extension are separate products.
// Rates in fen per output second. Shared by the desktop/web editors and API.
export const stable='muse-video-2.0-L', flexible='muse-video-2', primary='muse-video-v2-1080p', hd='muse-video-v2-720p';
const ratios=['16:9','9:16','1:1','4:3','3:4','21:9'];
const v2={durations:[5,6,7,8,9,10,15,20,30,40,50,60],ratios,frames:true,image:20,video:5,audio:5,total:30};
export const lines={
 [flexible]:{label:'Muse 2 · 多分辨率',resolutions:['480p','720p','1080p'],rate:8,
   ratios:[...ratios,'2:3','3:2'],durations:Array.from({length:26},(_,i)=>5+i),frames:false,image:10,video:5,audio:5,total:10},
 [primary]:{...v2,label:'Muse V2 · 1080p',resolutions:['1080p'],rate:8},
 [hd]:{...v2,label:'Muse V2 · 720p',resolutions:['720p'],rate:6},
 [stable]:{...v2,label:'Muse 2 · 720p 线路 L',resolutions:['720p'],rate:6,frames:false,
   seconds:[4,30],durations:Array.from({length:27},(_,i)=>4+i)}
};
export const museCatalog={
 label:'Muse 2 · EVA 视频',title:'Muse 2 视频生成',kind:'video',provider:'eva',models:Object.keys(lines),lines,
 ratios,modelRatios:Object.fromEntries(Object.entries(lines).map(([id,line])=>[id,line.ratios])),
 res:lines[flexible].resolutions,seconds:[5,60],exclusiveFrames:true,image:20,video:5,audio:5,frames:true,
 defaults:{model:hd,ratio:'16:9',resolution:'720p',duration:5}
};
export function museIssue(cfg,refs,submit){
 if(!Object.hasOwn(lines,cfg.model))return '请选择 Muse 2 线路';
 const line=lines[cfg.model];
 if(!line.resolutions.includes(cfg.resolution))return '本线路仅支持 '+line.resolutions.join(' / ');
 if(!line.ratios.includes(cfg.ratio))return '请选择本线路支持的画幅';
 if(!line.durations.includes(cfg.duration))return line.frames?'Muse V2 时长可选 '+line.durations.join('、')+' 秒':cfg.model===stable?'Muse 2 线路 L 时长须为 4–30 秒':'Muse 2 多分辨率线路支持 5–30 秒整数时长';
 const counts={firstFrame:0,lastFrame:0,image:0,video:0,audio:0};
 for(const {role} of refs){
  if(role==='prompt')continue;
  if(!Object.hasOwn(counts,role))return 'Muse 不支持此输入用途';
  counts[role]++;
 }
 const {firstFrame,lastFrame,image,video,audio}=counts;
 if(firstFrame||lastFrame){
  if(!line.frames)return '本线路不支持首尾帧，请改用参考图';
  if(firstFrame>1||lastFrame>1)return '首帧和尾帧各限一张';
  if(image||video||audio)return 'Muse 首尾帧不能与参考图、视频或音频混用';
  if(submit&&!firstFrame)return '使用尾帧时请同时连接首帧';
 }
 if(image>line.image||video>line.video||audio>line.audio||image+video+audio>line.total)
  return 'Muse 参考图最多 '+line.image+' 张，视频和音频各 5 段，合计最多 '+line.total+' 个';
 return '';
}
