// The qualifier tool of the color page (docs/color.md, "Qualifiers and windows"): three range bars —
// hue (on a color bar: the band is picked by color, not typed as an angle), saturation and luma —
// each with its selected band and soft edges drawn over the picture's own distribution. Drag the
// band to move it, its edges to widen it, the faint outer edges to soften it; press elsewhere on the
// hue bar to move the band there; double-click a bar to clear that range. Below: the eyedropper
// (pick an area on the picture; Shift adds to the colors picked before), invert, and the matte
// finesse (denoise, blur, clean black / white). Same handling rules as the other controls: relative
// drags, 3 px threshold, Shift = fine, readout at the pointer, one file edit per drag.
import { CHROMA_100, KB, KG, KR } from '../../core/grade/hue.ts';
import { t, type MessageKey } from '../../i18n/index.ts';
import { dragger, el, hideTip, scrubField, showTip } from './controls.ts';

type Q = Record<string, any>;
type RangeKey = 'hue' | 'sat' | 'lum';

export interface QualifierHost {
  /** the layer's qualifier, evaluated at the playhead (undefined: none) */
  value(): Q | undefined;
  /** while dragging: the picture follows, nothing is written */
  draft(q: Q | undefined): void;
  /** write it (one undo step); undefined removes the qualifier */
  commit(q: Q | undefined, what: string): void;
  /** the eyedropper: arm it (the next press on the picture picks) / is it armed */
  pick(): void;
  picking(): boolean;
  /** the picture's distribution over hue (0..360) / saturation (0..1.5) / luma (0..1), any number of bins */
  hist(what: RangeKey): ArrayLike<number> | null;
  /** is any of these fields (of the qualifier, or of its range `range`) keyframed in the file */
  keyed(range: RangeKey | null, fields: string[]): boolean;
  /** keyframe these fields at the playhead (a first key for fields without keyframes) */
  key(range: RangeKey | null, fields: string[]): void;
}

const W = 360;
const H = 22;
const TOL = 6;
const DOMAIN: Record<RangeKey, [number, number]> = { hue: [0, 360], sat: [0, 1.5], lum: [0, 1] };
const DEFAULTS: Record<RangeKey, Q> = {
  hue: { center: 30, width: 30, soft: 15 },
  sat: { low: 0.2, soft: 0.05 },
  lum: { low: 0.2, high: 0.8, soft: 0.05 },
};
const r1 = (v: number) => Math.round(v * 10) / 10;
/** the numbers of a range (what its keyframe button keys) */
const FIELDS: Record<RangeKey, string[]> = { hue: ['center', 'width', 'soft'], sat: ['low', 'high', 'soft'], lum: ['low', 'high', 'soft'] };
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const clone = (q: Q | undefined): Q => JSON.parse(JSON.stringify(q ?? {}));
const wrap = (h: number) => ((h % 360) + 360) % 360;

