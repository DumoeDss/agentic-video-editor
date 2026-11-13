// The color page of the editor (docs/color.md): the same picture, timeline state and edit pipeline
// as the Edit page, with grading tools around it — scopes (left), the picture with zoom and A/B /
// split compare, the grade layer stack of the selected clip (right), and the tools of the selected
// layer (bottom: its own tool, its qualifier, its windows; a key view on the picture). Every change
// is a file edit through the editor's commit() (minimal diff, undo /
// redo, external edits merged or refused); while a control is dragged the picture and the scopes
// follow a local draft (gradeView.drafts) that is never written.
import { reg } from '../../core/hub.ts';
import { evalAnim, evalDeep, isKeyframed } from '../../core/anim.ts';
import { clipKey, type RClip, type RProject } from '../../core/types.ts';
import { allClips } from '../../core/resolve.ts';
import { COLOR_SPACES } from '../../core/grade/spaces.ts';
import { computeScopes, SCOPE_KINDS, type ScopeKind } from '../../core/scopes.ts';
import { paramMeta } from '../../core/param-meta.ts';
import type { LayoutItem } from '../../core/layout-check.ts';
import { DRAW } from '../../render/scope-draw.ts';
import { renderFrame, type FrameRenderer } from '../../render/renderer.ts';
import { gradeView, gradesSource } from '../../render/grade/apply.ts';
import { gradeEffects } from '../../plugins/grade-layers/effect.ts';
import { colorWheel, el, hideTip, scrubField, showTip, typeNumber, type W4 } from './controls.ts';
import { qualifierTool } from './qualifier-ui.ts';
import { dragWindow, drawWindows, hitWindow, insertPoint, windowList, type Mapping } from './window-ui.ts';
import { keyFields, objectOps } from './edit-ops.ts';
import { clipStrip, stackButtons, type StackHost } from './stack-tools.ts';
import { pickInfo, suggestQualifier, windowShape } from '../../core/grade/key.ts';
import { curveEditor } from './curve-ui.ts';
import { CURVE_INFO, HUE_KEYS, TONE_KEYS } from '../../plugins/grade-layers/curves.ts';
import { COLOR_SPACE_IDS } from '../../core/grade/spaces.ts';
import { CHROMA_100, chroma } from '../../core/grade/hue.ts';
import { VEC_N, VEC_RANGE, type ScopeData } from '../../core/scopes.ts';
import type { CurvePoint } from '../../core/grade/curve.ts';
import { COLOR_CSS } from './style.ts';
import { itemText, paramText, t, typeText, type MessageKey } from '../../i18n/index.ts';

type Path = Array<string | number>;
type Op = Record<string, unknown> & { op: string; path: Path };

export interface ColorHost {
  project(): RProject | null;
  frame(): number;
  seek(frame: number): void;
  isPlaying(): boolean;
  canvas: HTMLCanvasElement;
  viewer: HTMLElement;
  rendererFor(scale: number): FrameRenderer;
  redraw(): Promise<void>;
  editor: { commit(ops: Op[], label: string): Promise<void>; selection: string[]; selectClips(ids: string[]): void };
  toast(msg: string, err?: boolean): void;
  layout(frame: number): LayoutItem[];
}

const r4 = (x: number) => Math.round(x * 10000) / 10000;
const LS = 'ave.color.';
const load = <T>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem(LS + k);
    return v === null ? d : (JSON.parse(v) as T);
  } catch {
    return d;
  }
};
const save = (k: string, v: unknown) => {
  try {
    localStorage.setItem(LS + k, JSON.stringify(v));
  } catch {
    /* private mode */
  }
};

/**
 * Primary controls: wheels and scrub fields (ranges = the typical range of a 300 px drag). Labels and
 * tips are catalog keys, read with t() when the page is built (after the language is chosen).
 */
// i18n-keys: grade.lift, grade.gamma, grade.gain, grade.offset, grade.temperature, grade.tint, grade.contrast, grade.pivot, grade.saturation, grade.midtoneDetail, grade.shadows, grade.highlights, grade.blacks, grade.whites
// i18n-keys: grade.tip.temperature, grade.tip.tint, grade.tip.contrast, grade.tip.pivot, grade.tip.saturation, grade.tip.midtoneDetail, grade.tip.shadows, grade.tip.highlights, grade.tip.blacks, grade.tip.whites
const WHEELS = [
  { key: 'lift', label: 'grade.lift', mul: false, chroma: 0.08, master: 0.15, digits: 3 },
  { key: 'gamma', label: 'grade.gamma', mul: false, chroma: 0.08, master: 0.25, digits: 3 },
  { key: 'gain', label: 'grade.gain', mul: true, chroma: 0.1, master: 0.3, digits: 3 },
  { key: 'offset', label: 'grade.offset', mul: false, chroma: 0.3, master: 1.5, digits: 2 },
] as const;
const SCRUBS = [
  { key: 'temperature', label: 'grade.temperature', tip: 'grade.tip.temperature', unit: 'mired', span: 60, digits: 1 },
  { key: 'tint', label: 'grade.tint', tip: 'grade.tip.tint', unit: '', span: 60, digits: 1 },
  { key: 'contrast', label: 'grade.contrast', tip: 'grade.tip.contrast', unit: '×', span: 0.6, digits: 3 },
  { key: 'pivot', label: 'grade.pivot', tip: 'grade.tip.pivot', unit: '', span: 0.2, digits: 4 },
  { key: 'saturation', label: 'grade.saturation', tip: 'grade.tip.saturation', unit: '×', span: 1, digits: 3 },
  { key: 'midtoneDetail', label: 'grade.midtoneDetail', tip: 'grade.tip.midtoneDetail', unit: '', span: 1, digits: 3 },
  { key: 'shadows', label: 'grade.shadows', tip: 'grade.tip.shadows', unit: 'st', span: 1.5, digits: 2 },
  { key: 'highlights', label: 'grade.highlights', tip: 'grade.tip.highlights', unit: 'st', span: 1.5, digits: 2 },
  { key: 'blacks', label: 'grade.blacks', tip: 'grade.tip.blacks', unit: 'st', span: 1.5, digits: 2 },
  { key: 'whites', label: 'grade.whites', tip: 'grade.tip.whites', unit: 'st', span: 1.5, digits: 2 },
] as const;

const curveIsSet = (l: any, k: string) => Array.isArray(l?.[k]) ? l[k].length > 0 : l?.[k] !== undefined;

