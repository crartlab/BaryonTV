export const finishes=[
 ['ice','冰蓝折光','ice.webp'],
 ['tide','青蓝竖纹','tide.webp'],
 ['mist','纯雾玻璃',''],
 ['strata','层叠曲线','strata.webp'],
 ['halo','蓝晕柔光','halo.webp'],
 ['flow','流光飘带','flow.webp']
];
export const defaultFinish=['auto','按节点类型',''];
export const finishUsage={mist:'文本',tide:'图像',halo:'视频',strata:'音频 / 音乐',flow:'拼图 / 剪辑台'};
const byKind={note:'mist',image:'tide',video:'halo',audio:'strata'};
const artwork=file=>file?'url("/'+file+'")':'none';
export function finishForNode(node,catalog){
 const route=node.config?.route;
 if(route==='stitch')return 'flow';
 const kind=node.kind==='generator'?catalog[route]?.kind:node.kind;
 return byKind[kind]??'flow';
}

export function assignFinish(card,node,catalog){
 const id=finishForNode(node,catalog);
 if(card.dataset.typeFinish===id)return;
 card.dataset.typeFinish=id;
 card.style.setProperty('--type-art',artwork(resolveFinish(id)[2]));
}

// Older installations may have a finish that is no longer offered.
export function resolveFinish(key){
 return finishes.find(([id])=>id===key)??defaultFinish;
}
export function applyFinish(key){
 const [id,,file]=resolveFinish(key);
 const root=document.documentElement;
 if(root.dataset.finish!==id){
  root.dataset.finish=id;
  root.style.setProperty('--node-art',artwork(file));
 }
 for(const button of document.querySelectorAll('[data-node-finish]'))
  button.setAttribute('aria-pressed',String(button.dataset.nodeFinish===id));
}
