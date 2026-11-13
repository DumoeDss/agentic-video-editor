// Controls of the color page: color wheels (puck = color, outer ring = master) and scrub fields.
// Handling rules (same as the timeline's): a drag moves relative to where it was grabbed (a click
// never jumps), nothing changes before 3 px of movement, Shift = fine (1/5), a readout follows the
// pointer, double-click resets, double-click the number to type it. While dragging, `draft` gets
// every value (the picture follows); `commit` gets the final one once (one undo step).
import { KB, KG, KR } from '../../core/grade/hue.ts';
import { t } from '../../i18n/index.ts';

export type W4 = [number, number, number, number];

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

const tip = el('div', 'cg-tip');
export function showTip(e: PointerEvent, text: string) {
  if (!tip.isConnected) document.body.append(tip);
  tip.textContent = text;
  tip.style.display = 'block';
  tip.style.left = `${Math.min(innerWidth - 220, e.clientX + 14)}px`;
  tip.style.top = `${e.clientY + 16}px`;
}
export const hideTip = () => (tip.style.display = 'none');

/** A small number input over an element; Enter commits, Esc cancels. */
export function typeNumber(anchor: HTMLElement, value: number, done: (v: number) => void, digits = 3): void {
  const i = el('input', 'cg-type') as HTMLInputElement;
  i.type = 'number';
  i.step = String(Math.pow(10, -digits));
  i.value = String(Math.round(value * 10 ** digits) / 10 ** digits);
  const r = anchor.getBoundingClientRect();
  Object.assign(i.style, { left: `${r.left}px`, top: `${r.top - 2}px`, width: `${Math.max(64, r.width + 12)}px` });
  document.body.append(i);
  i.focus();
  i.select();
  const finish = (save: boolean) => {
    if (!i.isConnected) return;
    const v = parseFloat(i.value);
    i.remove();
    if (save && Number.isFinite(v)) done(v);
  };
  i.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  i.addEventListener('blur', () => finish(true));
}

/** Pointer drag with a 3 px threshold; `move` gets the offset since grab and the modifier state. */
export function dragger(
  target: HTMLElement,
  h: { start?(e: PointerEvent): boolean | void; move(dx: number, dy: number, e: PointerEvent): void; end(moved: boolean, e: PointerEvent): void },
): void {
  target.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (h.start && h.start(e) === false) return;
    e.preventDefault();
    target.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moved = false;
    // fine mode: the offset accumulates at 1/5 from where Shift was pressed (no jump when toggling)
    let fx = 0;
    let fy = 0;
    let lx = x0;
    let ly = y0;
    const mv = (ev: PointerEvent) => {
      const k = ev.shiftKey ? 0.2 : 1;
      fx += (ev.clientX - lx) * k;
      fy += (ev.clientY - ly) * k;
      lx = ev.clientX;
      ly = ev.clientY;
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true;
      h.move(fx, fy, ev);
    };
    const up = (ev: PointerEvent) => {
      target.removeEventListener('pointermove', mv);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      hideTip();
      h.end(moved, ev);
    };
    target.addEventListener('pointermove', mv);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  });
}

// ------------------------------------------------------------------ color wheel
export interface WheelOpts {
  label: string;
  /** additive (lift, gamma, offset: neutral 0) or multiplicative (gain: neutral 1) */
  mul: boolean;
  /** color (Cb/Cr of the RGB delta) at the edge of the pad */
  chromaRange: number;
  /** master change for a 300 px drag on the ring */
  masterRange: number;
  digits: number;
  value(): W4;
  keyed(): boolean;
  draft(v: W4): void;
  commit(v: W4, what: string): void;
  key(): void;
}

const fmt = (v: number, d: number) => (v >= 0 ? ' ' : '') + v.toFixed(d);

/** RGB delta (neutral removed) → its chroma (Cb, Cr) and its luma */
function split(d: number[]): { y: number; cb: number; cr: number } {
  const y = KR * d[0] + KG * d[1] + KB * d[2];
  return { y, cb: (d[2] - y) / (2 * (1 - KB)), cr: (d[0] - y) / (2 * (1 - KR)) };
}
function join(y: number, cb: number, cr: number): [number, number, number] {
  const r = y + 2 * (1 - KR) * cr;
  const b = y + 2 * (1 - KB) * cb;
  return [r, (y - KR * r - KB * b) / KG, b];
}

