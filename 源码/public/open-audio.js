/** 重子工作台内置开源音乐/音效检索试听并加入画布弹窗。 */

function fmtDur(sec) {
  if (sec === null || sec === undefined || Number.isNaN(Number(sec))) return '--:--';
  const total = Math.round(Number(sec));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function openAudioModal({state, pop, request, mutate, focusNode, toast, safe, pos}) {
  if (!state.board) return toast('请先选择或创建画布');
  const boardId = state.board;
  let kind = 'music';
  let tracks = [];
  let activeId = '';

  pop(
    '开源音乐与音效库',
    `<div class="oaPanel">
      <div class="oaBar">
        <input id="oaQuery" type="text" placeholder="输入中文或英文，例如：科幻 悬疑 氛围、雨声 雷声、极简 钢琴…" autofocus>
        <button type="button" class="primary" id="oaSearchBtn">检索</button>
      </div>
      <div class="oaFilters">
        <div class="oaTabs" role="tablist">
          <button type="button" class="oaTab on" data-kind="music">背景音乐</button>
          <button type="button" class="oaTab" data-kind="sfx">音效 / 拟音</button>
          <button type="button" class="oaTab" data-kind="all">全部</button>
        </div>
        <label class="oaCheck"><input type="checkbox" id="oaCommercial" checked>仅商用安全（CC0 / PD / CC-BY）</label>
      </div>
      <div class="oaChips">
        <button type="button" class="oaChip" data-k="music" data-q="科幻 悬疑 氛围">科幻悬疑</button>
        <button type="button" class="oaChip" data-k="music" data-q="极简 钢琴 悲伤">极简钢琴</button>
        <button type="button" class="oaChip" data-k="music" data-q="史诗 管弦 预告片">史诗预告</button>
        <button type="button" class="oaChip" data-k="music" data-q="宣传片 温暖 科技感">宣传科技</button>
        <button type="button" class="oaChip" data-k="sfx" data-q="雨声 雷声">雨夜雷声</button>
        <button type="button" class="oaChip" data-k="sfx" data-q="心跳 紧张">心跳紧张</button>
        <button type="button" class="oaChip" data-k="sfx" data-q="转场 低频冲击">转场重击</button>
      </div>
      <div class="oaMeta muted" id="oaMeta">聚合 Openverse（Freesound / Jamendo）、Wikimedia Commons、ccMixter、Internet Archive（免 Key 直通）。</div>
      <div class="oaList" id="oaList"><p class="muted oaEmpty">输入画面情绪或音效关键词，试听后一键加入当前画布。</p></div>
      <div class="oaPlayerBox" id="oaPlayerBox" hidden>
        <div class="oaNow" id="oaNow"></div>
        <audio id="oaPlayer" controls preload="none"></audio>
      </div>
    </div>`,
    true,
  );

  const root = document.querySelector('#modalContent');
  const qInput = root.querySelector('#oaQuery');
  const searchBtn = root.querySelector('#oaSearchBtn');
  const commCheck = root.querySelector('#oaCommercial');
  const metaEl = root.querySelector('#oaMeta');
  const listEl = root.querySelector('#oaList');
  const playerBox = root.querySelector('#oaPlayerBox');
  const nowEl = root.querySelector('#oaNow');
  const player = root.querySelector('#oaPlayer');

  const dialog = document.querySelector('#dialog');
  const stopAudio = () => {
    player.pause();
    player.removeAttribute('src');
    player.load();
  };
  dialog.addEventListener('close', stopAudio, {once: true});

  function setKind(next) {
    kind = next;
    for (const b of root.querySelectorAll('.oaTab')) b.classList.toggle('on', b.dataset.kind === kind);
  }

  function render() {
    if (!tracks.length) {
      listEl.innerHTML = '<p class="muted oaEmpty">未找到匹配音频，请尝试更换或精简关键词。</p>';
      return;
    }
    listEl.innerHTML = tracks
      .map((t, i) => {
        const playing = activeId === t.id;
        const badgeCls = t.license_code === 'CC0' || t.license_code === 'PD' ? 'oaLicFree' : 'oaLicBy';
        const attrNote = t.attribution_required ? '需署名' : '免署名';
        return `<div class="oaRow${playing ? ' playing' : ''}">
          <button type="button" class="oaPlay" data-play="${i}" title="在线试听">▶</button>
          <div class="oaInfo">
            <strong>${safe(t.title)}</strong>
            <div class="oaSub">
              <span class="oaTag ${badgeCls}">${safe(t.license_code)} · ${attrNote}</span>
              <span class="oaTag">${safe((t.file_format || '').toUpperCase())}</span>
              <span>${fmtDur(t.duration_sec)}</span>
              ${t.bpm ? `<span>${t.bpm} BPM</span>` : ''}
              <span>${safe(t.creator)}</span>
              <span>${safe(t.provider_label)}</span>
            </div>
          </div>
          <button type="button" class="secondary oaAdd" data-add="${i}">加入画布</button>
        </div>`;
      })
      .join('');
  }

  async function doSearch() {
    const q = qInput.value.trim();
    if (!q) return toast('请先输入关键词');
    searchBtn.disabled = true;
    metaEl.textContent = `正在并发检索「${q}」…`;
    listEl.innerHTML = '<p class="muted oaEmpty">检索中…</p>';
    try {
      const qs = new URLSearchParams({
        q,
        kind,
        commercial: commCheck.checked ? '1' : '0',
        limit: '12',
      });
      const res = await request('/api/open-audio/search?' + qs.toString());
      tracks = res.results || [];
      const counts = Object.entries(res.source_counts || {})
        .map(([k, v]) => `${k}:${v}`)
        .join(' · ');
      const extText = res.translated_query !== res.raw_query ? `（扩译：${res.translated_query}）` : '';
      metaEl.textContent = `找到 ${tracks.length} 条${extText}  |  ${counts}`;
      render();
    } catch (err) {
      metaEl.textContent = '检索失败：' + err.message;
      listEl.innerHTML = `<p class="error oaEmpty">${safe(err.message)}</p>`;
    } finally {
      searchBtn.disabled = false;
    }
  }

  listEl.onclick = async (e) => {
    const playBtn = e.target.closest('[data-play]');
    if (playBtn) {
      const t = tracks[Number(playBtn.dataset.play)];
      if (!t) return;
      activeId = t.id;
      playerBox.hidden = false;
      nowEl.textContent = `${t.title} · ${t.provider_label} · ${t.license_code}`;
      player.src = '/api/open-audio/stream?url=' + encodeURIComponent(t.preview_url || t.download_url);
      player.play().catch(() => {});
      render();
      return;
    }
    const addBtn = e.target.closest('[data-add]');
    if (addBtn) {
      const t = tracks[Number(addBtn.dataset.add)];
      if (!t) return;
      addBtn.disabled = true;
      addBtn.textContent = '下载中…';
      try {
        const res = await mutate(() =>
          request('/api/open-audio/add', 'POST', {
            board: boardId,
            track: t,
            convertM4a: true,
            x: pos?.x,
            y: pos?.y,
          }),
        );
        const created = res.added?.[0]?.node;
        addBtn.textContent = '已入画布 ✓';
        if (created && state.board === boardId) {
          focusNode(created);
          toast(`已加入画布：${created.title}`);
        }
      } catch (err) {
        addBtn.disabled = false;
        addBtn.textContent = '重试加入';
        toast('下载失败：' + err.message);
      }
    }
  };

  searchBtn.onclick = doSearch;
  qInput.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      doSearch();
    }
  };
  for (const tab of root.querySelectorAll('.oaTab')) tab.onclick = () => setKind(tab.dataset.kind);
  for (const chip of root.querySelectorAll('.oaChip')) {
    chip.onclick = () => {
      setKind(chip.dataset.k);
      qInput.value = chip.dataset.q;
      doSearch();
    };
  }
}
