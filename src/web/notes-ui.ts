// Unobtrusive review annotation overlay & sidecar panel for the preview editor.
// Stores everything via `/api/notes` in sibling `<project>.notes.json` (never touches project.json).
import { isNoteVisibleAtTime, roundNoteTime, type InkStroke, type NoteStatus, type ReviewNote } from '../core/notes.ts';
import type { LayoutItem } from '../core/layout-check.ts';
import { formatTime } from '../core/time.ts';
import type { RProject } from '../core/types.ts';
import { lang } from '../i18n/index.ts';

export interface NotesUIHost {
  project(): RProject | null;
  frame(): number;
  seek(frame: number): void;
  toast(msg: string, err?: boolean): void;
  layout(frame: number): LayoutItem[];
  selectClips?(ids: string[]): void;
  canvas: HTMLCanvasElement;
}

export interface NotesUIController {
  rebuild(): void;
  tick(): void;
  refresh(): Promise<void>;
  toggle(open?: boolean): void;
  isOpen(): boolean;
  notes(): ReviewNote[];
  renderRev(): number;
}

const STR = {
  en: {
    btn: 'Review',
    btnTip: 'Toggle review notes & canvas ink overlay',
    title: 'Review Notes',
    rev: 'rev {n}',
    showInk: 'Ink',
    showInkTip: 'Show ink strokes on canvas',
    refresh: 'Refresh',
    close: 'Close',
    draw: 'Draw Ink',
    drawOn: 'Drawing…',
    drawTip: 'Draw vector annotations directly on the preview frame',
    undoStroke: 'Undo',
    clearInk: 'Clear',
    strokes: '{n} stroke(s)',
    clipNone: '(timeline — no clip)',
    clipLabel: 'Clip',
    untilLabel: 'Until (s)',
    untilPh: 'optional',
    textPh: 'Write a review comment… (Ctrl+Enter to add)',
    add: 'Add Note',
    all: 'All',
    open: 'Open',
    answered: 'Answered',
    resolved: 'Resolved',
    empty: 'No review notes yet. Click Draw Ink or write a comment above.',
    orphaned: 'clip deleted',
    human: 'human',
    agent: 'agent',
    jump: 'Jump',
    reply: 'Answer',
    replyPh: 'Write an answer…',
    save: 'Save',
    cancel: 'Cancel',
    resolve: 'Resolve',
    reopen: 'Reopen',
    del: 'Delete',
    before: 'Before',
    after: 'After',
    added: 'Review note added',
    updated: 'Review note updated',
    deleted: 'Review note deleted',
    needContent: 'Write a comment or draw ink first',
    relocated: '{n} note(s) relocated with moved clips',
    loadErr: 'Failed to load notes: {msg}',
    saveErr: 'Failed to save note: {msg}',
  },
  'zh-CN': {
    btn: '批注',
    btnTip: '打开/关闭审阅批注与画面涂鸦层',
    title: '审阅批注',
    rev: 'rev {n}',
    showInk: '画笔层',
    showInkTip: '在预览画面上显示涂鸦批注',
    refresh: '刷新',
    close: '关闭',
    draw: '画笔涂鸦',
    drawOn: '绘制中…',
    drawTip: '在当前预览帧上直接绘制矢量涂鸦标注',
    undoStroke: '撤销',
    clearInk: '清空',
    strokes: '{n} 笔',
    clipNone: '（时间线 — 不绑定片段）',
    clipLabel: '绑定片段',
    untilLabel: '结束时间 (s)',
    untilPh: '可选',
    textPh: '输入审阅批注…（Ctrl+Enter 提交）',
    add: '添加批注',
    all: '全部',
    open: '待处理',
    answered: '已回复',
    resolved: '已解决',
    empty: '暂无审阅批注。可开启画笔涂鸦或在上方输入文字添加。',
    orphaned: '片段已删除',
    human: '人工',
    agent: 'Agent',
    jump: '跳转',
    reply: '回复',
    replyPh: '输入回复内容…',
    save: '保存',
    cancel: '取消',
    resolve: '已解决',
    reopen: '重新打开',
    del: '删除',
    before: '修改前',
    after: '修改后',
    added: '已添加审阅批注',
    updated: '已更新批注',
    deleted: '已删除批注',
    needContent: '请先输入批注文字或绘制画笔',
    relocated: '已随片段移动自动重定位 {n} 条批注',
    loadErr: '读取批注失败：{msg}',
    saveErr: '保存批注失败：{msg}',
  },
} as const;

type StrKey = keyof (typeof STR)['en'];

