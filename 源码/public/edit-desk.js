import {deskFullscreen,deskLayout,divider} from './desk-layout.js';
import {timelinePreview} from './timeline-preview.js';
import {audioPair,detachAudio,rejoinAudio,snapEdit,clock,deskSize,isLinked,placeClips,lanes,names,snap,span,timeline,maxGain} from './desk-timeline.js';
import {icon} from './icons.js';

const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
const clone=structuredClone;
const action=(key,text,label=text)=>'<button type="button" data-action="'+key+'" title="'+label+'" aria-label="'+label+'">'+text+'</button>';
export function mountDesk(card,desk,{state,request,mutate,focusNode,choose,find,safe,zoom:canvasZoom}){
  const root=card.querySelector('.deskPanel'),route='/api/desks/'+desk.id;
  let cut=placeClips(clone(desk.cut)),title=desk.title,plan=timeline(cut),selectedLane='picture',selectedIndex=-1;
  let scale=1,visible=false,dead=false,drag=null,saving=null,timer=0,dirty=false,conflict=false,exporting=false,sendingDraft=false;
  let importDialog=null;
  let generation=0,savedRevision=cut.revision,originalSelected=false;
  const originalAudio=new Map();
  let audioCheck='';
  const ownerLane=id=>id.replace(/^original-/, '');
  const viewLane=()=>originalSelected?'original-'+selectedLane:selectedLane;
  const audible=c=>c.hasOriginalAudio??originalAudio.get(c.source);
  const attached=c=>!c.detached&&find(c.source)?.kind==='video'&&audible(c)===true;
  function checkOriginalAudio(){
    if(!visible||!state.trim)return;
    const missing=plan.picture.filter(c=>find(c.source)?.kind==='video'&&audible(c)==null);
    if(!missing.length)return;
    const key=JSON.stringify([...new Set(missing.map(c=>c.source))].sort());
    if(audioCheck===key)return;
    audioCheck=key;
    request(route+'/original-audio').then(result=>{
      if(dead)return;
      for(const [id,hasAudio] of Object.entries(result))originalAudio.set(id,hasAudio);
      if(!drag&&visible){drawRows();drawInspector();trackControls();}
    }).catch(()=>{if(audioCheck===key)audioCheck='';});
  }
  const undo=[],redo=[];
  root.innerHTML=`<div class="deskTop"><span class="deskGrip" title="拖动剪辑台">${icon('scissors')}</span><input class="deskTitle" aria-label="剪辑台名称" maxlength="160"><span class="deskStatus" role="status"></span>${action('bin','素材','显示已连接素材')}${action('properties','参数','显示剪辑参数')}${action('help','?','快捷键')}${action('jianying','导入剪映','为本剪辑台命名并导入独立时间线')}${action('export','导出 MP4')}<button type="button" data-action="fullscreen" aria-label="全屏" aria-pressed="false" title="全屏剪辑">${icon('fit')}<span>全屏</span></button></div>
  <div class="deskMain"><section class="deskBin" aria-label="已连接素材"></section>${divider('bin','素材栏宽度',true)}<div class="deskMonitor"><div class="deskScreen"><span class="deskEmpty">连接素材开始剪辑</span></div></div>${divider('inspector','参数栏宽度',true)}<aside class="deskInspector" aria-label="剪辑参数"><section class="deskMaster" aria-label="全片混音">${volumeControls('master','总音量',cut.masterGain??1)}
    <div class="deskPeak"><span>输出峰值</span><output>−∞ dBFS</output></div><div class="deskMeter" aria-hidden="true"><i></i></div></section><div class="deskSelection"></div></aside></div>
  ${divider('timeline','时间线高度')}
  <div class="deskBar">${action('play',icon('play'),'播放 / 暂停（空格）')}<output class="deskClock"></output><span class="previewMode" role="status"></span><i></i>${action('undo','↶','撤销（⌘/Ctrl Z）')}${action('redo','↷','重做（⌘/Ctrl Shift Z）')}${action('split',icon('scissors'),'在播放头分割（⌘/Ctrl B）')}<button type="button" data-action="pair" disabled>${icon('unlink')}<span>解除关联</span></button><button type="button" data-action="magnet" aria-pressed="true" aria-label="自动吸附" title="自动吸附已开启 · 按住 Option 暂停">${icon('magnet')}</button><span class="deskSpacer"></span>${action('minus','−','缩小时间线')}<input class="deskZoom" aria-label="时间线缩放" type="range" min="0" max="8" step=".1" value="0">${action('plus','+','放大时间线')}${action('fit','适应','时间线适应全片')}</div>
  <div class="deskScroll"><div class="deskSheet"><div class="deskTickRow"><span>时间线</span><div class="deskRuler" aria-label="定位播放头"></div></div><div class="deskRows"></div><div class="deskHeadLine"></div><div class="deskSnapLine" hidden></div></div></div>
  <div class="deskFoot"><select class="deskNewKind" aria-label="新轨道类型"><option value="picture">画面</option><option value="voice">音效</option><option value="music">音乐</option></select>${action('addLane','＋ 轨道','添加轨道')}<button type="button" class="deskLink" data-action="link" role="switch" aria-label="当前轨道片段联动" aria-checked="false"><i></i><span>自由拖动</span></button><label class="deskHeightLabel">轨高<input class="deskTrackHeight" type="range" min="32" max="144" step="2" aria-label="当前轨道高度"></label><span class="deskSpacer"></span><select class="deskRatio" aria-label="成片画幅"><option>16:9</option><option>9:16</option><option>1:1</option></select><button class="deskResize" type="button" title="拖动调整剪辑台大小" aria-label="拖动调整剪辑台大小">◢</button></div>
  <div class="deskKeys" hidden><strong>剪辑快捷键</strong><p>空格　播放 / 暂停<br>← / →　逐帧移动<br>Shift + ← / →　移动十帧<br>⌘ / Ctrl + B　分割片段<br>Delete / 退格　移除片段<br>⌘ / Ctrl + Z　撤销<br>⌘ / Ctrl + Shift + Z　重做<br>− / ＋　缩放时间线<br>双指捏合　缩放指向的时间线<br>Esc　退出全屏<br>拖动预览下方横线　调整时间线高度<br>轨高　调整当前轨道的画格或波形<br>片段联动　让当前轨道按顺序紧贴排列<br>解除关联　单独移动或裁剪原声<br>选中原声轨标题　整轨分离<br>磁铁　自动对齐相邻片段首尾<br>Option / Alt + 拖动　暂时关闭吸附</p></div>`;
  const $=s=>root.querySelector(s),status=$('.deskStatus'),scroll=$('.deskScroll'),sheet=$('.deskSheet');
  const layout=deskLayout(root,desk.id,viewLane,()=>scheduleTicks());
  const titleInput=$('.deskTitle');
  const message=(s,error=false)=>{status.textContent=s;status.title=s;status.classList.toggle('error',error);};
  function chooseTimeline(draft){
    const dialog=document.createElement('dialog');
    importDialog=dialog;
    dialog.setAttribute('aria-label','导入剪映');
    const existing=draft.alreadyImported;
    dialog.innerHTML=`<form method="dialog" class="fields"><div class="modalHead"><h2>${existing?'剪辑台已导入':'导入剪映'}</h2></div><p class="muted"></p>
      <label>时间线名称<input name="timeline" maxlength="80" required></label><div class="buttons">
      ${existing?'':'<button type="button" class="action" data-cancel>取消</button>'}<button type="submit" class="action primary" value="confirm">${existing?'完成':'新建时间线并导入'}</button></div></form>`;
    dialog.querySelector('p').textContent='剪映草稿 · '+draft.name;
    const input=dialog.querySelector('input');
    input.value=draft.timelineName;input.readOnly=existing;
    dialog.querySelector('[data-cancel]')?.addEventListener('click',()=>dialog.close());
    dialog.querySelector('form').onsubmit=e=>{
      if(!input.value.trim()){e.preventDefault();input.focus();}
    };
    document.body.append(dialog);
    return new Promise(resolve=>{
      dialog.onclose=()=>{
        const name=dialog.returnValue==='confirm'&&!existing?input.value.trim():null;
        dialog.remove();importDialog=null;resolve(name);
      };
      dialog.showModal();
      if(!existing){input.focus();input.select();}
    });
  }
  const fullscreen=deskFullscreen(root,()=>{detail();scheduleTicks();},s=>message(s,true));
  const zoom=()=>fullscreen.active?1:canvasZoom();
  const currentRow=()=>lanes(cut).find(l=>l.id===selectedLane);
  const clip=()=>currentRow()?.clips[selectedIndex];
  const rowPlan=()=>plan.rows.find(r=>r.id===selectedLane);
  const position=()=>rowPlan()?.items[selectedIndex]?.time??0;
  const extent=()=>Math.max(2,plan.extent+Math.min(5,Math.max(1,plan.extent*.15)));
  const rawSecs=x=>{
    const r=$('.deskRuler').getBoundingClientRect();
    return (x-r.left)/r.width*extent();
  };
  const secs=x=>snap(rawSecs(x));
  const widthOfRuler=()=>Math.max(1,$('.deskRuler').offsetWidth);
  const headLine=$('.deskHeadLine');
  const meter=$('.deskMeter'),peakText=$('.deskPeak output');
  let meterTime=-Infinity;
  function showPeak(playing){
    const now=performance.now();
    if(playing&&now-meterTime<90)return;
    meterTime=playing?now:-Infinity;
    const peak=playing?player.peak():0;
    const db=peak>0?20*Math.log10(peak):-Infinity;
    const text=(db<=-72?'−∞':db.toFixed(1))+' dBFS';
    if(peakText.textContent!==text)peakText.textContent=text;
    meter.firstElementChild.style.transform='scaleX('+clamp((db+60)/60,0,1)+')';
    meter.classList.toggle('over',db>=0);
  }
  const player=timelinePreview($('.deskScreen'),find,(time,length,playing)=>{
    showPeak(playing);
    const readout=$('.deskClock'),value=clock(time)+' / '+clock(length);
    if(readout.textContent!==value)readout.textContent=value;
    headLine.style.setProperty('--cursor',String(time/extent()));
    const b=$('[data-action=play]');
    if(b.dataset.playing!==String(playing)){b.dataset.playing=String(playing);b.innerHTML=playing?'Ⅱ':icon('play');}
    if(playing){
      const x=widthOfRuler()*time/extent();
      if(x-scroll.scrollLeft>scroll.clientWidth-82||x<scroll.scrollLeft)scroll.scrollLeft=Math.max(0,x-20);
    }
  },s=>message(s,true),(revision,cachedOnly)=>state.trim?request(route+'/preview','POST',{revision,cachedOnly}):null,mode=>{$('.previewMode').textContent=mode;});
  let prepareTimer=0;
  function preparePreview(){
    clearTimeout(prepareTimer);
    if(visible&&state.trim)prepareTimer=setTimeout(()=>player.prepare(),650);
  }
  root.addEventListener('pointerenter',preparePreview);
  root.addEventListener('focusin',preparePreview);
  root.addEventListener('pointerleave',()=>clearTimeout(prepareTimer));
  function snapshot(){return {cut:clone(cut),title,selectedLane,selectedIndex,originalSelected};}
  function remember(before){undo.push(before);if(undo.length>60)undo.shift();redo.length=0;}
  function restore(s){cut=s.cut;title=s.title;selectedLane=s.selectedLane;selectedIndex=s.selectedIndex;originalSelected=Boolean(s.originalSelected);titleInput.value=title;}
  function changed(before){
    if(before)remember(before);
    placeClips(cut);
    dirty=true;generation++;message('待保存');clearTimeout(timer);
    timer=setTimeout(()=>flush().catch(()=>{}),350);draw();
  }
  async function flush(){
    clearTimeout(timer);
    if(saving){await saving;if(dirty)return flush();return;}
    if(!dirty)return;
    if(conflict)throw Error('请先处理剪辑台版本冲突');
    // A snapshot from an older desk may omit these lists. Saving an undo must
    // explicitly clear the last track or link on the server as well.
    const stamp=generation,data={...clone(cut),masterGain:cut.masterGain??1,lanes:cut.lanes??[],linkedTracks:cut.linkedTracks??[],title,revision:savedRevision};
    saving=(async()=>{
      const n=await request(route,'PUT',data);
      savedRevision=n.cut.revision;cut.revision=savedRevision;
      if(generation===stamp){dirty=false;message('已保存');if(visible){player.saved(savedRevision);preparePreview();}}
    })().catch(e=>{
      conflict=/其他窗口更新|节点不存在/.test(e.message);
      message(e.message,true);drawInspector();throw e;
    }).finally(()=>{saving=null;});
    await saving;
    if(dirty)return flush();
  }
  function sync(n){
    if(!drag?.resize){
      const stage=card.closest('#stage');
      card.style.width=(n.width??clamp(stage.clientWidth-40,deskSize.minWidth,deskSize.width))+'px';
      card.style.setProperty('--desk-height',(n.height??clamp(stage.clientHeight-100,deskSize.minHeight,deskSize.height))+'px');
    }
    card.querySelector('.cardTag strong').textContent=n.title;
    if(n.cut.revision<=savedRevision||saving||drag)return;
    if(dirty){conflict=true;message('其他窗口已更新，请处理版本冲突',true);drawInspector();return;}
    cut=placeClips(clone(n.cut));title=n.title;savedRevision=cut.revision;titleInput.value=title;undo.length=redo.length=0;
    if(!currentRow()){selectedLane='picture';originalSelected=false;}selectedIndex=-1;draw();
  }
  function ordered(){
    return ['picture','voice','music'].flatMap(k=>{
      const list=plan.rows.filter(l=>l.kind===k&&!l.originalFor);
      if(k!=='picture')return list;
      return list.reverse().flatMap(row=>{
        const items=row.items.filter(attached);
        const group=items.length?[row,{...row,id:'original-'+row.id,kind:'original',items}]:[row];
        return group.concat(plan.rows.filter(l=>l.originalFor===row.id));
      });
    });
  }
  function label(row){
    if(row.kind==='original')return '原声 '+(1+plan.rows.filter(r=>r.kind==='picture').findIndex(r=>r.id===ownerLane(row.id)));
    if(row.originalFor)return '独立 '+(1+plan.rows.filter(r=>r.originalFor).findIndex(r=>r.id===row.id));
    return names[row.kind]+' '+(1+plan.rows.filter(r=>r.kind===row.kind&&!r.originalFor).findIndex(r=>r.id===row.id));}
  function ticks(){
    const ruler=$('.deskRuler'),w=widthOfRuler();
    headLine.style.setProperty('--ruler-width',w+'px');
    const min=extent()*60/w,step=[.04,.08,.2,.4,1,2,5,10,30,60,120,300,600,1800,3600,7200].find(v=>v>=min)||Math.ceil(min/3600)*3600;
    const start=Math.max(0,Math.floor(scroll.scrollLeft/w*extent()/step)-1);
    const end=Math.min(Math.ceil(extent()/step),Math.ceil((scroll.scrollLeft+scroll.clientWidth)/w*extent()/step)+1);
    let html='';for(let i=start;i<=end;i++){const t=i*step;if(t<extent())html+='<span style="left:'+t/extent()*100+'%">'+(step<1?clock(t):Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0'))+'</span>';}
    ruler.innerHTML=html;
    drawFilmstrips();
  }
  function drawFilmstrips(){
    if(!visible)return;
    const width=widthOfRuler();
    const from=scroll.scrollLeft,to=from+scroll.clientWidth-72;
    const vertical=scroll.getBoundingClientRect();
    for(const strip of root.querySelectorAll('.deskFilm')){
      const rect=strip.getBoundingClientRect();
      if(rect.bottom<=vertical.top||rect.top>=vertical.bottom)continue;
      const unit=Math.max(25,Math.round(strip.clientHeight*16/9));
      const left=Number(strip.dataset.time)/extent()*width;
      const length=Number(strip.dataset.span)/extent()*width;
      const first=Math.max(0,Math.floor((from-left)/unit));
      const last=Math.min(Math.ceil(length/unit),Math.ceil((to-left)/unit));
      const stamp=[first,last,length,unit].join('/');
      if(strip.dataset.stamp===stamp)continue;
      strip.dataset.stamp=stamp;
      let html='';
      for(let i=first;i<last;i++){
        const fraction=Math.min(1,(i*unit+Math.min(unit,length-i*unit)/2)/length);
        const sourceTime=Number(strip.dataset.start)+fraction*Number(strip.dataset.span);
        const frame=clamp(Math.floor(sourceTime/Number(strip.dataset.limit)*12),0,11);
        html+='<i style="left:'+i*unit+'px;width:'+unit+'px;background-position:'+frame/11*100+'% center"></i>';
      }
      strip.innerHTML=html;
    }
  }
  function drawRows(){
    $('.deskRows').innerHTML=ordered().map(row=>{
      const ends=[];
      const blocks=[...row.items].sort((a,b)=>a.time-b.time||a.index-b.index).map(c=>{
        let sub=ends.findIndex(v=>v<=c.time);if(sub<0)sub=ends.length;ends[sub]=c.finish;
        const node=find(c.source),name=safe(node?.title||'已移除素材');
        const muted=(row.kind==='original'||c.audioOnly)&&c.gain===0;
        const suffix=muted?' · 已静音':c.detached?' · 已分离':c.audioOnly?' · 独立原声':row.kind==='picture'&&node?.kind==='video'&&audible(c)===false?' · 无原声':'';
        let artwork='';
        if(visible&&node?.file){
          const still=node.kind==='image',route=still?'thumb':row.kind==='picture'?'desk-strip':'desk-wave';
          const size=still?'auto 100%':(c.limit/span(c)*100)+'% 100%';
          const position=still||c.limit<=span(c)?0:100*c.start/(c.limit-span(c));
          const url='url(/'+route+'/'+encodeURIComponent(node.file)+')';
          artwork=route==='desk-strip'?'<i class="deskFilm" data-time="'+c.time+'" data-span="'+span(c)+'" data-start="'+c.start+'" data-limit="'+c.limit+'" style="--film:'+url+'"></i>':'<i class="deskTexture" style="background-image:'+url+';background-size:'+size+';background-position:'+position+'% center"></i>';
        }
        return '<div role="button" tabindex="-1" class="deskBlock '+(row.id===viewLane()&&c.index===selectedIndex?'picked':'')+(muted?' mutedOriginal':'')+'" data-index="'+c.index+'" title="'+name+' · '+clock(span(c))+'" style="left:'+c.time/extent()*100+'%;width:'+span(c)/extent()*100+'%;top:calc('+sub+' * var(--row-height) + 2px)"><b data-edge="in" title="拖动入点"></b><span>'+name+suffix+'</span>'+artwork+'<b data-edge="out" title="拖动出点"></b></div>';
      }).join('');
      return '<div class="deskRow '+row.kind+(row.id===viewLane()?' active':'')+'" data-lane="'+row.id+'" style="--row-height:'+layout.trackHeight(row.id)+'px"><button type="button" class="deskLaneName" title="选中这条轨道">'+icon(row.kind==='picture'?'video':'audio')+label(row)+'</button><div class="deskLane" style="height:calc('+Math.max(1,ends.length)+' * var(--row-height))">'+blocks+'</div></div>';
    }).join('');
    ticks();
  }
  function drawBin(){
    const ids=new Set(plan.rows.flatMap(r=>r.items.map(c=>c.source)));
    const items=[...ids].map(find).filter(n=>n?.file);
    $('.deskBin').innerHTML='<h3>已连接素材 <small>'+items.length+'</small></h3>'+items.map(n=>{
      const isAudio=n.kind==='audio',image=visible?'<img alt="" draggable="false" src="/'+(isAudio?'desk-wave':'thumb')+'/'+encodeURIComponent(n.file)+'">':'';
      return '<button type="button" data-linked="'+safe(n.id)+'" title="'+safe(n.title)+'"><i>'+image+'</i><span>'+safe(n.title)+'</span></button>';
    }).join('')+(items.length?'':'<p>从画布连入视频、图片或音频。</p>');
  }
  function number(field,text,value,min,max,step=.04){
    return '<label>'+text+'<input aria-label="'+text+'" data-field="'+field+'" type="number" value="'+value+'" min="'+min+'" max="'+max+'" step="'+step+'"></label>';
  }
  function gainLabel(value){
    if(!value)return '静音';
    const db=20*Math.log10(value);
    return (db>0?'+':'')+db.toFixed(1)+' dB';
  }
  function volumeControls(kind,name,value){
    const percent=Math.round(value*100),max=maxGain*100;
    return '<div class="deskVolume" data-volume="'+kind+'"><div class="deskVolumeHead"><strong>'+name+'</strong><output>'+gainLabel(value)+'</output></div>'+
      '<div class="deskVolumeInput"><input type="range" aria-label="'+name+'" min="0" max="'+max+'" value="'+percent+'"><label><input type="number" '+(kind==='clip'?'data-field="gain" ':'')+'aria-label="'+name+'（%）" min="0" max="'+max+'" step="1" value="'+percent+'"><span>%</span></label></div></div>';
  }
  function syncVolume(kind,value,editing){
    const group=$('[data-volume="'+kind+'"]');
    if(!group)return;
    const range=group.querySelector('[type=range]'),number=group.querySelector('[type=number]');
    const percent=Math.round(value*100),db=gainLabel(value);
    range.value=percent;
    range.setAttribute('aria-valuetext',percent+'%，'+db);
    if(number!==editing)number.value=percent;
    group.querySelector('output').textContent=db;
  }
  let volumeGesture=null;
  function adjustVolume(input,commit){
    const kind=input.closest('[data-volume]').dataset.volume;
    const value=input.valueAsNumber,c=clip();
    if(kind==='clip'&&!c)return;
    const old=kind==='master'?(cut.masterGain??1):c.gain;
    if(Number.isFinite(value)&&(commit||input.validity.valid)){
      const next=clamp(Math.round(value),0,maxGain*100)/100;
      if(old!==next){
        if(!volumeGesture){volumeGesture=snapshot();remember(volumeGesture);}
        if(kind==='master'){
          cut.masterGain=next;plan.masterGain=next;player.master(next);
        }else{
          c.gain=next;
          const item=rowPlan().items[selectedIndex];
          item.gain=next;player.clipChanged(item.key,next);
        }
        dirty=true;generation++;clearTimeout(timer);message('待保存');
        $('[data-action=undo]').disabled=false;$('[data-action=redo]').disabled=true;
      }
      syncVolume(kind,next,commit?null:input);
    }else if(commit)syncVolume(kind,old);
    if(commit&&volumeGesture){
      volumeGesture=null;
      if(kind==='clip'){drawRows();drawInspector();}
      timer=setTimeout(()=>flush().catch(()=>{}),220);
    }
  }
  function drawInspector(){
    const row=currentRow(),c=clip(),panel=$('.deskSelection');
    $('.deskMaster').hidden=conflict;
    syncVolume('master',cut.masterGain??1);
    if(conflict){panel.innerHTML='<strong>其他窗口已修改</strong>'+action('reload','读取最新版本','放弃本窗口草稿并重新读取');return;}
    if(!row)return;
    const name=originalSelected?label({id:viewLane(),kind:'original'}):label(rowPlan()||row);
    if(!c&&originalSelected){
      const originals=row.clips.filter(attached);
      const muted=originals.filter(c=>c.gain===0).length;
      panel.innerHTML='<h3>'+name+'</h3><p>'+originals.length+' 段原声 · '+muted+' 段已静音</p>'+(muted?action('restoreOriginals','恢复本轨已静音的原声'):'');
      return;
    }
    if(!c){
      panel.innerHTML='<h3>时间线参数</h3><dl><dt>成片时长</dt><dd>'+clock(plan.duration)+'</dd><dt>帧率</dt><dd>25 fps</dd><dt>画幅</dt><dd>'+cut.ratio+'</dd><dt>当前轨道</dt><dd>'+name+'</dd></dl><p>连入素材即可加入此轨。</p>'+(row.id.startsWith('lane-')&&!row.clips.length?action('removeLane','移除空轨道'):'');return;
    }
    const isPicture=row.kind==='picture'&&!originalSelected,hasAudio=!c.detached&&find(c.source)?.kind!=='image'&&audible(c)!==false,d=span(c);
    if(originalSelected){
      panel.innerHTML='<h3>'+safe(find(c.source)?.title)+'</h3><small>'+name+' · 跟随画面 · '+d.toFixed(2)+' 秒</small>'+volumeControls('clip','原声音量',c.gain)+'<div class="deskProps">'+number('audioIn','原声淡入',c.audioIn||0,0,d)+number('audioOut','原声淡出',c.audioOut||0,0,d)+'</div>'+action('muteOriginal',c.gain===0?'恢复原声':'静音原声');
      return;
    }
    panel.innerHTML='<h3 title="'+safe(find(c.source)?.title)+'">'+safe(find(c.source)?.title)+'</h3><small>'+name+' · '+d.toFixed(2)+' 秒</small><div class="deskProps">'+number('start','入点（秒）',c.start,0,c.end-.04)+number('end','出点（秒）',c.end,c.start+.04,c.limit)+(!isLinked(cut,row.id)?number('at','位置（秒）',c.at,0,86400):'')+
      '</div>'+(c.detached||c.audioOnly?'<p>'+(c.detached?'原声已分离':'独立原声')+' · 位置与入出点一致时可重新关联</p>':'')+
      (hasAudio?volumeControls('clip',isPicture?'原声音量':'片段音量',c.gain):'')+
      (isPicture?'<h4>画面淡化</h4><div class="deskProps">'+number('fadeIn','画面淡入',c.fadeIn||0,0,d)+number('fadeOut','画面淡出',c.fadeOut||0,0,d)+'</div>':'')+
      (hasAudio?'<h4>'+ (isPicture?'原声':'音频')+'淡化</h4><div class="deskProps">'+number('audioIn','音频淡入',c.audioIn||0,0,d)+number('audioOut','音频淡出',c.audioOut||0,0,d)+'</div>':'')+
      action('remove','移除片段');
  }
  function draw(){
    plan=timeline(cut);titleInput.value=title;$('.deskRatio').value=cut.ratio;
    const [w,h]=cut.ratio.split(':');$('.deskScreen').style.aspectRatio=w+'/'+h;$('.deskScreen').style.setProperty('--aspect',w/h);
    if(visible)player.set(plan,dirty||!state.trim?null:savedRevision);
    drawRows();drawInspector();drawBin();trackControls();checkOriginalAudio();
    $('[data-action=undo]').disabled=!undo.length;$('[data-action=redo]').disabled=!redo.length;
    $('[data-action=jianying]').disabled=sendingDraft||!plan.duration||!state.trim;
    $('[data-action=export]').disabled=exporting||!plan.duration||!state.trim;
  }
  function trackControls(){
    const linked=isLinked(cut,selectedLane),button=$('.deskLink');
    button.disabled=originalSelected;
    button.setAttribute('aria-checked',String(linked));button.querySelector('span').textContent=originalSelected?'跟随画面':linked?'连续拼接':'自由拖动';
    button.title=label(rowPlan())+' · '+(linked?'关闭联动，独立移动片段':'开启联动，从零开始按时间顺序紧贴排列');
    const c=clip(),pair=$('[data-action=pair]'),separate=c?.audioOnly||c?.detached;
    const whole=!c&&originalSelected;
    const text=separate?'重新关联':whole?'整轨分离':'解除关联';
    pair.disabled=separate?!audioPair(cut,c):whole?!currentRow().clips.some(attached):!c||!attached(c);
    pair.innerHTML=icon(separate?'link':'unlink')+'<span>'+text+'</span>';
    pair.setAttribute('aria-label',text);
    pair.title=separate?(pair.disabled?'请先对齐同一素材的画面和原声，保持入出点一致':'重新关联画面与原声'):
      whole?'分离本轨全部原声':pair.disabled?'请先选中有原声的视频或波形':'解除画面与原声的关联，单独拖动或裁剪';
    layout.select();
  }
  function togglePair(){
    const c=clip(),before=snapshot();
    let next;
    if(c?.detached||c?.audioOnly){
      const pair=audioPair(cut,c);
      if(pair)next=rejoinAudio(cut,pair);
    }else{
      const selected=c?[c]:originalSelected?currentRow().clips:[];
      try{next=detachAudio(cut,selectedLane,selected.filter(attached));}
      catch(error){message(error.message,true);return;}
    }
    if(!next)return;
    originalSelected=false;selectedLane=next.id;selectedIndex=next.index;
    changed(before);
    const block=$('.deskBlock.picked');
    if(block){
      const box=scroll.getBoundingClientRect(),r=block.getBoundingClientRect();
      if(r.bottom>box.bottom)scroll.scrollTop+=(r.bottom-box.bottom)/zoom()+4;
      else if(r.top<box.top+23*zoom())scroll.scrollTop+=(r.top-box.top)/zoom()-25;
    }
  }
  function select(id,i=-1){
    originalSelected=id.startsWith('original-');selectedLane=ownerLane(id);selectedIndex=i;
    root.querySelector('.deskRow.active')?.classList.remove('active');root.querySelector('.deskBlock.picked')?.classList.remove('picked');
    const row=root.querySelector('[data-lane="'+id+'"]');
    row?.classList.add('active');row?.querySelector('[data-index="'+i+'"]')?.classList.add('picked');
    drawInspector();trackControls();
  }
  function selectSource(id,laneId){
    const row=plan.rows.find(l=>l.id===laneId&&l.clips.some(c=>c.source===id))||plan.rows.find(l=>l.clips.some(c=>c.source===id));
    if(row){select(row.id,row.clips.findIndex(c=>c.source===id));player.move(position());}
    root.focus({preventScroll:true});
  }
  function zoomAnchor(x){
    const r=$('.deskRuler').getBoundingClientRect(),box=scroll.getBoundingClientRect();
    const pointer=clamp(x??(r.left+r.width*player.time/extent()),box.left+72*zoom(),box.right-12*zoom());
    return {time:(pointer-r.left)/r.width*extent(),x:pointer};
  }
  function setScale(newScale,anchor=zoomAnchor()){
    scale=clamp(newScale,1,256);sheet.style.width=(scale*100)+'%';$('.deskZoom').value=Math.log2(scale);
    const r=$('.deskRuler').getBoundingClientRect();
    scroll.scrollLeft+=(r.left+r.width*anchor.time/extent()-anchor.x)/zoom();scheduleTicks();
  }
  function fitFades(c){
    const d=span(c);
    for(const f of ['fadeIn','fadeOut','audioIn','audioOut'])if(c[f])c[f]=Math.min(c[f],d);
    if((c.audioIn||0)+(c.audioOut||0)>d)c.audioOut=snap(d-c.audioIn);
  }
  function split(){
    const row=currentRow(),c=clip();if(!c)return;
    const t=snap(player.time-position());
    if(t<=0||t>=span(c)){message('请将播放头移到选中片段内');return;}
    const before=snapshot(),next={...c,start:snap(c.start+t)};
    next.at=snap(position()+t);
    c.end=next.start;c.fadeOut=c.audioOut=0;next.fadeIn=next.audioIn=0;
    fitFades(c);fitFades(next);row.clips.splice(++selectedIndex,0,next);changed(before);
  }
  function history(back){
    const from=back?undo:redo,to=back?redo:undo;if(!from.length)return;
    to.push(snapshot());restore(from.pop());changed();
  }
  function remove(){
    if(!clip())return;const before=snapshot();if(originalSelected){clip().gain=0;changed(before);return;}currentRow().clips.splice(selectedIndex,1);selectedIndex=-1;changed(before);
  }
  async function disconnectSource(id){
    if(conflict||drag)throw Error('请先完成剪辑台中的操作');
    const before=snapshot();
    let removed=0;
    for(const row of lanes(cut)){
      for(let i=row.clips.length-1;i>=0;i--)if(row.clips[i].source===id){row.clips.splice(i,1);removed++;}
    }
    if(!removed)throw Error('这条连线已不存在');
    selectedIndex=-1;changed(before);
    await flush();
    root.focus({preventScroll:true});
  }
  function run(key){
    if(key==='fullscreen'){fullscreen.toggle();return;}
    if(key==='bin'||key==='properties'){root.dataset.drawer=root.dataset.drawer===key?'':key;return;}
    if(key==='play'){if(!player.playing)document.dispatchEvent(new CustomEvent('desk-play',{detail:root}));player.toggle();}
    if(key==='pair')togglePair();
    if(key==='magnet'){
      const button=$('[data-action=magnet]'),on=button.getAttribute('aria-pressed')!=='true';
      button.setAttribute('aria-pressed',String(on));
      button.title=on?'自动吸附已开启 · 按住 Option 暂停':'点击开启自动吸附';
    }
    if(key==='link'){
      const before=snapshot(),row=currentRow(),picked=clip();
      const linked=new Set(cut.linkedTracks||[]);
      if(linked.has(row.id))linked.delete(row.id);
      else{row.clips.sort((a,b)=>a.at-b.at);linked.add(row.id);}
      cut.linkedTracks=[...linked];selectedIndex=picked?row.clips.indexOf(picked):-1;
      changed(before);
    }
    if(key==='restoreOriginals'&&originalSelected){
      const before=snapshot();
      for(const c of currentRow().clips)if(attached(c)&&c.gain===0)c.gain=1;
      changed(before);
    }
    if(key==='muteOriginal'&&originalSelected&&clip()){const before=snapshot();clip().gain=clip().gain===0?1:0;changed(before);}
    if(key==='split')split();
    if(key==='remove')remove();
    if(key==='undo'||key==='redo')history(key==='undo');
    if(key==='help')$('.deskKeys').hidden=!$('.deskKeys').hidden;
    if(['plus','minus','fit'].includes(key))setScale(key==='fit'?1:scale*(key==='plus'?2:.5));
    if(key==='addLane'){
      const before=snapshot(),kind=$('.deskNewKind').value,id='lane-'+crypto.randomUUID();
      (cut.lanes??=[]).push({id,kind,clips:[]});originalSelected=false;selectedLane=id;selectedIndex=-1;changed(before);
      const added=root.querySelector('[data-lane="'+id+'"]');
      const bottom=added.getBoundingClientRect().bottom-scroll.getBoundingClientRect().bottom;
      if(bottom>0)scroll.scrollTop+=bottom/zoom();
    }
    if(key==='removeLane'&&currentRow()?.id.startsWith('lane-')&&!currentRow().clips.length){
      const before=snapshot();cut.lanes=cut.lanes.filter(l=>l.id!==selectedLane);
      for(const lane of cut.lanes)if(lane.originalFor===selectedLane)delete lane.originalFor;
      cut.linkedTracks=cut.linkedTracks?.filter(id=>id!==selectedLane);selectedLane='picture';selectedIndex=-1;changed(before);
    }
    if(key==='reload'&&confirm('读取最新剪辑台并放弃本窗口的未保存修改？')){
      dirty=conflict=false;savedRevision=-1;sync(find(desk.id));message('已同步');
    }
    if(key==='jianying'&&!sendingDraft){
      const button=$('[data-action=jianying]');
      sendingDraft=true;button.disabled=true;
      (async()=>{
        await flush();
        const revision=savedRevision;
        const draft=await request(route+'/jianying','POST',{revision,lookupOnly:true});
        if(dead)return;
        const name=await chooseTimeline(draft);
        if(dead)return;
        if(draft.alreadyImported){message('已导入 · '+draft.timelineName);return;}
        if(!name)return;
        message('正在导入时间线「'+name+'」…');
        const result=await request(route+'/jianying','POST',{revision,timelineName:name,requestId:crypto.randomUUID()});
        if(!dead){
          message((result.alreadyImported?'已导入 · ':'已新增时间线 · ')+result.timelineName);
          status.title+='\n'+result.folder;
        }
      })().catch(e=>message(e.message,true)).finally(()=>{
        sendingDraft=false;button.disabled=!plan.duration||!state.trim;
      });
    }
    if(key==='export'&&!exporting){
      exporting=true;player.stop();$('[data-action=export]').disabled=true;
      (async()=>{await flush();message('正在导出…');const result=await mutate(()=>request(route+'/export','POST',{revision:savedRevision}));
        if(!dead){message('成片已放回画布');if(!fullscreen.active)focusNode(result);}})().catch(e=>message(e.message,true)).finally(()=>{exporting=false;$('[data-action=export]').disabled=!plan.duration;});
    }
  }
  root.onclick=e=>{
    const source=e.target.closest('[data-linked]');
    if(source){selectSource(source.dataset.linked);root.dataset.drawer='';return;}
    const btn=e.target.closest('[data-action]');
    if(btn){run(btn.dataset.action);if(!['help','fullscreen'].includes(btn.dataset.action))root.focus({preventScroll:true});}
    const lane=e.target.closest('.deskLaneName');if(lane){select(lane.closest('[data-lane]').dataset.lane);root.focus({preventScroll:true});}
  };
  root.addEventListener('input',e=>{
    if(e.target.matches('[data-volume] input'))adjustVolume(e.target,false);
  });
  root.onchange=e=>{
    if(e.target.matches('[data-volume] input')){adjustVolume(e.target,true);return;}
    if(e.target===titleInput){const before=snapshot();title=titleInput.value.trim()||title;changed(before);return;}
    if(e.target===$('.deskRatio')){const before=snapshot();cut.ratio=e.target.value;changed(before);return;}
    const f=e.target.dataset.field,c=clip();if(!f||!c)return;
    if(!Number.isFinite(e.target.valueAsNumber)){drawInspector();return;}
    const before=snapshot(),v=clamp(e.target.valueAsNumber,+e.target.min,+e.target.max);
    c[f]=f==='gain'?v/100:snap(v);
    if(f==='audioOut')c.audioIn=Math.min(c.audioIn||0,snap(span(c)-v));
    fitFades(c);changed(before);player.move(f==='end'?Math.max(0,position()+span(c)-.04):position());
  };
  $('.deskZoom').oninput=e=>setScale(2**Number(e.target.value));
  let scrollFrame=0;
  function scheduleTicks(){if(!scrollFrame)scrollFrame=requestAnimationFrame(()=>{scrollFrame=0;ticks();});}
  scroll.onscroll=scheduleTicks;
  root.onkeydown=e=>{
    if(e.isComposing||e.target.closest('input:not([type=range]),select,textarea,[contenteditable=true]'))return;
    const cmd=e.metaKey||e.ctrlKey,k=e.key.toLowerCase();
    if(e.target.matches('input[type=range]')&&['arrowleft','arrowright'].includes(k))return;
    if(e.code==='Space'&&e.target.closest('button'))return;
    if(e.code==='Space'){if(!e.repeat)run('play');}
    else if(cmd&&k==='b'){if(!e.repeat)split();}
    else if(cmd&&k==='z')history(!e.shiftKey);
    else if(cmd&&k==='y')history(false);
    else if(['delete','backspace'].includes(k)){if(!e.repeat)remove();}
    else if(k==='arrowleft'||k==='arrowright'){player.stop();player.move(snap(player.time+(k==='arrowleft'?-1:1)*(e.shiftKey?.4:.04)));}
    else if(['+','=','-'].includes(k))run(k==='-'?'minus':'plus');
    else if(k==='escape'){$('.deskKeys').hidden=true;root.dataset.drawer='';player.stop();card.focus();}else return;
    e.preventDefault();e.stopPropagation();
  };
  const guide=$('.deskSnapLine'),magnetButton=$('[data-action=magnet]');
  function magnet(time,e,min,max){
    const enabled=drag.target&&!e.altKey&&magnetButton.getAttribute('aria-pressed')==='true';
    const tolerance=enabled?8*extent()/$('.deskRuler').getBoundingClientRect().width:0;
    const result=snapEdit(plan,drag.item,drag.target,time,{edge:drag.edge,playhead:drag.playhead,tolerance,min,max});
    guide.hidden=result.guide===null;
    if(!guide.hidden)guide.style.left='calc(72px + (100% - 88px) * '+result.guide/extent()+')';
    return result;
  }
  function previewAt(t){player.stop();player.move(snap(t));}
  const fingers=new Map();
  let pinch=null,nativeGesture=null;
  function fingerPair(){
    const [a,b]=fingers.values();
    return {x:(a.x+b.x)/2,distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  }
  root.onpointerdown=e=>{
    const control=e.target.closest('button,input,select,textarea,a,[contenteditable],.deskDivider,.deskRuler,.deskLane,.deskBlock,video[controls],audio[controls]');
    const touchTimeline=e.pointerType==='touch'&&e.target.closest('.deskScroll');
    const scrollBox=e.target===scroll&&scroll.getBoundingClientRect();
    const scrollbar=scrollBox&&(e.clientX>=scrollBox.left+scroll.clientWidth*zoom()||
      e.clientY>=scrollBox.top+scroll.clientHeight*zoom());
    if(!fullscreen.active&&!control&&!touchTimeline&&!scrollbar)return;
    e.stopPropagation();
    if(e.button!==0||scrollbar)return;
    if(touchTimeline){
      fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(fingers.size>=2){
        if(fingers.size===2){
          const [first]=fingers.keys(),pair=fingerPair();
          if(drag)endDrag({pointerId:first},true);
          pinch={scale,distance:pair.distance,anchor:zoomAnchor(pair.x)};
          for(const id of fingers.keys())root.setPointerCapture(id);
        }
        e.preventDefault();return;
      }
    }
    choose(desk.id);
    const b=e.target.closest('.deskBlock'),r=e.target.closest('[data-lane]');
    if(!e.target.closest('button,input,select'))root.focus({preventScroll:true});
    if(e.target.closest('.deskResize')){
      drag={resize:true,x:e.clientX,y:e.clientY,w:card.offsetWidth,h:root.offsetHeight,z:zoom()};
    }else if(b){
      const id=r.dataset.lane,i=+b.dataset.index;
      const edge=e.target.dataset.edge;
      select(id,i);player.stop();
      const item=rowPlan().items[i];
      drag={x:e.clientX,y:e.clientY,id:selectedLane,i,item,edge,before:snapshot(),playhead:player.time,start:rawSecs(e.clientX),target:selectedLane,delta:0};
      if(!edge)player.move(item.time);
    }else if(e.target.closest('.deskRuler,.deskLane')){
      if(r)select(r.dataset.lane,-1);
      drag={seek:true};previewAt(secs(e.clientX));
    }else return;
    e.preventDefault();root.setPointerCapture(e.pointerId);
  };
  const blocksForDrag=()=>root.querySelectorAll('[data-lane="'+drag.id+'"] [data-index="'+drag.i+'"],[data-lane="original-'+drag.id+'"] [data-index="'+drag.i+'"]');
  function trackDrag(e){
    if(!drag)return;
    if(drag.resize){
      card.style.width=clamp(Math.round(drag.w+(e.clientX-drag.x)/drag.z),deskSize.minWidth,deskSize.maxWidth)+'px';
      card.style.setProperty('--desk-height',clamp(Math.round(drag.h+(e.clientY-drag.y)/drag.z),deskSize.minHeight,deskSize.maxHeight)+'px');return;
    }
    if(drag.seek){previewAt(secs(e.clientX));return;}
    const item=drag.item;
    if(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<2)return;
    drag.moved=true;
    const viewport=scroll.getBoundingClientRect();
    if(e.type==='pointermove'){
      if(e.clientX>viewport.right-12)scroll.scrollLeft+=12;
      if(e.clientX<viewport.left+76*zoom())scroll.scrollLeft-=12;
    }
    const diff=rawSecs(e.clientX)-drag.start;
    const blocks=blocksForDrag();
    if(drag.edge){
      const incoming=drag.edge==='in',anchor=incoming?item.time:item.finish;
      const min=incoming?Math.max(isLinked(cut,item.track)?-Infinity:0,snap(item.time-item.start)):snap(item.time+.04);
      const max=incoming?snap(item.finish-.04):snap(item.finish+item.limit-item.end);
      const delta=drag.delta=snap(magnet(anchor+diff,e,min,max).time-anchor);
      const left=item.time+(incoming?delta:0),length=span(item)+(incoming?-delta:delta);
      for(const block of blocks){block.style.left=left/extent()*100+'%';block.style.width=length/extent()*100+'%';}
      message('时长 '+clock(length));
      const time=incoming?left:item.finish+delta-.04;
      if(item.kind==='picture')player.inspect(item,incoming?item.start+delta:item.end+delta-.04,time);
      else player.move(time);
      return;
    }
    const lane=document.elementFromPoint(clamp(e.clientX,viewport.left+76*zoom(),viewport.right-15*zoom()),e.clientY)?.closest('.deskRow');
    const target=lane&&root.contains(lane)?plan.rows.find(r=>r.id===ownerLane(lane.dataset.lane)):null;
    const valid=target && (target.kind==='picture')===(item.kind==='picture');
    drag.target=valid?target.id:null;
    root.querySelectorAll('.deskRow.drop').forEach(r=>r.classList.remove('drop'));
    if(valid)lane.classList.add('drop');
    const aligned=magnet(item.time+diff,e);
    drag.time=aligned.time;
    // On a ripple track insert at the highlighted seam, even when the
    // pointer is holding the far end of a long clip over a short neighbour.
    drag.dropTime=valid&&aligned.guide!==null&&isLinked(cut,target.id)&&
      target.items.some(c=>c.key!==item.key&&(c.time===aligned.guide||c.finish===aligned.guide))
      ?aligned.guide:secs(e.clientX);
    for(const block of blocks)block.style.transform='translateX('+((drag.time-item.time)/extent()*widthOfRuler())+'px)';
  }
  root.onpointermove=e=>{
    if(fingers.has(e.pointerId))fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pinch&&fingers.size>=2){
      const pair=fingerPair();
      setScale(pinch.scale*pair.distance/pinch.distance,{time:pinch.anchor.time,x:pair.x});return;
    }
    trackDrag(e);
  };
  function endDrag(e,cancel){
    if(!drag)return;
    if(!cancel&&drag.moved)trackDrag(e);
    const d=drag;drag=null;guide.hidden=true;
    if(root.hasPointerCapture(e.pointerId))root.releasePointerCapture(e.pointerId);
    if(d.resize){
      if(cancel){card.style.width=d.w+'px';card.style.setProperty('--desk-height',d.h+'px');return;}
      const width=card.offsetWidth,height=root.offsetHeight;
      mutate(()=>request('/api/nodes/'+desk.id,'PATCH',{width,height})).catch(err=>{sync(find(desk.id));message(err.message,true);});return;
    }
    if(d.seek)return;
    if(cancel||!d.moved){if(d.edge)player.move(d.playhead);if(d.moved)drawRows();return;}
    const row=currentRow(),c=clip();if(!c)return;
    if(d.edge?d.delta===0:d.target===d.id&&!isLinked(cut,d.id)&&d.time===d.item.time){
      drawRows();player.move(d.playhead);message(dirty?'待保存':'已保存');return;
    }
    if(d.edge){
      if(d.edge==='in'){c.start=snap(c.start+d.delta);if(!isLinked(cut,row.id))c.at=snap(c.at+d.delta);}
      else c.end=snap(c.end+d.delta);
      fitFades(c);
    }else if(d.target){
      const dest=lanes(cut).find(l=>l.id===d.target);
      const items=plan.rows.find(l=>l.id===dest.id).items.filter(x=>x.key!==d.item.key);
      row.clips.splice(d.i,1);
      if(isLinked(cut,dest.id)){
        delete c.at;
        const next=items.findIndex(it=>d.dropTime<it.time+span(it)/2);
        selectedIndex=next<0?dest.clips.length:next;dest.clips.splice(selectedIndex,0,c);
      }else{c.at=d.time;selectedIndex=dest.clips.push(c)-1;}
      selectedLane=dest.id;
    }else{drawRows();return;}
    changed(d.before);player.move(position());
  }
  function endPointer(e,cancel){
    fingers.delete(e.pointerId);if(fingers.size<2)pinch=null;
    endDrag(e,cancel);
  }
  root.onpointerup=e=>endPointer(e,false);root.onpointercancel=e=>endPointer(e,true);
  root.ondblclick=e=>{if(!e.target.closest('.deskGrip'))e.stopPropagation();};
  root.onwheel=e=>{
    if(e.ctrlKey||e.metaKey){
      if(!e.target.closest('.deskScroll')){if(fullscreen.active){e.stopPropagation();e.preventDefault();}return;}
      e.preventDefault();
      if(!nativeGesture&&!pinch){
        const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?scroll.clientHeight:1);
        setScale(scale*Math.exp(clamp(-delta*.012,-1,1)),zoomAnchor(e.clientX));
      }
    }
    e.stopPropagation();
  };
  // WebKit trackpads deliver gesture events, Chromium delivers Ctrl+wheel.
  scroll.addEventListener('gesturestart',e=>{
    e.preventDefault();e.stopPropagation();
    if(!pinch)nativeGesture={scale,anchor:zoomAnchor(e.clientX)};
  },{passive:false});
  scroll.addEventListener('gesturechange',e=>{
    e.preventDefault();e.stopPropagation();
    if(nativeGesture&&!pinch)setScale(nativeGesture.scale*e.scale,nativeGesture.anchor);
  },{passive:false});
  scroll.addEventListener('gestureend',e=>{e.preventDefault();e.stopPropagation();nativeGesture=null;},{passive:false});
  const pauseOther=e=>{if(e.detail!==root&&player.playing)player.stop();};
  document.addEventListener('desk-play',pauseOther);
  const visibility=()=>{if(document.hidden){player.stop();if(dirty&&!conflict)flush().catch(()=>{});}};document.addEventListener('visibilitychange',visibility);
  const stage=card.closest('#stage');
  let intersects=false;
  function detail(){
    const next=fullscreen.active||(intersects&&!stage.classList.contains('overview'));if(visible===next)return;
    visible=next;
    if(visible)player.set(plan,dirty||!state.trim?null:savedRevision);else player.unload();
    drawBin();if(!drag)drawRows();checkOriginalAudio();
  }
  const observer=new IntersectionObserver(([entry])=>{intersects=entry.isIntersecting;detail();},{root:stage});
  stage.addEventListener('desk-detail',detail);
  observer.observe(card);
  const resizeObserver=new ResizeObserver(ticks);resizeObserver.observe(scroll);
  sync(desk);draw();message('已保存');
  return {sync,flush,disconnectSource,get unsaved(){return dirty||Boolean(saving);},selectSource,get selectedLane(){return selectedLane;},focus:()=>root.focus({preventScroll:true}),
    dispose(){dead=true;importDialog?.close();clearTimeout(prepareTimer);fullscreen.dispose();clearTimeout(timer);cancelAnimationFrame(scrollFrame);if(dirty&&!conflict)flush().catch(()=>{});observer.disconnect();resizeObserver.disconnect();
      stage.removeEventListener('desk-detail',detail);document.removeEventListener('desk-play',pauseOther);document.removeEventListener('visibilitychange',visibility);player.unload();}};
}