/** a display color with this vectorscope hue (moderate saturation, mid luma): the hue bar */
function hueRgb(h: number, sat = 0.55, y = 0.55): string {
  const a = (h * Math.PI) / 180;
  const cb = Math.cos(a) * sat * CHROMA_100;
  const cr = Math.sin(a) * sat * CHROMA_100;
  const r = y + 2 * (1 - KR) * cr;
  const b = y + 2 * (1 - KB) * cb;
  const g = (y - KR * r - KB * b) / KG;
  const c = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

/** the selection of a range over x (0..1 of the bar): 1 inside, soft edges, 0 outside */
function selection(k: RangeKey, r: Q, v: number): number {
  const ss = (a: number, b: number, x: number) => {
    const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return u * u * u * (u * (u * 6 - 15) + 10);
  };
  if (k === 'hue') {
    const hw = (r.width ?? 30) / 2;
    const s = Math.max(1e-4, r.soft ?? 15);
    const d = Math.abs(wrap(v - r.center + 180) - 180);
    return 1 - ss(hw, hw + s, d);
  }
  const s = Math.max(1e-4, r.soft ?? 0.05);
  let q = ss((r.low ?? 0) - s, r.low ?? 0, v);
  if (r.high !== undefined) q *= 1 - ss(r.high, r.high + s, v);
  return q;
}

function rangeBar(k: RangeKey, h: QualifierHost, label: string) {
  const row = el('div', 'cg-qrow');
  row.dataset.param = k;
  const name = el('button', 'cg-chip', label);
  name.title = t('grade.qual.rangeTip');
  const cv = el('canvas', 'cg-qbar') as HTMLCanvasElement;
  cv.style.width = `${W}px`;
  cv.style.height = `${H}px`;
  cv.title = t(k === 'hue' ? 'grade.qual.hueBarTip' : 'grade.qual.barTip');
  const num = el('span', 'cg-qnum');
  // keyframes of the range at the playhead (its numbers move between keys like any other value)
  const kb = el('button', 'cg-key', '◇');
  kb.title = t('grade.qual.keyTip');
  kb.dataset.cmd = 'qual-key';
  kb.onclick = () => h.key(k, FIELDS[k]);
  row.append(name, cv, num, kb);
  const [d0, d1] = DOMAIN[k];
  const toX = (v: number) => ((v - d0) / (d1 - d0)) * W;
  const toV = (x: number) => d0 + (x / W) * (d1 - d0);
  let shown: Q | undefined;

  const text = (r: Q | undefined) => {
    if (!r) return t('grade.qual.all');
    if (k === 'hue') return `${r1(r.center)}° ±${r1((r.width ?? 30) / 2)}° · ${t('grade.qual.soft')} ${r1(r.soft ?? 15)}°`; // i18n-ok: numbers
    const hi = r.high === undefined ? '∞' : r.high.toFixed(2);
    return `${(r.low ?? 0).toFixed(2)}–${hi} · ${t('grade.qual.soft')} ${(r.soft ?? 0.05).toFixed(2)}`; // i18n-ok: numbers
  };
  const draw = () => {
    const dpr = devicePixelRatio || 1;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // the scale: colors of the hues / a gray → color ramp / black → white
    for (let x = 0; x < W; x++) {
      const v = toV(x + 0.5);
      g.fillStyle = k === 'hue' ? hueRgb(v) : k === 'sat' ? hueRgb(140, Math.min(1.5, v), 0.5) : `rgb(${Math.round(v * 255)},${Math.round(v * 255)},${Math.round(v * 255)})`;
      g.fillRect(x, 0, 1, H);
    }
    // the picture's distribution
    const hist = h.hist(k);
    if (hist && hist.length) {
      let m = 0;
      for (let i = 0; i < hist.length; i++) m = Math.max(m, hist[i]);
      if (m > 0) {
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.beginPath();
        g.moveTo(0, H);
        for (let i = 0; i < hist.length; i++) g.lineTo(((i + 0.5) / hist.length) * W, H - Math.sqrt(hist[i] / m) * (H - 3));
        g.lineTo(W, H);
        g.fill();
      }
    }
    // dim what is not selected
    if (shown) {
      for (let x = 0; x < W; x++) {
        const s = selection(k, shown, toV(x + 0.5));
        g.fillStyle = `rgba(13,15,19,${(0.78 * (1 - s)).toFixed(3)})`;
        g.fillRect(x, 0, 1, H);
      }
      g.lineWidth = 1;
      const tick = (v: number, inner: boolean) => {
        for (const x of k === 'hue' ? [toX(wrap(v)), toX(wrap(v)) - W, toX(wrap(v)) + W] : [toX(v)]) {
          if (x < -2 || x > W + 2) continue;
          g.strokeStyle = inner ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.45)';
          g.beginPath();
          g.moveTo(Math.round(x) + 0.5, inner ? 0 : 6);
          g.lineTo(Math.round(x) + 0.5, inner ? H : H - 6);
          g.stroke();
        }
      };
      for (const e of edges(shown)) tick(e.v, e.inner);
    }
    g.strokeStyle = 'rgba(255,255,255,0.12)';
    g.strokeRect(0.5, 0.5, W - 1, H - 1);
    num.textContent = text(shown);
    name.classList.toggle('on', !!shown);
    const keyed = !!shown && h.keyed(k, FIELDS[k]);
    kb.textContent = keyed ? '◆' : '◇';
    kb.classList.toggle('on', keyed);
    kb.disabled = !shown;
  };
  /** the handles of a range: inner edges, soft edges */
  function edges(r: Q): Array<{ id: string; v: number; inner: boolean }> {
    if (k === 'hue') {
      const hw = (r.width ?? 30) / 2;
      const s = r.soft ?? 15;
      return [
        { id: 'inL', v: r.center - hw, inner: true },
        { id: 'inR', v: r.center + hw, inner: true },
        { id: 'softL', v: r.center - hw - s, inner: false },
        { id: 'softR', v: r.center + hw + s, inner: false },
      ];
    }
    const s = r.soft ?? 0.05;
    const out = [
      { id: 'low', v: r.low ?? 0, inner: true },
      { id: 'softL', v: (r.low ?? 0) - s, inner: false },
    ];
    if (r.high !== undefined) out.push({ id: 'high', v: r.high, inner: true }, { id: 'softR', v: r.high + s, inner: false });
    return out;
  }
  function hitAt(x: number, r: Q): string {
    let best = '';
    // a narrow band keeps its middle for moving it: the edges catch only near themselves
    const inner = edges(r).filter((e) => e.inner).map((e) => toX(e.v));
    const span = inner.length === 2 ? Math.abs(inner[1] - inner[0]) : Infinity;
    let bd = Math.min(TOL, span / 4);
    for (const e of edges(r)) {
      const xs = k === 'hue' ? [toX(wrap(e.v)), toX(wrap(e.v)) - W, toX(wrap(e.v)) + W] : [toX(e.v)];
      for (const ex of xs) {
        const d = Math.abs(ex - x) - (e.inner ? 1 : 0); // inner edges win a tie
        if (d < bd) {
          bd = d;
          best = e.id;
        }
      }
    }
    if (best) return best;
    return selection(k, r, toV(x)) > 0.99 ? 'body' : 'outside';
  }

  let grab: { part: string; start: Q; x0: number } | null = null;
  dragger(cv, {
    start(e) {
      const q = h.value();
      const x = e.clientX - cv.getBoundingClientRect().left;
      let r: Q = q?.[k] ? clone(q[k]) : { ...DEFAULTS[k] };
      if (!q?.[k]) {
        // a new range where it was pressed
        if (k === 'hue') r.center = r1(toV(x));
        else if (k === 'sat') r.low = r3(Math.max(0, toV(x)));
        else {
          r.low = r3(Math.max(0, toV(x) - 0.15));
          r.high = r3(Math.min(1, toV(x) + 0.15));
        }
      }
      let part = hitAt(x, r);
      if (part === 'outside') {
        // the hue bar: the band jumps to the pressed color; the others: the nearest edge
        if (k === 'hue') {
          r.center = r1(toV(x));
          part = 'body';
        } else {
          const v = toV(x);
          if (r.high !== undefined && Math.abs(v - r.high) < Math.abs(v - (r.low ?? 0))) (r.high = r3(v)), (part = 'high');
          else (r.low = r3(Math.max(0, v))), (part = 'low');
        }
      }
      grab = { part, start: r, x0: x };
      shown = r;
      draw();
    },
    move(dx, _dy, e) {
      if (!grab) return;
      const r = clone(grab.start);
      const dv = (dx / W) * (d1 - d0);
      const p = grab.part;
      if (k === 'hue') {
        if (p === 'body') r.center = r1(wrap(grab.start.center + dv));
        else if (p === 'inL' || p === 'inR') r.width = r1(Math.max(0, Math.min(360, (grab.start.width ?? 30) + (p === 'inR' ? 2 : -2) * dv)));
        else r.soft = r1(Math.max(0, Math.min(180, (grab.start.soft ?? 15) + (p === 'softR' ? 1 : -1) * dv)));
      } else {
        const lo = grab.start.low ?? 0;
        const hi = grab.start.high;
        const top = d1 * (k === 'sat' ? 4 / 1.5 : 1);
        if (p === 'body') {
          const m = Math.max(-lo, hi === undefined ? dv : Math.min(dv, (k === 'lum' ? 1 : top) - hi));
          r.low = r3(lo + m);
          if (hi !== undefined) r.high = r3(hi + m);
        } else if (p === 'low') r.low = r3(Math.max(0, Math.min(hi ?? top, lo + dv)));
        else if (p === 'high') r.high = r3(Math.max(lo, Math.min(k === 'lum' ? 1 : top, (hi ?? lo) + dv)));
        else r.soft = r3(Math.max(0, Math.min(k === 'lum' ? 1 : top, (grab.start.soft ?? 0.05) + (p === 'softR' ? 1 : -1) * dv)));
      }
      shown = r;
      draw();
      showTip(e, `${label} ${text(r)}`);
      const q = clone(h.value());
      q[k] = r;
      h.draft(q);
    },
    end(moved) {
      hideTip();
      if (!grab) return;
      const q = clone(h.value());
      q[k] = shown;
      const created = !h.value()?.[k];
      grab = null;
      // a press creates a range (or moves the hue band); a press on an edge without moving changes nothing
      if (moved || created || JSON.stringify(shown) !== JSON.stringify(h.value()?.[k])) h.commit(q, t('grade.undo.qualRange', { range: label }));
      else draw();
    },
  });
  cv.addEventListener('dblclick', () => {
    const q = clone(h.value());
    if (!q[k]) return;
    delete q[k];
    h.commit(q, t('grade.undo.qualClear', { range: label }));
  });
  name.onclick = () => {
    const q = clone(h.value());
    if (q[k]) delete q[k];
    else q[k] = { ...DEFAULTS[k] };
    h.commit(q, t(q[k] ? 'grade.undo.qualRange' : 'grade.undo.qualClear', { range: label }));
  };
  return {
    root: row,
    update() {
      if (grab) return;
      shown = h.value()?.[k];
      draw();
    },
  };
}

