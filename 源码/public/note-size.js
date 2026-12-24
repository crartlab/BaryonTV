export const noteLimits = {minWidth:180, maxWidth:16384, minHeight:125, maxHeight:1048576};

export function applyNoteSize(card, {width, height}) {
  const tile = card.querySelector('.tile');
  card.style.width = Number.isFinite(width) ? width + 'px' : '';
  tile.style.height = Number.isFinite(height) ? height + 'px' : '';
  if (height === 'auto') card.dataset.noteHeight = 'auto';
  else if (Number.isFinite(height)) card.dataset.noteHeight = 'fixed';
  else delete card.dataset.noteHeight;
}

export function installNoteResize({world, getNode, select, zoom, save, report}) {
  let active = null, frame = 0;
  const saving = new Set();
  const handleOf = e => e.target.closest?.('.noteResize');
  const clamp = (value, min, max) => Math.max(min, Math.min(max, Math.round(value)));
  async function commit(card, node, size) {
    saving.add(node.id);
    try {
      await save(node, size);
    } catch (error) {
      if (card.isConnected) applyNoteSize(card, getNode(node.id) || node);
      report(error.message);
    } finally {
      saving.delete(node.id);
    }
  }
  function fit(card) {
    const node = getNode(card.dataset.id);
    if (!node || saving.has(node.id) || node.height === 'auto') return;
    select(node.id);
    applyNoteSize(card, {...node, height:'auto'});
    void commit(card, node, {height:'auto'});
  }
  function paint() {
    frame = 0;
    if (active && active.moved) applyNoteSize(active.card, active.size);
  }
  world.addEventListener('pointerdown', event => {
    const handle = handleOf(event);
    if (!handle || event.button !== 0 || !event.isPrimary || active) return;
    const card = handle.closest('.card'), node = getNode(card.dataset.id);
    if (!node || saving.has(node.id)) return;
    event.stopPropagation();
    select(node.id);
    active = {card, node, handle, id:event.pointerId, x:event.clientX, y:event.clientY,
      width:card.offsetWidth, height:card.querySelector('.tile').offsetHeight, zoom:zoom(), moved:false};
    handle.setPointerCapture(event.pointerId);
  });
  function measure(event) {
    const dx = event.clientX - active.x, dy = event.clientY - active.y;
    if (!active.moved && Math.max(Math.abs(dx), Math.abs(dy)) < 3) return;
    active.moved = true;
    active.size = {
      width:clamp(active.width + dx / active.zoom, noteLimits.minWidth, noteLimits.maxWidth),
      height:clamp(active.height + dy / active.zoom, noteLimits.minHeight, noteLimits.maxHeight)
    };
  }
  world.addEventListener('pointermove', event => {
    if (active?.id !== event.pointerId) return;
    measure(event);
    if (active.moved && !frame) frame = requestAnimationFrame(paint);
  });
  function finish(event) {
    if (!active || (event.pointerId !== undefined && event.pointerId !== active.id)) return;
    if (event.type === 'pointerup') measure(event);
    const gesture = active;
    active = null;
    cancelAnimationFrame(frame);
    frame = 0;
    if (gesture.handle.hasPointerCapture(gesture.id)) gesture.handle.releasePointerCapture(gesture.id);
    if (event.type !== 'pointerup') {
      if (gesture.moved) applyNoteSize(gesture.card, getNode(gesture.node.id) || gesture.node);
    } else if (gesture.moved) {
      applyNoteSize(gesture.card, gesture.size);
      void commit(gesture.card, gesture.node, gesture.size);
    } else {
      fit(gesture.card);
    }
  }
  world.addEventListener('pointerup', finish);
  world.addEventListener('pointercancel', finish);
  document.addEventListener('lostpointercapture', finish);
  window.addEventListener('blur', finish);
  world.addEventListener('click', event => {
    const handle = handleOf(event);
    if (handle && event.detail === 0) fit(handle.closest('.card'));
  });
  return {active:() => Boolean(active)};
}
