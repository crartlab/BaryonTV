import {magiLimits} from './video-rates.js';
import {videoPrompt, videoPromptBody} from './video-prompt.js';

// IDs correspond to the pinned SKILL.md documents in cinema-skills/sources.json.
// Guides are for the author. Only the selected, scene-relevant cues go to the video model.
export const cinemaSkills = [
  {id:'camera-framing', name:'景别与构图',
   guide:'先确定观众必须看见的细节，再决定取景范围。双人镜头画清彼此的视线，运动镜头给动作方向留空间。',
   cue:'主体与背景轮廓分开，最重要的动作始终落在清楚可辨的位置。'},
  {id:'camera-lens-and-movement', name:'焦段与运镜',
   guide:'写清机位起点、移动的理由和停点。跟拍时交代摄影机相对主体的速度；镜头已经有一个明确运动时，沿用它。',
   cue:'焦点跟住动作主体，焦距保持稳定，前后景的相对位移交代空间深度。'},
  {id:'camera-lighting', name:'场景布光',
   guide:'从场内找主光，说明它从哪边照进来、先照到什么、阴影往哪边落，再决定背景保留多少亮度。',
   cue:'以场内原有光源为主光，受光面与背光面随物体转向自然过渡，投影方向连贯。'},
  {id:'direct-performance', name:'表演与重心',
   guide:'把情绪翻译成观众看得见的一次选择。写目光、呼吸、支撑脚或手如何先后动作，让反应有起因和落点。',
   cue:'目光先找到动作目标，重心随后移过去；动作收住后，呼吸仍有轻微起伏。'},
  {id:'direct-scene-breakdown', name:'场面调度',
   guide:'先找出场面发生变化的一刻。人物在谁的前面、在哪里停下、何时进入另一人的视线，都应服务于这次变化。',
   cue:'走位前后保持人物和场内固定物的位置关系，让观众看清是谁先行动、谁随后反应。'},
  {id:'character-location-prop-bible', name:'人物与道具连续性',
   guide:'将参考素材里的身份、衣领、惯用手、道具朝向等稳定特征与本镜可变化的动作分开。只锁定叙事需要的特征。',
   cue:'跨动作保持人物外形、衣服剪裁及道具比例一致，接触点随手部移动连续变化。'},
  {id:'shotlist-and-visual-breakdown', name:'正反打与分镜衔接',
   guide:'先写双方站位和相互看向的方向，再给每个切点一个理由。无意越轴时让正反打机位在人物轴线同侧。',
   cue:'沿用已建立的画面左右与视线，反应镜头从对方上一个动作结束的位置接起。'},
  {id:'cinematic-video-prompting', name:'动作与镜内节拍',
   guide:'用起势、主动作、余势描述一个可在给定时长内完成的动作。图生视频从已有姿态起步，首尾帧任务交代中间如何抵达。',
   cue:'动作从准备姿态自然发力，达到落点后余势逐渐收住，起止姿态之间连续可见。'},
  {id:'color-script', name:'色彩与情绪',
   guide:'为当前段落找主色和一个强调色，把它们落到灯光、服装或物件上，用明暗和面积支持情绪转折。',
   cue:'保留场景既有主色，让视觉重点占一小块更清楚的色阶；亮部渐次过渡，阴影保留层次。'},
  {id:'cut-list', name:'剪点与节奏',
   guide:'按镜头给观众的新信息安排切点。动作对切对准同一动作阶段，反应镜头给目光一拍，尾部留可用剪辑余量。',
   cue:'主要动作抵达落点后保留短暂余势，让剪点可以落在动作完成前或完成后。'},
  {id:'ecommerce-product-photography', name:'产品与材质',
   guide:'先锁定物件的轮廓、比例和真实材质，再选择最能交代用途的细节。反光、透明边缘和接触阴影要符合物体形状。',
   cue:'让一条柔和亮边沿物体外形转折，表面细纹留在焦平面内，接触阴影交代物体与承托面的距离。'},
  {id:'cinematography', name:'空间层次与质感',
   guide:'用前、中、后景的遮挡、明暗和焦点来组织视线。写出哪个细节应先被看见，材质应怎样响应光线。',
   cue:'用前景轮廓交代距离，中景主体的边界清楚，远处细节随纵深逐渐减弱。'}
];

