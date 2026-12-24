import {browserSurface} from './browser-surface.js';

export function workspaceSurface() {
  const host = window.webkit?.messageHandlers?.workspace;
  const renderer = host || browserSurface(document.getElementById('stage'));
  if (!renderer) return null;
  document.documentElement.classList.add(host ? 'metalWorkspace' : 'browserWorkspace');
  let layoutDirty = true, emphasisDirty = true, frame = 0, inputs;
  let lastView = '', lastZoom = 0, indices = new Map(), stageRect, stageObserver;
  const types = ['note', 'image', 'video', 'audio', 'generator', 'desk'];
  function schedule() {
    if (!frame && inputs) frame = requestAnimationFrame(paint);
  }
  function paint() {
    frame = 0;
    const {stage, nodes, board, camera, geometry, selected, hover, drag} = inputs();
    if (!board) return;
    if (layoutDirty || camera.z !== lastZoom) {
      lastZoom = camera.z;
      // Do not invalidate inherited styles on every image and generator while zooming.
      for (const card of stage.querySelectorAll('.kind-desk')) {
        card.style.setProperty('--desk-inverse-zoom', String(1 / camera.z));
      }
    }
    const message = {};
    if (layoutDirty) {
      indices = new Map(nodes.map((node, i) => [node.id, i]));
      const rects = [], links = [];
      for (const [i, node] of nodes.entries()) {
        const {w, h} = geometry(node);
        rects.push(node.x, node.y, w, h, Math.max(0, types.indexOf(node.kind)));
        for (const id of [...(node.inputs || []).map(e => e.source), node.parent]) {
          if (indices.has(id)) links.push(indices.get(id), i);
        }
      }
      Object.assign(message, {board, rects, links});
      layoutDirty = false;
      emphasisDirty = true;
    }
    if (emphasisDirty) {
      message.selection = [...selected].map(id => indices.get(id)).filter(Number.isInteger);
      message.hover = indices.get(hover) ?? -1;
      emphasisDirty = false;
    }
    const rect = stageRect ?? stage.getBoundingClientRect();
    const moving = drag?.mode === 'nodes' && !drag.copy && drag.moved;
    const view = [rect.x, rect.y, rect.width, rect.height, camera.x, camera.y, camera.z,
      moving ? Math.round(drag.dx / drag.camera.z) : 0, moving ? Math.round(drag.dy / drag.camera.z) : 0];
    const preview = !host && stage.classList.contains('cameraMoving');
    const key = view.join(',') + '/' + preview;
    if (key !== lastView) {
      message.view = view; lastView = key;
      if (!host) message.preview = preview;
    }
    if (Object.keys(message).length) renderer.postMessage(message);
  }
  return {
    compact: false,
    beginPan(pointerX, pointerY, cam) { if (this.compact) host?.postMessage({pan:[pointerX,pointerY,cam.x,cam.y]}); },
    endPan() { if (this.compact) host?.postMessage({endPan:true}); },
    bind(read) {
      inputs = read;
      const {stage} = read();
      const measure = () => { stageRect = stage.getBoundingClientRect(); schedule(); };
      stageObserver = new ResizeObserver(measure);
      stageObserver.observe(stage);
      measure();
    },
    layout() { layoutDirty = true; schedule(); },
    emphasis() { emphasisDirty = true; schedule(); },
    paint() { if (frame) cancelAnimationFrame(frame); if (inputs) paint(); }
  };
}

