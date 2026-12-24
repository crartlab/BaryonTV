import {deskPlayer} from './desk-player.js';
import {deskAudio} from './desk-audio.js';
import {fps} from './desk-timeline.js';

// A saved cut can be played by one decoder, including its original sound and mix.
// The clip player remains immediately available during editing and while the cache is built.
export function timelinePreview(screen,source,onTime,onError,load,onState){
  let revision=null, duration=0, serial=0, requested=false, video=null;
  let active=false, running=false, frame=0, last=-1, inspecting=false, suspended=true;
  const mixer=deskAudio();
  let signature=null, headroom=1;
  const clips=deskPlayer(screen,source,(...args)=>{if(!active)onTime(...args);},onError,mixer);
  function report(force=false){
    if(!active)return;
    const time=video.ended?duration:Math.min(duration,video.currentTime);
    const index=Math.round(time*fps);
    if(force||index!==last){last=index;onTime(time,duration,running);}
  }
  function tick(){report();if(running)frame=requestAnimationFrame(tick);}
  function stop(){
    if(!active){clips.stop();return;}
    running=false;cancelAnimationFrame(frame);video.pause();report(true);
  }
  function discard(){
    serial++;requested=false;onState('');cancelAnimationFrame(frame);
    if(video){
      video.onloadeddata=video.onseeked=video.onended=video.onerror=null;
      mixer.release(video);video.pause();video.removeAttribute('src');video.load();video.remove();
    }
    video=null;active=running=false;last=-1;
  }
  function fallback(){
    const resume=running, at=active?video.currentTime:clips.time, wasActive=active;
    discard();
    if(wasActive){clips.move(at);if(resume&&!clips.playing)clips.toggle();}
  }
  function startVideo(){
    if(running)return;
    running=true;
    const el=video;
    mixer.level(el,headroom);
    el.play().catch(error=>{if(el===video&&running&&error.name!=='AbortError')fallback();});
    report(true);frame=requestAnimationFrame(tick);
  }
  function activate(){
    if(!video||active||inspecting||suspended||video.readyState<2||video.seeking)return;
    const at=clips.time, resume=clips.playing;
    if(Math.abs(video.currentTime-at)>(resume?.085:.021)){
      video.currentTime=at;return;
    }
    active=true;clips.unload();
    video.style.visibility='visible';onState('连续预览');
    if(resume)startVideo();else report(true);
  }
  async function prepare(cachedOnly=false){
    if(suspended||revision===null||!duration||requested||video)return;
    if(!cachedOnly){requested=true;clips.preload();onState('准备连续预览中');}
    const ticket=serial;
    try{
      const result=await load(revision,cachedOnly);
      if(ticket!==serial||!result?.url||video||suspended)return;
      const el=document.createElement('video');
      headroom=result.headroom??1;video=el;el.className='timelinePreview';el.playsInline=true;el.preload='auto';
      el.style.visibility='hidden';el.style.zIndex='1000';el.onloadeddata=el.onseeked=activate;
      el.onended=()=>{if(active){running=false;cancelAnimationFrame(frame);report(true);}};
      el.onerror=fallback;
      screen.append(el);el.src=result.url;
    }catch{if(ticket===serial&&!cachedOnly){requested=false;onState('素材预览');}}
  }
  function saved(rev){
    if(rev===revision)return;
    revision=rev;
    if(rev!==null)void prepare(true);
  }
  function move(time){
    inspecting=false;
    if(active){video.currentTime=Math.max(0,Math.min(duration,time));report(true);}
    else{clips.move(time);activate();}
  }
  return {
    prepare,saved,stop,move,peak:mixer.peak,master:mixer.setMaster,
    clipChanged(key,value){
      clips.setGain(key,value);
      revision=null;signature=null;
      if(video||requested)fallback();
      else serial++; // Discard an older cache lookup still in flight.
    },
    toggle(){
      if(!(active?running:clips.playing)){
        try{mixer.enable()?.catch(()=>onError('请重新点击播放以启用音频'));}catch{onError('无法启用音频设备');return;}
      }
      inspecting=false;activate();
      if(active){
        if(running)stop();
        else{if(video.ended||video.currentTime>=duration)video.currentTime=0;startVideo();}
      }else{clips.toggle();if(clips.playing)void prepare();}
    },
    set(plan,rev){
      mixer.setMaster(plan.masterGain);
      const key=JSON.stringify([plan.ratio,plan.picture,plan.sounds]);
      if(!suspended&&signature===key){saved(rev);return;}
      signature=key;
      const at=active?video.currentTime:clips.time;
      stop();discard();duration=plan.duration;revision=rev;suspended=false;inspecting=false;
      clips.set(plan);if(Math.abs(clips.time-at)>.001)clips.move(at);void prepare(true);
    },
    inspect(clip,sourceTime,time){
      stop();inspecting=true;active=false;if(video)video.style.visibility='hidden';
      clips.inspect(clip,sourceTime,time);
    },
    unload(){suspended=true;const at=active?video.currentTime:clips.time;stop();discard();if(clips.time!==at)clips.move(at);clips.unload();mixer.unload();},
    get time(){return active?Math.min(duration,video.currentTime):clips.time;},
    get playing(){return active?running:clips.playing;}
  };
}