function nt(key: StrKey, params?: Record<string, string | number>): string {
  const table = lang() === 'zh-CN' ? STR['zh-CN'] : STR.en;
  const s: string = table[key] ?? STR.en[key];
  return params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : s;
}

const INK_COLORS = ['#ff4d4f', '#fadb14', '#3ecf8e', '#6aa8ff', '#ffffff'] as const;
const INK_WIDTHS = [2, 4, 7] as const;

function injectStyles(): void {
  if (document.getElementById('ave-notes-style')) return;
  const style = document.createElement('style');
  style.id = 'ave-notes-style';
  style.textContent = `
    .ave-notes-btn { position: relative; }
    .ave-notes-btn.on { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); }
    .ave-notes-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 15px; height: 15px; padding: 0 4px; border-radius: 999px; background: var(--amber); color: #1b1200; font: 700 10px var(--mono); }
    .ave-notes-overlay { position: absolute; pointer-events: none; z-index: 8; touch-action: none; }
    .ave-notes-overlay.drawing { pointer-events: auto; cursor: crosshair; box-shadow: 0 0 0 2px var(--accent); }
    .ave-notes-panel { position: absolute; top: 8px; right: 8px; bottom: 8px; width: 320px; max-width: calc(100% - 16px); z-index: 12; display: flex; flex-direction: column; border-radius: 8px; background: rgba(19, 22, 27, 0.96); border: 1px solid var(--line2); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.52); color: var(--text); overflow: hidden; backdrop-filter: blur(6px); }
    .ave-notes-panel[hidden] { display: none; }
    .ave-notes-head { display: flex; align-items: center; gap: 6px; padding: 8px 10px; border-bottom: 1px solid var(--line); background: var(--s1); flex: none; }
    .ave-notes-head .title { font-weight: 600; font-size: 12.5px; }
    .ave-notes-head .rev { font: 600 10px var(--mono); padding: 1px 6px; border-radius: 999px; background: var(--s2); border: 1px solid var(--line2); color: var(--text2); }
    .ave-notes-head .grow { flex: 1; }
    .ave-notes-compose { padding: 8px 10px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 6px; background: var(--s2); flex: none; }
    .ave-notes-meta { display: flex; align-items: center; gap: 6px; font: 11px var(--mono); color: var(--text2); }
    .ave-notes-meta .tc { color: var(--accent); font-weight: 600; }
    .ave-notes-row { display: grid; grid-template-columns: 1fr 84px; gap: 6px; }
    .ave-notes-row select, .ave-notes-row input { height: 24px; border-radius: 6px; border: 1px solid var(--line2); background: var(--bg); color: var(--text); padding: 0 6px; font: 11px var(--mono); min-width: 0; }
    .ave-notes-inkbar { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
    .ave-notes-swatch { width: 16px; height: 16px; border-radius: 999px; border: 2px solid transparent; cursor: pointer; padding: 0; }
    .ave-notes-swatch.on { border-color: #fff; box-shadow: 0 0 0 1px var(--accent); }
    .ave-notes-wbtn { height: 20px; min-width: 22px; padding: 0 5px; border-radius: 4px; border: 1px solid var(--line2); background: var(--bg); color: var(--text2); cursor: pointer; font: 10px var(--mono); }
    .ave-notes-wbtn.on { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
    .ave-notes-textarea { width: 100%; min-height: 50px; max-height: 110px; resize: vertical; border-radius: 6px; border: 1px solid var(--line2); background: var(--bg); color: var(--text); padding: 6px 8px; font: 12px/1.4 inherit; }
    .ave-notes-textarea:focus { border-color: var(--accent); outline: none; }
    .ave-notes-actions { display: flex; align-items: center; gap: 6px; justify-content: space-between; }
    .ave-notes-filters { display: flex; gap: 4px; padding: 6px 10px; border-bottom: 1px solid var(--line); flex: none; flex-wrap: wrap; }
    .ave-notes-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 8px 10px 14px; display: flex; flex-direction: column; gap: 8px; }
    .ave-notes-empty { color: var(--text3); font-size: 11.5px; text-align: center; padding: 18px 8px; line-height: 1.5; }
    .ave-note-card { border: 1px solid var(--line); border-radius: 7px; padding: 8px; background: var(--s2); display: flex; flex-direction: column; gap: 5px; }
    .ave-note-card.active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent-soft) inset; }
    .ave-note-card.resolved { opacity: 0.68; }
    .ave-note-top { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
    .ave-note-tc { height: 20px; padding: 0 6px; border-radius: 4px; border: 1px solid var(--line2); background: var(--bg); color: var(--accent); font: 600 10.5px var(--mono); cursor: pointer; }
    .ave-note-tc:hover { border-color: var(--accent); }
    .ave-note-tag { font: 600 9.5px var(--mono); padding: 1px 5px; border-radius: 4px; border: 1px solid var(--line2); color: var(--text2); }
    .ave-note-tag.open { color: var(--amber); border-color: rgba(227, 162, 59, 0.5); background: var(--amber-soft); }
    .ave-note-tag.answered { color: var(--accent); border-color: rgba(106, 168, 255, 0.5); background: var(--accent-soft); }
    .ave-note-tag.resolved { color: var(--ok); border-color: rgba(62, 207, 142, 0.45); background: rgba(62, 207, 142, 0.12); }
    .ave-note-tag.orphan { color: #ffb4b4; border-color: rgba(239, 95, 95, 0.6); background: rgba(239, 95, 95, 0.16); }
    .ave-note-clip { font: 10.5px var(--mono); color: var(--teal); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 120px; }
    .ave-note-text { white-space: pre-wrap; word-break: break-word; font-size: 12px; line-height: 1.45; color: var(--text); }
    .ave-note-answer { border-left: 2px solid var(--accent); padding: 4px 7px; border-radius: 0 5px 5px 0; background: rgba(106, 168, 255, 0.08); font-size: 11.5px; color: var(--text2); white-space: pre-wrap; word-break: break-word; }
    .ave-note-thumbs { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 6px; margin-top: 2px; }
    .ave-note-thumb { display: flex; flex-direction: column; gap: 2px; text-decoration: none; color: var(--text3); font: 10px var(--mono); }
    .ave-note-thumb img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; border-radius: 4px; border: 1px solid var(--line2); background: #000; display: block; }
    .ave-note-foot { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; padding-top: 2px; }
    .ave-note-foot .btn { height: 21px; padding: 0 6px; font-size: 11px; }
    .ave-note-replybox { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
    .ave-note-replybox input { height: 24px; border-radius: 6px; border: 1px solid var(--line2); background: var(--bg); color: var(--text); padding: 0 6px; font-size: 11.5px; }
  `;
  document.head.append(style);
}