export function colorWheel(o: WheelOpts): { root: HTMLElement; update(): void } {
  const root = el('div', 'cg-wheel');
  const head = el('div', 'cg-whead');
  const name = el('span', 'cg-wname', o.label);
  const key = el('button', 'cg-key', '◇');
  key.title = t('grade.keyTip');
  key.onclick = () => o.key();
  head.append(name, key);
  const S = 132;
  const cv = el('canvas', 'cg-wcv') as HTMLCanvasElement;
  const nums = el('div', 'cg-wnums');
  const spans = ['R', 'G', 'B', 'Y'].map((c) => {
    const s = el('span', 'cg-wnum');
    s.title = t('grade.wheelNumTip', { c: c === 'Y' ? t('grade.master') : c });
    nums.append(s);
    return s;
  });
  root.append(head, cv, nums);
  const neutral = o.mul ? 1 : 0;
  let shown: W4 = o.value();
  const R = S / 2 - 16; // pad radius
  const ring = [S / 2 - 13, S / 2 - 3]; // ring band

  const draw = () => {
    const dpr = devicePixelRatio || 1;
    cv.width = S * dpr;
    cv.height = S * dpr;
    cv.style.width = `${S}px`;
    cv.style.height = `${S}px`;
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, S, S);
    const c = S / 2;
    // pad: a faint hue disc oriented like the vectorscope
    const grad = g.createConicGradient(-Math.PI / 2, c, c);
    for (let i = 0; i <= 12; i++) {
      const ang = 90 - i * 30; // canvas angle from the top, clockwise → vectorscope angle
      const [r, gg, b] = join(0.55, Math.cos((ang * Math.PI) / 180) * 0.12, Math.sin((ang * Math.PI) / 180) * 0.12);
      grad.addColorStop(i / 12, `rgb(${Math.round(Math.max(0, Math.min(1, r)) * 255)},${Math.round(Math.max(0, Math.min(1, gg)) * 255)},${Math.round(Math.max(0, Math.min(1, b)) * 255)})`);
    }
    g.beginPath();
    g.arc(c, c, R, 0, Math.PI * 2);
    g.fillStyle = grad;
    g.globalAlpha = 0.28;
    g.fill();
    g.globalAlpha = 1;
    g.strokeStyle = 'rgba(160,170,190,0.28)';
    g.lineWidth = 1;
    g.stroke();
    g.beginPath();
    g.moveTo(c - R, c);
    g.lineTo(c + R, c);
    g.moveTo(c, c - R);
    g.lineTo(c, c + R);
    g.strokeStyle = 'rgba(160,170,190,0.16)';
    g.stroke();
    // ring: master
    g.beginPath();
    g.arc(c, c, (ring[0] + ring[1]) / 2, 0, Math.PI * 2);
    g.strokeStyle = 'rgba(160,170,190,0.18)';
    g.lineWidth = ring[1] - ring[0];
    g.stroke();
    const m = (shown[3] - neutral) / o.masterRange; // 1 = a full 300 px drag
    if (Math.abs(m) > 1e-6) {
      const a0 = -Math.PI / 2;
      g.beginPath();
      g.arc(c, c, (ring[0] + ring[1]) / 2, a0, a0 + Math.max(-1, Math.min(1, m)) * Math.PI, m < 0);
      g.strokeStyle = '#6aa8ff';
      g.lineWidth = 3;
      g.stroke();
    }
    // puck
    const d = [0, 1, 2].map((i) => shown[i] - neutral);
    const { cb, cr } = split(d);
    let px = (cb / o.chromaRange) * R;
    let py = (-cr / o.chromaRange) * R;
    const len = Math.hypot(px, py);
    if (len > R) {
      px *= R / len;
      py *= R / len;
    }
    g.beginPath();
    g.arc(c + px, c + py, 5, 0, Math.PI * 2);
    g.fillStyle = '#ffffff';
    g.fill();
    g.strokeStyle = 'rgba(0,0,0,0.7)';
    g.lineWidth = 1.5;
    g.stroke();
    spans.forEach((s, i) => (s.textContent = `${'RGBY'[i]}${fmt(shown[i], o.digits)}`));
    key.textContent = o.keyed() ? '◆' : '◇';
    key.classList.toggle('on', o.keyed());
  };

  const zone = (e: PointerEvent): 'pad' | 'ring' | null => {
    const b = cv.getBoundingClientRect();
    const r = Math.hypot(e.clientX - b.left - S / 2, e.clientY - b.top - S / 2);
    if (r <= R + 4) return 'pad';
    if (r <= S / 2 + 2) return 'ring';
    return null;
  };
  let mode: 'pad' | 'ring' | null = null;
  let start: W4 = shown;
  dragger(cv, {
    start(e) {
      mode = zone(e);
      if (!mode) return false;
      start = o.value();
      shown = start;
    },
    move(dx, dy, e) {
      let v: W4;
      if (mode === 'pad') {
        const d = [0, 1, 2].map((i) => start[i] - neutral);
        const s = split(d);
        const cb = s.cb + (dx / R) * o.chromaRange;
        const cr = s.cr - (dy / R) * o.chromaRange;
        const n = join(s.y, cb, cr);
        v = [n[0] + neutral, n[1] + neutral, n[2] + neutral, start[3]];
        const h = split(n);
        showTip(e, `${o.label}  R${fmt(v[0], o.digits)} G${fmt(v[1], o.digits)} B${fmt(v[2], o.digits)}  · ${t('grade.hue')} ${Math.round(((Math.atan2(h.cr, h.cb) * 180) / Math.PI + 360) % 360)}°`);
      } else {
        v = [start[0], start[1], start[2], start[3] + (dx / 300) * o.masterRange];
        showTip(e, `${o.label} ${t('grade.master')} ${fmt(v[3], o.digits)}`);
      }
      v = v.map((x) => Math.round(x * 10 ** (o.digits + 1)) / 10 ** (o.digits + 1)) as W4;
      shown = v;
      draw();
      o.draft(v);
    },
    end(moved) {
      if (moved) o.commit(shown, t(mode === 'pad' ? 'grade.undo.wheelColor' : 'grade.undo.wheelMaster', { wheel: o.label }));
      mode = null;
    },
  });
  cv.addEventListener('dblclick', (e) => {
    const z = zone(e as PointerEvent);
    const v = o.value();
    if (z === 'pad') o.commit([neutral, neutral, neutral, v[3]] as W4, t('grade.undo.reset', { what: t('grade.undo.wheelColor', { wheel: o.label }) }));
    else if (z === 'ring') o.commit([v[0], v[1], v[2], neutral] as W4, t('grade.undo.reset', { what: t('grade.undo.wheelMaster', { wheel: o.label }) }));
  });
  name.title = t('grade.wheelResetTip');
  name.addEventListener('dblclick', () => o.commit([neutral, neutral, neutral, neutral], t('grade.undo.reset', { what: o.label })));
  spans.forEach((s, i) =>
    s.addEventListener('dblclick', () =>
      typeNumber(
        s,
        o.value()[i],
        (n) => {
          const v = [...o.value()] as W4;
          v[i] = n;
          o.commit(v, t('grade.undo.wheelChannel', { wheel: o.label, ch: i === 3 ? t('grade.master') : 'RGB'[i] }));
        },
        o.digits,
      ),
    ),
  );
  draw();
  return {
    root,
    update() {
      shown = o.value();
      draw();
    },
  };
}

