import {icon} from './icons.js';

const limit=(v,min,max)=>Math.max(min,Math.min(v,max));
const maxZoom=8;

// Keep the detail form mounted underneath, including any edits and its scroll position.
export function openImageViewer(source,format,size){
  const viewer=document.createElement('dialog');
  viewer.className='imageViewer';
  viewer.setAttribute('aria-label','原图查看器');
  viewer.innerHTML=`
    <div class="viewerBar">
      <div class="viewerFile">${icon('image')}<div><strong></strong><span></span></div></div>
      <div class="viewerTools" role="group" aria-label="原图缩放" hidden>
        <button data-view="out" aria-label="缩小" title="缩小（−）">${icon('minus')}</button>
        <output aria-label="缩放比例"></output>
        <button data-view="in" aria-label="放大" title="放大（+）">${icon('plus')}</button>
        <i></i>
        <button data-view="actual" aria-label="原始大小 100%" title="原始大小 100%（1）">1:1</button>
        <button data-view="fit" title="适应窗口（0）">${icon('fit')}适应窗口</button>
      </div>
      <div class="viewerExit">
        <span>拖动平移 · 滚轮缩放 · 双击切换</span>
        <button class="iconBtn" autofocus aria-label="关闭原图查看器" title="返回素材详情（Esc）">${icon('close')}</button>
      </div>
    </div>
    <div class="viewerStage">
      <div role="status">正在载入原图…</div>
      <img draggable="false" hidden>
    </div>`;
  const find=s=>viewer.querySelector(s);
  const stage=find('.viewerStage'),tools=find('.viewerTools'),image=find('img'),status=find('[role=status]');
  const actual=find('[data-view=actual]'),fit=find('[data-view=fit]');
  const enlarge=find('[data-view=in]'),reduce=find('[data-view=out]'),percent=find('output');
  find('strong').textContent=find('strong').title=image.alt=source.alt;
  find('.iconBtn').onclick=()=>viewer.close();
  let width=0,height=0,zoom=1,x=0,y=0,fitted=false;
  const fitScale=()=>Math.min(maxZoom,width/image.naturalWidth,height/image.naturalHeight);
  const minZoom=()=>Math.min(.05,fitScale());

  // Coordinates are CSS pixels relative to the stage, independent of the canvas camera.
  function positionImage(){
    const dx=width-image.naturalWidth*zoom,dy=height-image.naturalHeight*zoom;
    x=dx>=0?dx/2:limit(x,dx,0);
    y=dy>=0?dy/2:limit(y,dy,0);
    image.style.transform='translate('+Math.round(x)+'px,'+Math.round(y)+'px) scale('+zoom+')';
  }
  function draw(){
    positionImage();
    stage.classList.toggle('pannable',image.naturalWidth*zoom>width+.01||image.naturalHeight*zoom>height+.01);
    percent.value=Number((zoom*100).toFixed(1))+'%';
    actual.setAttribute('aria-pressed',String(!fitted&&zoom===1));
    fit.setAttribute('aria-pressed',String(fitted));
    reduce.disabled=zoom<=minZoom();
    enlarge.disabled=zoom>=maxZoom;
  }
  function reset(toFit){
    fitted=toFit;
    zoom=fitted?fitScale():1;
    x=(width-image.naturalWidth*zoom)/2;
    y=(height-image.naturalHeight*zoom)/2;
    draw();
  }
  function resize(){
    if(!viewer.open||image.hidden)return;
    const w=stage.clientWidth,h=stage.clientHeight;
    if(!w||!h)return;
    const first=!width;
    x+=(w-width)/2;y+=(h-height)/2;
    width=w;height=h;
    if(first||fitted)reset(fitted);else draw();
  }
  function scaleAt(value,event){
    const bounds=stage.getBoundingClientRect();
    const px=Number.isFinite(event?.clientX)?event.clientX-bounds.left:width/2;
    const py=Number.isFinite(event?.clientY)?event.clientY-bounds.top:height/2;
    const next=limit(value,minZoom(),maxZoom);
    x=px-(px-x)*next/zoom;
    y=py-(py-y)*next/zoom;
    zoom=next;fitted=false;
    draw();
  }
  actual.onclick=()=>reset(false);
  fit.onclick=()=>reset(true);
  enlarge.onclick=()=>scaleAt(zoom*1.25);
  reduce.onclick=()=>scaleAt(zoom/1.25);
  stage.ondblclick=e=>{
    if(image.hidden)return;
    if(zoom===1&&!fitted)reset(true);else scaleAt(1,e);
  };
  stage.addEventListener('wheel',e=>{
    e.preventDefault();
    if(image.hidden||!e.deltaY)return;
    const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?height:1);
    scaleAt(zoom*Math.exp(-limit(delta,-180,180)*(e.ctrlKey?.009:.0023)),e);
  },{passive:false});
  // WebKit sends trackpad pinch as a gesture instead of a Ctrl-wheel event.
  let startZoom;
  stage.addEventListener('gesturestart',e=>{e.preventDefault();startZoom=zoom;});
  stage.addEventListener('gesturechange',e=>{
    e.preventDefault();
    if(startZoom&&!image.hidden)scaleAt(startZoom*e.scale,e);
  });
  stage.addEventListener('gestureend',()=>{startZoom=null;});
  let drag;
  stage.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary||!stage.classList.contains('pannable'))return;
    stage.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};
    stage.classList.add('dragging');
  };
  stage.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    x+=e.clientX-drag.x;y+=e.clientY-drag.y;
    drag.x=e.clientX;drag.y=e.clientY;
    positionImage();
  };
  stage.onlostpointercapture=()=>{drag=null;stage.classList.remove('dragging');};
  viewer.onkeydown=e=>{
    if(image.hidden||e.altKey||e.metaKey||e.ctrlKey)return;
    const step=e.shiftKey?160:40;
    switch(e.key){
      case '0':reset(true);break;
      case '1':reset(false);break;
      case '+':case '=':enlarge.click();break;
      case '-':reduce.click();break;
      case 'ArrowLeft':x+=step;positionImage();break;
      case 'ArrowRight':x-=step;positionImage();break;
      case 'ArrowUp':y+=step;positionImage();break;
      case 'ArrowDown':y-=step;positionImage();break;
      default:return;
    }
    e.preventDefault();e.stopPropagation();
  };
  const observer=new ResizeObserver(resize);
  viewer.onclose=()=>{
    observer.disconnect();
    image.onload=image.onerror=null;
    image.removeAttribute('src');
    viewer.remove();
  };
  document.body.append(viewer);
  viewer.showModal();
  image.onload=()=>{
    if(!viewer.open)return;
    find('.viewerFile span').textContent=[image.naturalWidth+' × '+image.naturalHeight+' px',format,size].filter(Boolean).join(' · ');
    status.hidden=true;
    tools.hidden=image.hidden=false;
    resize();
    observer.observe(stage);
  };
  image.onerror=()=>{status.textContent='无法载入原图，请返回素材详情检查原文件。';};
  image.src=source.src;
}
