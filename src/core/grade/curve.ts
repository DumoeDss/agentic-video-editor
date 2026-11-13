// Curves of the "curves" grade layer (docs/color.md), baked into tables that the GPU and the CPU
// reference read the same way (linear interpolation between CURVE_SIZE samples).
//
// Tone curves (luma, red, green, blue): x and y 0..1 on the display picture (the waveform's scale).
//   [x, y]                              a smooth point: monotone cubic through the points (no
//                                       overshoot: between two points the curve stays between them)
//   [x, y, inDx, inDy, outDx, outDy]    a point with Bezier handles (offsets from the point)
// Outside the first / last point the curve goes on straight with the end slope.
//
// Hue curves (hueHue, hueSat, hueLum): x is the hue angle in degrees (vectorscope, 0..360, periodic).
// lumSat / satSat: x is luma / saturation 0..1 (flat beyond the ends). Points [x, y], smooth.

export const CURVE_SIZE = 4096;

export type CurvePoint = number[];

interface Seg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Bezier control points */
  cx0: number;
  cy0: number;
  cx1: number;
  cy1: number;
}

/** Fritsch–Carlson tangents of a monotone cubic through (xs, ys); `periodic`: xs wrap at `period`. */
function monotoneTangents(xs: number[], ys: number[], period = 0): number[] {
  const n = xs.length;
  const d: number[] = [];
  const h: number[] = [];
  const segs = period ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    const dx = period && j === 0 ? xs[0] + period - xs[i] : xs[j] - xs[i];
    h.push(dx);
    d.push(dx > 0 ? (ys[j] - ys[i]) / dx : 0);
  }
  const m = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    const hasPrev = period ? true : i > 0;
    const hasNext = period ? true : i < n - 1;
    const dp = hasPrev ? d[(i - 1 + segs) % segs] : undefined;
    const dn = hasNext ? d[i % segs] : undefined;
    if (dp === undefined) m[i] = dn!;
    else if (dn === undefined) m[i] = dp;
    else m[i] = dp * dn <= 0 ? 0 : (dp + dn) / 2;
  }
  // limit the tangents so the cubic stays monotone on every segment
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    if (d[i] === 0) {
      m[i] = 0;
      m[j] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[j] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[j] = t * b * d[i];
    }
  }
  return m;
}

