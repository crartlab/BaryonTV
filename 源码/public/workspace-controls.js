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

  const shortcuts = document.querySelector('#empty .startActions');
  shortcuts.addEventListener('click', event => {
    const button = event.target.closest('button[data-quick]');
    if (button && !shortcuts.closest('[hidden]')) quickGenerate(button.dataset.quick, true);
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
