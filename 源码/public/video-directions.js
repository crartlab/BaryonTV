// Stable IDs keep saved revisions usable if a button is renamed.
export const videoGroups=[
 ['剧情与叙事',[
  ['cause','剧情因果','交代触发事件、人物选择和可见后果，补上动作之间缺失的因果。'],
  ['intent','人物动机','把目标和阻力落在人物所看的方向、靠近或退让的选择上，避免旁白解释。'],
  ['reveal','信息揭示','限定观众跟随谁发现线索，安排先看见什么、何时看清全貌，保护原有悬念。'],
  ['turn','情绪转折','抓住改变人物判断的瞬间，用前后不同的一个小动作传达情绪变化。'],
  ['trim','精简重复','合并重复动作和形容词，删去无关修饰，保留关键台词、意象和必要的静止。']
 ]],
 ['镜头与调度',[
  ['scale','景别设计','按观众此刻需要看清的关系或细节选景别，已有单镜头时靠镜内变化推进。'],
  ['blocking','人物走位','交代起点、路径和停点，用相对距离、进退和让位表现人物关系。'],
  ['depth','空间层次','用固定地标交代距离，错开前中后景的动作时机，关键瞬间留出清晰轮廓。'],
  ['gaze','视线衔接','明确谁先看向何处、对方何时察觉，接到被看物时保持视线高度和方向。'],
  ['axis','轴线方向','保持人物左右和运动方向，必要的换向或越轴在画面里交代清楚。']
 ]],
 ['摄影与运镜',[
  ['view','机位视角','根据人物处境选择机位高度、距离和焦段，让透视关系传递压迫、疏离或亲近。'],
  ['motion','运镜动机','只在跟随动作、揭示信息或改变情绪距离时移动摄影机，静止更有力时保持定机。'],
  ['travel','推拉起落','适合推拉时写明起幅、触发动作、速度变化和落幅，让镜头停在有意义的细节或关系上。'],
  ['track','跟拍节奏','需要跟拍时明确机位相对主体的位置和速度，利用前景掠过与背景位移表现速度差。'],
  ['focus','焦点转移','按注意力转移确定焦点从哪里到哪里，写清何时转移，重要表演期间保持清晰。']
 ]],
 ['动作与表演',[
  ['flow','动作连贯','让前一动作的落姿成为下一动作的起点，核对手脚、握持位置和道具去向。'],
  ['burst','蓄力爆发','强动作先有短促预备，再迅速穿过中间姿态，落点和受力反应清晰可读。'],
  ['weight','重心惯性','写清支撑点和力量传递路径，主体制动后让衣摆、头发或道具按重量先后回稳。'],
  ['acting','细微表演','挑一个能暴露真实心意的眼神、呼吸或手势，错开意图出现与身体反应的时间。'],
  ['impact','环境反馈','让场内已有物件或介质对动作作出恰当反应，交代作用范围、方向与余波。']
 ]],
 ['节奏与剪辑',[
  ['pace','节奏张弛','在既定总时长内给铺垫、变化和结果分配不同长度，压缩过渡，让观众读懂关键一拍。'],
  ['peak','突出高潮','找出本段表现力最强的一拍，用前后的动静或速度反差突出它，减少同时抢眼的动作。'],
  ['hold','停顿留白','在决定之前或结果之后选择一处短停顿，保留细微呼吸、眼神或余势。'],
  ['cut','剪点衔接','已有剪点按动作阶段或新信息衔接，避免动作重复，单镜头只安排自然收尾。'],
  ['sound','声画节拍','有声时选择一个关键现场声，写清声源、与动作的先后和尾响，静音段保留纯视觉节拍。']
 ]],
 ['光影与美学',[
  ['composition','构图引导','用轮廓、留白和线条引导视线，给动作方向预留空间，让重点随剧情改变。'],
  ['lighting','光影层次','沿用场内主光方向，写清受光面和阴影如何随动作变化，保留暗部层次。'],
  ['color','色彩叙事','沿用既定色调，用已有光源或物件的冷暖、明度和色彩面积对应情绪转折。'],
  ['texture','材质细节','用反光、粗糙度、形变或触碰反应区分关键材质，把细节留在叙事焦点。'],
  ['style','风格统一','延续原有媒介、造型、笔触或镜头质感，保持跨镜人物辨识点和场景风格。']
 ]]
];
export const videoDirections=videoGroups.flatMap(([,items])=>items);
const byId=new Map(videoDirections.map(item=>[item[0],item]));
export function directionSummary(ids=[]){
 return ids.length===videoDirections.length?'全部 '+ids.length+' 项':ids.map(id=>byId.get(id)?.[1]).filter(Boolean).join('、');
}
// Only locally defined instructions enter the system prompt. User edits stay in the user message.
export function directionGuidance(target,shots){
 if(shots===undefined)return '';
 if(target!=='video'||!Array.isArray(shots?.ids)||shots.ids.length>videoDirections.length||
    shots.ids.some(id=>!byId.has(id)))throw Error('视频快捷指令无效');
 const selected=new Set(shots.ids);
 if(!selected.size)return '';
 const duration=shots.duration;
 if(duration!=null&&(!Number.isInteger(duration)||(duration!==-1&&(duration<1||duration>3600))))throw Error('视频时长无效');
 const cues=videoDirections.filter(([id])=>selected.has(id)&&!(shots.muted&&id==='sound'));
 return [
  '把所选方向合并为一份电影镜头提示词。优先满足用户明确的修改要求，保留原剧情、台词、时间段、镜头数量、首尾帧与 @ 素材编号及用途。',
  duration===-1?'时长跟随原片。':duration?'节点总时长为 '+duration+' 秒，所有动作必须在该时长内完成。':'',
  shots.muted?'节点静音，只写可见变化。':'遵守原声约束，不添加配乐、旁白或字幕。',
  '按叙事需要取舍，跳过不适用的方向。每镜突出一个主要变化，保留已锁定的机位和运镜，避免叠加互斥动作。用可见的动作、时序和结果表达，不逐项列出技法或检查过程。',
  ...cues.map(([,name,guide])=>name+'。'+guide)
 ].filter(Boolean).join('\n');
}