function pointInQuad(pt: [number, number], quad: [number, number][]): boolean {
  let ok = false;
  for (let i = 0, j = 3; i < 4; j = i++) {
    const [xi, yi] = quad[i];
    const [xj, yj] = quad[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) ok = !ok;
  }
  return ok;
}

function hitTopmostClip(host: NotesUIHost, normPt?: [number, number]): string | undefined {
  const p = host.project();
  if (!p) return undefined;
  const items = host.layout(host.frame()).filter((i) => i.opacity > 0.05);
  if (!items.length) return undefined;
  if (normPt) {
    const px: [number, number] = [normPt[0] * p.width, normPt[1] * p.height];
    const hits = items.filter((i) => pointInQuad(px, i.corners as [number, number][]));
    if (hits.length) {
      const fg = hits.filter((i) => i.size.w * i.size.h < p.width * p.height * 0.9);
      return (fg.length ? fg : hits).at(-1)?.id;
    }
  }
  const fg = items.filter((i) => i.size.w * i.size.h < p.width * p.height * 0.9);
  return (fg.length ? fg : items).at(-1)?.id;
}

function drawStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: InkStroke[],
  cssW: number,
  cssH: number,
  projW: number,
  alpha = 1,
): void {
  if (!strokes.length) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    if (!s.points.length) continue;
    ctx.strokeStyle = s.color || '#ff4d4f';
    ctx.fillStyle = s.color || '#ff4d4f';
    const lw = s.width > 0 && s.width <= 0.1 ? s.width * cssW : s.width * (cssW / Math.max(1, projW));
    ctx.lineWidth = Math.max(1.5, lw);
    if (s.points.length === 1) {
      const [nx, ny] = s.points[0];
      ctx.beginPath();
      ctx.arc(nx * cssW, ny * cssH, Math.max(2, ctx.lineWidth * 0.6), 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(s.points[0][0] * cssW, s.points[0][1] * cssH);
    for (let i = 1; i < s.points.length; i++) {
      ctx.lineTo(s.points[i][0] * cssW, s.points[i][1] * cssH);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function attachNotesUI(host: NotesUIHost): NotesUIController {
  injectStyles();

  let notes: ReviewNote[] = [];
  let renderRev = 1;
  let panelOpen = false;
  let showInk = true;
  let drawMode = false;
  let filterStatus: NoteStatus | 'all' = 'all';
  let inkColor: string = INK_COLORS[0];
  let inkWidth: number = INK_WIDTHS[1];
  let draftStrokes: InkStroke[] = [];
  let activeStroke: InkStroke | null = null;
  let replyingId: string | null = null;
  let lastFrameDrawn = -1;
  let manualClipPick = false;

  // ---- Toggle button in #edbar
  const edbar = document.getElementById('edbar');
  const toggleBtn = document.createElement('button');
  toggleBtn.id = 'breview';
  toggleBtn.className = 'btn ave-notes-btn';
  toggleBtn.title = nt('btnTip');
  const btnLabel = document.createElement('span');
  btnLabel.textContent = nt('btn');
  const badge = document.createElement('span');
  badge.className = 'ave-notes-badge';
  badge.hidden = true;
  toggleBtn.append(btnLabel, badge);

  if (edbar) {
    const grow = edbar.querySelector('.grow');
    const sep = document.createElement('span');
    sep.className = 'sep';
    if (grow) edbar.insertBefore(sep, grow), edbar.insertBefore(toggleBtn, grow);
    else edbar.append(sep, toggleBtn);
  }

  // ---- Ink overlay canvas in #viewer
  const viewer = host.canvas.parentElement ?? document.getElementById('viewer') ?? document.body;
  const overlay = document.createElement('canvas');
  overlay.className = 'ave-notes-overlay';
  viewer.append(overlay);

  // ---- Sidecar panel in #viewer
  const panel = document.createElement('aside');
  panel.className = 'ave-notes-panel';
  panel.hidden = true;
  panel.addEventListener('keydown', (e) => e.stopPropagation());

  // Header
  const head = document.createElement('div');
  head.className = 'ave-notes-head';
  const titleEl = document.createElement('span');
  titleEl.className = 'title';
  titleEl.textContent = nt('title');
  const revEl = document.createElement('span');
  revEl.className = 'rev';
  revEl.textContent = nt('rev', { n: renderRev });
  const headGrow = document.createElement('span');
  headGrow.className = 'grow';
  const inkToggleBtn = document.createElement('button');
  inkToggleBtn.className = 'btn on';
  inkToggleBtn.textContent = nt('showInk');
  inkToggleBtn.title = nt('showInkTip');
  const refreshBtn = document.createElement('button');
  refreshBtn.className = 'btn';
  refreshBtn.textContent = '↻';
  refreshBtn.title = nt('refresh');
  const closeBtn = document.createElement('button');
  closeBtn.className = 'btn';
  closeBtn.textContent = '×';
  closeBtn.title = nt('close');
  head.append(titleEl, revEl, headGrow, inkToggleBtn, refreshBtn, closeBtn);

  // Composer
  const compose = document.createElement('div');
  compose.className = 'ave-notes-compose';

  const metaRow = document.createElement('div');
  metaRow.className = 'ave-notes-meta';
  const tcSpan = document.createElement('span');
  tcSpan.className = 'tc';
  tcSpan.textContent = '00:00.000 · f0';
  const strokeCountSpan = document.createElement('span');
  strokeCountSpan.style.marginLeft = 'auto';
  metaRow.append(tcSpan, strokeCountSpan);

  const bindRow = document.createElement('div');
  bindRow.className = 'ave-notes-row';
  const clipSelect = document.createElement('select');
  clipSelect.title = nt('clipLabel');
  clipSelect.onchange = () => {
    manualClipPick = true;
  };
  const untilInput = document.createElement('input');
  untilInput.type = 'number';
  untilInput.step = '0.1';
  untilInput.min = '0';
  untilInput.placeholder = nt('untilPh');
  untilInput.title = nt('untilLabel');
  bindRow.append(clipSelect, untilInput);

  const inkBar = document.createElement('div');
  inkBar.className = 'ave-notes-inkbar';
  const drawBtn = document.createElement('button');
  drawBtn.className = 'btn';
  drawBtn.textContent = nt('draw');
  drawBtn.title = nt('drawTip');
  inkBar.append(drawBtn);

  const swatchBtns: HTMLButtonElement[] = [];
  for (const c of INK_COLORS) {
    const sw = document.createElement('button');
    sw.className = `ave-notes-swatch${c === inkColor ? ' on' : ''}`;
    sw.style.background = c;
    sw.title = c;
    sw.onclick = () => {
      inkColor = c;
      for (const b of swatchBtns) b.classList.toggle('on', b === sw);
    };
    swatchBtns.push(sw);
    inkBar.append(sw);
  }

  const widthBtns: HTMLButtonElement[] = [];
  for (const w of INK_WIDTHS) {
    const wb = document.createElement('button');
    wb.className = `ave-notes-wbtn${w === inkWidth ? ' on' : ''}`;
    wb.textContent = `${w}px`;
    wb.onclick = () => {
      inkWidth = w;
      for (const b of widthBtns) b.classList.toggle('on', b === wb);
    };
    widthBtns.push(wb);
    inkBar.append(wb);
  }

  const undoStrokeBtn = document.createElement('button');
  undoStrokeBtn.className = 'btn';
  undoStrokeBtn.textContent = nt('undoStroke');
  const clearInkBtn = document.createElement('button');
  clearInkBtn.className = 'btn';
  clearInkBtn.textContent = nt('clearInk');
  inkBar.append(undoStrokeBtn, clearInkBtn);

  const textArea = document.createElement('textarea');
  textArea.className = 'ave-notes-textarea';
  textArea.placeholder = nt('textPh');

  const submitRow = document.createElement('div');
  submitRow.className = 'ave-notes-actions';
  const addBtn = document.createElement('button');
  addBtn.className = 'btn primary';
  addBtn.style.marginLeft = 'auto';
  addBtn.textContent = nt('add');
  submitRow.append(addBtn);

  compose.append(metaRow, bindRow, inkBar, textArea, submitRow);

  // Filters
  const filtersBar = document.createElement('div');
  filtersBar.className = 'ave-notes-filters';
  const listEl = document.createElement('div');
  listEl.className = 'ave-notes-list';

  panel.append(head, compose, filtersBar, listEl);
  viewer.append(panel);

  // ---- Overlay geometry & rendering
  function syncOverlayBounds(): { cssW: number; cssH: number } {
    const cr = host.canvas.getBoundingClientRect();
    const vr = viewer.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(cr.width));
    const cssH = Math.max(1, Math.round(cr.height));
    overlay.style.left = `${Math.round(cr.left - vr.left)}px`;
    overlay.style.top = `${Math.round(cr.top - vr.top)}px`;
    overlay.style.width = `${cssW}px`;
    overlay.style.height = `${cssH}px`;
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.max(1, Math.round(cssW * dpr));
    const bh = Math.max(1, Math.round(cssH * dpr));
    if (overlay.width !== bw || overlay.height !== bh) {
      overlay.width = bw;
      overlay.height = bh;
    }
    return { cssW, cssH };
  }

  function currentTimeSec(): number {
    const p = host.project();
    if (!p) return 0;
    return roundNoteTime(host.frame() / p.fps);
  }

  function redrawOverlay(): void {
    const p = host.project();
    const { cssW, cssH } = syncOverlayBounds();
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    if (!p) return;

    const nowSec = currentTimeSec();
    if (showInk) {
      for (const n of notes) {
        if (!n.ink?.length) continue;
        if (n.status === 'resolved' && !panelOpen) continue;
        if (!isNoteVisibleAtTime(n, nowSec, p.fps)) continue;
        drawStrokes(ctx, n.ink, cssW, cssH, p.width, n.status === 'resolved' ? 0.45 : 0.92);
      }
    }
    if (draftStrokes.length) {
      drawStrokes(ctx, draftStrokes, cssW, cssH, p.width, 1);
    }
    if (activeStroke) {
      drawStrokes(ctx, [activeStroke], cssW, cssH, p.width, 1);
    }
  }

  function updateComposerState(forceAutoClip = false): void {
    const p = host.project();
    const f = host.frame();
    const sec = p ? f / p.fps : 0;
    tcSpan.textContent = `${formatTime(sec)} · f${f}`;
    strokeCountSpan.textContent = draftStrokes.length ? nt('strokes', { n: draftStrokes.length }) : '';
    undoStrokeBtn.disabled = draftStrokes.length === 0;
    clearInkBtn.disabled = draftStrokes.length === 0;

    if (!p) return;
    const prevVal = clipSelect.value;
    const visibleIds = new Set(host.layout(f).map((i) => i.id));
    const allIds: string[] = [];
    const walk = (clips: RProject['tracks'][number]['clips']) => {
      for (const c of clips) {
        allIds.push(c.id);
        if (c.children) walk(c.children);
      }
    };
    for (const tr of p.tracks) walk(tr.clips);

    clipSelect.replaceChildren();
    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = nt('clipNone');
    clipSelect.append(noneOpt);

    const ordered = [...allIds.filter((id) => visibleIds.has(id)), ...allIds.filter((id) => !visibleIds.has(id))];
    for (const id of ordered) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = visibleIds.has(id) ? `#${id}` : `#${id} (off-frame)`;
      clipSelect.append(opt);
    }

    if (forceAutoClip || !manualClipPick) {
      const top = hitTopmostClip(host);
      clipSelect.value = top && ordered.includes(top) ? top : '';
    } else if (prevVal && ordered.includes(prevVal)) {
      clipSelect.value = prevVal;
    }
  }

  function setDrawMode(on: boolean): void {
    drawMode = on && panelOpen;
    overlay.classList.toggle('drawing', drawMode);
    drawBtn.classList.toggle('on', drawMode);
    drawBtn.textContent = drawMode ? nt('drawOn') : nt('draw');
    if (drawMode) showInk = true, inkToggleBtn.classList.add('on');
  }

  function updateBadge(): void {
    const openCount = notes.filter((n) => n.status === 'open').length;
    badge.textContent = String(openCount);
    badge.hidden = openCount === 0;
    revEl.textContent = nt('rev', { n: renderRev });
  }

  function renderFilters(): void {
    filtersBar.replaceChildren();
    const counts: Record<NoteStatus | 'all', number> = {
      all: notes.length,
      open: notes.filter((n) => n.status === 'open').length,
      answered: notes.filter((n) => n.status === 'answered').length,
      resolved: notes.filter((n) => n.status === 'resolved').length,
    };
    for (const key of ['all', 'open', 'answered', 'resolved'] as const) {
      const chip = document.createElement('button');
      chip.className = `chip small${filterStatus === key ? ' on' : ''}`;
      chip.textContent = `${nt(key)} (${counts[key]})`;
      chip.onclick = () => {
        filterStatus = key;
        renderFilters();
        renderList();
      };
      filtersBar.append(chip);
    }
  }

  function renderList(): void {
    listEl.replaceChildren();
    const p = host.project();
    const fps = p?.fps ?? 30;
    const nowSec = currentTimeSec();

    const visible = notes
      .filter((n) => filterStatus === 'all' || n.status === filterStatus)
      .slice()
      .sort((a, b) => a.time - b.time || a.createdAt.localeCompare(b.createdAt));

    if (!visible.length) {
      const empty = document.createElement('div');
      empty.className = 'ave-notes-empty';
      empty.textContent = nt('empty');
      listEl.append(empty);
      return;
    }

    for (const n of visible) {
      const card = document.createElement('div');
      const isActive = isNoteVisibleAtTime(n, nowSec, fps);
      card.className = `ave-note-card${isActive ? ' active' : ''}${n.status === 'resolved' ? ' resolved' : ''}`;

      const top = document.createElement('div');
      top.className = 'ave-note-top';

      const tcBtn = document.createElement('button');
      tcBtn.className = 'ave-note-tc';
      tcBtn.textContent = n.until !== undefined ? `${formatTime(n.time)}–${formatTime(n.until)}` : formatTime(n.time);
      tcBtn.title = nt('jump');
      tcBtn.onclick = () => {
        host.seek(Math.max(0, Math.round(n.time * fps)));
        if (n.clipId && !n.orphaned) host.selectClips?.([n.clipId]);
        redrawOverlay();
      };

      const stTag = document.createElement('span');
      stTag.className = `ave-note-tag ${n.status}`;
      stTag.textContent = nt(n.status);

      const authorTag = document.createElement('span');
      authorTag.className = 'ave-note-tag';
      authorTag.textContent = `${nt(n.author)} · r${n.renderRev}`;

      top.append(tcBtn, stTag, authorTag);

      if (n.clipId) {
        const clipTag = document.createElement('span');
        clipTag.className = 'ave-note-clip';
        clipTag.textContent = `#${n.clipId}`;
        clipTag.title = `#${n.clipId}`;
        top.append(clipTag);
      }
      if (n.orphaned) {
        const orph = document.createElement('span');
        orph.className = 'ave-note-tag orphan';
        orph.textContent = nt('orphaned');
        top.append(orph);
      }
      if (n.ink?.length) {
        const inkTag = document.createElement('span');
        inkTag.className = 'ave-note-tag';
        inkTag.textContent = nt('strokes', { n: n.ink.length });
        top.append(inkTag);
      }
      card.append(top);

      if (n.text) {
        const txt = document.createElement('div');
        txt.className = 'ave-note-text';
        txt.textContent = n.text;
        card.append(txt);
      }

      if (n.answer) {
        const ans = document.createElement('div');
        ans.className = 'ave-note-answer';
        ans.textContent = n.answer;
        card.append(ans);
      }

      if (n.beforeImg || n.afterImg) {
        const thumbs = document.createElement('div');
        thumbs.className = 'ave-note-thumbs';
        for (const [labelKey, imgPath] of [
          ['before', n.beforeImg],
          ['after', n.afterImg],
        ] as const) {
          if (!imgPath) continue;
          const url = `/api/notes/image?path=${encodeURIComponent(imgPath)}`;
          const a = document.createElement('a');
          a.className = 'ave-note-thumb';
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          const img = document.createElement('img');
          img.src = url;
          img.alt = nt(labelKey);
          img.loading = 'lazy';
          const cap = document.createElement('span');
          cap.textContent = nt(labelKey);
          a.append(img, cap);
          thumbs.append(a);
        }
        card.append(thumbs);
      }

      const foot = document.createElement('div');
      foot.className = 'ave-note-foot';

      const replyBtn = document.createElement('button');
      replyBtn.className = 'btn';
      replyBtn.textContent = nt('reply');
      replyBtn.onclick = () => {
        replyingId = replyingId === n.id ? null : n.id;
        renderList();
      };

      const resolveBtn = document.createElement('button');
      resolveBtn.className = 'btn';
      resolveBtn.textContent = n.status === 'resolved' ? nt('reopen') : nt('resolve');
      resolveBtn.onclick = () =>
        void patchNote(n.id, { status: n.status === 'resolved' ? 'open' : 'resolved' });

      const delBtn = document.createElement('button');
      delBtn.className = 'btn danger';
      delBtn.style.marginTop = '0';
      delBtn.style.marginLeft = 'auto';
      delBtn.textContent = nt('del');
      delBtn.onclick = () => void removeNote(n.id);

      foot.append(replyBtn, resolveBtn, delBtn);
      card.append(foot);

      if (replyingId === n.id) {
        const rb = document.createElement('div');
        rb.className = 'ave-note-replybox';
        const inp = document.createElement('input');
        inp.value = n.answer ?? '';
        inp.placeholder = nt('replyPh');
        const rbtns = document.createElement('div');
        rbtns.className = 'ave-note-foot';
        const saveBtn = document.createElement('button');
        saveBtn.className = 'btn primary';
        saveBtn.textContent = nt('save');
        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'btn';
        cancelBtn.textContent = nt('cancel');
        const submitReply = () => {
          const val = inp.value.trim();
          if (!val) return;
          replyingId = null;
          void patchNote(n.id, { answer: val, status: 'answered' });
        };
        saveBtn.onclick = submitReply;
        cancelBtn.onclick = () => {
          replyingId = null;
          renderList();
        };
        inp.onkeydown = (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') submitReply();
          if (e.key === 'Escape') {
            replyingId = null;
            renderList();
          }
        };
        rbtns.append(saveBtn, cancelBtn);
        rb.append(inp, rbtns);
        card.append(rb);
        requestAnimationFrame(() => inp.focus());
      }

      listEl.append(card);
    }
  }

  // ---- Server calls
  async function refresh(silent = true): Promise<void> {
    try {
      const r = await fetch('/api/notes');
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      notes = Array.isArray(j.notes) ? (j.notes as ReviewNote[]) : [];
      renderRev = typeof j.renderRev === 'number' ? j.renderRev : 1;
      updateBadge();
      renderFilters();
      renderList();
      redrawOverlay();
      if (!silent && Array.isArray(j.relocated) && j.relocated.length > 0) {
        host.toast(nt('relocated', { n: j.relocated.length }));
      }
    } catch (e) {
      if (!silent) host.toast(nt('loadErr', { msg: (e as Error).message }), true);
    }
  }

  async function submitNewNote(): Promise<void> {
    const text = textArea.value.trim();
    if (!text && !draftStrokes.length) {
      host.toast(nt('needContent'), true);
      textArea.focus();
      return;
    }
    const time = currentTimeSec();
    const untilRaw = untilInput.value.trim();
    const until = untilRaw ? Number(untilRaw) : undefined;
    const clipId = clipSelect.value || undefined;
    try {
      const r = await fetch('/api/notes', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          time,
          ...(until !== undefined && Number.isFinite(until) && until >= time ? { until } : {}),
          ...(clipId ? { clipId } : {}),
          ...(draftStrokes.length ? { ink: draftStrokes } : {}),
          text,
          author: 'human',
        }),
      });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      notes = j.notes ?? notes;
      renderRev = j.renderRev ?? renderRev;
      textArea.value = '';
      untilInput.value = '';
      draftStrokes = [];
      manualClipPick = false;
      updateBadge();
      updateComposerState(true);
      renderFilters();
      renderList();
      redrawOverlay();
      host.toast(nt('added'));
    } catch (e) {
      host.toast(nt('saveErr', { msg: (e as Error).message }), true);
    }
  }

  async function patchNote(id: string, patch: Record<string, unknown>): Promise<void> {
    try {
      const r = await fetch(`/api/notes/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      notes = j.notes ?? notes;
      renderRev = j.renderRev ?? renderRev;
      updateBadge();
      renderFilters();
      renderList();
      redrawOverlay();
      host.toast(nt('updated'));
    } catch (e) {
      host.toast(nt('saveErr', { msg: (e as Error).message }), true);
    }
  }

  async function removeNote(id: string): Promise<void> {
    try {
      const r = await fetch(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
      notes = j.notes ?? notes;
      renderRev = j.renderRev ?? renderRev;
      updateBadge();
      renderFilters();
      renderList();
      redrawOverlay();
      host.toast(nt('deleted'));
    } catch (e) {
      host.toast(nt('saveErr', { msg: (e as Error).message }), true);
    }
  }

  // ---- Pointer ink drawing
  function normFromEvent(e: PointerEvent): [number, number] {
    const r = overlay.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
    const y = Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)));
    return [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000];
  }

  overlay.addEventListener('pointerdown', (e) => {
    if (!drawMode || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    overlay.setPointerCapture(e.pointerId);
    const pt = normFromEvent(e);
    activeStroke = { color: inkColor, width: inkWidth, points: [pt] };
    // Auto-bind to the clicked/topmost clip on the frame
    const hitId = hitTopmostClip(host, pt);
    if (hitId) {
      clipSelect.value = hitId;
      manualClipPick = true;
    }
    redrawOverlay();
  });

  overlay.addEventListener('pointermove', (e) => {
    if (!activeStroke) return;
    const pt = normFromEvent(e);
    const prev = activeStroke.points[activeStroke.points.length - 1];
    if (Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= 0.002) {
      activeStroke.points.push(pt);
      redrawOverlay();
    }
  });

  const endStroke = () => {
    if (!activeStroke) return;
    draftStrokes.push(activeStroke);
    activeStroke = null;
    updateComposerState(false);
    redrawOverlay();
  };
  overlay.addEventListener('pointerup', endStroke);
  overlay.addEventListener('pointercancel', endStroke);

  // ---- Controls
  function toggle(open?: boolean): void {
    panelOpen = open ?? !panelOpen;
    panel.hidden = !panelOpen;
    toggleBtn.classList.toggle('on', panelOpen);
    if (!panelOpen) {
      setDrawMode(false);
    } else {
      manualClipPick = false;
      updateComposerState(true);
      void refresh(false);
    }
    redrawOverlay();
  }

  toggleBtn.onclick = () => toggle();
  closeBtn.onclick = () => toggle(false);
  refreshBtn.onclick = () => void refresh(false);
  inkToggleBtn.onclick = () => {
    showInk = !showInk;
    inkToggleBtn.classList.toggle('on', showInk);
    if (!showInk) setDrawMode(false);
    redrawOverlay();
  };
  drawBtn.onclick = () => setDrawMode(!drawMode);
  undoStrokeBtn.onclick = () => {
    draftStrokes.pop();
    updateComposerState(false);
    redrawOverlay();
  };
  clearInkBtn.onclick = () => {
    draftStrokes = [];
    updateComposerState(false);
    redrawOverlay();
  };
  addBtn.onclick = () => void submitNewNote();
  textArea.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void submitNewNote();
    }
  });

  const ro = new ResizeObserver(() => redrawOverlay());
  ro.observe(host.canvas);
  ro.observe(viewer);
  window.addEventListener('resize', () => redrawOverlay());

  // Initial load so the badge & ink overlay show immediately
  void refresh(true);

  return {
    rebuild() {
      manualClipPick = false;
      updateComposerState(true);
      void refresh(true);
    },
    tick() {
      const f = host.frame();
      if (f !== lastFrameDrawn) {
        lastFrameDrawn = f;
        redrawOverlay();
        if (panelOpen) {
          updateComposerState(false);
          renderList();
        }
      }
    },
    refresh: () => refresh(false),
    toggle,
    isOpen: () => panelOpen,
    notes: () => notes.slice(),
    renderRev: () => renderRev,
  };
}
