// Keyframe evaluation. Pure: value = f(anim, time).
import { reg } from './hub.ts';
import { isColor, lerpColor } from './color.ts';
import type { AnimV, Key } from './types.ts';

// ------------------------------------------------------------------ easing lookup
const CUBIC_RE = /^cubic-bezier\(\s*([-+]?[\d.]+)\s*,\s*([-+]?[\d.]+)\s*,\s*([-+]?[\d.]+)\s*,\s*([-+]?[\d.]+)\s*\)$/;
const bezierCache = new Map<string, (t: number) => number>();

export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sy = (t: number) => ((ay * t + by) * t + cy) * t;
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sx(t) - x;
      if (Math.abs(err) < 1e-7) return sy(t);
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 40; i++) {
      const v = sx(t);
      if (Math.abs(v - x) < 1e-7) break;
      if (v < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return sy(t);
  };
}

export function parseCubicBezier(name: string): [number, number, number, number] | null {
  const m = CUBIC_RE.exec(name.trim());
  if (!m) return null;
  const v = [m[1], m[2], m[3], m[4]].map(Number) as [number, number, number, number];
  if (v.some((n) => !Number.isFinite(n))) return null;
  if (v[0] < 0 || v[0] > 1 || v[2] < 0 || v[2] > 1) return null;
  return v;
}

export function isEasingName(name: string): boolean {
  return reg().easings.has(name) || parseCubicBezier(name) !== null;
}

export function getEasing(name: string | undefined): (t: number) => number {
  if (!name) return linear;
  const e = reg().easings.get(name);
  if (e) return e.fn;
  let f = bezierCache.get(name);
  if (!f) {
    const p = parseCubicBezier(name);
    f = p ? cubicBezier(...p) : linear;
    bezierCache.set(name, f);
  }
  return f;
}

const linear = (t: number) => t;

// ------------------------------------------------------------------ values
export function isKeyframed<T>(v: AnimV<T> | undefined): v is { kf: Key<T>[] } {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Array.isArray((v as any).kf);
}

/** Linear interpolation of numbers, number arrays and CSS colors; other values step. */
export function lerpValue(a: unknown, b: unknown, t: number): unknown {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t;
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    return a.map((x, i) => lerpValue(x, b[i], t));
  }
  if (typeof a === 'string' && typeof b === 'string' && isColor(a) && isColor(b)) {
    // colors cannot overshoot meaningfully
    return lerpColor(a, b, Math.max(0, Math.min(1, t)));
  }
  return t < 1 ? a : b;
}

/** Evaluate an animatable value at time t (seconds, in the value's own time base). */
export function evalAnim<T>(v: AnimV<T>, t: number): T {
  if (!isKeyframed(v)) return v as T;
  const keys = v.kf;
  const n = keys.length;
  if (n === 0) return undefined as T;
  if (t <= keys[0].t) return keys[0].v;
  if (t >= keys[n - 1].t) return keys[n - 1].v;
  // binary search for the segment [i, i+1] containing t
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = keys[lo];
  const b = keys[hi];
  const span = b.t - a.t;
  if (span <= 0) return b.v;
  const p = getEasing(b.ease)((t - a.t) / span);
  return lerpValue(a.v, b.v, p) as T;
}

/** Recursively evaluate every animatable value inside a plain object/array. */
export function evalDeep(value: unknown, t: number): any {
  if (isKeyframed(value as AnimV<unknown>)) return evalAnim(value as AnimV<unknown>, t);
  if (Array.isArray(value)) {
    let changed = false;
    const out = value.map((x) => {
      const y = evalDeep(x, t);
      if (y !== x) changed = true;
      return y;
    });
    return changed ? out : value;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(value)) out[k] = evalDeep(x, t);
    return out;
  }
  return value;
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