const byId = new Map(cinemaSkills.map(skill => [skill.id, skill]));
export const allCinemaSkillIds = Object.freeze([...byId.keys()]);
export function validCinemaSkill(value) {
  if (Array.isArray(value)) return value.every(id => byId.has(id));
  return value === 'off' || value === 'auto' || byId.has(value);
}

const dance = /跳舞|舞者|舞蹈|街舞|芭蕾|起舞|danc(e|er|ing)|ballet/i;
const runner = /跑步|奔跑|短跑|疾跑|冲刺|sprint|jogg|runner/i;
const dialogue = /正反打|反打|对话|交谈|对谈|dialogue|conversation|reverse shot/i;
const product = /产品|商品|酒瓶|腕表|手表|香水|首饰|钻石|珠宝|瓷器|perfume|bottle|wristwatch|jewell?ery|product shot/i;
const exterior = /外景|建筑|大楼|山谷|街景|城市全景|山脉|building|landscape|skyline/i;
const framed = /景别|近景|远景|特写|全景|中景|全身|半身|俯[拍视]|仰[拍视]|主观镜头|画外|close.?up|wide shot|full.body|medium shot|\bpov\b/i;
const moves = /运镜|机位|固定|推近|推镜|拉远|摇镜|横移|跟[随拍]|手持|环绕|跟镜|越轴|locked|static|handheld|dolly|track(ing)? shot|orbit/i;
const lighting = /光源|光线|照明|侧光|逆光|顶光|顺光|平光|背光|无影|剪影|高调|低调|silhouette|backlit|side.?light|shadowless/i;
const continuity = 'character-location-prop-bible';

function matchedSkills(body, cfg, roles) {
  if (/一字不改|仅按原文|不要改写|逐字|verbatim/i.test(body)) return [];
  if (cfg.taskType === 'edit' || cfg.taskType === 'extend' || roles.includes('firstFrame') || roles.includes('lastFrame')) return ['cinematic-video-prompting'];
  if (/禁止|不要|不能|只拍|仅拍|越轴|打破轴线|轮椅|坐姿|坐着|失重|no camera|only show|cross the axis/i.test(body)) return [];
  if ([framed,moves,lighting].filter(pattern => pattern.test(body)).length >= 2) return [];
  // Respect authored shot lists and detailed direction. Avoid adding a single staging note across multiple shots.
  if (body.length > 320 || /分镜|镜头\s*[一二三\d]|shot\s*\d|不要改写|严格按原文/i.test(body)) return [];
  if (roles.includes('image') || roles.includes('video')) return [continuity];
  if (dialogue.test(body)) return ['shotlist-and-visual-breakdown','direct-performance'];
  if (dance.test(body) || runner.test(body)) return [...(framed.test(body) ? [] : ['camera-framing']), 'direct-performance'];
  if (product.test(body)) return ['ecommerce-product-photography', ...(lighting.test(body) ? [] : ['camera-lighting'])];
  if (exterior.test(body)) return ['cinematography', ...(moves.test(body) ? [] : ['camera-lens-and-movement'])];
  if (/光影|夜景|用光|窗光|霓虹|夜晚|night|neon/i.test(body)) return lighting.test(body) ? [] : ['camera-lighting'];
  if (/焦虑|犹豫|沉默|迟疑|忍住|hesitat|anxious/i.test(body)) return ['direct-performance'];
  if (/色调|冷暖|色彩|黑白|palette|monochrome/i.test(body)) return ['color-script'];
  if (/剪点|转场|接上|match cut/i.test(body)) return ['cut-list'];
  if (/调度|走位|人群|擦肩|blocking/i.test(body)) return ['direct-scene-breakdown'];
  if (/起身|开门|推门|递给|放下|回头|转身|抬手|抬眼|回望|伸手|opens? the door|turns? around/i.test(body)) return ['cinematic-video-prompting'];
  return [];
}

