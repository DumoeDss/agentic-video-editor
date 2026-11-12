// Vector path geometry for path clips and path masks: SVG path data from points (straight or
// smooth), Path2D, and flattening by arc length (via the browser's SVG geometry) for trimming
// ("draw on" from 0 to 1) and arrowheads. Browser-only at call time.

export interface PathSpec {
  /** SVG path data, e.g. "M 0 0 C 100 0 100 100 200 100" */
  d?: string;
  /** polyline points (straight segments, or a smooth curve through them) */
  points?: Array<[number, number]>;
  smooth?: boolean;
  closed?: boolean;
}

const f = (n: number) => String(Math.round(n * 1000) / 1000);

/** SVG path data for a spec. Smooth = Catmull-Rom spline through the points (as cubic Béziers). */
export function pathData(spec: PathSpec): string {
  if (spec.d) return spec.d;
  const p = spec.points ?? [];
  if (p.length < 2) return '';
  if (!spec.smooth) return `M ${f(p[0][0])} ${f(p[0][1])} ` + p.slice(1).map((q) => `L ${f(q[0])} ${f(q[1])}`).join(' ') + (spec.closed ? ' Z' : '');
  const n = p.length;
  const at = (i: number) => (spec.closed ? p[(i + n) % n] : p[Math.max(0, Math.min(n - 1, i))]);
  let d = `M ${f(p[0][0])} ${f(p[0][1])}`;
  const segs = spec.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C ${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + (spec.closed ? ' Z' : '');
}

const p2dCache = new Map<string, Path2D>();
export function path2D(d: string): Path2D {
  let p = p2dCache.get(d);
  if (!p) {
    p = new Path2D(d);
    if (p2dCache.size > 200) p2dCache.clear();
    p2dCache.set(d, p);
  }
  return p;
}

export interface Flat {
  /** x,y pairs */
  pts: number[];
  /** cumulative length at each point */
  cum: number[];
  /** index where a new subpath starts (a jump, not a segment) */
  breaks: Set<number>;
  length: number;
  bbox: { x: number; y: number; w: number; h: number };
}

let svgPath: SVGPathElement | null = null;
const flatCache = new Map<string, Flat>();

/** The path sampled about every `step` units of length (exact positions from the SVG geometry). */
export function flatten(d: string, step = 1): Flat {
  const key = `${step}|${d}`;
  const have = flatCache.get(key);
  if (have) return have;
  if (!svgPath) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.position = 'absolute';
    svg.style.visibility = 'hidden';
    svgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.appendChild(svgPath);
    document.body.appendChild(svg);
  }
  svgPath.setAttribute('d', d);
  const L = svgPath.getTotalLength();
  const n = Math.max(2, Math.min(20000, Math.ceil(L / step) + 1));
  const pts: number[] = [];
  const cum: number[] = [];
  const breaks = new Set<number>();
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const s = (L * i) / (n - 1);
    const q = svgPath.getPointAtLength(s);
    if (i > 0) {
      const dx = q.x - pts[pts.length - 2];
      const dy = q.y - pts[pts.length - 1];
      // a move-to between subpaths shows up as a jump much longer than the sampling step
      if (Math.hypot(dx, dy) > Math.max(4 * (L / (n - 1)), 2)) breaks.add(i);
    }
    pts.push(q.x, q.y);
    cum.push(s);
    x0 = Math.min(x0, q.x);
    y0 = Math.min(y0, q.y);
    x1 = Math.max(x1, q.x);
    y1 = Math.max(y1, q.y);
  }
  const flat: Flat = { pts, cum, breaks, length: L, bbox: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
  if (flatCache.size > 100) flatCache.clear();
  flatCache.set(key, flat);
  return flat;
}

function lerpPoint(flat: Flat, s: number): [number, number, number] {
  const { pts, cum } = flat;
  const n = cum.length;
  if (s <= 0) return [pts[0], pts[1], 0];
  if (s >= flat.length) return [pts[2 * n - 2], pts[2 * n - 1], n - 1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  const t = (s - cum[lo]) / Math.max(1e-9, cum[hi] - cum[lo]);
  return [pts[2 * lo] + (pts[2 * hi] - pts[2 * lo]) * t, pts[2 * lo + 1] + (pts[2 * hi + 1] - pts[2 * lo + 1]) * t, lo];
}

/** The part of the path between fractions a and b of its length, as a Path2D. */
export function trimmed(flat: Flat, a: number, b: number): Path2D {
  const p = new Path2D();
  const s0 = Math.max(0, Math.min(1, a)) * flat.length;
  const s1 = Math.max(0, Math.min(1, b)) * flat.length;
  if (s1 <= s0) return p;
  const [sx, sy, i0] = lerpPoint(flat, s0);
  const [ex, ey, i1] = lerpPoint(flat, s1);
  p.moveTo(sx, sy);
  for (let i = i0 + 1; i <= i1; i++) {
    if (flat.breaks.has(i)) p.moveTo(flat.pts[2 * i], flat.pts[2 * i + 1]);
    else p.lineTo(flat.pts[2 * i], flat.pts[2 * i + 1]);
  }
  p.lineTo(ex, ey);
  return p;
}

/** Position and direction (radians) at fraction `u` of the length. */
export function pointAt(flat: Flat, u: number): { x: number; y: number; angle: number } {
  const s = Math.max(0, Math.min(1, u)) * flat.length;
  const e = Math.max(0.5, flat.length / 500);
  const [x, y] = lerpPoint(flat, s);
  const [ax, ay] = lerpPoint(flat, Math.max(0, s - e));
  const [bx, by] = lerpPoint(flat, Math.min(flat.length, s + e));
  return { x, y, angle: Math.atan2(by - ay, bx - ax) };
}
