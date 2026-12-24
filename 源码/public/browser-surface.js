// The browser uses the same geometry, selection and camera updates as the Metal surface.
export function browserSurface(stage) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  canvas.className = 'documentSurface';
  canvas.setAttribute('aria-hidden', 'true');
  stage.insertBefore(canvas, stage.querySelector('#world'));
  const grid = stage.querySelector('#canvasGrid');
  const fills = ['#31332b', '#1d3034', '#1e2b3f', '#2e2539', '#242941', '#302829'];
  // Unit-space gradients are shared by every far-zoom card, including during a pan.
  const rims = [
    ['#37465957', '#849cb057', '#27334957', '#60799857'],
    ['#47618085', '#b0cde185', '#40546e85', '#7ea0c585'],
    ['#5c85adbd', '#d5eeffbd', '#5279acbd', '#8cbff7bd'],
  ].map(([start, glint, shade, blue]) => {
    const rim = ctx.createLinearGradient(0, 0, .84, .45);
    for (const [offset, color] of [[0,start],[.13,glint],[.39,shade],[.53,shade],[.82,blue],[1,shade]]) rim.addColorStop(offset,color);
    return rim;
  });
  let rects = [], links = [], selected = new Set(), hover = -1, view, preview = false;
  return {postMessage(message) {
    if (message.rects) { rects = message.rects; links = message.links; }
    if (message.selection) { selected = new Set(message.selection); hover = message.hover; }
    if (message.view) { view = message.view; preview = message.preview; }
    if (!view) return;
    const [, , width, height, x, y, z, dx, dy] = view;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    if (message.view) {
      const step = 22 * 2 ** (Math.log2(z) - Math.floor(Math.log2(z)));
      grid.style.backgroundSize = step + 'px ' + step + 'px';
      grid.style.backgroundPosition = (x % step - step / 2) + 'px ' + (y % step - step / 2) + 'px';
    }
    const px = i => (rects[i*5] + (selected.has(i) ? dx : 0)) * z + x;
    const py = i => (rects[i*5+1] + (selected.has(i) ? dy : 0)) * z + y;
    const paths = [new Path2D(), new Path2D()];
    for (let k = 0; k < links.length; k += 2) {
      const a = links[k], b = links[k+1];
      const ax = px(a) + rects[a*5+2]*z, bx = px(b);
      const ay = py(a) + (rects[a*5+3]+25)*z/2, by = py(b) + (rects[b*5+3]+25)*z/2;
      const bend = Math.max(44*z, Math.abs(bx-ax)*.46);
      if (Math.min(ax,bx-bend)>width+2 || Math.max(bx,ax+bend)<-2 || Math.min(ay,by)>height+2 || Math.max(ay,by)<-2) continue;
      const path = paths[Number(selected.has(a) || selected.has(b) || a===hover || b===hover)];
      path.moveTo(ax,ay); path.bezierCurveTo(ax+bend,ay,bx-bend,by,bx,by);
    }
    // Long, dense dotted curves are expensive to tessellate during camera motion.
    // Use a lighter continuous line until the final stationary view arrives.
    const simple = preview && links.length >= 96;
    ctx.lineCap = 'round'; ctx.setLineDash(simple ? [] : [1.9,4.1]); ctx.lineDashOffset = .95;
    ctx.strokeStyle = simple ? 'rgba(92,107,133,.45)' : 'rgba(92,107,133,.83)'; ctx.lineWidth = .96; ctx.stroke(paths[0]);
    ctx.strokeStyle = 'rgba(133,181,255,.98)'; ctx.lineWidth = 1.36; ctx.stroke(paths[1]);
    if (z>=.1) return;
    const edge = Math.min(.75, 1 / dpr);
    for (let i=0; i<rects.length/5; i++) {
      const left=px(i), top=py(i), w=rects[i*5+2]*z, h=rects[i*5+3]*z;
      if (w<=0 || h<=0 || left>width || top>height || left+w<0 || top+h<0) continue;
      ctx.setTransform(w*dpr,0,0,h*dpr,left*dpr,top*dpr);
      ctx.fillStyle=rims[selected.has(i)?2:i===hover?1:0]; ctx.fillRect(0,0,1,1);
      if (w>2*edge && h>2*edge) {
        const insetX=edge/w, insetY=edge/h;
        ctx.fillStyle=fills[rects[i*5+4]]; ctx.fillRect(insetX,insetY,1-2*insetX,1-2*insetY);
      }
    }
    ctx.setTransform(dpr,0,0,dpr,0,0);
  }};
}