/** sorted, deduplicated (by x) points; x clamped to [lo, hi] */
function prepare(points: readonly CurvePoint[], lo: number, hi: number): CurvePoint[] {
  const ps = points.filter((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => [Math.min(hi, Math.max(lo, p[0])), ...p.slice(1)]);
  ps.sort((a, b) => a[0] - b[0]);
  const out: CurvePoint[] = [];
  for (const p of ps) {
    if (out.length && Math.abs(out[out.length - 1][0] - p[0]) < 1e-9) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

/** Segments of a tone curve (Bezier per segment; smooth points get Hermite handles). */
function toneSegments(pts: CurvePoint[]): Seg[] {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const m = monotoneTangents(xs, ys);
  const segs: Seg[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const h = b[0] - a[0];
    let ox = h / 3;
    let oy = (m[i] * h) / 3;
    if (a.length >= 6) {
      ox = Math.max(0, a[4]);
      oy = a[5];
    }
    let ix = -h / 3;
    let iy = (-m[i + 1] * h) / 3;
    if (b.length >= 6) {
      ix = Math.min(0, b[2]);
      iy = b[3];
    }
    // keep x(t) monotone: the two handles together cannot be longer than the segment
    const span = ox - ix;
    if (span > h && span > 0) {
      const k = h / span;
      ox *= k;
      oy *= k;
      ix *= k;
      iy *= k;
    }
    segs.push({ x0: a[0], y0: a[1], x1: b[0], y1: b[1], cx0: a[0] + ox, cy0: a[1] + oy, cx1: b[0] + ix, cy1: b[1] + iy });
  }
  return segs;
}

const bez = (p0: number, p1: number, p2: number, p3: number, t: number) => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};

/** y of a segment at x (x(t) is monotone: bisection) */
function segY(s: Seg, x: number): number {
  if (x <= s.x0) return s.y0;
  if (x >= s.x1) return s.y1;
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 40; k++) {
    const t = (lo + hi) / 2;
    if (bez(s.x0, s.cx0, s.cx1, s.x1, t) < x) lo = t;
    else hi = t;
  }
  return bez(s.y0, s.cy0, s.cy1, s.y1, (lo + hi) / 2);
}

export interface ToneCurve {
  /** y at x = i / (CURVE_SIZE - 1) */
  table: Float32Array;
  /** slopes used outside 0..1 (and outside the first / last point) */
  slope0: number;
  slope1: number;
}

/** Is a tone curve the identity (absent, or every point on the diagonal without handles)? */
export function toneIsIdentity(points: readonly CurvePoint[] | undefined): boolean {
  if (!points || points.length < 2) return true;
  return points.every((p) => Math.abs(p[0] - p[1]) < 1e-9 && (p.length < 6 || (Math.abs(p[2] - p[3]) < 1e-9 && Math.abs(p[4] - p[5]) < 1e-9)));
}

/** Bake a tone curve (x, y 0..1). Fewer than two points: the identity. */
export function bakeTone(points: readonly CurvePoint[] | undefined): ToneCurve {
  const table = new Float32Array(CURVE_SIZE);
  const pts = prepare(points ?? [], 0, 1);
  if (pts.length < 2) {
    for (let i = 0; i < CURVE_SIZE; i++) table[i] = i / (CURVE_SIZE - 1);
    return { table, slope0: 1, slope1: 1 };
  }
  const segs = toneSegments(pts);
  const first = pts[0];
  const last = pts[pts.length - 1];
  const s0 = segs[0];
  const sl = segs[segs.length - 1];
  // end slopes: the tangent at the first / last point
  const slope0 = s0.cx0 > s0.x0 ? (s0.cy0 - s0.y0) / (s0.cx0 - s0.x0) : (s0.y1 - s0.y0) / Math.max(1e-9, s0.x1 - s0.x0);
  const slope1 = sl.x1 > sl.cx1 ? (sl.y1 - sl.cy1) / (sl.x1 - sl.cx1) : (sl.y1 - sl.y0) / Math.max(1e-9, sl.x1 - sl.x0);
  let k = 0;
  for (let i = 0; i < CURVE_SIZE; i++) {
    const x = i / (CURVE_SIZE - 1);
    if (x < first[0]) table[i] = first[1] + slope0 * (x - first[0]);
    else if (x > last[0]) table[i] = last[1] + slope1 * (x - last[0]);
    else {
      while (k < segs.length - 1 && x > segs[k].x1) k++;
      table[i] = segY(segs[k], x);
    }
  }
  return { table, slope0, slope1 };
}

/** Bake a periodic curve over 0..360° (hue curves); no points: the neutral value. */
export function bakeHue(points: readonly CurvePoint[] | undefined, neutral: number): Float32Array {
  const table = new Float32Array(CURVE_SIZE);
  const pts = prepare((points ?? []).map((p) => [(((p[0] % 360) + 360) % 360), p[1]]), 0, 360 - 1e-9);
  if (!pts.length) return table.fill(neutral);
  if (pts.length === 1) return table.fill(pts[0][1]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const m = monotoneTangents(xs, ys, 360);
  const n = pts.length;
  for (let i = 0; i < CURVE_SIZE; i++) {
    const x = (i * 360) / CURVE_SIZE;
    // the segment [k, k+1] (wrapping) that contains x
    let k = n - 1;
    for (let j = 0; j < n; j++) if (xs[j] <= x) k = j;
    if (x < xs[0]) k = n - 1;
    const j = (k + 1) % n;
    const x0 = xs[k];
    let h = xs[j] - x0;
    if (h <= 0) h += 360;
    let t = (x - x0) / h;
    if (t < 0) t += 360 / h;
    table[i] = hermite(ys[k], ys[j], m[k] * h, m[j] * h, t);
  }
  return table;
}

/** Bake a curve over x 0..1 with flat ends (lumSat, satSat); no points: the neutral value. */
export function bakeRange(points: readonly CurvePoint[] | undefined, neutral: number): Float32Array {
  const table = new Float32Array(CURVE_SIZE);
  const pts = prepare(points ?? [], 0, 1);
  if (!pts.length) return table.fill(neutral);
  if (pts.length === 1) return table.fill(pts[0][1]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const m = monotoneTangents(xs, ys);
  let k = 0;
  for (let i = 0; i < CURVE_SIZE; i++) {
    const x = i / (CURVE_SIZE - 1);
    if (x <= xs[0]) table[i] = ys[0];
    else if (x >= xs[xs.length - 1]) table[i] = ys[ys.length - 1];
    else {
      while (k < xs.length - 2 && x > xs[k + 1]) k++;
      const h = xs[k + 1] - xs[k];
      table[i] = hermite(ys[k], ys[k + 1], m[k] * h, m[k + 1] * h, (x - xs[k]) / h);
    }
  }
  return table;
}

function hermite(y0: number, y1: number, m0: number, m1: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * m1;
}

/** The table value at a fractional index (linear interpolation, clamped) — what the GPU computes. */
export function sampleAt(table: Float32Array, f: number): number {
  const n = table.length;
  const x = Math.min(n - 1, Math.max(0, f));
  const i = Math.min(n - 2, Math.floor(x));
  const t = x - i;
  return table[i] + (table[i + 1] - table[i]) * t;
}

/** A tone curve at x (any value: straight beyond 0..1). */
export function evalTone(c: ToneCurve, x: number): number {
  if (x < 0) return c.table[0] + c.slope0 * x;
  if (x > 1) return c.table[CURVE_SIZE - 1] + c.slope1 * (x - 1);
  return sampleAt(c.table, x * (CURVE_SIZE - 1));
}

/** A hue curve at an angle (degrees, periodic). */
export function evalHue(table: Float32Array, deg: number): number {
  const f = ((((deg % 360) + 360) % 360) / 360) * CURVE_SIZE;
  const i = Math.floor(f) % CURVE_SIZE;
  const j = (i + 1) % CURVE_SIZE;
  const t = f - Math.floor(f);
  return table[i] + (table[j] - table[i]) * t;
}

/** A 0..1 curve (flat beyond). */
export const evalRange = (table: Float32Array, x: number) => sampleAt(table, x * (CURVE_SIZE - 1));