// i18n-keys: grade.qual.hue, grade.qual.sat, grade.qual.lum
const RANGES: Array<{ key: RangeKey; label: MessageKey }> = [
  { key: 'hue', label: 'grade.qual.hue' },
  { key: 'sat', label: 'grade.qual.sat' },
  { key: 'lum', label: 'grade.qual.lum' },
];
// i18n-keys: grade.qual.denoise, grade.qual.blur, grade.qual.cleanBlack, grade.qual.cleanWhite, grade.qual.denoiseTip, grade.qual.blurTip, grade.qual.cleanBlackTip, grade.qual.cleanWhiteTip
const FINESSE: Array<{ key: string; label: MessageKey; tip: MessageKey; unit: string; max: number; span: number; digits: number }> = [
  { key: 'denoise', label: 'grade.qual.denoise', tip: 'grade.qual.denoiseTip', unit: 'px', max: 50, span: 6, digits: 1 },
  { key: 'blur', label: 'grade.qual.blur', tip: 'grade.qual.blurTip', unit: 'px', max: 200, span: 20, digits: 1 },
  { key: 'cleanBlack', label: 'grade.qual.cleanBlack', tip: 'grade.qual.cleanBlackTip', unit: '', max: 0.9, span: 0.4, digits: 3 },
  { key: 'cleanWhite', label: 'grade.qual.cleanWhite', tip: 'grade.qual.cleanWhiteTip', unit: '', max: 0.9, span: 0.4, digits: 3 },
];

