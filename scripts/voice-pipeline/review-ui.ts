export function buildReviewHtml(streamId: string): string {
  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Voice Review — ${streamId} | wisekai.cc</title>
  <style>
    :root {
      --bg: #0f1016;
      --surface: #171923;
      --surface-2: #1f2230;
      --line: #2d3145;
      --ink: #eef0f7;
      --muted: #98a0b8;
      --accent: #a78bfa;
      --accent-strong: #8b5cf6;
      --ok: #34d399;
      --warn: #fbbf24;
      --danger: #f87171;
      --start-col: #34d399;
      --end-col: #f472b6;
      --radius: 10px;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      height: 100%;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif;
      font-size: 14px;
    }
    button, input, select {
      font: inherit;
      color: inherit;
    }
    button {
      cursor: pointer;
      border: 1px solid var(--line);
      background: var(--surface-2);
      border-radius: 7px;
      padding: 6px 11px;
      transition: background 0.12s, border-color 0.12s;
    }
    button:hover { border-color: var(--accent); background: #272b3d; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    button.primary {
      background: var(--accent-strong);
      border-color: var(--accent-strong);
      color: #fff;
      font-weight: 600;
    }
    button.primary:hover { background: #7c3aed; }
    button.ok { border-color: #10b981; color: var(--ok); }
    button.ok.active { background: #065f46; color: #ecfdf5; }
    button.danger { border-color: #ef4444; color: var(--danger); }
    button.danger.active { background: #7f1d1d; color: #fef2f2; }

    .app {
      display: grid;
      grid-template-rows: 56px 1fr;
      height: 100vh;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 0 18px;
      border-bottom: 1px solid var(--line);
      background: var(--surface);
    }
    .header-left {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      background: rgba(167, 139, 250, 0.16);
      color: var(--accent);
      white-space: nowrap;
    }
    .stream-title {
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 46vw;
    }
    .header-right {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .save-indicator {
      font-size: 12px;
      color: var(--muted);
    }

    .main {
      display: grid;
      grid-template-columns: 330px 1fr;
      min-height: 0;
    }
    aside {
      border-right: 1px solid var(--line);
      background: var(--surface);
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .list-controls {
      padding: 10px 12px;
      border-bottom: 1px solid var(--line);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .filter-tabs {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 4px;
    }
    .filter-tabs button {
      padding: 4px 6px;
      font-size: 12px;
    }
    .filter-tabs button.active {
      background: rgba(167, 139, 250, 0.22);
      border-color: var(--accent);
      color: #fff;
    }
    .list-actions {
      display: flex;
      gap: 6px;
    }
    .list-actions button {
      flex: 1;
      font-size: 12px;
      padding: 5px 8px;
    }
    .cand-list {
      overflow-y: auto;
      flex: 1;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .cand-item {
      text-align: left;
      width: 100%;
      padding: 9px 10px;
      border-radius: 8px;
      border: 1px solid var(--line);
      background: var(--bg);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .cand-item.selected {
      border-color: var(--accent);
      background: rgba(139, 92, 246, 0.14);
    }
    .cand-item.approved { border-left: 3px solid var(--ok); }
    .cand-item.rejected { border-left: 3px solid var(--danger); opacity: 0.6; }
    .cand-item.pending { border-left: 3px solid var(--muted); }
    .cand-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .cand-text {
      font-weight: 600;
      font-size: 13px;
      line-height: 1.35;
      color: var(--ink);
    }
    .conf-pill {
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
    }
    .conf-high { background: rgba(52, 211, 153, 0.16); color: var(--ok); }
    .conf-mid { background: rgba(251, 191, 36, 0.16); color: var(--warn); }
    .conf-low { background: rgba(248, 113, 113, 0.16); color: var(--danger); }

    .editor {
      overflow-y: auto;
      padding: 18px 22px 40px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: var(--radius);
      padding: 14px 16px;
    }
    .wave-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 10px;
    }
    .wave-wrap {
      position: relative;
      width: 100%;
      height: 170px;
      background: #0b0c12;
      border: 1px solid var(--line);
      border-radius: 8px;
      overflow: hidden;
      user-select: none;
    }
    canvas#wave {
      display: block;
      width: 100%;
      height: 100%;
      cursor: crosshair;
      touch-action: none;
    }
    .wave-status {
      position: absolute;
      top: 8px;
      left: 10px;
      font-size: 11px;
      color: var(--muted);
      background: rgba(11, 12, 18, 0.78);
      padding: 2px 7px;
      border-radius: 5px;
      pointer-events: none;
    }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin-top: 12px;
    }
    .nudge-group {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 6px;
      border-radius: 8px;
      background: var(--bg);
      border: 1px solid var(--line);
      font-size: 12px;
    }
    .nudge-group span { color: var(--muted); margin-right: 2px; }
    .nudge-group button { padding: 3px 7px; font-size: 12px; }

    .form-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }
    .field {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .field.full { grid-column: 1 / -1; }
    .field label {
      font-size: 12px;
      color: var(--muted);
      font-weight: 500;
    }
    .field input[type="text"],
    .field input[type="number"] {
      width: 100%;
      padding: 8px 10px;
      border-radius: 7px;
      border: 1px solid var(--line);
      background: var(--bg);
      color: var(--ink);
    }
    .field input:focus {
      outline: none;
      border-color: var(--accent);
    }
    .tags-wrap {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .tag-chip {
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 12px;
      border: 1px solid var(--line);
      background: var(--bg);
      color: var(--muted);
    }
    .tag-chip.selected {
      background: rgba(139, 92, 246, 0.24);
      border-color: var(--accent);
      color: #fff;
    }
    .diag-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 8px;
      font-size: 12px;
    }
    .diag-box {
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: 7px;
      padding: 8px 10px;
    }
    .diag-box .k { color: var(--muted); font-size: 11px; }
    .diag-box .v { font-weight: 600; margin-top: 2px; font-variant-numeric: tabular-nums; }
    .warn-list {
      margin-top: 8px;
      color: var(--warn);
      font-size: 12px;
    }
    .shortcut-bar {
      font-size: 11px;
      color: var(--muted);
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
    }
    kbd {
      background: var(--surface-2);
      border: 1px solid var(--line);
      border-radius: 4px;
      padding: 1px 5px;
      font-size: 11px;
      color: var(--ink);
    }

    dialog {
      background: var(--surface);
      color: var(--ink);
      border: 1px solid var(--line);
      border-radius: 12px;
      padding: 18px 20px;
      max-width: 640px;
      width: 92vw;
    }
    dialog::backdrop { background: rgba(0, 0, 0, 0.65); }
    .modal-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      margin-top: 14px;
    }
    .code-box {
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: 7px;
      padding: 10px 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-all;
    }
    .transcript-results {
      max-height: 360px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-top: 10px;
    }
    .tr-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      padding: 7px 10px;
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: 7px;
      font-size: 12px;
    }
    @media (max-width: 860px) {
      .app {
        height: auto;
        min-height: 100dvh;
        grid-template-rows: auto 1fr;
      }
      header {
        flex-wrap: wrap;
        padding: 10px 12px;
      }
      .stream-title { max-width: 60vw; }
      .main { grid-template-columns: 1fr; }
      aside {
        max-height: 34vh;
        border-right: none;
        border-bottom: 1px solid var(--line);
      }
      .editor { padding: 12px 12px 32px; }
      .form-grid { grid-template-columns: 1fr; }
      .shortcut-bar { display: none; }
    }
  </style>
</head>
<body>
  <div class="app">
    <header>
      <div class="header-left">
        <select id="streamSwitcher" aria-label="配信切替" style="display:none;background:var(--surface-2);border:1px solid var(--line);border-radius:7px;padding:4px 8px;font-size:12px;font-weight:600;color:var(--accent)"></select>
        <span class="badge" id="streamBadge">${streamId}</span>
        <span class="stream-title" id="streamTitle">Loading...</span>
      </div>
      <div class="header-right">
        <span class="save-indicator" id="saveIndicator">読込中...</span>
        <button id="btnExport" class="primary">YAMLに書き出し</button>
      </div>
    </header>

    <div class="main">
      <aside>
        <div class="list-controls">
          <div class="filter-tabs" id="filterTabs">
            <button data-filter="all" class="active">全て (<span id="cntAll">0</span>)</button>
            <button data-filter="approved">採用 (<span id="cntOk">0</span>)</button>
            <button data-filter="pending">未 (<span id="cntPend">0</span>)</button>
            <button data-filter="rejected">却下 (<span id="cntRej">0</span>)</button>
          </div>
          <div class="list-actions">
            <button id="btnAddManual">＋ 手動追加</button>
            <button id="btnSearchTranscript">📝 字幕から追加</button>
          </div>
        </div>
        <div class="cand-list" id="candList"></div>
      </aside>

      <section class="editor" id="editorPane">
        <div class="card">
          <div class="wave-header">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <strong id="activeHeading">候補を選択してください</strong>
              <span class="badge" id="activeTimeRange">--</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px">
              <span style="font-size:12px;color:var(--muted)">表示幅:</span>
              <button class="pad-btn" data-pad="1.5">±1.5s</button>
              <button class="pad-btn primary" data-pad="3">±3s</button>
              <button class="pad-btn" data-pad="6">±6s</button>
            </div>
          </div>

          <div class="wave-wrap">
            <canvas id="wave"></canvas>
            <div class="wave-status" id="waveStatus">音声読込待ち</div>
          </div>

          <div class="toolbar">
            <button id="btnPlay" class="primary">▶ 選択範囲 (Space)</button>
            <button id="btnPlayCtx">▶ 前後+1.5s (C)</button>
            <button id="btnLoop">🔁 ループ: OFF</button>
            <button id="btnSnap">✨ 音響エッジ再スナップ</button>
            <div style="flex:1"></div>
            <button id="btnApprove" class="ok">✅ 採用して次へ (A)</button>
            <button id="btnPending">⏸ 保留</button>
            <button id="btnReject" class="danger">✕ 却下して次へ (X)</button>
          </div>

          <div class="toolbar" style="margin-top:8px">
            <div class="nudge-group">
              <span style="color:var(--start-col)">開始</span>
              <button data-nudge="start" data-delta="-0.2">-0.2</button>
              <button data-nudge="start" data-delta="-0.05">-0.05</button>
              <button data-nudge="start" data-delta="0.05">+0.05</button>
              <button data-nudge="start" data-delta="0.2">+0.2</button>
            </div>
            <div class="nudge-group">
              <span style="color:var(--end-col)">終了</span>
              <button data-nudge="end" data-delta="-0.2">-0.2</button>
              <button data-nudge="end" data-delta="-0.05">-0.05</button>
              <button data-nudge="end" data-delta="0.05">+0.05</button>
              <button data-nudge="end" data-delta="0.2">+0.2</button>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="form-grid">
            <div class="field full">
              <label for="inpText">セリフ本文 (text)</label>
              <input id="inpText" type="text" placeholder="例: 喉が死んでる" />
            </div>
            <div class="field full">
              <label for="inpRuby">よみ (ruby・ひらがな)</label>
              <input id="inpRuby" type="text" placeholder="例: のどがしんでる" />
            </div>
            <div class="field">
              <label for="inpStart">開始秒 (start)</label>
              <input id="inpStart" type="number" step="0.05" min="0" />
            </div>
            <div class="field">
              <label for="inpDuration">長さ秒 (duration)</label>
              <input id="inpDuration" type="number" step="0.05" min="0.2" />
            </div>
            <div class="field">
              <label for="inpGain">音量補正 gain (dB): <strong id="gainVal">0 dB</strong></label>
              <input id="inpGain" type="range" min="-6" max="12" step="1" value="0" />
            </div>
            <div class="field">
              <label>タグ (tags)</label>
              <div class="tags-wrap" id="tagsWrap"></div>
            </div>
          </div>
        </div>

        <div class="card">
          <div style="font-weight:600;margin-bottom:8px;font-size:13px">アラインメント診断</div>
          <div class="diag-grid" id="diagGrid"></div>
          <div class="warn-list" id="warnList"></div>
          <div style="margin-top:8px;font-size:12px;color:var(--muted)" id="ctxBox"></div>
        </div>

        <div class="shortcut-bar">
          <span><kbd>Space</kbd> 再生/停止</span>
          <span><kbd>C</kbd> 前後+1.5s試聴</span>
          <span><kbd>A</kbd> 採用→次</span>
          <span><kbd>X</kbd> 却下→次</span>
          <span><kbd>J</kbd>/<kbd>K</kbd> 次/前</span>
          <span><kbd>←</kbd>/<kbd>→</kbd> 開始 ±0.05s</span>
          <span><kbd>[</kbd>/<kbd>]</kbd> 終了 ±0.05s (<kbd>Shift</kbd>で±0.2s)</span>
        </div>
      </section>
    </div>
  </div>

  <!-- Export modal -->
  <dialog id="exportDialog">
    <h3 style="margin:0 0 10px">YAML に書き出し</h3>
    <p style="margin:0 0 10px;color:var(--muted);font-size:13px" id="exportSummary"></p>
    <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">
      <label><input type="radio" name="exportMode" value="merge" checked /> 既存のボイスとマージ（同じセリフは重複追加せず更新）</label>
      <label><input type="radio" name="exportMode" value="replace" /> このレビューの採用候補で YAML を置き換える</label>
      <label><input type="checkbox" id="chkIncludePending" /> 「未確認」の候補も一緒に含める</label>
    </div>
    <div id="exportResultArea" style="display:none;margin-top:10px">
      <div style="color:var(--ok);font-weight:600;margin-bottom:6px" id="exportDoneMsg"></div>
      <div class="code-box" id="syncCmdBox"></div>
    </div>
    <div class="modal-actions">
      <button id="btnCloseExport">閉じる</button>
      <button id="btnDoExport" class="primary">書き出す</button>
    </div>
  </dialog>

  <!-- Transcript search modal -->
  <dialog id="transcriptDialog">
    <h3 style="margin:0 0 10px">文字起こしから候補を追加</h3>
    <div style="display:flex;gap:8px">
      <input id="inpTrQuery" type="text" placeholder="キーワードで検索（空欄で先頭50件）" style="flex:1;padding:7px 10px;border-radius:7px;border:1px solid var(--line);background:var(--bg)" />
      <button id="btnTrSearch" class="primary">検索</button>
    </div>
    <div class="transcript-results" id="trResults"></div>
    <div class="modal-actions">
      <button id="btnCloseTr">閉じる</button>
    </div>
  </dialog>

  <script>
    const state = {
      streamId: ${JSON.stringify(streamId)},
      workspaces: [],
      meta: null,
      candidates: [],
      tags: [],
      hasAudio: false,
      yamlPath: '',
      existingVoicesCount: 0,
      selectedIdx: 0,
      filter: 'all',
      windowPadSec: 3,
      loop: false,
      saveTimer: null,
    };

    function apiUrl(base, extraParams) {
      const sp = new URLSearchParams(extraParams || {});
      if (state.streamId) sp.set('stream', state.streamId);
      return base + '?' + sp.toString();
    }

    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    let currentBuffer = null;
    let currentWinStart = 0;
    let currentWinDur = 0;
    let activeSource = null;
    let playStartedAtCtx = 0;
    let playOffsetInWin = 0;
    let playEndInWin = 0;
    let rafId = null;
    let dragMode = null; // 'start' | 'end' | 'move' | null
    let dragInitX = 0;
    let dragInitStart = 0;
    let dragInitDur = 0;
    let audioAbort = null;

    const $ = (id) => document.getElementById(id);
    const waveCanvas = $('wave');
    const waveCtx = waveCanvas.getContext('2d');

    function fmtHms(sec) {
      const s = Math.max(0, sec);
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const rem = (s % 60).toFixed(2).padStart(5, '0');
      return h > 0 ? h + ':' + String(m).padStart(2, '0') + ':' + rem : String(m).padStart(2, '0') + ':' + rem;
    }

    function round2(n) { return Math.round(Math.max(0, n) * 100) / 100; }

    function renderWorkspaceSwitcher() {
      const sel = $('streamSwitcher');
      if (!state.workspaces || state.workspaces.length <= 1) {
        sel.style.display = 'none';
        $('streamBadge').style.display = 'inline-flex';
        return;
      }
      sel.style.display = 'inline-block';
      $('streamBadge').style.display = 'none';
      sel.innerHTML = '';
      state.workspaces.forEach((ws) => {
        const opt = document.createElement('option');
        opt.value = ws.id;
        const done = ws.exportedCount > 0 ? ' ✓' + ws.exportedCount : '';
        opt.textContent = ws.shortTitle + ' (' + ws.approvedCount + '/' + ws.totalCount + done + ')';
        if (ws.id === state.streamId) opt.selected = true;
        sel.appendChild(opt);
      });
    }

    async function loadStream(targetStreamId) {
      stopPlayback();
      if (targetStreamId) state.streamId = targetStreamId;
      $('saveIndicator').textContent = '読込中...';
      const res = await fetch(apiUrl('/api/state'));
      const data = await res.json();
      state.streamId = data.streamId || state.streamId;
      state.workspaces = data.workspaces || [];
      state.meta = data.meta;
      state.candidates = data.candidates || [];
      state.tags = data.tags || [];
      state.hasAudio = !!data.hasAudio;
      state.yamlPath = data.yamlPath || '';
      state.existingVoicesCount = data.existingVoicesCount || 0;
      state.selectedIdx = 0;

      document.title = 'Voice Review — ' + state.streamId + ' | wisekai.cc';
      $('streamBadge').textContent = state.meta.shortTitle || state.meta.id;
      $('streamTitle').textContent = state.meta.title || state.meta.id;
      $('saveIndicator').textContent = '同期済み';
      renderWorkspaceSwitcher();

      renderList();
      if (state.candidates.length > 0) {
        selectCandidate(0);
      } else {
        currentBuffer = null;
        drawWaveform();
        $('activeHeading').textContent = '候補がありません（「手動追加」または「字幕から追加」してください）';
      }
    }

    $('streamSwitcher').addEventListener('change', (e) => {
      loadStream(e.target.value);
    });

    async function loadInitial() {
      const fromUrl = new URLSearchParams(location.search).get('stream');
      await loadStream(fromUrl || state.streamId);
    }

    function scheduleSave() {
      $('saveIndicator').textContent = '保存中...';
      if (state.saveTimer) clearTimeout(state.saveTimer);
      state.saveTimer = setTimeout(async () => {
        try {
          await fetch(apiUrl('/api/save'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ candidates: state.candidates }),
          });
          $('saveIndicator').textContent = '保存済み ' + new Date().toLocaleTimeString('ja-JP');
        } catch (e) {
          $('saveIndicator').textContent = '保存エラー';
        }
      }, 280);
    }

    function renderCounts() {
      const all = state.candidates.length;
      const ok = state.candidates.filter((c) => c.status === 'approved').length;
      const pend = state.candidates.filter((c) => c.status === 'pending').length;
      const rej = state.candidates.filter((c) => c.status === 'rejected').length;
      $('cntAll').textContent = all;
      $('cntOk').textContent = ok;
      $('cntPend').textContent = pend;
      $('cntRej').textContent = rej;
    }

    function renderList() {
      renderCounts();
      const container = $('candList');
      container.innerHTML = '';
      state.candidates.forEach((c, idx) => {
        if (state.filter !== 'all' && c.status !== state.filter) return;
        const btn = document.createElement('button');
        btn.className = 'cand-item ' + c.status + (idx === state.selectedIdx ? ' selected' : '');
        const conf = c.alignment?.confidence ?? 0;
        const confCls = conf >= 0.72 ? 'conf-high' : conf >= 0.45 ? 'conf-mid' : 'conf-low';
        const hasWarn = (c.alignment?.warnings?.length ?? 0) > 0;
        const icon = c.status === 'approved' ? '✅' : c.status === 'rejected' ? '✕' : '•';
        btn.innerHTML =
          '<div class="cand-top">' +
          '<span>' + icon + ' #' + String(idx + 1).padStart(2, '0') + ' · ' + fmtHms(c.start) + ' (' + c.duration.toFixed(2) + 's)</span>' +
          '<span class="conf-pill ' + confCls + '">' + Math.round(conf * 100) + '%' + (hasWarn ? ' ⚠' : '') + '</span>' +
          '</div>' +
          '<div class="cand-text"></div>';
        btn.querySelector('.cand-text').textContent = c.text || '(無題)';
        btn.addEventListener('click', () => selectCandidate(idx));
        container.appendChild(btn);
      });
    }

    function getActive() {
      return state.candidates[state.selectedIdx] || null;
    }

    function selectCandidate(idx) {
      if (idx < 0 || idx >= state.candidates.length) return;
      stopPlayback();
      state.selectedIdx = idx;
      renderList();
      renderEditor();
      loadAudioWindow();
    }

    function renderEditor() {
      const c = getActive();
      if (!c) return;
      $('activeHeading').textContent = '#' + String(state.selectedIdx + 1).padStart(2, '0') + ' ' + c.text;
      $('activeTimeRange').textContent =
        fmtHms(c.start) + ' → ' + fmtHms(c.start + c.duration) + ' (' + c.duration.toFixed(2) + 's)';

      $('inpText').value = c.text;
      $('inpRuby').value = c.ruby;
      $('inpStart').value = c.start;
      $('inpDuration').value = c.duration;
      $('inpGain').value = c.gain ?? 0;
      $('gainVal').textContent = (c.gain > 0 ? '+' : '') + (c.gain ?? 0) + ' dB';

      $('btnApprove').classList.toggle('active', c.status === 'approved');
      $('btnReject').classList.toggle('active', c.status === 'rejected');

      // Render tags
      const tagsWrap = $('tagsWrap');
      tagsWrap.innerHTML = '';
      state.tags.forEach((t) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        const active = (c.tags || []).includes(t.id);
        chip.className = 'tag-chip' + (active ? ' selected' : '');
        chip.textContent = t.title;
        chip.addEventListener('click', () => {
          const set = new Set(c.tags || []);
          if (set.has(t.id)) set.delete(t.id); else set.add(t.id);
          c.tags = Array.from(set);
          renderEditor();
          scheduleSave();
        });
        tagsWrap.appendChild(chip);
      });

      // Diagnostics
      const a = c.alignment || {};
      const diagItems = [
        ['バックエンド', a.backend || 'none'],
        ['信頼度', Math.round((a.confidence || 0) * 100) + '%'],
        ['開始補正量', (a.shiftStartMs >= 0 ? '+' : '') + (a.shiftStartMs ?? 0) + ' ms'],
        ['終了補正量', (a.shiftEndMs >= 0 ? '+' : '') + (a.shiftEndMs ?? 0) + ' ms'],
        ['ノイズフロア', a.noiseFloorDb != null ? a.noiseFloorDb + ' dB' : '--'],
        ['推奨 gain', a.recommendedGainDb != null ? (a.recommendedGainDb > 0 ? '+' : '') + a.recommendedGainDb + ' dB' : '--'],
      ];
      $('diagGrid').innerHTML = diagItems
        .map(([k, v]) => '<div class="diag-box"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>')
        .join('');
      $('warnList').textContent = a.warnings?.length ? '⚠ ' + a.warnings.join(' / ') : '';
      $('ctxBox').textContent = c.contextText ? '前後文脈: ' + c.contextText : (c.reason ? '選定理由: ' + c.reason : '');
      drawWaveform();
    }

    async function loadAudioWindow() {
      const c = getActive();
      if (!c) return;
      if (!state.hasAudio) {
        $('waveStatus').textContent = '音声ファイル未取得（--audio または yt-dlp 取得後に波形表示されます）';
        currentBuffer = null;
        drawWaveform();
        return;
      }

      if (audioAbort) audioAbort.abort();
      audioAbort = new AbortController();

      const winStart = Math.max(0, round2(c.start - state.windowPadSec));
      const winDur = round2(c.duration + state.windowPadSec * 2);
      currentWinStart = winStart;
      currentWinDur = winDur;
      $('waveStatus').textContent = '波形読込中...';

      try {
        const url = apiUrl('/api/audio', { start: winStart, duration: winDur });
        const res = await fetch(url, { signal: audioAbort.signal });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const arrBuf = await res.arrayBuffer();
        currentBuffer = await audioCtx.decodeAudioData(arrBuf);
        currentWinDur = currentBuffer.duration;
        $('waveStatus').textContent = 'ドラッグで開始(緑)/終了(桃)を微調整 · ダブルクリックで再生';
        drawWaveform();
      } catch (e) {
        if (e.name !== 'AbortError') {
          $('waveStatus').textContent = '音声読込エラー: ' + e.message;
        }
      }
    }

    function stopPlayback() {
      if (activeSource) {
        try { activeSource.stop(); } catch {}
        activeSource.disconnect();
        activeSource = null;
      }
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      drawWaveform();
    }

    async function playRange(absStart, absEnd) {
      if (!currentBuffer) return;
      if (audioCtx.state === 'suspended') {
        try { await audioCtx.resume(); } catch {}
      }
      stopPlayback();

      const c = getActive();
      const offset = Math.max(0, Math.min(currentBuffer.duration - 0.05, absStart - currentWinStart));
      const dur = Math.max(0.05, Math.min(currentBuffer.duration - offset, absEnd - (currentWinStart + offset)));

      const src = audioCtx.createBufferSource();
      src.buffer = currentBuffer;
      const gainNode = audioCtx.createGain();
      const db = c?.gain ?? 0;
      gainNode.gain.value = Math.pow(10, db / 20);
      src.connect(gainNode);
      gainNode.connect(audioCtx.destination);

      playOffsetInWin = offset;
      playEndInWin = offset + dur;
      playStartedAtCtx = audioCtx.currentTime;
      activeSource = src;

      src.onended = () => {
        if (activeSource === src) {
          activeSource = null;
          if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
          drawWaveform();
          if (state.loop && c) {
            playRange(c.start, c.start + c.duration);
          }
        }
      };

      src.start(0, offset, dur);
      const tick = () => {
        drawWaveform();
        if (activeSource === src) {
          rafId = requestAnimationFrame(tick);
        }
      };
      rafId = requestAnimationFrame(tick);
    }

    function drawWaveform() {
      const rect = waveCanvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));
      if (waveCanvas.width !== w * dpr || waveCanvas.height !== h * dpr) {
        waveCanvas.width = w * dpr;
        waveCanvas.height = h * dpr;
      }
      waveCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      waveCtx.clearRect(0, 0, w, h);

      const c = getActive();
      const winDur = Math.max(0.5, currentWinDur || (c ? c.duration + state.windowPadSec * 2 : 6));
      const secToX = (absSec) => ((absSec - currentWinStart) / winDur) * w;

      // Ruler grid (0.5s)
      waveCtx.strokeStyle = 'rgba(255,255,255,0.06)';
      waveCtx.fillStyle = '#6c738f';
      waveCtx.font = '10px monospace';
      const firstTick = Math.ceil(currentWinStart * 2) / 2;
      for (let t = firstTick; t < currentWinStart + winDur; t += 0.5) {
        const x = secToX(t);
        waveCtx.beginPath();
        waveCtx.moveTo(x, 0);
        waveCtx.lineTo(x, h);
        waveCtx.stroke();
        if (Math.abs(t - Math.round(t)) < 0.01) {
          waveCtx.fillText(t.toFixed(0) + 's', x + 3, h - 5);
        }
      }

      // Waveform bars
      if (currentBuffer) {
        const ch = currentBuffer.getChannelData(0);
        const step = Math.max(1, Math.floor(ch.length / w));
        const midY = h * 0.5;
        waveCtx.fillStyle = '#6366f1';
        for (let x = 0; x < w; x++) {
          const startIdx = Math.floor((x / w) * ch.length);
          let min = 1, max = -1;
          for (let i = 0; i < step && startIdx + i < ch.length; i++) {
            const v = ch[startIdx + i];
            if (v < min) min = v;
            if (v > max) max = v;
          }
          const y1 = midY - max * (h * 0.42);
          const y2 = midY - min * (h * 0.42);
          waveCtx.fillRect(x, y1, 1, Math.max(1, y2 - y1));
        }
      }

      // Selected region
      if (c) {
        const x1 = secToX(c.start);
        const x2 = secToX(c.start + c.duration);
        waveCtx.fillStyle = 'rgba(167, 139, 250, 0.22)';
        waveCtx.fillRect(x1, 0, Math.max(2, x2 - x1), h);

        // Coarse original marker (dashed)
        if (c.alignment?.coarseStart != null) {
          const cx1 = secToX(c.alignment.coarseStart);
          const cx2 = secToX(c.alignment.coarseEnd);
          waveCtx.save();
          waveCtx.setLineDash([4, 3]);
          waveCtx.strokeStyle = 'rgba(251, 191, 36, 0.55)';
          waveCtx.lineWidth = 1;
          waveCtx.beginPath();
          waveCtx.moveTo(cx1, 0); waveCtx.lineTo(cx1, h);
          waveCtx.moveTo(cx2, 0); waveCtx.lineTo(cx2, h);
          waveCtx.stroke();
          waveCtx.restore();
        }

        // Start handle (green)
        waveCtx.strokeStyle = '#34d399';
        waveCtx.lineWidth = 2.5;
        waveCtx.beginPath(); waveCtx.moveTo(x1, 0); waveCtx.lineTo(x1, h); waveCtx.stroke();
        waveCtx.fillStyle = '#34d399';
        waveCtx.fillRect(x1 - 5, 0, 10, 14);

        // End handle (pink)
        waveCtx.strokeStyle = '#f472b6';
        waveCtx.lineWidth = 2.5;
        waveCtx.beginPath(); waveCtx.moveTo(x2, 0); waveCtx.lineTo(x2, h); waveCtx.stroke();
        waveCtx.fillStyle = '#f472b6';
        waveCtx.fillRect(x2 - 5, 0, 10, 14);
      }

      // Playhead
      if (activeSource) {
        const elapsed = audioCtx.currentTime - playStartedAtCtx;
        const curSec = currentWinStart + Math.min(playEndInWin, playOffsetInWin + elapsed);
        const px = secToX(curSec);
        waveCtx.strokeStyle = '#ffffff';
        waveCtx.lineWidth = 1.5;
        waveCtx.beginPath(); waveCtx.moveTo(px, 0); waveCtx.lineTo(px, h); waveCtx.stroke();
      }
    }

    // Canvas pointer drag interactions
    function xToAbsSec(clientX) {
      const rect = waveCanvas.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      return currentWinStart + ratio * Math.max(0.5, currentWinDur);
    }

    waveCanvas.addEventListener('pointerdown', (e) => {
      const c = getActive();
      if (!c || !currentBuffer) return;
      const rect = waveCanvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const x1 = ((c.start - currentWinStart) / currentWinDur) * rect.width;
      const x2 = ((c.start + c.duration - currentWinStart) / currentWinDur) * rect.width;

      const hitRadius = e.pointerType === 'touch' ? 24 : 12;
      if (Math.abs(px - x1) <= hitRadius) dragMode = 'start';
      else if (Math.abs(px - x2) <= hitRadius) dragMode = 'end';
      else if (px > x1 && px < x2) dragMode = 'move';
      else {
        // Click outside: move nearest handle
        dragMode = Math.abs(px - x1) < Math.abs(px - x2) ? 'start' : 'end';
      }
      dragInitX = e.clientX;
      dragInitStart = c.start;
      dragInitDur = c.duration;
      waveCanvas.setPointerCapture(e.pointerId);
    });

    waveCanvas.addEventListener('pointermove', (e) => {
      const c = getActive();
      if (!c || !currentBuffer) return;
      const rect = waveCanvas.getBoundingClientRect();
      if (!dragMode) {
        const px = e.clientX - rect.left;
        const x1 = ((c.start - currentWinStart) / currentWinDur) * rect.width;
        const x2 = ((c.start + c.duration - currentWinStart) / currentWinDur) * rect.width;
        if (Math.abs(px - x1) <= 12 || Math.abs(px - x2) <= 12) waveCanvas.style.cursor = 'ew-resize';
        else if (px > x1 && px < x2) waveCanvas.style.cursor = 'grab';
        else waveCanvas.style.cursor = 'crosshair';
        return;
      }

      const sec = xToAbsSec(e.clientX);
      if (dragMode === 'start') {
        const end = dragInitStart + dragInitDur;
        const newStart = round2(Math.min(end - 0.2, Math.max(0, sec)));
        c.start = newStart;
        c.duration = round2(end - newStart);
      } else if (dragMode === 'end') {
        const newEnd = round2(Math.max(dragInitStart + 0.2, sec));
        c.duration = round2(newEnd - c.start);
      } else if (dragMode === 'move') {
        const dxSec = ((e.clientX - dragInitX) / Math.max(1, rect.width)) * currentWinDur;
        c.start = round2(Math.max(0, dragInitStart + dxSec));
      }
      renderEditor();
    });

    waveCanvas.addEventListener('pointerup', () => {
      if (dragMode) {
        dragMode = null;
        renderList();
        scheduleSave();
      }
    });

    waveCanvas.addEventListener('dblclick', () => {
      const c = getActive();
      if (c) playRange(c.start, c.start + c.duration);
    });

    function nudge(edge, delta) {
      const c = getActive();
      if (!c) return;
      if (edge === 'start') {
        const end = c.start + c.duration;
        const nextStart = round2(Math.max(0, Math.min(end - 0.2, c.start + delta)));
        c.start = nextStart;
        c.duration = round2(end - nextStart);
      } else {
        c.duration = round2(Math.max(0.2, c.duration + delta));
      }
      renderEditor();
      renderList();
      scheduleSave();
      // Reload window if drifted close to edge
      if (c.start < currentWinStart + 0.3 || c.start + c.duration > currentWinStart + currentWinDur - 0.3) {
        loadAudioWindow();
      }
    }

    function setStatusAndAdvance(status, advance) {
      const c = getActive();
      if (!c) return;
      c.status = status;
      scheduleSave();
      renderList();
      renderEditor();
      if (advance && state.selectedIdx + 1 < state.candidates.length) {
        selectCandidate(state.selectedIdx + 1);
      }
    }

    // Wire UI events
    $('filterTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-filter]');
      if (!btn) return;
      state.filter = btn.dataset.filter;
      document.querySelectorAll('#filterTabs button').forEach((b) => b.classList.toggle('active', b === btn));
      renderList();
    });

    document.querySelectorAll('.pad-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.windowPadSec = Number(btn.dataset.pad);
        document.querySelectorAll('.pad-btn').forEach((b) => b.classList.toggle('primary', b === btn));
        loadAudioWindow();
      });
    });

    document.querySelectorAll('button[data-nudge]').forEach((btn) => {
      btn.addEventListener('click', () => nudge(btn.dataset.nudge, Number(btn.dataset.delta)));
    });

    $('btnPlay').addEventListener('click', () => {
      const c = getActive();
      if (!c) return;
      if (activeSource) stopPlayback();
      else playRange(c.start, c.start + c.duration);
    });
    $('btnPlayCtx').addEventListener('click', () => {
      const c = getActive();
      if (!c) return;
      playRange(Math.max(0, c.start - 1.5), c.start + c.duration + 1.5);
    });
    $('btnLoop').addEventListener('click', () => {
      state.loop = !state.loop;
      $('btnLoop').textContent = '🔁 ループ: ' + (state.loop ? 'ON' : 'OFF');
      $('btnLoop').classList.toggle('primary', state.loop);
    });

    $('btnSnap').addEventListener('click', async () => {
      const c = getActive();
      if (!c) return;
      $('btnSnap').disabled = true;
      try {
        const res = await fetch(apiUrl('/api/snap'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ start: c.start, duration: c.duration }),
        });
        const data = await res.json();
        if (res.ok && data.start != null) {
          c.start = data.start;
          c.duration = data.duration;
          if (data.recommendedGainDb != null) c.gain = data.recommendedGainDb;
          c.alignment = {
            ...(c.alignment || {}),
            acousticStart: data.start,
            acousticEnd: round2(data.start + data.duration),
            noiseFloorDb: data.noiseFloorDb,
            speechRmsDb: data.speechRmsDb,
            recommendedGainDb: data.recommendedGainDb,
          };
          renderEditor();
          renderList();
          scheduleSave();
        }
      } finally {
        $('btnSnap').disabled = false;
      }
    });

    $('btnApprove').addEventListener('click', () => setStatusAndAdvance('approved', true));
    $('btnPending').addEventListener('click', () => setStatusAndAdvance('pending', false));
    $('btnReject').addEventListener('click', () => setStatusAndAdvance('rejected', true));

    $('inpText').addEventListener('input', (e) => {
      const c = getActive(); if (!c) return;
      c.text = e.target.value;
      $('activeHeading').textContent = '#' + String(state.selectedIdx + 1).padStart(2, '0') + ' ' + c.text;
      renderList();
      scheduleSave();
    });
    $('inpRuby').addEventListener('input', (e) => {
      const c = getActive(); if (!c) return;
      c.ruby = e.target.value;
      scheduleSave();
    });
    $('inpStart').addEventListener('change', (e) => {
      const c = getActive(); if (!c) return;
      c.start = round2(Number(e.target.value) || 0);
      renderEditor(); renderList(); scheduleSave(); loadAudioWindow();
    });
    $('inpDuration').addEventListener('change', (e) => {
      const c = getActive(); if (!c) return;
      c.duration = round2(Math.max(0.2, Number(e.target.value) || 1));
      renderEditor(); renderList(); scheduleSave();
    });
    $('inpGain').addEventListener('input', (e) => {
      const c = getActive(); if (!c) return;
      c.gain = Number(e.target.value) || 0;
      $('gainVal').textContent = (c.gain > 0 ? '+' : '') + c.gain + ' dB';
      scheduleSave();
    });

    // Manual add
    $('btnAddManual').addEventListener('click', () => {
      const startInput = prompt('開始秒数（例: 1234.5）または MM:SS（例: 20:34）を入力', '0');
      if (startInput == null) return;
      let startSec = 0;
      if (startInput.includes(':')) {
        const parts = startInput.split(':').map(Number);
        startSec = parts.length === 3 ? parts[0]*3600 + parts[1]*60 + parts[2] : parts[0]*60 + parts[1];
      } else {
        startSec = Number(startInput) || 0;
      }
      const nextNum = String(state.candidates.length + 1).padStart(2, '0');
      state.candidates.push({
        id: nextNum,
        text: '新しいセリフ',
        ruby: 'あたらしいせりふ',
        start: round2(startSec),
        duration: 2.0,
        gain: 0,
        tags: [],
        status: 'pending',
        alignment: {
          backend: 'none',
          coarseStart: round2(startSec),
          coarseEnd: round2(startSec + 2),
          shiftStartMs: 0,
          shiftEndMs: 0,
          confidence: 1,
          warnings: [],
        },
      });
      scheduleSave();
      selectCandidate(state.candidates.length - 1);
    });

    // Transcript search modal
    const trDialog = $('transcriptDialog');
    async function runTranscriptSearch() {
      const q = $('inpTrQuery').value.trim();
      const res = await fetch(apiUrl('/api/transcript', { q }));
      const data = await res.json();
      const wrap = $('trResults');
      wrap.innerHTML = '';
      if (!data.segments || data.segments.length === 0) {
        wrap.innerHTML = '<div style="color:var(--muted);font-size:12px">一致する字幕がありません。</div>';
        return;
      }
      data.segments.forEach((seg) => {
        const row = document.createElement('div');
        row.className = 'tr-row';
        row.innerHTML =
          '<div style="min-width:0"><strong style="color:var(--accent)">' + fmtHms(seg.start) + '</strong> ' +
          '<span></span></div>' +
          '<button type="button" style="white-space:nowrap">＋候補に追加</button>';
        row.querySelector('span').textContent = seg.text;
        row.querySelector('button').addEventListener('click', () => {
          const dur = round2(Math.max(0.8, Math.min(4.5, seg.end - seg.start)));
          state.candidates.push({
            id: String(state.candidates.length + 1).padStart(2, '0'),
            text: seg.text,
            ruby: seg.text,
            start: round2(seg.start),
            duration: dur,
            gain: 0,
            tags: [],
            contextText: seg.text,
            status: 'pending',
            alignment: {
              backend: 'none',
              coarseStart: round2(seg.start),
              coarseEnd: round2(seg.start + dur),
              shiftStartMs: 0,
              shiftEndMs: 0,
              confidence: 0.7,
              warnings: ['added_from_transcript'],
            },
          });
          scheduleSave();
          trDialog.close();
          selectCandidate(state.candidates.length - 1);
        });
        wrap.appendChild(row);
      });
    }
    $('btnSearchTranscript').addEventListener('click', () => {
      trDialog.showModal();
      runTranscriptSearch();
    });
    $('btnTrSearch').addEventListener('click', runTranscriptSearch);
    $('inpTrQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') runTranscriptSearch(); });
    $('btnCloseTr').addEventListener('click', () => trDialog.close());

    // Export modal
    const exportDialog = $('exportDialog');
    $('btnExport').addEventListener('click', () => {
      const okCount = state.candidates.filter((c) => c.status === 'approved').length;
      const pendCount = state.candidates.filter((c) => c.status === 'pending').length;
      $('exportSummary').textContent =
        '出力先: ' + state.yamlPath + '（現在 ' + state.existingVoicesCount + '件収録 / 採用: ' + okCount + '件, 未確認: ' + pendCount + '件）';
      $('exportResultArea').style.display = 'none';
      exportDialog.showModal();
    });
    $('btnCloseExport').addEventListener('click', () => exportDialog.close());
    $('btnDoExport').addEventListener('click', async () => {
      const mode = document.querySelector('input[name="exportMode"]:checked')?.value || 'merge';
      const includePending = $('chkIncludePending').checked;
      $('btnDoExport').disabled = true;
      try {
        const res = await fetch(apiUrl('/api/export'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode, includePending }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Export failed');
        state.existingVoicesCount = data.totalVoices;
        if (Array.isArray(data.candidates)) state.candidates = data.candidates;
        $('exportDoneMsg').textContent =
          '✅ ' +
          data.yamlPath +
          ' に書き出しました（新規 ' +
          (data.addedCount ?? 0) +
          '件 / 更新 ' +
          (data.updatedCount ?? 0) +
          '件 / 変更なし ' +
          (data.unchangedCount ?? 0) +
          '件 · 合計 ' +
          data.totalVoices +
          '件）';
        $('syncCmdBox').textContent = data.nextCommand;
        $('exportResultArea').style.display = 'block';
      } catch (e) {
        alert('書き出しエラー: ' + e.message);
      } finally {
        $('btnDoExport').disabled = false;
      }
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (exportDialog.open || trDialog.open) return;

      const step = e.shiftKey ? 0.2 : 0.05;
      if (e.code === 'Space') {
        e.preventDefault();
        $('btnPlay').click();
      } else if (e.key === 'c' || e.key === 'C') {
        $('btnPlayCtx').click();
      } else if (e.key === 'a' || e.key === 'A') {
        setStatusAndAdvance('approved', true);
      } else if (e.key === 'x' || e.key === 'X') {
        setStatusAndAdvance('rejected', true);
      } else if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        selectCandidate(Math.min(state.candidates.length - 1, state.selectedIdx + 1));
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        selectCandidate(Math.max(0, state.selectedIdx - 1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        nudge('start', -step);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        nudge('start', step);
      } else if (e.key === '[') {
        e.preventDefault();
        nudge('end', -step);
      } else if (e.key === ']') {
        e.preventDefault();
        nudge('end', step);
      }
    });

    window.addEventListener('resize', drawWaveform);
    loadInitial();
  </script>
</body>
</html>`;
}
