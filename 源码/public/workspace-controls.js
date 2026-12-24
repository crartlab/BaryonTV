export function installWorkspaceControls(quickGenerate) {
  // WebKit otherwise focuses the enclosing canvas on mouse-down and dismisses
  // the node menu before the chosen item's click can run.
  document.getElementById('createMenu').addEventListener('mousedown', event => {
    if (event.button === 0 && event.target.closest('button')) event.preventDefault();
  });
  const toggle = document.getElementById('dashboardToggle');
  const menu = document.getElementById('dashboardMenu');
  const nav = toggle.parentElement;
  function setOpen(open) {
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  toggle.addEventListener('click', () => setOpen(menu.hidden));
  menu.addEventListener('click', event => {
    if (event.target.closest('a')) { setOpen(false); toggle.focus(); }
  });
  function dismissOutside(event) {
    if (!menu.hidden && !nav.contains(event.target)) setOpen(false);
  }
  document.addEventListener('pointerdown', dismissOutside, true);
  document.addEventListener('focusin', dismissOutside);
  nav.addEventListener('keydown', event => {
    // Keep canvas shortcuts from consuming Space, Escape or the arrow keys here.
    event.stopPropagation();
    if (event.key === 'Escape' && !menu.hidden) {
      event.preventDefault(); setOpen(false); toggle.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const links = [...menu.querySelectorAll('a')];
      const index = links.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? index + 1 : (index < 0 ? links.length - 1 : index - 1);
      links[(next + links.length) % links.length].focus();
    }
  });

  const trigger = document.getElementById('gen');
  const panel = document.getElementById('genMenu');
  const group = trigger.parentElement;
  const shortcuts = document.querySelector('#empty .startActions');
  function addShortcut(source) {
    const button=source.cloneNode(true);
    button.dataset.quick=source.dataset.create;
    delete button.dataset.create;
    panel.append(button);
  }
  // Keep both providers side by side in the header without widening the empty board.
  for (const source of shortcuts.querySelectorAll('button[data-quick]')) {
    if (source.dataset.quick === 'banana') {
      document.querySelectorAll('#createImage [data-create="banana"],#createImage [data-create="eva-banana"]').forEach(addShortcut);
      continue;
    }
    const button = source.cloneNode(true);
    button.setAttribute('role', 'menuitem');
    const label = document.createElement('small');
    label.textContent = source.dataset.model;
    button.append(label);
    panel.append(button);
  }
  document.querySelectorAll('#createMenu [data-create="midjourney"],#createMenu [data-create="stitch"]').forEach(addShortcut);
  let leaveTimer;
  function showQuick(open) {
    clearTimeout(leaveTimer);
    if (open && trigger.disabled) return;
    if (open && !menu.hidden) setOpen(false);
    panel.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
  }
  group.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'touch' && !event.buttons) showQuick(true);
  });
  group.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'touch' && !panel.matches(':focus-within')) {
      leaveTimer = setTimeout(() => showQuick(false), 160);
    }
  });
  trigger.addEventListener('click', event => {
    showQuick(true);
    if (!event.detail) panel.firstElementChild.focus();
  });
  function pick(event) {
    const button = event.target.closest('button[data-quick]');
    if (!button || event.currentTarget.closest('[hidden]')) return;
    showQuick(false);
    quickGenerate(button.dataset.quick,event.currentTarget===shortcuts);
  }
  panel.addEventListener('click', pick);
  shortcuts.addEventListener('click', pick);
  function dismissQuick(event) {
    if (!panel.hidden && !group.contains(event.target)) showQuick(false);
  }
  document.addEventListener('pointerdown', dismissQuick, true);
  document.addEventListener('focusin', dismissQuick);
  window.addEventListener('blur', () => showQuick(false));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    if (panel.contains(document.activeElement)) trigger.focus();
    showQuick(false);
  }, true);
  group.addEventListener('keydown', event => {
    event.stopPropagation();
    if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
    event.preventDefault();
    showQuick(true);
    const buttons = [...panel.children], i = buttons.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      event.key === 'ArrowDown' ? i + 1 : (i <= 0 ? buttons.length - 1 : i - 1);
    buttons[next % buttons.length].focus();
  });
}

// Browser hosts deliver available application shortcuts to the focused document.
if (!window.webkit?.messageHandlers?.workspaceFolders) {
  const commands = {',':'workspaceSettings', n:'addNode', N:'newProject', o:'upload', f:'navLib', '0':'fit'};
  window.addEventListener('keydown', event => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.defaultPrevented || event.isComposing) return;
    if (document.querySelector('dialog[open]') || event.target.closest('input,textarea,select,[contenteditable=true],.deskPanel,#nodeComposer')) return;
    const id = commands[event.key];
    if (id) { event.preventDefault(); document.getElementById(id).click(); }
  });
}
