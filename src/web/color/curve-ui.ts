// Curve editors of the color page (docs/color.md, "Curves"): a tone curve (x, y 0..1 on the display
// picture) or a hue / luma / saturation curve, with the same handling rules as the wheels: a drag
// moves relative to where it was grabbed, nothing changes before 3 px, Shift = fine, a readout follows
// the pointer, one file edit per drag. A point is added only by pressing ON the curve (not anywhere in
// the box), so a stray click never adds one; double-click a point removes it, double-click elsewhere
// resets the curve; Alt+drag a tone point pulls out Bezier handles. Hue curves have a color bar
// below: press a color to put a bump at that hue and drag it up or down (the hue is picked by color,
// not typed as a number).
import { bakeHue, bakeRange, bakeTone, evalHue, evalRange, evalTone, type CurvePoint } from '../../core/grade/curve.ts';
import { CHROMA_100, KB, KG, KR, hueTable } from '../../core/grade/hue.ts';
import { t, type MessageKey } from '../../i18n/index.ts';
import { dragger, el, hideTip, showTip } from './controls.ts';

export type CurveKind = 'tone' | 'hue' | 'range';

export interface CurveOpts {
  kind: CurveKind;
  width: number;
  height: number;
  /** y range shown */
  yRange: [number, number];
  /** y of "no change" (hue / range curves) */
  neutral: number | null;
  color: string;
  /** readout of a point */
  fmt(x: number, y: number): string;
  points(): CurvePoint[];
  /** Bezier handles allowed (tone curves) */
  handles: boolean;
  draft(p: CurvePoint[]): void;
  commit(p: CurvePoint[], what: string): void;
  /** background distribution over x (any number of bins) */
  histogram?(): ArrayLike<number> | null;
}

const HIT = 8;
/** the editor pressed last: Delete acts on its selected point only */
let lastPressed: object | null = null;
const XMAX = { tone: 1, hue: 360, range: 1 };

