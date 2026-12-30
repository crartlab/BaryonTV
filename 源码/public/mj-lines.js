// Keep legacy IDs for history only. A subscription recipe must never be billed to EVA.
export const LOCAL_MJ='mj-local-v9-relax';
export const isLocalMJ=c=>c?.route==='midjourney'&&c.model===LOCAL_MJ;
export const X='midjourney-v9-X', V9='midjourney-v9', JM='midjourney-v8.2-jm';
const ratios=['16:9','9:16','1:1','4:3','3:4','21:9','3:2','2:3','5:4','4:5'];
export const mjLines={
 [V9]:{label:'Midjourney V9',variant:'9',endpoint:'/midjourney/tasks',transport:'tasks',
  resolutions:['1K','2K'],ratios:[...ratios,'1:2','2:1','9:21','1:3','3:1','1:4','4:1'],images:4,limit:5000}
};
export function mjName(c){
 if(c.model===X)return 'MJ V9 · X';
 if(c.model===JM)return 'MJ 8.2 · 官方';
 if(c.model===V9)return 'MJ V9 · EVA';
 return c.variant==='niji 8'?'Niji 8 · 旧版':'MJ 8.2 · 旧版';
}
export function mjEstimate(c){
 if(c.model===V9){
  const fast=c.mode==='fast';
  if(c.resolution==='2K')return (fast?'Fast':'Relax')+' · 原生 2K · 4 张';
  return (fast?'¥0.75':'¥0.45')+' / 4 张';
 }
 return '历史线路';
}
