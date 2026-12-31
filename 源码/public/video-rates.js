// Public CNY list prices checked 2026-12-24. Integer micro-yuan avoid drift at ties.
// This table is shared by the editor and server. Only a concrete recipe may be sent.
const happyRates={
 'happywan-nv':{'480p':105000,'720p':238000,'1080p':434000},
 happywan:{'480p':140000,'720p':250000,'1080p':440000},
 'happywan-request':{'480p':2800000,'720p':4500000,'1080p':8000000}
};
export const happyLines={
 auto:{label:'自动比价 · EVA'},
 'happywan-nv':{label:'NV · 无视频参考 · 按秒'},
 happywan:{label:'标准 · 按秒'},
 'happywan-request':{label:'固定价 · 按条'}
};
const h3Rates={'480p':26825,'720p':62640,'768p':62640,'960p':134125,'1080p':151960};
const grsH3={'480p':50000,'768p':70000,'1080p':150000};
const grsWan={'480p':135000,'720p':270000,'1080p':540000};
export const compared=['eva-happywan','wan-auto','h3-auto'];
export const evaVideo=['eva-happywan','eva-wan','eva-h3','eva-magi'];
// MAGI 2.5 request line, EVA list price checked 2026-12-31. No reference surcharge.
export const magiModel='magi-2.5-request';
export const magiLimits={image:50,video:10,audio:10,promptLimit:20000};
const price=units=>'¥'+(units/1e6).toFixed(6).replace(/(\.\d\d)0+$/,'$1').replace(/(\.\d{2,}?[1-9])0+$/,'$1');
export function videoQuote(cfg,refs,keys,videoSeconds=0){
 const {route,model,duration,resolution:r,ratio}=cfg;
 const roles=refs.map(e=>e.role);
 const video=roles.includes('video'),first=roles.includes('firstFrame'),last=roles.includes('lastFrame');
 const candidates=[];
 function offer(route,model,label,amount,unit){
  if(Number.isFinite(amount))candidates.push({route,model,label,amount,unit,cost:price(amount)});
 }
 if(route==='eva-magi'){
  offer(route,magiModel,'EVA 按条',2500000,'¥2.50/条');
 }else if(route==='eva-happywan'){
  // Both video-capable lines charge the same input rate, so length cancels.
  for(const [id,rates] of Object.entries(happyRates)){
   if(model!=='auto'&&id!==model)continue;
   if(id==='happywan-nv'&&video)continue;
   const flat=id==='happywan-request';
   offer(route,id,flat?'EVA 按条':id==='happywan-nv'?'EVA NV':'EVA 标准',
    rates[r]*(flat?1:duration),price(rates[r])+(flat?'/条':'/秒')+(video?'，另计参考视频 '+price(happyRates.happywan[r])+'/秒':''));
  }
 }else if(route==='wan-auto'){
  if(keys.grs&&videoSeconds<=15.01)offer('wan','wan-3.0','GRS AI',grsWan[r]*(duration+videoSeconds),price(grsWan[r])+'/秒');
  if(keys.eva&&r==='720p'&&ratio!=='21:9'&&(!last||first)&&!(video&&first)&&(!roles.includes('audio')||roles.includes('image')||video))
   offer('eva-wan','wan3-720p-ac','EVA AC',3500000,'¥3.50/条');
 }else if(route==='h3-auto'){
  if(keys.grs&&!video&&first===last&&['16:9','9:16'].includes(ratio)&&grsH3[r]&&duration<=(r==='1080p'?10:15))
   offer('minimax','minimax-h3','GRS AI',grsH3[r]*duration,price(grsH3[r])+'/秒');
  if(keys.eva&&duration>=4&&(!last||first)&&(!roles.includes('audio')||roles.includes('image')||video))
   offer('eva-h3',first?'h3-video-frames':'h3-video','EVA H3',h3Rates[r]*duration,price(h3Rates[r])+'/秒');
 }
 return candidates.sort((a,b)=>a.amount-b.amount)[0];
}
export function videoIssue(cfg,refs,submit){
 const roles=refs.map(e=>e.role),has=k=>roles.includes(k);
 const frames=has('firstFrame')||has('lastFrame');
 if(cfg.route==='eva-magi'){
  for(const [role,label] of Object.entries({image:'参考图',video:'参考视频',audio:'参考音频',firstFrame:'首帧',lastFrame:'尾帧'})){
   const max=magiLimits[role]??1;
   if(roles.filter(r=>r===role).length>max)return 'MAGI 2.5 的'+label+'最多接入 '+max+' 项';
  }
 }
 if(cfg.model==='happywan-nv'&&has('video'))return 'NV 不接受参考视频，请切换自动比价或标准线路';
 if(frames&&['image','audio','video'].some(has))return '首尾帧不能和多模态参考混用';
 if(cfg.route==='eva-h3'&&cfg.model==='h3-video'&&frames)return 'H3 首尾帧请选择帧控制线路';
 if(!submit)return '';
 if(has('lastFrame')&&!has('firstFrame'))return '使用尾帧时请同时连接首帧';
 if(cfg.model==='h3-video-frames'&&!has('firstFrame'))return 'H3 帧控制线路需要首帧';
 if(has('audio')&&!has('image')&&!has('video'))return '参考音频请搭配参考图或参考视频';
 return '';
}