// Metal and Canvas 2D do not expose individual wires to DOM pointer events.
// Cache their world paths, then test only nearby curves with a screen-space tolerance.
export function wirePicker({stage,layer,icon,read,curve,disconnect}){
  const button=document.createElement('button');
  button.type='button';button.className='wireCut';button.hidden=true;
  button.setAttribute('aria-label','删除连线');button.innerHTML=icon('scissors');
  stage.append(button);
  const highlight=document.createElementNS(layer.namespaceURI,'path');
  highlight.classList.add('cutPreview');
  const ctx=document.createElement('canvas').getContext('2d');
  ctx.lineCap='round';
  let cache=null,active=null,frame=0,point;
  function build({nodes,geometry,item}){
    const paths=[];
    for(const target of nodes){
      const refs=target.inputs?.slice()||[];
      if(target.parent)refs.push({source:target.parent,parent:true});
      if(!refs.length)continue;
      const b=geometry(target),bx=target.x,by=target.y+(b.h+25)/2;
      for(const ref of refs){
        const source=item(ref.source);
        if(!source)continue;
        const a=geometry(source),ax=source.x+a.w,ay=source.y+(a.h+25)/2;
        const bend=Math.max(44,Math.abs(bx-ax)*.46);
        const d=curve(ax,ay,bx,by);
        paths.push({source,target,role:ref.role,parent:!!ref.parent,d,path:new Path2D(d),
          left:Math.min(ax,bx-bend),right:Math.max(ax+bend,bx),
          top:Math.min(ay,by),bottom:Math.max(ay,by)});
      }
    }
    return paths;
  }
  function hide(){
    if(frame)cancelAnimationFrame(frame);
    frame=0;active=null;button.hidden=true;highlight.remove();
  }
  function invalidate(){
    cache=null;
    // A thumbnail can resize or a remote update can arrive while the pointer
    // is resting over a wire. Re-test it instead of losing the hover.
    if(active&&!frame)frame=requestAnimationFrame(show);
  }
  function show(){
    frame=0;
    const state=read();
    if(!state.enabled)return hide();
    const {camera}=state,rect=stage.getBoundingClientRect();
    const px=point.x-rect.left,py=point.y-rect.top;
    const x=(px-camera.x)/camera.z,y=(py-camera.y)/camera.z,r=7/camera.z;
    cache??=build(state);
    const nearby=cache.filter(p=>x>=p.left-r&&x<=p.right+r&&y>=p.top-r&&y<=p.bottom+r);
    // At crossings, prefer the stroke directly under the pointer.
    let hit;
    for(const radius of [1.5,3.5,7]){
      ctx.lineWidth=2*radius/camera.z;
      hit=nearby.find(p=>ctx.isPointInStroke(p.path,x,y));
      if(hit)break;
    }
    if(!hit)return hide();
    active=hit;
    highlight.setAttribute('d',hit.d);layer.append(highlight);
    const verb=hit.target.kind==='desk'?'从剪辑台移除此素材的所有片段':'删除连线';
    button.title=verb+' · '+hit.source.title+' → '+hit.target.title;
    button.style.left=Math.round(Math.max(15,Math.min(rect.width-15,px)))+'px';
    button.style.top=Math.round(Math.max(15,Math.min(rect.height-15,py)))+'px';
    button.hidden=false;
  }
  stage.addEventListener('pointermove',e=>{
    if(e.pointerType==='touch'||e.buttons)return;
    if(e.metaKey||e.ctrlKey||e.shiftKey)return hide();
    if(button.contains(e.target))return;
    if(e.target!==stage&&e.target!==layer.parentNode&&e.target.id!=='canvasGrid')return hide();
    point={x:e.clientX,y:e.clientY};
    if(!frame)frame=requestAnimationFrame(show);
  });
  stage.addEventListener('pointerdown',e=>{if(!button.contains(e.target))hide();},true);
  stage.addEventListener('pointerleave',hide);
  stage.addEventListener('wheel',hide,{passive:true});
  window.addEventListener('resize',hide);
  window.addEventListener('keydown',e=>{
    if(e.metaKey||e.ctrlKey||e.shiftKey||['Space','Escape','KeyH'].includes(e.code))hide();
  });
  window.addEventListener('blur',hide);
  button.onpointerdown=e=>{e.preventDefault();e.stopPropagation();};
  button.onclick=e=>{
    e.stopPropagation();
    const edge=active;hide();
    if(edge&&read().enabled)disconnect(edge);
  };
  return {hide,invalidate};
}