// ------------------------------------------------------------------ scrub field
export interface ScrubOpts {
  label: string;
  title: string;
  unit?: string;
  min: number;
  max: number;
  /** change for a 300 px drag (the typical range) */
  span: number;
  neutral: number;
  digits: number;
  value(): number;
  keyed(): boolean;
  draft(v: number): void;
  commit(v: number, what: string): void;
  key(): void;
}

export function scrubField(o: ScrubOpts): { root: HTMLElement; update(): void } {
  const root = el('div', 'cg-scrub');
  const lab = el('span', 'cg-slabel', o.label);
  lab.title = t('grade.scrubTip', { what: o.title });
  const val = el('span', 'cg-sval');
  val.title = t('grade.typeTip');
  const key = el('button', 'cg-key', '◇');
  key.title = t('grade.keyTip');
  key.onclick = (e) => {
    e.stopPropagation();
    o.key();
  };
  const bar = el('i', 'cg-sbar');
  root.append(lab, val, key, bar);
  let shown = o.value();
  const draw = () => {
    val.textContent = `${shown.toFixed(o.digits)}${o.unit ? ` ${o.unit}` : ''}`; // i18n-ok: a number and its unit
    // where the value sits in the typical range, from the neutral point
    const f = Math.max(-1, Math.min(1, (shown - o.neutral) / (o.span / 2)));
    bar.style.left = f >= 0 ? '50%' : `${50 + f * 50}%`;
    bar.style.width = `${Math.abs(f) * 50}%`;
    root.classList.toggle('changed', Math.abs(shown - o.neutral) > 1e-9);
    key.textContent = o.keyed() ? '◆' : '◇';
    key.classList.toggle('on', o.keyed());
  };
  let start = shown;
  dragger(root, {
    start(e) {
      if ((e.target as HTMLElement).closest('button')) return false;
      start = o.value();
    },
    move(dx, _dy, e) {
      shown = Math.max(o.min, Math.min(o.max, start + (dx / 300) * o.span));
      shown = Math.round(shown * 10 ** (o.digits + 1)) / 10 ** (o.digits + 1);
      draw();
      showTip(e, `${o.label} ${shown.toFixed(o.digits)}${o.unit ? ` ${o.unit}` : ''}`);
      o.draft(shown);
    },
    end(moved) {
      if (moved) o.commit(shown, o.label);
    },
  });
  lab.addEventListener('dblclick', () => o.commit(o.neutral, t('grade.undo.reset', { what: o.label })));
  val.addEventListener('dblclick', () => typeNumber(val, o.value(), (n) => o.commit(Math.max(o.min, Math.min(o.max, n)), o.label), o.digits));
  draw();
  return {
    root,
    update() {
      shown = o.value();
      draw();
    },
  };
}
