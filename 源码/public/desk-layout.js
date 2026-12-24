const limits={timeline:[24,72,50],bin:[13,30,18],inspector:[18,38,25],track:[32,144,54]};
function bounded(key,value){
  const [min,max,fallback]=limits[key];
  return Number.isFinite(value)?Math.max(min,Math.min(max,Math.round(value))):fallback;
}

export function divider(key,label,vertical=false){
  return '<div class="deskDivider '+key+'" data-divider="'+key+'" role="separator" tabindex="0" aria-label="'+label+'" title="'+label+' · 拖动调整，双击复位" aria-orientation="'+(vertical?'vertical':'horizontal')+'"><i></i></div>';
}

// Keep the mounted editor and its media elements when moving into the top layer.
export function deskFullscreen(root,onChange,onError){
  const button=root.querySelector('[data-action=fullscreen]');
  let expanded=false,opening=false,disposed=false;
  function paint(value){
    if(disposed||value===expanded)return;
    expanded=value;
    root.classList.toggle('deskExpanded',value);
    const label=value?'退出全屏':'全屏';
    button.querySelector('span').textContent=label;
    button.title=value?'退出全屏（Esc）':'全屏剪辑';
    button.setAttribute('aria-label',label);
    button.setAttribute('aria-pressed',String(value));
    (value?root:button).focus({preventScroll:true});
    onChange();
  }
  const nativeChange=()=>{if(!root.hasAttribute('popover'))paint(document.fullscreenElement===root);};
  document.addEventListener('fullscreenchange',nativeChange);
  function close(){
    if(document.fullscreenElement===root){document.exitFullscreen().catch(()=>{});return;}
    if(root.hasAttribute('popover')){
      root.hidePopover();root.removeAttribute('popover');
    }
    paint(false);
  }
  async function toggle(){
    if(expanded){close();return;}
    if(opening)return;
    opening=true;
    try{
      if(document.fullscreenEnabled&&root.requestFullscreen){
        try{await root.requestFullscreen();nativeChange();return;}catch{}
      }
      if(!disposed){
        root.setAttribute('popover','manual');root.showPopover();paint(true);
      }
    }catch{root.removeAttribute('popover');onError('当前浏览器无法进入全屏');}
    finally{opening=false;}
  }
  function keydown(e){
    if(!expanded)return;
    if(e.key==='Escape'){
      e.preventDefault();e.stopPropagation();close();return;
    }
    if(e.key!=='Tab')return;
    const controls=[...root.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(el=>el.getClientRects().length);
    const next=e.shiftKey?controls.at(-1):controls[0];
    if(next&&(document.activeElement===root||document.activeElement===(e.shiftKey?controls[0]:controls.at(-1)))){
      e.preventDefault();next.focus();
    }
  }
  root.addEventListener('keydown',keydown,true);
  return {toggle,get active(){return expanded;},dispose(){
    disposed=true;document.removeEventListener('fullscreenchange',nativeChange);
    root.removeEventListener('keydown',keydown,true);
    if(expanded)close();
  }};
}

// Panel sizes belong to the local view. They shouldn't create a new film revision.
export function deskLayout(root,id,selectedLane,onResize){
  const key='ztv-desk-layout:'+id;
  let prefs={};
  try{prefs=JSON.parse(localStorage.getItem(key))||{};}catch{}
  const tracks=new Map(Object.entries(prefs.tracks||{}));
  const slider=root.querySelector('.deskTrackHeight');
  function save(){try{localStorage.setItem(key,JSON.stringify({...prefs,tracks:Object.fromEntries(tracks)}));}catch{}}
  function trackHeight(id){return bounded('track',tracks.get(id));}
  function select(){
    slider.value=trackHeight(selectedLane());
    slider.setAttribute('aria-valuetext',slider.value+' 像素');
    slider.title='当前轨道高度 · '+slider.value+' px';
  }
  slider.oninput=()=>{
    const id=selectedLane(),value=bounded('track',slider.valueAsNumber);
    tracks.set(id,value);
    root.querySelector('[data-lane="'+id+'"]')?.style.setProperty('--row-height',value+'px');
    select();onResize();
  };
  slider.addEventListener('change',save);
  for(const handle of root.querySelectorAll('[data-divider]')){
    const type=handle.dataset.divider,horizontal=type==='timeline';
    const [min,max,initial]=limits[type];
    function paint(value){
      const v=bounded(type,value);prefs[type]=v;handle.setAttribute('aria-valuenow',v);
      if(horizontal){
        root.style.setProperty('--upper',(100-v)+'fr');root.style.setProperty('--lower',v+'fr');
      }else root.style.setProperty('--'+type+'-width',v+'%');
    }
    handle.setAttribute('aria-valuemin',min);handle.setAttribute('aria-valuemax',max);paint(prefs[type]);
    let drag=null;
    handle.onpointerdown=e=>{
      if(e.button!==0||drag)return;
      e.preventDefault();e.stopPropagation();handle.focus({preventScroll:true});handle.setPointerCapture(e.pointerId);
      const main=root.querySelector('.deskMain').getBoundingClientRect();
      const axisSize=horizontal?main.height+root.querySelector('.deskScroll').getBoundingClientRect().height:main.width;
      drag={id:e.pointerId,origin:horizontal?e.clientY:e.clientX,size:axisSize,value:prefs[type]};
    };
    handle.onpointermove=e=>{
      if(drag?.id!==e.pointerId)return;
      const delta=(horizontal?e.clientY:e.clientX)-drag.origin;
      paint(drag.value+delta/Math.max(1,drag.size)*100*(type==='bin'?1:-1));
    };
    handle.onpointerup=e=>{if(drag?.id!==e.pointerId)return;drag=null;save();};
    handle.onlostpointercapture=()=>{if(drag){paint(drag.value);drag=null;}};
    handle.ondblclick=e=>{e.stopPropagation();paint(initial);save();};
    handle.onkeydown=e=>{
      const less=horizontal?'ArrowUp':'ArrowLeft',more=horizontal?'ArrowDown':'ArrowRight';
      if(![less,more,'Home'].includes(e.key))return;
      e.preventDefault();e.stopPropagation();
      paint(e.key==='Home'?initial:prefs[type]+(e.key===more?1:-1)*(type==='bin'?1:-1)*(e.shiftKey?8:2));save();
    };
  }
  select();return {trackHeight,select};
}