export function qualifierTool(h: QualifierHost): { root: HTMLElement; update(): void } {
  const root = el('div', 'cg-qual');
  const head = el('div', 'cg-qhead');
  const on = el('input') as HTMLInputElement;
  on.type = 'checkbox';
  on.dataset.cmd = 'qual-on';
  on.title = t('grade.qual.onTip');
  const onLab = el('label', 'cg-qon');
  onLab.append(on, el('span', '', t('grade.qual.title')));
  const pick = el('button', 'btn', t('grade.qual.pick'));
  pick.dataset.cmd = 'qual-pick';
  pick.title = t('grade.qual.pickTip');
  pick.onclick = () => h.pick();
  const inv = el('button', 'cg-chip', t('grade.qual.invert'));
  inv.dataset.cmd = 'qual-invert';
  inv.title = t('grade.qual.invertTip');
  const clear = el('button', 'cg-chip', t('grade.qual.remove'));
  clear.dataset.cmd = 'qual-remove';
  clear.title = t('grade.qual.removeTip');
  head.append(onLab, pick, inv, el('span', 'grow'), clear);
  on.onchange = () => {
    const q = clone(h.value());
    if (on.checked) delete q.enabled;
    else q.enabled = false;
    h.commit(q, t(on.checked ? 'grade.undo.qualOn' : 'grade.undo.qualOff'));
  };
  inv.onclick = () => {
    const q = clone(h.value());
    if (q.invert) delete q.invert;
    else q.invert = true;
    h.commit(q, t('grade.undo.qualInvert'));
  };
  clear.onclick = () => h.commit(undefined, t('grade.undo.qualRemove'));
  const bars = RANGES.map((r) => rangeBar(r.key, h, t(r.label)));
  const fin = el('div', 'cg-scrubs');
  const scrubs = FINESSE.map((f) => {
    const sf = scrubField({
      label: t(f.label),
      title: t(f.tip),
      unit: f.unit,
      min: 0,
      max: f.max,
      span: f.span,
      neutral: 0,
      digits: f.digits,
      value: () => Number(h.value()?.[f.key] ?? 0),
      keyed: () => !!h.value() && h.keyed(null, [f.key]),
      draft: (v) => {
        const q = clone(h.value());
        q[f.key] = v;
        h.draft(q);
      },
      commit: (v) => {
        const q = clone(h.value());
        if (v > 0) q[f.key] = f.digits > 1 ? r3(v) : r1(v);
        else delete q[f.key];
        h.commit(q, t('grade.undo.qualParam', { what: t(f.label) }));
      },
      key: () => h.key(null, [f.key]),
    });
    sf.root.dataset.param = f.key;
    fin.append(sf.root);
    return sf;
  });
  const left = el('div', 'cg-qbars');
  left.append(head, ...bars.map((b) => b.root));
  const right = el('div', 'cg-qfin');
  right.append(el('div', 'cg-ctitle', t('grade.qual.finesse')), fin);
  root.append(left, right);
  const update = () => {
    const q = h.value();
    on.checked = !!q && q.enabled !== false;
    on.disabled = !q;
    inv.classList.toggle('on', !!q?.invert);
    clear.disabled = !q;
    pick.classList.toggle('on', h.picking());
    for (const b of bars) b.update();
    for (const s of scrubs) s.update();
  };
  update();
  return { root, update };
}
