// Each document has its own identity, including two windows opening the same URL.
export function boardPresence(element) {
  const platform = window.webkit?.messageHandlers?.workspaceFolders ? 'mac' : 'web';
  const local = platform === 'mac' ? '客户端' : '网页';
  const other = platform === 'mac' ? '网页版' : 'Mac 客户端';
  const session = crypto.randomUUID();
  let board = '', sequence = 0, timer, peer = null, paused = false;
  let message = '正在连接', issue = false;

  function draw() {
    let label = message, detail = message;
    if (message === '已同步' && board) {
      if (peer === null) {
        label = '确认双端状态中';
      } else if (peer) {
        label = '网页与客户端 · 同画布同步';
        detail = '网页版和 Mac 客户端已打开同一张画布。已保存的修改会在两端自动更新。';
      } else {
        label = local + '已连接';
        detail = '在' + other + '打开同一张画布，即可同步查看已保存的修改。';
      }
    }
    if (element.textContent !== label) element.textContent = label;
    element.title = detail;
    element.classList.toggle('issue', issue);
    element.classList.toggle('sharedBoard', label === '网页与客户端 · 同画布同步');
  }

  function send(id, serial, leaving = false) {
    return fetch('/api/presence', {
      method: 'POST', headers: {'Content-Type':'application/json', 'X-Canvas-Client':'1'},
      body: JSON.stringify({session, platform, board:id, sequence:serial, hidden:document.hidden}),
      keepalive: leaving, signal: AbortSignal.timeout(leaving ? 3000 : 6000)
    });
  }
  async function check() {
    clearTimeout(timer);
    if (!board || paused) return;
    const serial = ++sequence;
    try {
      const response = await send(board, serial);
      if (!response.ok) throw Error();
      const snapshot = await response.json();
      if (serial === sequence) peer = snapshot.peer;
    } catch {
      if (serial === sequence) peer = null;
    } finally {
      if (serial === sequence) {
        draw();
        timer = setTimeout(check, document.hidden ? 20000 : 3000);
      }
    }
  }
  function leave() {
    clearTimeout(timer);
    if (board) send('', ++sequence, true).catch(() => {});
    peer = null;
  }
  window.addEventListener('pagehide', () => { paused = true; leave(); });
  window.addEventListener('pageshow', event => {
    if (event.persisted) { paused = false; draw(); check(); }
  });
  document.addEventListener('visibilitychange', check);
  return {
    select(id) {
      id = id || '';
      if (id === board) return;
      if (!id) leave();
      board = id; peer = null;
      draw(); check();
    },
    status(text, problem = false) { message = text; issue = problem; draw(); }
  };
}