function cameraCue(id, body, cfg, roles) {
  if (id === 'cinematic-video-prompting') {
    if (cfg.taskType === 'edit') return '保留修改范围以外的原片动作、空间位置与镜头节奏，在指定变化的前后连续过渡。';
    if (cfg.taskType === 'extend') return '在接缝处承接原片可见的姿态、运动方向和光线，速度随动作自然延续。';
    if (roles.includes('firstFrame') && roles.includes('lastFrame')) return '从首帧的姿态连续过渡到指定尾帧，动作重心和镜头位移在两端衔接。';
    if (roles.includes('firstFrame')) return '从首帧已有姿态起步，先出现发力的细微变化，再完成主动作。';
    if (roles.includes('lastFrame')) return '动作沿连续轨迹抵达指定尾帧，主体位置和速度自然收束。';
  }
  if (id === 'direct-performance') {
    if (dance.test(body)) return '每次换步先压低重心，支撑脚踩实后肩线才随节拍转过，手臂的余势晚半拍收住。';
    if (runner.test(body)) return '脚掌蹬地后重心越过支撑脚，双臂随步幅交替摆动，两步之间有清楚的腾空与落地。';
    if (/犹豫|迟疑|hesitat/i.test(body)) return '手先向目标探出一点，停住；目光重新落定后，才把没有做完的动作接下去。';
    if (dialogue.test(body)) return '听者先接住对方的目光，在话意落下后才给出反应，说话和倾听的节奏错开半拍。';
  }
  if (id === 'camera-framing' && (dance.test(body) || runner.test(body))) return '用全身景别留住脚下的发力点，人物移动方向多留半步空间。';
  if (id === 'shotlist-and-visual-breakdown' && dialogue.test(body)) return '两人之间的视线定出轴线，摄影机留在轴线同侧；看向对方时，两人的画面视线方向相对。';
  if (id === continuity && roles.some(role => ['video','image'].includes(role))) return '沿用参考中被指定的外形与空间关系，动作改变时保持对应细节连续。';
  if (id === 'ecommerce-product-photography') {
    if (/腕表|手表|wristwatch/i.test(body)) return '焦点落在表圈与表镜的交界，沿外圈留窄亮边，玻璃上的反射绕开盘面细节。';
    if (/酒瓶|玻璃瓶|香水|perfume|bottle/i.test(body)) return '窄条高光沿瓶肩弯向瓶身，透明处保留边缘折射，瓶底与承托面之间有接触阴影。';
  }
  if (id === 'camera-lighting' && /窗光|窗边|窗旁|window light/i.test(body)) return '靠窗一侧先受光，背窗一侧逐级转暗，接触面上仍保留柔和的反射。';
  if (id === 'color-script' && /黑白|单色|monochrome|black and white/i.test(body)) return '用明度区分主体和背景；保住中间灰的层次，最亮处落在叙事重点。';
  return byId.get(id).cue;
}

// Both the local API and the editor call this after resolving the connected notes.
export const klingFramePrompt = '沿用首帧的构图、主体外观和光线，保持机位稳定，让画面中的细节自然、轻微地运动。';
export const klingPairPrompt = '从首帧的构图与姿态起镜，保持主体身份和光线连续，平稳自然地过渡至尾帧的构图与姿态。';
export const klingLineA = 'kling-4.5-preview-A';
export const klingLastPrompt = '从尾帧前的自然动作起镜，保持主体、环境与光线连续，平稳收束到尾帧的构图和姿态。';
export function defaultFramePrompt(cfg, roles) {
  if (!['kling','muse','eva-magi','eva-happywan','eva-h3','eva-wan'].includes(cfg.route)) return '';
  const last = roles.includes('lastFrame');
  if (roles.includes('firstFrame')) return last ? klingPairPrompt : klingFramePrompt;
  return cfg.route === 'kling' && cfg.model === klingLineA && last ? klingLastPrompt : '';
}
export function composeVideoPrompt(prompt, cfg = {}, roles = [], boardRule = '') {
  const authoredBody = videoPromptBody(prompt);
  const body = authoredBody || defaultFramePrompt(cfg, roles);
  const rule = videoPromptBody(boardRule);
  const authored = [body, rule && !body.includes(rule) ? rule : ''].filter(Boolean).join('\n\n');
  const mode = cfg.cinemaSkill ?? 'off';
  const selected = mode === 'auto' ? matchedSkills(authored, cfg, roles)
    : [...new Set(Array.isArray(mode) ? mode : [mode])].filter(id => byId.has(id));
  const notes = [];
  const limit = cfg.route === 'eva-magi' ? magiLimits.promptLimit : 12000;
  let result = videoPrompt(authored);
  for (const id of authoredBody ? selected : []) {
    const cue = cameraCue(id, authored, cfg, roles);
    if (result.includes(cue) || result.length + cue.length + 2 > limit) continue;
    result += '\n\n' + cue;
    notes.push({id, name:byId.get(id).name, text:cue});
  }
  return {text:result, notes};
}
