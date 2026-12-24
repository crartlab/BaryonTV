const fieldSize = 420;
const tau = Math.PI * 2;
const frameInterval = 1000 / 30;
const cycle = 8200;

function makeWave() {
  const buffer = document.createElement('canvas');
  const density = Math.min(2, window.devicePixelRatio || 1);
  buffer.width = buffer.height = Math.round(fieldSize * density);
  const ctx = buffer.getContext('2d', {alpha:false});
  if (!ctx) return null;
  ctx.scale(buffer.width / fieldSize, buffer.height / fieldSize);
  const ground = ctx.createLinearGradient(0, 0, fieldSize, fieldSize);
  ground.addColorStop(0, '#060b15');
  ground.addColorStop(0.58, '#0a1424');
  ground.addColorStop(1, '#060a13');

  // Extend the lattice past all four edges so the surface stays full throughout the cycle.
  const dots = [];
  for (let row = -7; row <= 68; row++) {
    const y = row * 7;
    const v = y / fieldSize;
    for (let col = -7; col <= 60; col++) {
      const x = col * 8 + 0.12 * (y - fieldSize / 2);
      const u = x / fieldSize;
      const primary = tau * (0.96*u + 0.69*v + 0.24*Math.sin(tau*(0.76*v - 0.35*u)));
      const secondary = tau * (0.34*u - 0.91*v + 0.12*Math.sin(tau*0.71*u));
      dots.push({x, y, sinA:Math.sin(primary), cosA:Math.cos(primary),
        sinB:Math.sin(secondary), cosB:Math.cos(secondary), screenX:0, screenY:0});
    }
  }
  const colors = [[43,50,83], [49,71,128], [46,106,183], [68,158,225], [162,222,249]];
  const shades = Array.from({length:32}, (_, i) => {
    const level = i / 31;
    const stop = level * (colors.length - 1), index = Math.min(colors.length-2, Math.floor(stop));
    const rgb = colors[index].map((v,k) => Math.round(v + (colors[index+1][k] - v) * (stop-index)));
    return {color:'rgb('+rgb.join(',')+')', radius:0.88 + 0.78*level, dots:[]};
  });

  function draw(phase) {
    const sin = Math.sin(phase), cos = Math.cos(phase);
    for (const shade of shades) shade.dots.length = 0;
    for (const dot of dots) {
      const lift = dot.sinA*cos - dot.cosA*sin;
      const slope = dot.cosA*cos + dot.sinA*sin;
      const fold = dot.sinB*cos + dot.cosB*sin;
      dot.screenX = dot.x + 8*lift - 5*fold;
      dot.screenY = dot.y - 26*lift - 10*fold;
      const light = Math.max(0, Math.min(1, 0.48 + 0.30*lift + 0.22*slope + 0.18*fold));
      shades[Math.round(light*(shades.length-1))].dots.push(dot);
    }
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, fieldSize, fieldSize);
    for (const shade of shades) {
      ctx.fillStyle = shade.color;
      ctx.beginPath();
      for (const dot of shade.dots) {
        ctx.moveTo(dot.screenX + shade.radius, dot.screenY);
        ctx.arc(dot.screenX, dot.screenY, shade.radius, 0, tau);
      }
      ctx.fill();
    }
  }
  return {buffer, draw, density};
}

export function installLight(stage) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const visible = new Map();
  let wave, frame = 0, lastTick = null, nextPaint = 0, elapsed = 0;
  function blit(context) {
    const {width, height} = context.canvas;
    const side = wave.buffer.width;
    const scale = side / Math.max(width, height);
    const w = width * scale, h = height * scale;
    context.drawImage(wave.buffer, (side-w)/2, (side-h)/2, w, h, 0, 0, width, height);
  }
  function resize(card) {
    const context = visible.get(card);
    if (!context) return;
    const canvas = context.canvas;
    const width = Math.max(1, Math.round(canvas.clientWidth * wave.density));
    const height = Math.max(1, Math.round(canvas.clientHeight * wave.density));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      blit(context);
      return true;
    }
    return false;
  }
  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (lastTick !== null) elapsed = (elapsed + Math.min(now - lastTick, 80)) % cycle;
    lastTick = now;
    if (now < nextPaint - 0.5) return;
    nextPaint = Math.max(now, nextPaint) + frameInterval;
    wave.draw(elapsed * tau / cycle);
    for (const context of visible.values()) blit(context);
  }
  function syncMotion() {
    const moving = visible.size && !document.hidden && !reduced.matches &&
      !stage.matches('.cameraMoving, .grabbing, .overview');
    if (moving && !frame) frame = requestAnimationFrame(tick);
    if (!moving && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
      lastTick = null;
      nextPaint = 0;
    }
  }
  const observer = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!target.isConnected) continue;
      target.classList.toggle('inView', isIntersecting);
      if (!isIntersecting) {
        visible.delete(target);
        continue;
      }
      const canvas = target.querySelector('.workingWave');
      const context = canvas?.getContext('2d', {alpha:false});
      if (!context) continue;
      if (!wave) {
        wave = makeWave();
        if (!wave) continue;
        wave.draw(0);
      }
      visible.set(target, context);
      if (!resize(target)) blit(context);
    }
    syncMotion();
  }, {root:stage});
  new MutationObserver(syncMotion).observe(stage, {attributes:true, attributeFilter:['class']});
  reduced.addEventListener('change', syncMotion);
  document.addEventListener('visibilitychange', syncMotion);

  document.addEventListener('click', event => {
    const button = event.target.closest?.('#gen, .runRecipe');
    if (!button || button.disabled || reduced.matches || document.hidden) return;
    const box = button.getBoundingClientRect();
    const x = event.detail ? event.clientX - box.left : box.width / 2;
    const y = event.detail ? event.clientY - box.top : box.height / 2;
    button.style.setProperty('--light-x', Math.min(box.width, Math.max(0, x)) + 'px');
    button.style.setProperty('--light-y', Math.min(box.height, Math.max(0, y)) + 'px');
    button.classList.add('lightHit');
  }, true);

  function clearGlint(event) {
    if (event.animationName === 'button-glint') event.target.classList.remove('lightHit');
    if (event.animationName === 'result-glint') event.target.classList.remove('justReady');
  }
  document.addEventListener('animationend', clearGlint);
  document.addEventListener('animationcancel', clearGlint);

  function showResult(card) {
    if (!reduced.matches && !document.hidden && !stage.matches('.cameraMoving, .grabbing, .overview')) {
      card.querySelector('.tile').classList.add('justReady');
    }
  }
  function unobserve(card) {
    observer.unobserve(card);
    if (visible.delete(card)) syncMotion();
  }
  return {observe:card => observer.observe(card), unobserve, resize, showResult};
}
