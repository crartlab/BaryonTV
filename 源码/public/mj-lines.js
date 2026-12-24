// One source of truth for EVA Midjourney products.
export const X='midjourney-v9-X', V9='midjourney-v9', JM='midjourney-v8.2-jm';
const ratios=['16:9','9:16','1:1','4:3','3:4','21:9','3:2','2:3','5:4','4:5'];
export const mjLines={
 [X]:{label:'V9 · 线路 X',variant:'9',endpoint:'/midjourney/tasks',transport:'tasks',
  resolutions:['1K','2K','4K'],ratios,images:5,limit:5000},
 [V9]:{label:'V9 · 独立线路',variant:'9',endpoint:'/midjourney/tasks',transport:'tasks',
  resolutions:['1K','2K','4K'],ratios:[...ratios,'auto'],images:5,limit:5000},
 [JM]:{label:'8.2 · 官方渠道',variant:'8.2',endpoint:'/v1/images/generations',transport:'images',
  resolutions:['1K','2K'],ratios:[...ratios,'1:2','2:1','9:21','1:3','3:1'],images:20,limit:10000}
};
export function mjName(c){
 if(c.model===X)return 'MJ V9 · X';
 if(c.model===JM)return 'MJ 8.2 · 官方';
 if(c.model===V9)return 'MJ V9 · 独立';
 return c.variant==='niji 8'?'Niji 8 · 旧版':'MJ 8.2 · 旧版';
}
export function mjEstimate(c){
 if(c.model===X)return '¥'+({'1K':'0.45','2K':'0.60','4K':'0.70'})[c.resolution]+' / 4 张';
 if(c.model===V9)return (c.resolution==='4K'?'¥0.80':'¥0.60')+' / 次';
 if(c.model===JM)return c.resolution==='2K'?'约 ¥0.660 / 4 张':'约 ¥0.528 / 4 张';
 return '请选择新线路';
}
// Explicit size for the JM endpoint. Preserve the exact ratio on an 8 px grid.
export function jmSize(ratio,resolution){
 if(!mjLines[JM].ratios.includes(ratio)||!mjLines[JM].resolutions.includes(resolution))throw Error('官方 8.2 画幅或分辨率无效');
 const [a,b]=ratio.split(':').map(Number);
 const k=8*Math.round((resolution==='2K'?2048:1024)/Math.sqrt(a*b)/8);
 return a*k+'x'+b*k;
}