export function createColorPage(h: ColorHost) {
  // ------------------------------------------------------------------ state
  let active = false;
  let clipId: string | null = null;
  let layerSel = 0;
  let compare: 'off' | 'ab' | 'split' = 'off';
  let compareAll = load('compareAll', false);
  let split = 0.5;
  let zoom = 1;
  let pan: [number, number] = [0, 0];
  let scopeKinds: ScopeKind[] = load('scopes', ['waveform', 'vector']);
  let dragging = 0;
  let builtFor: { p: RProject | null; clip: string | null; layer: number } = { p: null, clip: null, layer: -1 };
  let before: { key: string; canvas: HTMLCanvasElement } | null = null;
  let toneKey: (typeof TONE_KEYS)[number] = load('toneKey', 'luma');
  let hueKey: (typeof HUE_KEYS)[number] = load('hueKey', 'hueSat');
  let lastScopeData: ScopeData | null = null;
  /** curve editors on the page: Delete removes their selected point */
  let curveEditors: Array<{ deleteSelected(): boolean; update(): void }> = [];
  /** the hue curve editor on screen (Ctrl+click on the picture adds a point at the color's hue) */
  let hueEditor: { addAt(x: number): void } | null = null;
  /** the bottom panel: the layer's own tool, its qualifier or its windows */
  let toolTab: 'layer' | 'qualifier' | 'windows' = load('toolTab', 'layer');
  /** key view on the picture (gradeView.matte): off / highlight / black and white */
  let keyView: 'off' | 'highlight' | 'bw' = 'off';
  /** the selected window of the layer (its handles are shown) */
  let winSel = 0;
  /** the eyedropper is armed; the colors picked so far for one layer (Shift adds to them) */
  let picking = false;
  let picks: Array<[number, number, number]> = [];
  let picksFor = '';

  const style = el('style');
  style.textContent = COLOR_CSS;
  document.head.append(style);

  // ------------------------------------------------------------------ page structure
  const sw = el('div', 'cg-switch');
  const bEdit = el('button', 'on', t('grade.modeEdit'));
  const bColor = el('button', '', t('grade.modeColor'));
  bEdit.dataset.cmd = 'mode-edit';
  bColor.dataset.cmd = 'mode-color';
  bEdit.title = t('grade.modeEditTip');
  bColor.title = t('grade.modeColorTip');
  sw.append(bEdit, bColor);
  document.getElementById('status')?.before(sw);

  const row = el('div');
  row.id = 'cgrow';
  const scopesSide = el('aside', 'cg-side');
  const layersSide = el('aside', 'cg-side right');
  h.viewer.before(row);
  row.append(scopesSide, layersSide);

  const panel = el('div');
  panel.id = 'cgpanel';
  document.getElementById('controls')?.after(panel);

  const hit = el('div', 'cg-hit');
  const over = el('canvas', 'cg-over') as HTMLCanvasElement;
  const labA = el('div', 'cg-splitlabel', t('grade.splitOriginal'));
  const labB = el('div', 'cg-splitlabel', t('grade.splitGraded'));
  /** window handles and the eyedropper's rectangle (drawing only; the pointer goes to `hit`) */
  const hov = el('canvas', 'cg-hov') as HTMLCanvasElement;
  h.viewer.append(over, hit, labA, labB, hov);

  // ------------------------------------------------------------------ helpers
  const project = () => h.project();
  const clipById = (id: string | null): RClip | null => {
    const p = project();
    if (!p || !id) return null;
    for (const { clip } of allClips(p)) if (clip.id === id) return clip;
    return null;
  };
  const clip = () => clipById(clipId);
  const localOf = (c: RClip) => Math.max(0, Math.min(c.duration, h.frame() / project()!.fps - c.start));
  const gradeOf = (c: RClip) => ((gradeView.drafts.get(clipKey(c)) ?? c.props.grade ?? []) as any[]);
  const layerPath = (c: RClip, i: number): Path => [...c.jsonPath, 'grade', i];

  /** set an animatable value: with keyframes, the key at the playhead (or a new key); else the value */
  function setAnim(path: Path, current: unknown, value: unknown, local: number): Op {
    const fps = project()!.fps;
    if (isKeyframed(current as any)) {
      const kf = (current as any).kf as Array<{ t: number }>;
      const i = kf.findIndex((k) => Math.abs(k.t - local) < 0.5 / fps);
      if (i >= 0) return { op: 'set', path: [...path, i, 'v'], value };
      let at = kf.findIndex((k) => k.t > local);
      if (at < 0) at = kf.length;
      return { op: 'insert', path, index: at, value: { t: r4(local), v: value } };
    }
    return { op: 'set', path, value };
  }

  async function commit(ops: Op[], label: string) {
    const c = clip();
    try {
      await h.editor.commit(ops, label);
    } finally {
      dragging = 0;
      // the new project (with the committed value) has been drawn; drop the draft and redraw from
      // the file (also when the edit was refused, so the picture never keeps an unsaved value)
      if (c && gradeView.drafts.delete(clipKey(c))) redrawSoon();
      buildTool(true);
    }
  }
  // Delete / Backspace on the Edit page deletes clips: on the color page they do nothing
  // (layers are removed with their ✕), so a reflex never deletes a shot
  window.addEventListener(
    'keydown',
    (e) => {
      if (!active) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape' && picking) {
        picking = false;
        buildTool(true);
        drawHandles();
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (toolTab === 'windows' && windowsNow().length) {
          const ws = windowsNow();
          ws.splice(Math.min(winSel, ws.length - 1), 1);
          winSel = Math.max(0, Math.min(winSel, ws.length - 1));
          commitWindows(ws, t('grade.undo.winRemove', { n: winSel + 1 }));
        } else curveEditors.some((ed) => ed.deleteSelected());
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },
    true,
  );

  // drafts: the picture follows a dragged control without writing the file
  let pendingDraw = false;
  let drawing = false;
  function redrawSoon() {
    if (drawing) {
      pendingDraw = true;
      return;
    }
    drawing = true;
    requestAnimationFrame(async () => {
      try {
        await h.redraw();
      } finally {
        drawing = false;
        if (pendingDraw) {
          pendingDraw = false;
          redrawSoon();
        }
      }
    });
  }
  function draft(layer: number, param: string, value: unknown) {
    const c = clip();
    if (!c) return;
    const g = JSON.parse(JSON.stringify(c.props.grade ?? []));
    if (!g[layer]) return;
    g[layer][param] = value;
    gradeView.drafts.set(clipKey(c), g);
    redrawSoon();
  }

  // ------------------------------------------------------------------ mode
  function setMode(color: boolean) {
    if (color === active) return;
    active = color;
    bEdit.classList.toggle('on', !color);
    bColor.classList.toggle('on', color);
    document.body.classList.toggle('cg-color', color);
    if (color) {
      row.insertBefore(h.viewer, layersSide);
      const sel = h.editor.selection;
      if (sel.length === 1) clipId = sel[0];
      if (!clip()) clipId = pickAt(null);
      buildAll();
    } else {
      row.before(h.viewer);
      zoom = 1;
      pan = [0, 0];
      applyZoom();
      gradeView.bypass = null;
      gradeView.matte = null;
      picking = false;
      compare = 'off';
      over.style.display = 'none';
      void h.redraw();
    }
    save('mode', color);
  }
  bEdit.onclick = () => setMode(false);
  bColor.onclick = () => setMode(true);

  // ------------------------------------------------------------------ picture: select, zoom, pan, split
  function canvasPoint(e: MouseEvent): [number, number] | null {
    const p = project();
    if (!p) return null;
    const b = h.canvas.getBoundingClientRect();
    return [((e.clientX - b.left) / b.width) * p.width, ((e.clientY - b.top) / b.height) * p.height];
  }
  const inside = (pt: [number, number], c: Array<[number, number]>) => {
    let s = 0;
    for (let i = 0; i < 4; i++) {
      const a = c[i];
      const b = c[(i + 1) % 4];
      const cr = (b[0] - a[0]) * (pt[1] - a[1]) - (b[1] - a[1]) * (pt[0] - a[0]);
      if (cr !== 0) {
        if (s === 0) s = Math.sign(cr);
        else if (Math.sign(cr) !== s) return false;
      }
    }
    return true;
  };
  /** the topmost media clip at a point (any clip with Alt); null point = the topmost full-frame media clip */
  function pickAt(pt: [number, number] | null, any = false): string | null {
    const items = h.layout(h.frame());
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it.group || it.transition?.role === 'from') continue;
      const c = clipById(it.id);
      if (!c) continue;
      if (!any && !gradesSource(c)) continue;
      if (pt && !inside(pt, it.corners)) continue;
      return it.id;
    }
    return null;
  }
  function applyZoom() {
    const t = zoom === 1 && pan[0] === 0 && pan[1] === 0 ? '' : `translate(${pan[0]}px, ${pan[1]}px) scale(${zoom})`;
    h.canvas.style.transform = t;
    const p = project();
    const fitW = parseFloat(h.canvas.style.width) || 1;
    h.canvas.style.imageRendering = p && (fitW * zoom) / p.width > 1.5 ? 'pixelated' : '';
    hit.classList.toggle('zoomed', zoom > 1);
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    placeOverlay();
  }
  function placeOverlay() {
    const c = h.canvas;
    Object.assign(over.style, {
      left: `${c.offsetLeft}px`,
      top: `${c.offsetTop}px`,
      width: c.style.width,
      height: c.style.height,
      transform: c.style.transform,
      imageRendering: c.style.imageRendering,
    });
    const b = c.getBoundingClientRect();
    const v = h.viewer.getBoundingClientRect();
    drawHandles();
    const show = active && compare === 'split';
    labA.style.display = labB.style.display = show ? 'block' : 'none';
    if (show) {
      const x = b.left - v.left + b.width * split;
      labA.style.left = `${Math.max(4, x - 76)}px`;
      labB.style.left = `${x + 8}px`;
    }
  }
  new ResizeObserver(() => placeOverlay()).observe(h.canvas);

  hit.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const nz = Math.max(0.25, Math.min(8, zoom * Math.pow(1.0015, -e.deltaY)));
      // keep the point under the cursor in place
      const b = h.viewer.getBoundingClientRect();
      const cx = e.clientX - b.left - b.width / 2;
      const cy = e.clientY - b.top - b.height / 2;
      pan = [cx - ((cx - pan[0]) * nz) / zoom, cy - ((cy - pan[1]) * nz) / zoom];
      zoom = nz;
      if (Math.abs(zoom - 1) < 0.02) {
        zoom = 1;
        pan = [0, 0];
      }
      applyZoom();
    },
    { passive: false },
  );
  hit.addEventListener('dblclick', () => {
    zoom = 1;
    pan = [0, 0];
    applyZoom();
  });
  hit.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const b = h.canvas.getBoundingClientRect();
    const onSplit = compare === 'split' && Math.abs(e.clientX - (b.left + b.width * split)) < 8 && e.clientY > b.top && e.clientY < b.bottom;
    hit.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const p0 = [...pan];
    let moved = false;
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true;
      if (onSplit) {
        split = Math.max(0, Math.min(1, (ev.clientX - b.left) / b.width));
        drawOverlay();
      } else if (zoom > 1) {
        pan = [p0[0] + ev.clientX - x0, p0[1] + ev.clientY - y0];
        applyZoom();
      }
    };
    const up = (ev: PointerEvent) => {
      hit.removeEventListener('pointermove', mv);
      hit.removeEventListener('pointerup', up);
      if (moved) return;
      const pt = canvasPoint(ev);
      if (ev.ctrlKey && pt && hueEditor && pickHue(pt)) return;
      const id = pt ? pickAt(pt, ev.altKey) : null;
      if (id && id !== clipId) {
        clipId = id;
        layerSel = 0;
        h.editor.selectClips([id]);
        buildAll();
      }
    };
    hit.addEventListener('pointermove', mv);
    hit.addEventListener('pointerup', up);
  });
  hit.addEventListener('pointermove', (e) => {
    if (compare !== 'split') return (hit.style.cursor = '');
    const b = h.canvas.getBoundingClientRect();
    hit.style.cursor = Math.abs(e.clientX - (b.left + b.width * split)) < 8 ? 'ew-resize' : '';
  });

  /** Ctrl+click on the picture with a hue curve open: a point at the hue of the color there (5×5 px) */
  function pickHue(pt: [number, number]): boolean {
    const p = project();
    if (!p || !hueEditor) return false;
    const k = h.canvas.width / p.width;
    const x = Math.max(0, Math.min(h.canvas.width - 5, Math.round(pt[0] * k) - 2));
    const y = Math.max(0, Math.min(h.canvas.height - 5, Math.round(pt[1] * k) - 2));
    const d = h.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(x, y, 5, 5).data;
    const m = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) m[c] += d[i + c] / 255 / 25;
    const c = chroma(m[0], m[1], m[2]);
    if (c.sat < 0.04) {
      h.toast(t('grade.pickGray'));
      return true;
    }
    hueEditor.addAt(c.hue);
    return true;
  }

  // ------------------------------------------------------------------ compare (monitor-only: not saved)
  function bypassSet(): 'all' | Set<string> | null {
    const c = clip();
    if (compareAll || !c) return 'all';
    return new Set([clipKey(c)]);
  }
  /** the frame without grades (all, or only the selected clip's), cached per project / frame */
  function beforeCanvas(): HTMLCanvasElement | null {
    const p = project();
    if (!p) return null;
    const c = clip();
    const key = `${h.frame()}|${compareAll ? 'all' : c ? clipKey(c) : 'all'}|${h.canvas.width}x${h.canvas.height}`;
    if (before && before.key === key && (before as any).p === p) return before.canvas;
    const cv = before?.canvas ?? el('canvas');
    cv.width = h.canvas.width;
    cv.height = h.canvas.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true, alpha: true, colorSpace: 'srgb' })!;
    const prev = gradeView.bypass;
    const drafts = new Map(gradeView.drafts);
    const matte = gradeView.matte;
    gradeView.bypass = bypassSet();
    gradeView.drafts.clear();
    gradeView.matte = null;
    try {
      renderFrame(h.rendererFor(cv.width / p.width), ctx, h.frame());
    } finally {
      gradeView.bypass = prev;
      gradeView.matte = matte;
      for (const [k, v] of drafts) gradeView.drafts.set(k, v);
    }
    before = { key, canvas: cv };
    (before as any).p = p;
    return cv;
  }
  function drawOverlay() {
    if (!active || compare === 'off' || h.isPlaying()) {
      over.style.display = 'none';
      placeOverlay();
      return;
    }
    const src = beforeCanvas();
    if (!src) return;
    over.width = src.width;
    over.height = src.height;
    const g = over.getContext('2d')!;
    g.clearRect(0, 0, over.width, over.height);
    const w = compare === 'ab' ? src.width : Math.round(src.width * split);
    if (w > 0) g.drawImage(src, 0, 0, w, src.height, 0, 0, w, src.height);
    if (compare === 'split') {
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.fillRect(Math.max(0, w - 1), 0, 2, over.height);
    }
    over.style.display = 'block';
    placeOverlay();
  }

  // ------------------------------------------------------------------ scopes
  const slots = [0, 1].map((n) => {
    const box = el('div', 'cg-scope');
    const chips = el('div', 'cg-chips');
    const cv = el('canvas') as HTMLCanvasElement;
    const names: Record<ScopeKind, string> = { waveform: t('grade.scope.waveform'), parade: t('grade.scope.parade'), vector: t('grade.scope.vector'), histogram: t('grade.scope.histogram') };
    for (const k of SCOPE_KINDS) {
      const b = el('button', `cg-chip${scopeKinds[n] === k ? ' on' : ''}`, names[k]);
      b.dataset.kind = k;
      b.onclick = () => {
        scopeKinds[n] = k;
        save('scopes', scopeKinds);
        for (const x of chips.children) x.classList.toggle('on', x === b);
        void drawScopes();
      };
      chips.append(b);
    }
    box.append(chips, cv);
    scopesSide.append(box);
    return cv;
  });
  const scopeHead = el('div', 'cg-sidehead');
  scopeHead.append(el('span', 'label', t('grade.scopes')), el('span', 'num', t('grade.scopesOf')));
  scopesSide.prepend(scopeHead);
  let scopeTimer: ReturnType<typeof setTimeout> | undefined;
  let lastScope = 0;
  async function drawScopes() {
    if (!active) return;
    const c = h.canvas;
    if (!c.width || !c.height) return;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const step = Math.max(1, Math.round(Math.sqrt((c.width * c.height) / 400000)));
    const d = computeScopes(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { step, cols: 300 });
    lastScopeData = d;
    for (const u of updaters) u();
    slots.forEach((cv, i) => {
      const r = cv.getBoundingClientRect();
      const dpr = devicePixelRatio || 1;
      cv.width = Math.max(10, Math.round(r.width * dpr));
      cv.height = Math.max(10, Math.round(r.height * dpr));
      const g = cv.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      DRAW[scopeKinds[i]](g, d, { x: 0, y: 0, w: r.width, h: r.height });
    });
    lastScope = performance.now();
  }
  function scopesSoon() {
    clearTimeout(scopeTimer);
    // at most ~15 updates per second while dragging
    scopeTimer = setTimeout(() => void drawScopes(), Math.max(0, 66 - (performance.now() - lastScope)));
  }
  new ResizeObserver(() => scopesSoon()).observe(scopesSide);

  // ------------------------------------------------------------------ bottom panel: bar + tools
  const bar = el('div', 'cg-bar');
  const tab = el('button', 'cg-tab on', t('grade.primaries'));
  const seg = el('div', 'cg-seg');
  const cmpBtns = (['off', 'ab', 'split'] as const).map((m) => {
    const b = el('button', m === compare ? 'on' : '', m === 'off' ? t('grade.cmpGraded') : m === 'ab' ? t('grade.cmpOriginal') : t('grade.cmpSplit'));
    b.title = m === 'off' ? t('grade.cmpGradedTip') : m === 'ab' ? t('grade.cmpOriginalTip') : t('grade.cmpSplitTip');
    b.dataset.cmd = `compare-${m}`;
    b.onclick = () => setCompare(m);
    seg.append(b);
    return b;
  });
  const tgt = el('div', 'cg-seg');
  const tClip = el('button', compareAll ? '' : 'on', t('grade.cmpClip'));
  const tAll = el('button', compareAll ? 'on' : '', t('grade.cmpAll'));
  tClip.title = t('grade.cmpClipTip');
  tClip.dataset.cmd = 'compare-clip';
  tAll.dataset.cmd = 'compare-all';
  tAll.title = t('grade.cmpAllTip');
  tgt.append(tClip, tAll);
  tClip.onclick = () => setTarget(false);
  tAll.onclick = () => setTarget(true);
  const zoomLabel = el('span', 'cg-zoom', '100%');
  zoomLabel.title = t('grade.zoomTip');
  tab.dataset.cmd = 'tool-layer';
  const tabQ = el('button', 'cg-tab', t('grade.qualTab'));
  tabQ.dataset.cmd = 'tool-qualifier';
  tabQ.title = t('grade.qualTabTip');
  const tabW = el('button', 'cg-tab', t('grade.winTab'));
  tabW.dataset.cmd = 'tool-windows';
  tabW.title = t('grade.winTabTip');
  const tabs = { layer: tab, qualifier: tabQ, windows: tabW } as const;
  for (const [k, b] of Object.entries(tabs)) b.onclick = () => setToolTab(k as typeof toolTab);
  const kv = el('div', 'cg-seg');
  const kvBtns = (['off', 'highlight', 'bw'] as const).map((m) => {
    const b = el('button', m === keyView ? 'on' : '', t(m === 'off' ? 'grade.keyOff' : m === 'highlight' ? 'grade.keyHighlight' : 'grade.keyBw'));
    b.title = t(m === 'off' ? 'grade.keyOffTip' : m === 'highlight' ? 'grade.keyHighlightTip' : 'grade.keyBwTip');
    b.dataset.cmd = `key-${m}`;
    b.onclick = () => setKeyView(m);
    kv.append(b);
    return b;
  });
  bar.append(tab, tabQ, tabW, el('span', 'grow'), el('span', 'label', t('grade.keyView')), kv, el('span', 'label', t('grade.compare')), seg, tgt, zoomLabel);
  const tool = el('div', 'cg-tool');
  // whole grades: copy / paste, presets, the clip strip (stack-tools.ts)
  const stackHost: StackHost = {
    project,
    clip,
    clips: () => {
      const p = project();
      if (!p) return [];
      return [...allClips(p)].map((x) => x.clip).filter((c) => gradesSource(c) || c.type === 'adjustment').sort((a, b) => a.startFrame - b.startFrame);
    },
    select: (id) => {
      clipId = id;
      layerSel = 0;
      h.editor.selectClips([id]);
      buildAll();
    },
    frame: () => h.frame(),
    seek: (f) => h.seek(f),
    commit: (ops, label) => commit(ops, label),
    toast: (m, e) => h.toast(m, e),
  };
  const strip = clipStrip(stackHost);
  panel.append(bar, strip.root, tool);

  function setToolTab(k: typeof toolTab) {
    toolTab = k;
    save('toolTab', k);
    picking = false;
    buildTool(true);
    drawHandles();
  }
  function setKeyView(m: typeof keyView) {
    keyView = m;
    kvBtns.forEach((b, i) => b.classList.toggle('on', ['off', 'highlight', 'bw'][i] === m));
    applyMatte(true);
  }
  /** the key view follows the selected clip and layer */
  function applyMatte(force = false) {
    const c = clip();
    const want = active && keyView !== 'off' && c && gradeOf(c)[layerSel] ? { clip: clipKey(c), index: layerSel, mode: keyView } : null;
    const cur = gradeView.matte;
    if (!force && JSON.stringify(want) === JSON.stringify(cur)) return;
    gradeView.matte = want;
    redrawSoon();
  }

  // ------------------------------------------------------------------ window handles, the eyedropper (on the picture)
  /** box px of the selected object ↔ viewer px (its layout box on the canvas, the canvas on screen) */
  function boxMapping(): Mapping | null {
    const p = project();
    const c = clip();
    if (!p || !c) return null;
    const it = h.layout(h.frame()).find((x) => x.id === c.id && !x.group);
    const r = h.canvas.getBoundingClientRect();
    const v = h.viewer.getBoundingClientRect();
    const kx = r.width / p.width;
    const ky = r.height / p.height;
    let c0: [number, number] = [0, 0];
    let ux: [number, number] = [1, 0];
    let uy: [number, number] = [0, 1];
    if (it && it.size.w > 0 && it.size.h > 0) {
      c0 = it.corners[0];
      ux = [(it.corners[1][0] - c0[0]) / it.size.w, (it.corners[1][1] - c0[1]) / it.size.w];
      uy = [(it.corners[3][0] - c0[0]) / it.size.h, (it.corners[3][1] - c0[1]) / it.size.h];
    }
    const det = ux[0] * uy[1] - ux[1] * uy[0] || 1;
    const ox = r.left - v.left;
    const oy = r.top - v.top;
    return {
      toScreen: (b) => [ox + (c0[0] + ux[0] * b[0] + uy[0] * b[1]) * kx, oy + (c0[1] + ux[1] * b[0] + uy[1] * b[1]) * ky],
      fromScreen: (q) => {
        const cx = (q[0] - ox) / kx - c0[0];
        const cy = (q[1] - oy) / ky - c0[1];
        return [(cx * uy[1] - cy * uy[0]) / det, (-cx * ux[1] + cy * ux[0]) / det];
      },
      scale: Math.sqrt(Math.abs(det) * kx * ky),
    };
  }
  /** the selected layer's windows at the playhead (the draft while dragging) */
  function windowsNow(): any[] {
    const c = clip();
    if (!c) return [];
    const l = gradeOf(c)[layerSel];
    // windows written without a shape: the default one, centred in the object's box
    const it = h.layout(h.frame()).find((x) => x.id === c.id && !x.group);
    const box: [number, number] = it ? [it.size.w, it.size.h] : [project()!.width, project()!.height];
    return Array.isArray(l?.windows) ? l.windows.map((w: any) => windowShape(evalDeep(w, localOf(c)), box)) : [];
  }
  let pickRect: [number, number, number, number] | null = null;
  function drawHandles() {
    const v = h.viewer.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    const w = Math.max(1, Math.round(v.width * dpr));
    const hh = Math.max(1, Math.round(v.height * dpr));
    if (hov.width !== w || hov.height !== hh) {
      hov.width = w;
      hov.height = hh;
    }
    const g = hov.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, v.width, v.height);
    hov.style.display = active ? 'block' : 'none';
    if (!active || h.isPlaying()) return;
    if (toolTab === 'windows') {
      const m = boxMapping();
      const ws = windowsNow();
      if (m && ws.length) drawWindows(g, ws, Math.min(winSel, ws.length - 1), m);
    }
    if (pickRect) {
      const [x0, y0, x1, y1] = pickRect;
      g.strokeStyle = '#ffffff';
      g.setLineDash([4, 3]);
      g.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0));
      g.setLineDash([]);
    }
    hit.style.cursor = picking ? 'crosshair' : '';
  }
  const viewerPt = (e: MouseEvent): [number, number] => {
    const v = h.viewer.getBoundingClientRect();
    return [e.clientX - v.left, e.clientY - v.top];
  };
  /** windows → file: per window only what changed; added / removed windows as such */
  function commitWindows(ws: any[], what: string) {
    const c = clip();
    if (!c) return;
    const local = localOf(c);
    const path = [...layerPath(c, layerSel), 'windows'];
    const raw = (c.props.grade?.[layerSel]?.windows ?? []) as any[];
    const sa = (pp: Path, cur: unknown, v: unknown) => setAnim(pp, cur, v, local);
    let ops: Op[];
    if (!ws.length) ops = raw.length ? [{ op: 'delete', path }] : [];
    else if (!raw.length) ops = [{ op: 'set', path, value: ws }];
    else if (ws.length > raw.length) ops = [{ op: 'insert', path, index: raw.length, value: ws[ws.length - 1] }];
    else if (ws.length < raw.length) {
      let j = raw.findIndex((w, i) => i >= ws.length || JSON.stringify(evalDeep(w, local)) !== JSON.stringify(ws[i]));
      if (j < 0) j = raw.length - 1;
      ops = [{ op: 'remove', path, index: j }];
    } else ops = ws.flatMap((w, j) => objectOps([...path, j], raw[j], w, sa, local));
    if (ops.length) void commit(ops, t('grade.undo.param', { what, clip: c.id }));
    else {
      dragging = 0;
      if (gradeView.drafts.delete(clipKey(c))) redrawSoon();
      drawHandles();
    }
  }
  /** the eyedropper: the colors of an area at the selected layer's input → its qualifier */
  function pickArea(x0: number, y0: number, x1: number, y1: number, add: boolean) {
    const c = clip();
    const p = project();
    if (!c || !p) return;
    const x = Math.min(x0, x1);
    const y = Math.min(y0, y1);
    const w = Math.max(4, Math.abs(x1 - x0));
    const hh = Math.max(4, Math.abs(y1 - y0));
    // the same trace as `ave color sample --suggest-qualifier`: the pixels as they enter the layer
    const cv = el('canvas');
    cv.width = h.canvas.width;
    cv.height = h.canvas.height;
    const ctx = cv.getContext('2d', { willReadFrequently: true, alpha: true, colorSpace: 'srgb' })!;
    const matte = gradeView.matte;
    gradeView.matte = null;
    gradeView.trace = { clip: c.id, x: x - w / 2 * 0, y, w, h: hh, suggestAt: layerSel };
    let px: Array<[number, number, number]> | undefined;
    try {
      renderFrame(h.rendererFor(cv.width / p.width), ctx, h.frame());
      px = gradeView.trace?.result?.pixels as any;
    } finally {
      gradeView.trace = null;
      gradeView.matte = matte;
    }
    if (!px?.length) {
      // the clip has no active grade yet: the picture as shown is its input
      const k = h.canvas.width / p.width;
      const d = h.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(Math.round(x * k), Math.round(y * k), Math.max(1, Math.round(w * k)), Math.max(1, Math.round(hh * k))).data;
      px = [];
      for (let i = 0; i < d.length; i += 4) px.push([d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]);
    }
    const key = `${clipKey(c)}#${layerSel}`;
    if (!add || picksFor !== key) picks = [];
    picksFor = key;
    picks.push(...px);
    if (picks.length > 20000) picks = picks.slice(picks.length - 20000);
    const local = localOf(c);
    const raw = c.props.grade?.[layerSel]?.qualifier;
    const cur = raw ? evalDeep(raw, local) : {};
    const next: Record<string, unknown> = { ...suggestQualifier(picks) };
    for (const k of ['denoise', 'blur', 'cleanBlack', 'cleanWhite', 'invert', 'enabled']) if (cur[k] !== undefined) next[k] = cur[k];
    picking = false;
    const ops = objectOps([...layerPath(c, layerSel), 'qualifier'], raw, next, (pp, cv2, v) => setAnim(pp, cv2, v, local), local);
    if (ops.length) void commit(ops, t('grade.undo.qualPick', { clip: c.id }));
    else buildTool(true);
    // a luma-only qualifier (a nearly neutral pick) or the added finesse (a dark pick) is said, not guessed
    const info = pickInfo(picks);
    const said = [...(info.neutral ? [t('grade.qual.pickNeutral', { sat: info.medianSat.toFixed(2) })] : []), ...(info.dark ? [t('grade.qual.pickDark', { luma: info.medianLuma.toFixed(2) })] : [])];
    if (said.length) h.toast(said.join(' · '));
  }
  // picture interactions of the qualifier / windows tools come before selecting and panning
  hit.addEventListener(
    'pointerdown',
    (e) => {
      if (!active || e.button !== 0) return;
      const c = clip();
      if (!c) return;
      const pt = viewerPt(e);
      if (picking) {
        e.stopImmediatePropagation();
        hit.setPointerCapture(e.pointerId);
        pickRect = [pt[0], pt[1], pt[0], pt[1]];
        const mv = (ev: PointerEvent) => {
          const q = viewerPt(ev);
          pickRect = [pt[0], pt[1], q[0], q[1]];
          drawHandles();
        };
        const up = (ev: PointerEvent) => {
          hit.removeEventListener('pointermove', mv);
          hit.removeEventListener('pointerup', up);
          const m = boxMapping();
          const r = pickRect!;
          pickRect = null;
          drawHandles();
          if (!m) return;
          // viewer px → canvas (project) px
          const p = project()!;
          const cr = h.canvas.getBoundingClientRect();
          const v = h.viewer.getBoundingClientRect();
          const toC = (q: number, o: number, size: number, n: number) => ((q - o) / size) * n;
          let [ax, ay, bx, by] = [toC(r[0], cr.left - v.left, cr.width, p.width), toC(r[1], cr.top - v.top, cr.height, p.height), toC(r[2], cr.left - v.left, cr.width, p.width), toC(r[3], cr.top - v.top, cr.height, p.height)];
          if (Math.abs(bx - ax) < 4 && Math.abs(by - ay) < 4) [ax, ay, bx, by] = [ax - 2, ay - 2, ax + 3, ay + 3];
          pickArea(ax, ay, bx, by, ev.shiftKey);
        };
        hit.addEventListener('pointermove', mv);
        hit.addEventListener('pointerup', up);
        return;
      }
      if (toolTab !== 'windows') return;
      const m = boxMapping();
      if (!m) return;
      const ws = windowsNow();
      if (e.altKey) {
        const ins = insertPoint(ws, winSel, m, pt);
        if (ins) {
          e.stopImmediatePropagation();
          commitWindows(ins, t('grade.undo.winPoint'));
          return;
        }
      }
      const hd = hitWindow(ws, Math.min(winSel, ws.length - 1), m, pt);
      if (!hd) return;
      e.stopImmediatePropagation();
      hit.setPointerCapture(e.pointerId);
      const sel0 = winSel;
      winSel = hd.win;
      const a = m.fromScreen(pt);
      let fx = 0;
      let fy = 0;
      let lx = e.clientX;
      let ly = e.clientY;
      let moved = false;
      let cur = ws;
      const mv = (ev: PointerEvent) => {
        const k = ev.shiftKey ? 0.2 : 1;
        fx += (ev.clientX - lx) * k;
        fy += (ev.clientY - ly) * k;
        lx = ev.clientX;
        ly = ev.clientY;
        if (!moved && Math.hypot(fx, fy) < 3) return;
        moved = true;
        cur = dragWindow(ws, hd, a, m.fromScreen([pt[0] + fx, pt[1] + fy]));
        dragging = 1;
        draft(layerSel, 'windows', cur);
        drawHandles();
        const w = cur[hd.win];
        showTip(ev, w.type === 'gradient' ? `${w.from.join(', ')} → ${w.to.join(', ')}` : w.type === 'ellipse' ? `${w.center.join(', ')} · ${[].concat(w.radius).join(' × ')}${w.rotation ? ` · ${w.rotation}°` : ''}${w.feather ? ` · ${t('grade.win.feather')} ${w.feather}` : ''}` : w.type === 'rect' ? `${w.rect.join(', ')}${w.rotation ? ` · ${w.rotation}°` : ''}${w.feather ? ` · ${t('grade.win.feather')} ${w.feather}` : ''}` : `${w.points.length} pt`); // i18n-ok: numbers
      };
      const up = () => {
        hit.removeEventListener('pointermove', mv);
        hit.removeEventListener('pointerup', up);
        hideTip();
        if (moved) commitWindows(cur, t('grade.undo.winShape', { n: hd.win + 1 }));
        else if (sel0 !== winSel) buildTool(true);
        drawHandles();
      };
      hit.addEventListener('pointermove', mv);
      hit.addEventListener('pointerup', up);
    },
    true,
  );
  // double-click a polygon point: remove it (at least three stay)
  hit.addEventListener(
    'dblclick',
    (e) => {
      if (!active || toolTab !== 'windows') return;
      const m = boxMapping();
      const ws = windowsNow();
      if (!m) return;
      const hd = hitWindow(ws, winSel, m, viewerPt(e));
      if (hd?.part !== 'pt') return;
      e.stopImmediatePropagation();
      if (ws[hd.win].points.length <= 3) return;
      const v = JSON.parse(JSON.stringify(ws));
      v[hd.win].points.splice(hd.index, 1);
      commitWindows(v, t('grade.undo.winPoint'));
    },
    true,
  );

  function setCompare(m: typeof compare) {
    compare = m;
    cmpBtns.forEach((b, i) => b.classList.toggle('on', ['off', 'ab', 'split'][i] === m));
    drawOverlay();
  }
  function setTarget(all: boolean) {
    compareAll = all;
    save('compareAll', all);
    tClip.classList.toggle('on', !all);
    tAll.classList.toggle('on', all);
    before = null;
    drawOverlay();
  }
  window.addEventListener('keydown', (e) => {
    if (!active) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.key === '\\') {
      e.preventDefault();
      setCompare(compare === 'ab' ? 'off' : 'ab');
    }
  });

  // ------------------------------------------------------------------ layer stack (right)
  function buildLayers() {
    layersSide.innerHTML = '';
    const head = el('div', 'cg-sidehead');
    head.append(el('span', 'label', t('grade.stack')));
    layersSide.append(head);
    const c = clip();
    const p = project();
    if (!c || !p) {
      const n = el('div', 'cg-note', t('grade.pickHint'));
      n.style.padding = '12px';
      layersSide.append(n);
      return;
    }
    const info = el('div', 'cg-clip');
    info.append(el('div', 'cg-clipname', c.id));
    const at = h.frame() >= c.startFrame && h.frame() < c.endFrame;
    info.append(el('div', 'cg-sub', [typeText(c.type), gradesSource(c) ? t('grade.inSource') : t('grade.onLayer'), ...(at ? [] : [t('grade.notAtPlayhead')])].join(' · ')));
    if (gradesSource(c) && c.type !== 'module') {
      const f = el('div', 'cg-field');
      const sel = el('select') as HTMLSelectElement;
      sel.dataset.param = 'colorSpace';
      const cur = typeof c.props.colorSpace === 'string' ? c.props.colorSpace : (c.props.colorSpace?.space ?? 'rec709');
      for (const [id, d] of Object.entries(COLOR_SPACES)) {
        const o = el('option', '', id) as HTMLOptionElement;
        o.value = id;
        o.title = d.description;
        o.selected = id === cur;
        sel.append(o);
      }
      sel.title = t('grade.inputTip');
      sel.onchange = () =>
        void commit([sel.value === 'rec709' && typeof c.props.colorSpace !== 'object' ? { op: 'delete', path: [...c.jsonPath, 'colorSpace'] } : { op: 'set', path: [...c.jsonPath, 'colorSpace'], value: sel.value }], t('grade.undo.colorSpace', { clip: c.id }));
      f.append(el('span', '', t('grade.input')), sel);
      info.append(f);
    }
    if (!at) {
      const go = el('button', 'btn', t('grade.goToClip'));
      go.style.marginTop = '8px';
      go.onclick = () => h.seek(Math.min(c.endFrame - 1, c.startFrame + Math.round(p.fps * 0.5)));
      info.append(go);
    }
    layersSide.append(info);
    const list = el('div', 'cg-layers');
    const g = (c.props.grade ?? []) as any[];
    if (layerSel >= g.length) layerSel = Math.max(0, g.length - 1);
    const local = localOf(c);
    g.forEach((l, i) => {
      const def = reg().gradeLayers.get(l.type);
      const rowEl = el('div', `cg-layer${i === layerSel ? ' sel' : ''}${l.enabled === false ? ' off' : ''}`);
      rowEl.dataset.layer = String(i);
      const on = el('input') as HTMLInputElement;
      on.dataset.cmd = 'layer-on';
      on.type = 'checkbox';
      on.checked = l.enabled !== false;
      on.title = t('grade.layerOnTip');
      on.onclick = (e) => e.stopPropagation();
      on.onchange = () => void commit([on.checked ? { op: 'delete', path: [...layerPath(c, i), 'enabled'] } : { op: 'set', path: [...layerPath(c, i), 'enabled'], value: false }], t(on.checked ? 'grade.undo.enable' : 'grade.undo.disable', { n: i + 1, clip: c.id }));
      const nm = el('div', 'cg-lname');
      nm.append(el('span', '', l.name ?? (l.type === 'effect' ? String(l.effect) : `${i + 1} ${l.type}`)), el('span', 'cg-ltype', l.type));
      if (l.qualifier) {
        const q = el('span', `cg-ltype key${l.qualifier.enabled === false ? ' off' : ''}`, 'Q');
        q.title = t('grade.qualBadge');
        nm.append(q);
      }
      if (Array.isArray(l.windows) && l.windows.length) {
        const w = el('span', 'cg-ltype key', `W${l.windows.length > 1 ? l.windows.length : ''}`); // i18n-ok: a badge
        w.title = t('grade.winBadge');
        nm.append(w);
      }
      nm.title = t('grade.renameTip');
      nm.ondblclick = (e) => {
        e.stopPropagation();
        const inp = el('input', 'cg-type') as HTMLInputElement;
        inp.value = l.name ?? '';
        const r = nm.getBoundingClientRect();
        Object.assign(inp.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px` });
        document.body.append(inp);
        inp.focus();
        const fin = (ok: boolean) => {
          if (!inp.isConnected) return;
          const v = inp.value.trim();
          inp.remove();
          if (ok && v !== (l.name ?? '')) void commit([v ? { op: 'set', path: [...layerPath(c, i), 'name'], value: v } : { op: 'delete', path: [...layerPath(c, i), 'name'] }], t('grade.undo.rename', { n: i + 1, clip: c.id }));
        };
        inp.onkeydown = (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter') fin(true);
          if (ev.key === 'Escape') fin(false);
        };
        inp.onblur = () => fin(true);
      };
      const opv = l.opacity === undefined ? 1 : (evalAnim(l.opacity, local) as number);
      const op = el('span', 'cg-lop', `${Math.round(opv * 100)}%`);
      op.title = t('grade.opacityTip');
      opacityDrag(op, c, i, l, local);
      const btns = el('div', 'cg-lbtns');
      const up = el('button', '', '↑');
      up.dataset.cmd = 'layer-up';
      up.title = t('grade.upTip');
      up.disabled = i === 0;
      const dn = el('button', '', '↓');
      dn.dataset.cmd = 'layer-down';
      dn.title = t('grade.downTip');
      dn.disabled = i === g.length - 1;
      const del = el('button', '', '✕');
      del.dataset.cmd = 'layer-remove';
      del.title = t('grade.removeTip');
      const move = (to: number) => async (e: MouseEvent) => {
        e.stopPropagation();
        const src = await fetch('/api/source', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: layerPath(c, i) }) }).then((r) => r.json());
        layerSel = to;
        await commit([{ op: 'remove', path: [...c.jsonPath, 'grade'], index: i }, { op: 'insert', path: [...c.jsonPath, 'grade'], index: to, value: src.value }], t('grade.undo.move', { n: i + 1, clip: c.id }));
      };
      up.onclick = move(i - 1);
      dn.onclick = move(i + 1);
      del.onclick = (e) => {
        e.stopPropagation();
        void commit([g.length === 1 ? { op: 'delete', path: [...c.jsonPath, 'grade'] } : { op: 'remove', path: [...c.jsonPath, 'grade'], index: i }], t('grade.undo.remove', { n: i + 1, clip: c.id }));
      };
      btns.append(up, dn, del);
      rowEl.append(on, nm, op, btns);
      rowEl.onclick = () => {
        layerSel = i;
        buildLayers();
        buildTool(true);
      };
      if (!def) rowEl.title = t('grade.unknownLayer', { type: String(l.type) });
      list.append(rowEl);
    });
    if (!g.length) list.append(el('div', 'cg-note', t('grade.empty')));
    const add = el('div', 'cg-add');
    const bPrim = el('button', 'btn', t('grade.addPrimary'));
    bPrim.dataset.cmd = 'add-primary';
    bPrim.title = t('grade.addPrimaryTip');
    bPrim.onclick = () => addLayer({ type: 'primary' });
    const bFx = el('button', 'btn', t('grade.addEffect'));
    bFx.dataset.cmd = 'add-effect';
    bFx.title = t('grade.addEffectTip');
    bFx.onclick = (e) => {
      const menu = el('div', 'menu');
      for (const fx of gradeEffects()) {
        const it = itemText('effect', fx.name, fx.description);
        const b = el('button', '', it.name);
        b.dataset.type = fx.name;
        b.title = it.desc;
        b.onclick = () => {
          menu.remove();
          addLayer({ type: 'effect', effect: fx.name });
        };
        menu.append(b);
      }
      document.body.append(menu);
      menu.style.left = `${Math.min(e.clientX, innerWidth - 200)}px`;
      menu.style.top = `${Math.max(8, Math.min(e.clientY, innerHeight - 260))}px`;
      const close = (ev: MouseEvent) => {
        if (!menu.contains(ev.target as Node)) {
          menu.remove();
          removeEventListener('mousedown', close, true);
        }
      };
      setTimeout(() => addEventListener('mousedown', close, true));
    };
    const bCurves = el('button', 'btn', t('grade.addCurves'));
    bCurves.dataset.cmd = 'add-curves';
    bCurves.title = t('grade.addCurvesTip');
    bCurves.onclick = () => addLayer({ type: 'curves' });
    const bLut = el('button', 'btn', t('grade.addLut'));
    bLut.dataset.cmd = 'add-lut';
    bLut.title = t('grade.addLutTip');
    bLut.onclick = () => chooseCube((src) => addLayer({ type: 'lut', src }));
    add.append(bPrim, bCurves, bLut, bFx);
    list.append(add, stackButtons(stackHost));
    layersSide.append(list);
  }

  /** a .cube file picked in the browser, copied next to the project (luts/) by the editor server */
  function chooseCube(done: (src: string) => void) {
    const fi = el('input') as HTMLInputElement;
    fi.type = 'file';
    fi.accept = '.cube';
    fi.style.display = 'none';
    document.body.append(fi);
    fi.onchange = async () => {
      const file = fi.files?.[0];
      fi.remove();
      if (!file) return;
      try {
        const r = await fetch(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? r.statusText);
        done(j.src);
      } catch (e) {
        h.toast(t('grade.uploadFailed', { msg: (e as Error).message }), true);
      }
    };
    fi.click();
  }

  /** hue (vectorscope angle) and saturation distributions of the shown picture, from the vectorscope counts */
  function chromaHist(d: ScopeData, what: 'hue' | 'sat'): Float32Array {
    const out = new Float32Array(what === 'hue' ? 120 : 64);
    const vs = VEC_N / (2 * VEC_RANGE);
    for (let vy = 0; vy < VEC_N; vy++)
      for (let vx = 0; vx < VEC_N; vx++) {
        const n = d.vector[vy * VEC_N + vx];
        if (!n) continue;
        const cb = (vx + 0.5) / vs - VEC_RANGE;
        const cr = VEC_RANGE - (vy + 0.5) / vs;
        const sat = Math.hypot(cb, cr) / CHROMA_100;
        if (what === 'sat') out[Math.min(out.length - 1, Math.floor(sat * out.length))] += n;
        else if (sat > 0.04) out[Math.floor(((((Math.atan2(cr, cb) * 180) / Math.PI + 360) % 360) / 360) * out.length) % out.length] += n;
      }
    return out;
  }

  /** the shown picture over hue (0..360), saturation (0..1.5) and luma (0..1): the qualifier's bars */
  function qualHist(d: ScopeData, what: 'hue' | 'sat' | 'lum'): ArrayLike<number> {
    if (what === 'hue') return chromaHist(d, 'hue');
    if (what === 'lum') return d.hist.y;
    const out = new Float32Array(96);
    const vs = VEC_N / (2 * VEC_RANGE);
    for (let vy = 0; vy < VEC_N; vy++)
      for (let vx = 0; vx < VEC_N; vx++) {
        const n = d.vector[vy * VEC_N + vx];
        if (!n) continue;
        const sat = Math.hypot((vx + 0.5) / vs - VEC_RANGE, VEC_RANGE - (vy + 0.5) / vs) / CHROMA_100;
        out[Math.min(95, Math.floor((sat / 1.5) * 96))] += n;
      }
    return out;
  }

  function addLayer(value: Record<string, unknown>) {
    const c = clip();
    if (!c) return;
    const g = (c.props.grade ?? []) as any[];
    layerSel = g.length;
    void commit([g.length ? { op: 'insert', path: [...c.jsonPath, 'grade'], index: g.length, value } : { op: 'set', path: [...c.jsonPath, 'grade'], value: [value] }], t('grade.undo.add', { kind: String(value.type === 'effect' ? value.effect : value.type), clip: c.id }));
  }

  function opacityDrag(span: HTMLElement, c: RClip, i: number, l: any, _local: number) {
    // the playhead's time when the value is written (the stack is not rebuilt on every frame)
    span.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      span.setPointerCapture(e.pointerId);
      const v0 = l.opacity === undefined ? 1 : (evalAnim(l.opacity, localOf(c)) as number);
      const x0 = e.clientX;
      let v = v0;
      let moved = false;
      dragging++;
      const mv = (ev: PointerEvent) => {
        if (!moved && Math.abs(ev.clientX - x0) < 3) return;
        moved = true;
        v = Math.round(Math.max(0, Math.min(1, v0 + ((ev.clientX - x0) / 200) * (ev.shiftKey ? 0.2 : 1))) * 100) / 100;
        span.textContent = `${Math.round(v * 100)}%`;
        draft(i, 'opacity', v);
      };
      const up = () => {
        span.removeEventListener('pointermove', mv);
        span.removeEventListener('pointerup', up);
        dragging--;
        if (moved) void commit([setAnim([...layerPath(c, i), 'opacity'], l.opacity, v, localOf(c))], t('grade.undo.opacity', { n: i + 1, clip: c.id }));
      };
      span.addEventListener('pointermove', mv);
      span.addEventListener('pointerup', up);
    });
    span.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      typeNumber(span, (l.opacity === undefined ? 1 : (evalAnim(l.opacity, localOf(c)) as number)) * 100, (n) => void commit([setAnim([...layerPath(c, i), 'opacity'], l.opacity, Math.max(0, Math.min(1, n / 100)), localOf(c))], t('grade.undo.opacity', { n: i + 1, clip: c.id })), 0);
    });
  }

  // ------------------------------------------------------------------ tools of the selected layer (bottom)
  let updaters: Array<() => void> = [];
  function buildTool(force = false) {
    const c = clip();
    const p = project();
    const key = { p, clip: clipId, layer: layerSel };
    if (!force && builtFor.p === key.p && builtFor.clip === key.clip && builtFor.layer === key.layer) {
      for (const u of updaters) u();
      return;
    }
    if (dragging) return;
    builtFor = key;
    tool.innerHTML = '';
    tool.dataset.layer = '';
    tool.dataset.tool = toolTab;
    for (const [k, b] of Object.entries(tabs)) b.classList.toggle('on', k === toolTab);
    applyMatte();
    drawHandles();
    updaters = [drawHandles];
    curveEditors = [];
    hueEditor = null;
    if (!c || !p) {
      tool.append(el('div', 'cg-note', t('grade.selectClip')));
      return;
    }
    const g = (c.props.grade ?? []) as any[];
    const l = g[layerSel];
    tool.dataset.layer = String(l?.type ?? '');
    // the tab names the kind of the selected layer
    tab.textContent = l?.type === 'curves' ? t('grade.toneCurves') : l?.type === 'lut' ? t('grade.lutTab') : l?.type === 'effect' ? t('grade.effectTab') : t('grade.primaries');
    if (!l) {
      tool.append(el('div', 'cg-note', t('grade.addLayerHint')));
      return;
    }
    /** the clip-local time of the playhead, read when a value is shown or written (the panel is not rebuilt on every frame) */
    const lt = () => localOf(c);
    const cur = (name: string) => gradeOf(c)[layerSel]?.[name];
    const val = (name: string, d: unknown) => {
      const v = cur(name);
      return v === undefined ? d : evalDeep(v, lt());
    };
    const keyed = (name: string) => isKeyframed(c.props.grade?.[layerSel]?.[name]);
    const keyOp = (name: string, d: unknown) => {
      const raw = c.props.grade?.[layerSel]?.[name];
      const v = val(name, d);
      void commit([isKeyframed(raw) ? setAnim([...layerPath(c, layerSel), name], raw, v, lt()) : { op: 'set', path: [...layerPath(c, layerSel), name], value: [{ t: r4(lt()), v }] }], t('grade.undo.key', { param: name, clip: c.id }));
    };
    const set = (name: string, v: unknown, what: string) => void commit([setAnim([...layerPath(c, layerSel), name], c.props.grade?.[layerSel]?.[name], v, lt())], t('grade.undo.param', { what, clip: c.id }));
    if (toolTab === 'qualifier') {
      const path = [...layerPath(c, layerSel), 'qualifier'];
      const qt = qualifierTool({
        value: () => {
          const q = gradeOf(c)[layerSel]?.qualifier;
          return q ? evalDeep(q, lt()) : undefined;
        },
        draft: (q) => {
          dragging = 1;
          draft(layerSel, 'qualifier', q);
        },
        commit: (q, what) => {
          const ops = objectOps(path, c.props.grade?.[layerSel]?.qualifier, q, (pp, cur2, v) => setAnim(pp, cur2, v, lt()), lt());
          if (ops.length) void commit(ops, t('grade.undo.param', { what, clip: c.id }));
          else {
            dragging = 0;
            if (gradeView.drafts.delete(clipKey(c))) redrawSoon();
            buildTool(true);
          }
        },
        pick: () => {
          picking = !picking;
          qt.update();
          drawHandles();
          if (picking) h.toast(t('grade.qual.pickHint'));
        },
        picking: () => picking,
        hist: (k) => (lastScopeData ? qualHist(lastScopeData, k) : null),
        keyed: (range, fields) => {
          const q = c.props.grade?.[layerSel]?.qualifier;
          const o = range ? q?.[range] : q;
          return !!o && fields.some((f) => isKeyframed(o[f]));
        },
        key: (range, fields) => {
          const q = c.props.grade?.[layerSel]?.qualifier;
          const o = range ? q?.[range] : q;
          if (!o) return;
          const ops = keyFields(range ? [...path, range] : path, o, fields, lt(), (pp, cur2, v) => setAnim(pp, cur2, v, lt()));
          if (ops.length) void commit(ops, t('grade.undo.qualKey', { what: range ? t(range === 'hue' ? 'grade.qual.hue' : range === 'sat' ? 'grade.qual.sat' : 'grade.qual.lum') : fields.join(', ') }));
        },
      });
      tool.append(qt.root);
      updaters.push(qt.update);
      return;
    }
    if (toolTab === 'windows') {
      const path = [...layerPath(c, layerSel), 'windows'];
      const SHAPE = ['center', 'radius', 'rotation', 'rect', 'points', 'from', 'to', 'feather'];
      const rawWs = () => (c.props.grade?.[layerSel]?.windows ?? []) as any[];
      const wl = windowList(
        {
          windows: windowsNow,
          keyed: (j) => !!rawWs()[j] && SHAPE.some((k) => isKeyframed(rawWs()[j][k])),
          draft: (ws) => {
            dragging = 1;
            draft(layerSel, 'windows', ws);
            drawHandles();
          },
          commit: (ws, what) => commitWindows(ws, what),
          key: (j) => {
            const w = rawWs()[j];
            if (w) void commit(keyFields([...path, j], w, SHAPE, lt(), (pp, cur2, v) => setAnim(pp, cur2, v, lt())), t('grade.undo.winKey', { n: j + 1 }));
          },
          box: () => {
            const it = h.layout(h.frame()).find((x) => x.id === c.id && !x.group);
            return it ? it.size : { w: p.width, h: p.height };
          },
        },
        {
          get: () => winSel,
          set: (j) => {
            winSel = j;
            drawHandles();
          },
        },
      );
      tool.append(wl.root);
      updaters.push(wl.update);
      return;
    }
    if (l.type === 'primary') {
      const wheels = el('div', 'cg-wheels');
      for (const w of WHEELS) {
        const neutral: W4 = w.mul ? [1, 1, 1, 1] : [0, 0, 0, 0];
        const wh = colorWheel({
          label: t(w.label),
          mul: w.mul,
          chromaRange: w.chroma,
          masterRange: w.master,
          digits: w.digits,
          value: () => (val(w.key, neutral) as W4).map(Number) as W4,
          keyed: () => keyed(w.key),
          draft: (v) => {
            dragging = 1;
            draft(layerSel, w.key, v);
          },
          commit: (v, what) => {
            dragging = 0;
            set(w.key, v.map(r4), what);
          },
          key: () => keyOp(w.key, neutral),
        });
        wh.root.dataset.param = w.key;
        wheels.append(wh.root);
        updaters.push(wh.update);
      }
      const scr = el('div', 'cg-scrubs');
      const def = reg().gradeLayers.get('primary')!;
      for (const s of SCRUBS) {
        const m = def.meta[s.key];
        const sf = scrubField({
          label: t(s.label),
          title: t(s.tip),
          unit: s.unit,
          min: m.min ?? -1e9,
          max: m.max ?? 1e9,
          span: s.span,
          neutral: m.default as number,
          digits: s.digits,
          value: () => Number(val(s.key, m.default)),
          keyed: () => keyed(s.key),
          draft: (v) => {
            dragging = 1;
            draft(layerSel, s.key, v);
          },
          commit: (v, what) => {
            dragging = 0;
            set(s.key, r4(v), what);
          },
          key: () => keyOp(s.key, m.default),
        });
        sf.root.dataset.param = s.key;
        scr.append(sf.root);
        updaters.push(sf.update);
      }
      tool.append(wheels, scr);
      return;
    }
    /** a whole curve: written as points, or removed (no points = no change) */
    const setPoints = (name: string, pts: CurvePoint[], what: string) => {
      const has = c.props.grade?.[layerSel]?.[name] !== undefined;
      if (pts.length) set(name, pts, what);
      else if (has) void commit([{ op: 'delete', path: [...layerPath(c, layerSel), name] }], t('grade.undo.param', { what, clip: c.id }));
      else buildTool(true);
    };
    if (l.type === 'curves') {
      const wrap = el('div', 'cg-curves');
      const COLORS = { luma: '#e8e8ec', red: '#ff7070', green: '#62d87e', blue: '#6aa8ff' };
      // custom curves (luma, red, green, blue)
      const toneBox = el('div', 'cg-cbox');
      const toneChips = el('div', 'cg-chips');
      const toneSlot = el('div');
      const buildTone = () => {
        const ed = curveEditor({
          kind: 'tone',
          width: 210,
          height: 210,
          yRange: [0, 1],
          neutral: null,
          color: COLORS[toneKey],
          handles: true,
          fmt: (x, y) => `${(x * 100).toFixed(1)} → ${(y * 100).toFixed(1)} %`,
          points: () => (val(toneKey, []) as CurvePoint[]) ?? [],
          draft: (pts) => {
            dragging = 1;
            draft(layerSel, toneKey, pts);
          },
          commit: (pts, what) => {
            dragging = 0;
            setPoints(toneKey, pts, what);
          },
          histogram: () => (lastScopeData ? lastScopeData.hist[toneKey === 'luma' ? 'y' : toneKey === 'red' ? 'r' : toneKey === 'green' ? 'g' : 'b'] : null),
        });
        ed.root.dataset.curve = toneKey;
        toneSlot.replaceChildren(ed.root);
        return ed;
      };
      // i18n-keys: grade.curve.luma, grade.curve.red, grade.curve.green, grade.curve.blue, grade.curve.hueHue, grade.curve.hueSat, grade.curve.hueLum, grade.curve.lumSat, grade.curve.satSat
      for (const k of TONE_KEYS) {
        const b = el('button', `cg-chip${k === toneKey ? ' on' : ''}`, t(`grade.curve.${k}` as MessageKey));
        b.style.color = COLORS[k];
        if (!curveIsSet(l, k)) b.classList.add('flat');
        b.onclick = () => {
          toneKey = k;
          save('toneKey', k);
          buildTool(true);
        };
        b.dataset.param = k;
        toneChips.append(b);
      }
      const toneEd = buildTone();
      toneBox.append(el('div', 'cg-ctitle', t('grade.toneCurves')), toneChips, toneSlot);
      // hue curves
      const hueBox = el('div', 'cg-cbox');
      const hueChips = el('div', 'cg-chips');
      for (const k of HUE_KEYS) {
        const b = el('button', `cg-chip${k === hueKey ? ' on' : ''}`, t(`grade.curve.${k}` as MessageKey));
        if (!curveIsSet(l, k)) b.classList.add('flat');
        b.onclick = () => {
          hueKey = k;
          save('hueKey', k);
          buildTool(true);
        };
        b.dataset.param = k;
        hueChips.append(b);
      }
      const info = CURVE_INFO[hueKey];
      const isHue = info.periodic;
      const hueEd = curveEditor({
        kind: isHue ? 'hue' : 'range',
        width: 430,
        height: 168,
        yRange: hueKey === 'hueHue' ? [-60, 60] : [0, 2],
        neutral: info.neutral,
        color: '#e8e8ec',
        handles: false,
        fmt: (x, y) => `${isHue ? `${Math.round(x)}°` : `${(x * 100).toFixed(0)} %`} → ${hueKey === 'hueHue' ? `${y >= 0 ? '+' : ''}${y.toFixed(1)}°` : `× ${y.toFixed(2)}`}`,
        points: () => (val(hueKey, []) as CurvePoint[]) ?? [],
        draft: (pts) => {
          dragging = 1;
          draft(layerSel, hueKey, pts);
        },
        commit: (pts, what) => {
          dragging = 0;
          setPoints(hueKey, pts, what);
        },
        histogram: () => (lastScopeData ? (isHue ? chromaHist(lastScopeData, 'hue') : hueKey === 'lumSat' ? lastScopeData.hist.y : chromaHist(lastScopeData, 'sat')) : null),
      });
      hueEd.root.dataset.curve = hueKey;
      hueBox.append(el('div', 'cg-ctitle', t('grade.hueCurves')), hueChips, hueEd.root);
      wrap.append(toneBox, hueBox);
      tool.append(wrap);
      curveEditors = [toneEd, hueEd];
      if (isHue) hueEditor = hueEd;
      updaters.push(toneEd.update, hueEd.update);
      return;
    }
    if (l.type === 'lut') {
      const box = el('div', 'cg-lut');
      const a = l.asset ? p.assets[l.asset] : undefined;
      const fileRow = el('div', 'cg-field');
      const choose = el('button', 'btn', t('grade.lutChoose'));
      choose.dataset.cmd = 'lut-choose';
      choose.title = t('grade.lutChooseTip');
      choose.onclick = () => chooseCube((src) => set('src', src, t('grade.undo.lutFile')));
      fileRow.append(el('span', '', t('grade.lutFile')), el('span', 'cg-lutsrc', String(l.src ?? '')), el('span', 'cg-sub', a?.lut ?? ''), choose);
      const select = (label: MessageKey, tip: MessageKey, name: string, options: Array<[string, string]>, current: string, dflt: string) => {
        const row = el('div', 'cg-field');
        const sel = el('select') as HTMLSelectElement;
        sel.dataset.param = name;
        for (const [v, text] of options) {
          const op = el('option', '', text) as HTMLOptionElement;
          op.value = v;
          op.selected = v === current;
          sel.append(op);
        }
        sel.title = t(tip);
        sel.onchange = () => {
          if (sel.value === dflt) {
            if (c.props.grade?.[layerSel]?.[name] !== undefined) void commit([{ op: 'delete', path: [...layerPath(c, layerSel), name] }], t('grade.undo.param', { what: t('grade.undo.lutParam', { param: name }), clip: c.id }));
          } else set(name, sel.value, t('grade.undo.lutParam', { param: name }));
        };
        row.append(el('span', '', t(label)), sel);
        return row;
      };
      const spaces = COLOR_SPACE_IDS.map((id) => [id, id] as [string, string]);
      box.append(
        fileRow,
        select('grade.input', 'grade.lutSpaceTip', 'space', spaces, String(l.space ?? 'rec709'), 'rec709'),
        select('grade.lutOutput', 'grade.lutOutputTip', 'output', [['', t('grade.lutSame')], ...spaces], String(l.output ?? ''), ''),
        select('grade.lutInterp', 'grade.lutInterpTip', 'interpolation', [['tetrahedral', t('grade.lutTetra')], ['trilinear', t('grade.lutTri')]], String(l.interpolation ?? 'tetrahedral'), 'tetrahedral'),
      );
      tool.append(box);
      return;
    }
    if (l.type === 'effect') {
      const fx = reg().effects.get(String(l.effect));
      if (!fx) return void tool.append(el('div', 'cg-note', t('grade.unknownEffect', { name: String(l.effect) })));
      const box = el('div', 'cg-params');
      for (const [name, schema] of Object.entries(fx.params)) {
        const m = paramMeta(schema);
        if (!m) continue;
        if (m.kind === 'enum') {
          const sel = el('select') as HTMLSelectElement;
          sel.dataset.param = name;
          for (const o of m.options ?? []) {
            const op = el('option', '', o) as HTMLOptionElement;
            op.selected = o === val(name, m.default);
            sel.append(op);
          }
          sel.title = m.description;
          sel.onchange = () => set(name, sel.value, t('grade.undo.effectParam', { param: paramText(name), effect: itemText('effect', String(l.effect), '').name }));
          box.append(sel);
          continue;
        }
        if (m.kind !== 'number') continue;
        const lo = m.ui?.[0] ?? m.min ?? 0;
        const hi = m.ui?.[1] ?? m.max ?? 1;
        const sf = scrubField({
          label: paramText(name),
          title: m.description,
          min: m.min ?? -1e9,
          max: m.max ?? 1e9,
          span: hi - lo,
          neutral: m.default as number,
          digits: 3,
          value: () => Number(val(name, m.default)),
          keyed: () => keyed(name),
          draft: (v) => {
            dragging = 1;
            draft(layerSel, name, v);
          },
          commit: (v, what) => {
            dragging = 0;
            set(name, r4(v), what);
          },
          key: () => keyOp(name, m.default),
        });
        sf.root.dataset.param = name;
        box.append(sf.root);
        updaters.push(sf.update);
      }
      tool.append(box, el('div', 'cg-note', `${itemText('effect', fx.name, fx.description).desc}\n${t('grade.effectNote')}`));
    }
  }

  function buildAll() {
    buildLayers();
    buildTool(true);
    strip.update();
    before = null;
    drawOverlay();
    scopesSoon();
  }

  // ------------------------------------------------------------------ hooks
  if (load('mode', false)) queueMicrotask(() => setMode(true));

  return {
    get active() {
      return active;
    },
    setMode,
    /** the selected clip (tests) */
    get clip() {
      return clipId;
    },
    selectClip(id: string, layer = 0) {
      clipId = id;
      layerSel = layer;
      // the editor's selection too, as a click on the picture or the strip does (it is followed after each frame)
      h.editor.selectClips([id]);
      if (active) buildAll();
    },
    /** called by the preview after every exact frame (incl. drafts and edits) */
    afterDraw() {
      if (!active) return;
      const sel = h.editor.selection;
      if (sel.length === 1 && sel[0] !== clipId && !dragging) {
        clipId = sel[0];
        layerSel = 0;
      }
      const p = project();
      if (!dragging && (builtFor.p !== p || builtFor.clip !== clipId)) {
        buildLayers();
        buildTool();
      } else buildTool();
      if (before && (before as any).p !== p) before = null;
      strip.update();
      drawOverlay();
      scopesSoon();
    },
    setCompare,
    /** for tests: the scope numbers of what is shown */
    scopeSummary() {
      const c = h.canvas;
      return computeScopes(c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data, c.width, c.height).summary;
    },
  };
}
