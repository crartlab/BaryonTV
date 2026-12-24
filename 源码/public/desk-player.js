import {envelope, fps, span} from './desk-timeline.js';

export function deskPlayer(screen, source, onTime, onError, mixer) {
  const mounted = new Map(), empty = screen.querySelector('.deskEmpty');
  let clips = [], scheduled = [], duration = 0, pos = 0, trim = null;
  let playing = false, frame = 0, lastTick = 0, master = null, lastPicture = null;
  let lastFrame = -1, preloading = false;

  function notify(force = false) {
    const index = Math.round(pos * fps);
    if (force || index !== lastFrame) onTime(pos, duration, playing);
    lastFrame = index;
  }
  function stop() {
    playing = false;
    cancelAnimationFrame(frame);
    frame = 0;
    master = null;
    for (const {el} of mounted.values()) if (el.pause && !el.paused) el.pause();
    notify(true);
  }
  function release(entry) {
    const {el} = entry;
    mixer.release(el);
    el.onerror = el.onloadedmetadata = null;
    if (el.pause) { el.pause(); el.removeAttribute('src'); el.load(); }
    el.remove();
    mounted.delete(entry.key);
  }
  function seek(entry, target, tolerance = .016) {
    entry.target = target;
    if (entry.el.readyState >= 1 && Math.abs(entry.el.currentTime - target) > tolerance) {
      entry.el.currentTime = target;
    }
  }
  function media(clip, target) {
    const node = source(clip.source);
    if (!node?.file) return;
    let entry = mounted.get(clip.key);
    if (entry?.file === node.file) return entry;
    if (entry) release(entry);
    const tag = clip.kind === 'picture' ? (node.kind === 'image' ? 'img' : 'video') : 'audio';
    const el = document.createElement(tag);
    entry = {el, key:clip.key, file:node.file, target, active:false, starting:false, lastCorrection:0};
    mounted.set(clip.key, entry);
    el.style.visibility = 'hidden';
    if (tag !== 'img') {
      el.playsInline = true; el.preload = 'auto'; el.muted = true;
      el.onloadedmetadata = () => seek(entry, entry.target);
    }
    if (tag === 'audio') el.hidden = true;
    el.onerror = () => {
      entry.failed = true;
      if (entry.active) { stop(); onError('无法预览「' + node.title + '」，请检查素材编码'); }
    };
    screen.append(el);
    el.src = '/media/' + encodeURIComponent(node.file);
    return entry;
  }
  function start(entry) {
    const {el} = entry;
    if (!el.paused || entry.starting || el.ended || el.seeking || el.readyState < 2) return;
    entry.starting = true;
    el.play().catch(error => {
      if (error.name !== 'AbortError' && playing && entry.active && el.isConnected) {
        stop(); onError('无法播放当前素材');
      }
    }).finally(() => { entry.starting = false; });
  }
  function display(force = false) {
    const t = Math.min(pos, Math.max(0, duration - 1/fps)), keep = new Set(), players = [];
    let layer = 0, topPicture = null, pendingPicture = false;
    let audioClock = null, pictureClock = null;
    const now = performance.now();
    for (const c of trim ? [trim.clip] : clips) {
      if (!trim && (t < c.time || t >= c.finish)) continue;
      if (c.kind !== 'picture' && (c.gain === 0 || !playing)) continue;
      const elapsed = trim ? trim.sourceTime - c.start : t - c.time;
      const target = c.start + elapsed, entry = media(c, target);
      if (!entry) continue;
      const {el} = entry, entering = !entry.active;
      keep.add(c.key); entry.active = true; entry.clip = c;
      if (entry.failed || el.error) { stop(); onError('无法播放当前素材'); return; }
      if (el.pause) {
        if (entering || force) seek(entry, target, force ? .016 : .08);
        entry.target = target;
        const volume = c.gain * envelope(elapsed, span(c), c.audioIn, c.audioOut);
        mixer.level(el, volume);
        if (el.muted !== (c.gain === 0)) el.muted = c.gain === 0;
        if (playing) players.push(entry);
        if (!el.ended) {
          if (c.kind !== 'picture') audioClock ??= entry;
          else pictureClock = entry;
        }
      }
      if (c.kind === 'picture') {
        const decoded = el.tagName === 'IMG' ? el.complete && el.naturalWidth > 0 : el.readyState >= 2 && !el.seeking;
        // On a running cut keep the last decoded frame until the new one is ready.
        const show = !playing || decoded;
        el.style.visibility = show ? 'visible' : 'hidden';
        el.style.zIndex = String(++layer);
        el.style.opacity = trim ? 1 : envelope(elapsed, span(c), c.fadeIn, c.fadeOut);
        if (show) topPicture = entry;
        pendingPicture = !show;
      }
    }
    master = audioClock || pictureClock;
    if (playing && master) start(master);
    for (const entry of players) {
      if (entry === master) continue;
      const {el, target} = entry;
      if (!el.paused && !el.seeking && el.readyState >= 2) {
        const drift = el.currentTime - target;
        if (Math.abs(drift) > .22 && now - entry.lastCorrection > 1000) {
          seek(entry, target); entry.lastCorrection = now;
        }
      }
      if (!master || (!master.el.paused && !master.el.seeking && master.el.readyState >= 2)) start(entry);
    }
    if ((playing || preloading) && !trim) {
      let warm = 0;
      for (const c of scheduled) {
        if (c.finish <= t || (c.kind !== 'picture' && c.gain === 0)) continue;
        if (keep.has(c.key)) continue;
        if (c.time > t + 6 || c.time >= duration || warm >= 5) break;
        const entry = media(c, c.start + Math.max(0,t-c.time));
        if (!entry) continue;
        keep.add(c.key); warm++;
        if (entry.active) {
          entry.active = false;
          entry.el.style.visibility = 'hidden';
          if (entry.el.pause) { entry.el.pause(); entry.el.muted = true; seek(entry, c.start); }
        }
      }
    }
    if (pendingPicture && !topPicture && lastPicture?.el.isConnected && !keep.has(lastPicture.key)) {
      keep.add(lastPicture.key);
      if (lastPicture.active) {
        lastPicture.active = false;
        if (lastPicture.el.pause) { lastPicture.el.pause(); lastPicture.el.muted = true; }
      }
      lastPicture.el.style.zIndex = '0';
    } else lastPicture = topPicture;
    for (const entry of mounted.values()) if (!keep.has(entry.key)) release(entry);
    empty.hidden = Boolean(layer) || duration > 0;
    notify(force);
  }
  function tick(now) {
    if (!playing) return;
    const elapsed = Math.max(0, (now - lastTick) / 1000);
    lastTick = now;
    if (master && !master.el.ended) {
      const {el, clip} = master;
      // Follow a playing soundtrack (or video) directly. A secondary stream
      // preparing or seeking must never pause and restart the other decoders.
      if (!el.seeking && !el.paused && el.readyState >= 2) {
        pos = Math.max(pos, Math.min(clip.finish, clip.time + el.currentTime - clip.start));
      }
    } else pos = Math.min(duration, pos + elapsed);
    if (pos >= duration) { pos = duration; stop(); display(true); return; }
    display();
    if (playing) frame = requestAnimationFrame(tick);
  }
  function move(time) {
    trim = null; pos = Math.max(0, Math.min(duration, time)); lastTick = performance.now(); display(true);
  }
  function inspect(clip, sourceTime, time) {
    trim = {clip, sourceTime}; pos = Math.max(0, time); display(true);
  }
  function toggle() {
    if (playing) return stop();
    if (!duration) return;
    if (pos >= duration) pos = 0;
    trim = null; playing = true; lastTick = performance.now();
    display(true);
    if (playing) frame = requestAnimationFrame(tick);
  }
  function set(plan) {
    preloading=false;stop(); duration = plan.duration; clips = [...plan.picture, ...plan.sounds];
    scheduled = [...clips].sort((a,b) => a.time-b.time); move(pos);
  }
  function unload() {
    preloading=false;stop(); for (const entry of mounted.values()) release(entry);
    lastPicture = null;
  }
  function setGain(key,value) {
    const item=clips.find(c=>c.key===key);
    if(item)item.gain=value;
  }
  return {move, inspect, toggle, stop, set, unload, setGain, preload(){if(!preloading){preloading=true;display();}}, get time(){return pos;}, get playing(){return playing;}};
}