/** display color of a vectorscope angle (for the hue bar) */
export function hueColor(deg: number, sat = 0.75, y = 0.55): string {
  const a = (deg * Math.PI) / 180;
  const cb = Math.cos(a) * CHROMA_100 * sat * 0.5;
  const cr = Math.sin(a) * CHROMA_100 * sat * 0.5;
  const r = y + 2 * (1 - KR) * cr;
  const b = y + 2 * (1 - KB) * cb;
  const g = (y - KR * r - KB * b) / KG;
  const c = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

// i18n-keys: grade.hueName.red, grade.hueName.orange, grade.hueName.skin, grade.hueName.yellow, grade.hueName.green, grade.hueName.cyan, grade.hueName.skyBlue, grade.hueName.blue, grade.hueName.purple, grade.hueName.magenta
const HUE_KEYS: Record<string, string> = { red: 'red', orange: 'orange', 'skin (typical)': 'skin', yellow: 'yellow', green: 'green', cyan: 'cyan', 'sky blue': 'skyBlue', blue: 'blue', purple: 'purple', magenta: 'magenta' };
/** the named color nearest to an angle (within 20°), for the readout */
function hueName(deg: number): string {
  let best = '';
  let d = 21;
  for (const h of hueTable()) {
    const dd = Math.abs(((h.hue - deg + 540) % 360) - 180);
    if (dd < d) {
      d = dd;
      best = h.name;
    }
  }
  return best ? t(`grade.hueName.${HUE_KEYS[best] ?? 'red'}` as MessageKey) : '';
}

export function curveEditor(o: CurveOpts): { root: HTMLElement; update(): void; deleteSelected(): boolean; addAt(x: number): void } {
  const self = {};
  const W = o.width;
  const H = o.height;
  const xmax = XMAX[o.kind];
  const [y0, y1] = o.yRange;
  const root = el('div', 'cg-curve');
  const cv = el('canvas', 'cg-ccv') as HTMLCanvasElement;
  cv.title = t('grade.curveTip');
  root.append(cv);
  let bar: HTMLCanvasElement | null = null;
  if (o.kind === 'hue') {
    bar = el('canvas', 'cg-hbar') as HTMLCanvasElement;
    bar.title = t('grade.hueBarTip');
    root.append(bar);
  }
  let pts: CurvePoint[] = o.points().map((p) => [...p]);
  let sel = -1;
  const px = (x: number) => (x / xmax) * W;
  const py = (y: number) => H - ((y - y0) / (y1 - y0)) * H;
  const vx = (p: number) => Math.max(0, Math.min(xmax, (p / W) * xmax));
  const vy = (p: number) => Math.max(y0, Math.min(y1, y0 + ((H - p) / H) * (y1 - y0)));
  const evaluator = (ps: CurvePoint[]) => {
    if (o.kind === 'tone') {
      const c = bakeTone(ps);
      return (x: number) => evalTone(c, x);
    }
    if (o.kind === 'hue') {
      const tb = bakeHue(ps, o.neutral ?? 0);
      return (x: number) => evalHue(tb, x);
    }
    const tb = bakeRange(ps, o.neutral ?? 1);
    return (x: number) => evalRange(tb, x);
  };
  let f = evaluator(pts);

  const draw = () => {
    const dpr = devicePixelRatio || 1;
    cv.width = W * dpr;
    cv.height = H * dpr;
    cv.style.width = `${W}px`;
    cv.style.height = `${H}px`;
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(0, 0, W, H);
    // the distribution of the picture behind the curve
    const hist = o.histogram?.();
    if (hist && hist.length) {
      let m = 0;
      for (let i = 0; i < hist.length; i++) m = Math.max(m, hist[i]);
      if (m > 0) {
        g.beginPath();
        g.moveTo(0, H);
        for (let i = 0; i < hist.length; i++) g.lineTo(((i + 0.5) / hist.length) * W, H - Math.sqrt(hist[i] / m) * H * 0.9);
        g.lineTo(W, H);
        g.closePath();
        g.fillStyle = 'rgba(160,170,190,0.13)';
        g.fill();
      }
    }
    // grid: quarters (tone, range) or the named hues (hue)
    g.strokeStyle = 'rgba(160,170,190,0.12)';
    g.lineWidth = 1;
    g.beginPath();
    const xs = o.kind === 'hue' ? [60, 120, 180, 240, 300] : [0.25, 0.5, 0.75];
    for (const x of xs) {
      g.moveTo(Math.round(px(x)) + 0.5, 0);
      g.lineTo(Math.round(px(x)) + 0.5, H);
    }
    for (const q of [0.25, 0.5, 0.75]) {
      g.moveTo(0, Math.round(q * H) + 0.5);
      g.lineTo(W, Math.round(q * H) + 0.5);
    }
    g.stroke();
    // no change: the diagonal or the neutral line
    g.strokeStyle = 'rgba(160,170,190,0.3)';
    g.setLineDash([3, 3]);
    g.beginPath();
    if (o.neutral === null) {
      g.moveTo(px(0), py(0));
      g.lineTo(px(1), py(1));
    } else {
      g.moveTo(0, py(o.neutral) + 0.5);
      g.lineTo(W, py(o.neutral) + 0.5);
    }
    g.stroke();
    g.setLineDash([]);
    // the curve
    g.strokeStyle = o.color;
    g.lineWidth = 1.6;
    g.beginPath();
    for (let i = 0; i <= W; i++) {
      const y = f(vx(i));
      const yy = Math.max(-2, Math.min(H + 2, py(y)));
      if (i) g.lineTo(i, yy);
      else g.moveTo(i, yy);
    }
    g.stroke();
    // handles of points that have them, then the points
    for (const [i, p] of pts.entries()) {
      if (p.length >= 6) {
        g.strokeStyle = 'rgba(220,225,235,0.5)';
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(px(p[0] + p[2]), py(p[1] + p[3]));
        g.lineTo(px(p[0]), py(p[1]));
        g.lineTo(px(p[0] + p[4]), py(p[1] + p[5]));
        g.stroke();
        for (const [hx, hy] of [
          [p[0] + p[2], p[1] + p[3]],
          [p[0] + p[4], p[1] + p[5]],
        ]) {
          g.beginPath();
          g.arc(px(hx), py(hy), 2.5, 0, Math.PI * 2);
          g.fillStyle = 'rgba(220,225,235,0.8)';
          g.fill();
        }
      }
      g.beginPath();
      g.rect(px(p[0]) - 3.5, py(p[1]) - 3.5, 7, 7);
      g.fillStyle = i === sel ? '#ffffff' : 'rgba(20,22,28,0.9)';
      g.fill();
      g.strokeStyle = i === sel ? o.color : 'rgba(230,232,240,0.9)';
      g.lineWidth = 1.2;
      g.stroke();
    }
    if (bar) {
      bar.width = W * dpr;
      bar.height = 14 * dpr;
      bar.style.width = `${W}px`;
      bar.style.height = '14px';
      const b = bar.getContext('2d')!;
      b.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (let x = 0; x < W; x++) {
        b.fillStyle = hueColor(vx(x + 0.5));
        b.fillRect(x, 0, 1, 14);
      }
    }
  };

  /** which point / handle is under the pointer */
  const hit = (e: PointerEvent | MouseEvent): { kind: 'point' | 'in' | 'out'; i: number } | null => {
    const r = cv.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    let best: { kind: 'point' | 'in' | 'out'; i: number } | null = null;
    let bd = HIT;
    for (const [i, p] of pts.entries()) {
      const cand: Array<['point' | 'in' | 'out', number, number]> = [['point', p[0], p[1]]];
      if (p.length >= 6) cand.push(['in', p[0] + p[2], p[1] + p[3]], ['out', p[0] + p[4], p[1] + p[5]]);
      for (const [k, x, y] of cand) {
        const d = Math.hypot(px(x) - mx, py(y) - my);
        if (d < bd) {
          bd = d;
          best = { kind: k, i };
        }
      }
    }
    return best;
  };
  const sorted = (ps: CurvePoint[]) => [...ps].sort((a, b) => a[0] - b[0]);
  const r4 = (v: number) => Math.round(v * 10000) / 10000;
  // hue in 0.1°, everything else in 1e-4
  const rp = (p: CurvePoint) => p.map((v, i) => (i === 0 && o.kind === 'hue' ? Math.round(v * 10) / 10 : r4(v)));

  /** a new point at x on the curve (with neutral anchors for an empty hue / range curve) */
  function addPoint(x: number, y: number): number {
    if (o.kind === 'tone' && pts.length < 2) pts = [[0, f(0)], [1, f(1)]];
    if (o.kind === 'range' && !pts.length) pts = [[0, o.neutral!], [1, o.neutral!]];
    if (o.kind === 'hue') {
      const near = (a: number) => pts.some((p) => Math.abs(((p[0] - a + 540) % 360) - 180) < 25);
      for (const a of [x - 30, x + 30]) {
        const h = (a + 360) % 360;
        if (!near(h)) pts.push([r4(h), o.neutral!]);
      }
    }
    pts.push([r4(x), r4(y)]);
    pts = sorted(pts);
    return pts.findIndex((p) => p[0] === r4(x) && p[1] === r4(y));
  }

  let drag: { i: number; kind: 'point' | 'in' | 'out'; start: CurvePoint; added: boolean; alt: boolean } | null = null;
  const tipText = (p: CurvePoint) => o.fmt(p[0], p[1]) + (o.kind === 'hue' && hueName(p[0]) ? ` · ${hueName(p[0])}` : '');
  dragger(cv, {
    start(e) {
      lastPressed = self;
      const h = hit(e);
      if (h) {
        sel = h.i;
        drag = { i: h.i, kind: h.kind, start: [...pts[h.i]], added: false, alt: e.altKey };
        draw();
        return;
      }
      // on the curve: a new point
      const r = cv.getBoundingClientRect();
      const x = vx(e.clientX - r.left);
      if (Math.abs(py(f(x)) - (e.clientY - r.top)) > HIT) return false;
      sel = addPoint(x, Math.max(y0, Math.min(y1, f(x))));
      drag = { i: sel, kind: 'point', start: [...pts[sel]], added: true, alt: false };
      draw();
      o.draft(pts.map(rp));
    },
    move(dx, dy, e) {
      if (!drag) return;
      const p = [...drag.start];
      const ddx = (dx / W) * xmax;
      const ddy = (-dy / H) * (y1 - y0);
      if (drag.kind === 'point' && drag.alt && o.handles) {
        // Alt+drag: pull symmetric handles out of the point
        const hx = Math.max(0.005, Math.abs(ddx));
        const hy = ddx >= 0 ? ddy : -ddy;
        pts[drag.i] = [p[0], p[1], -hx, -hy, hx, hy];
      } else if (drag.kind === 'point') {
        const prev = drag.i > 0 ? pts[drag.i - 1][0] + 1e-3 : 0;
        const next = drag.i < pts.length - 1 ? pts[drag.i + 1][0] - 1e-3 : xmax;
        const x = o.kind === 'hue' ? (((p[0] + ddx) % 360) + 360) % 360 : Math.max(prev, Math.min(next, p[0] + ddx));
        p[0] = x;
        p[1] = Math.max(y0, Math.min(y1, p[1] + ddy));
        pts[drag.i] = p;
      } else {
        // a handle: move it; the other one mirrors unless Alt is held
        const k = drag.kind === 'in' ? 2 : 4;
        const ok = k === 2 ? 4 : 2;
        p[k] = drag.kind === 'in' ? Math.min(0, drag.start[k] + ddx) : Math.max(0, drag.start[k] + ddx);
        p[k + 1] = drag.start[k + 1] + ddy;
        if (!e.altKey) {
          const len = Math.hypot(drag.start[ok], drag.start[ok + 1]);
          const l2 = Math.hypot(p[k], p[k + 1]) || 1;
          p[ok] = (-p[k] / l2) * len;
          p[ok + 1] = (-p[k + 1] / l2) * len;
        }
        pts[drag.i] = p;
      }
      f = evaluator(pts);
      draw();
      showTip(e, tipText(pts[drag.i]));
      o.draft(sorted(pts).map(rp));
    },
    end(moved) {
      hideTip();
      if (drag && (moved || drag.added)) {
        pts = sorted(pts);
        o.commit(pts.map(rp), t(drag.added ? 'grade.undo.curveAdd' : 'grade.undo.curveMove'));
      }
      drag = null;
    },
  });
  cv.addEventListener('dblclick', (e) => {
    const h = hit(e);
    if (h && h.kind !== 'point') {
      pts[h.i] = pts[h.i].slice(0, 2);
      o.commit(pts.map(rp), t('grade.undo.curveSmooth'));
    } else if (h) {
      pts.splice(h.i, 1);
      sel = -1;
      o.commit(pts.map(rp), t('grade.undo.curveRemove'));
    } else o.commit([], t('grade.undo.curveReset'));
  });
  cv.addEventListener('pointermove', (e) => {
    if (drag) return;
    const h = hit(e);
    cv.style.cursor = h ? 'grab' : (() => {
      const r = cv.getBoundingClientRect();
      return Math.abs(py(f(vx(e.clientX - r.left))) - (e.clientY - r.top)) <= HIT ? 'copy' : 'default';
    })();
  });

  if (bar) {
    // the color bar: press a color → a bump at that hue, drag up / down to set it
    let bump: { i: number; start: CurvePoint } | null = null;
    dragger(bar, {
      start(e) {
        lastPressed = self;
        const r = bar!.getBoundingClientRect();
        const x = vx(e.clientX - r.left);
        const existing = pts.findIndex((p) => Math.abs(((p[0] - x + 540) % 360) - 180) < 4);
        sel = existing >= 0 ? existing : addPoint(x, f(x));
        bump = { i: sel, start: [...pts[sel]] };
        f = evaluator(pts);
        draw();
        showTip(e, tipText(pts[sel]));
        o.draft(pts.map(rp));
      },
      move(_dx, dy, e) {
        if (!bump) return;
        const p = [...bump.start];
        p[1] = Math.max(y0, Math.min(y1, p[1] + ((-dy * 2) / H) * (y1 - y0)));
        pts[bump.i] = p;
        f = evaluator(pts);
        draw();
        showTip(e, tipText(p));
        o.draft(pts.map(rp));
      },
      end() {
        hideTip();
        if (bump) o.commit(pts.map(rp), t('grade.undo.curveBar'));
        bump = null;
      },
    });
    bar.addEventListener('pointermove', (e) => {
      if (bump) return;
      const r = bar!.getBoundingClientRect();
      const x = vx(e.clientX - r.left);
      const n = hueName(x);
      bar!.title = `${Math.round(x)}°${n ? ` · ${n}` : ''} — ${t('grade.hueBarTip')}`;
    });
  }

  draw();
  return {
    root,
    update() {
      if (drag) return;
      pts = o.points().map((p) => [...p]);
      if (sel >= pts.length) sel = -1;
      f = evaluator(pts);
      draw();
    },
    /** a point at x (with neutral neighbours on a hue curve), written at once: a hue picked on the picture */
    addAt(x: number) {
      lastPressed = self;
      sel = addPoint(x, Math.max(y0, Math.min(y1, f(x))));
      f = evaluator(pts);
      draw();
      o.commit(pts.map(rp), t('grade.undo.curvePick'));
    },
    deleteSelected() {
      if (lastPressed !== self || sel < 0 || sel >= pts.length) return false;
      pts.splice(sel, 1);
      sel = -1;
      o.commit(pts.map(rp), t('grade.undo.curveRemove'));
      return true;
    },
  };
}
