// Keys of grade layers (docs/color.md, "Qualifiers and windows"): which part of the picture a layer
// acts on. key = qualifier × windows; the layer's result = mix(input, processed, key × opacity).
//
//   qualifier  selects by the color of the layer's INPUT (what the layers before it made of the
//              picture): hue (vectorscope angle), saturation (1 = the 100 % circle) and luma Y′ of the
//              display picture — the numbers `ave scope` and `ave color sample` print. Soft edges;
//              matte finesse: denoise (the colors it reads are blurred first), blur (of the key),
//              cleanBlack / cleanWhite (levels of the key), invert.
//   windows    shapes in the graded object's own box (project px, so they follow the clip's position
//              and scale): ellipse, rect (rounded, rotated), path (a polygon, or smooth through its
//              points), gradient. Union of the windows; "subtract" ones cut out; "invert" per window;
//              "feather" = width of the soft edge, centred on the outline. Evaluated analytically per
//              pixel in 32-bit float: soft edges have no steps.
//
// One definition for the GPU (GLSL generated here), the CPU reference (tests, `ave color sample`)
// and the editor (the eyedropper's suggestion).
import { z } from 'zod';
import { anim, animNum, obj, vec2 } from '../schema-parts.ts';
import { preview } from '../strings.ts';
import { chroma, CHROMA_100, KB, KG, KR } from './hue.ts';
import type { V3 } from './matrix.ts';
import type { GradeData } from './types.ts';
import type { UniformValue } from '../plugin-types.ts';

// ------------------------------------------------------------------ project file
const range = (what: string, max: number) =>
  obj({
    low: animNum(`lowest ${what} that is selected`, 0, max).optional(),
    high: animNum(`highest ${what} that is selected`, 0, max).optional(),
    soft: animNum(`width of the soft edge below low and above high (${what})`, 0, max).optional(),
  });

export const qualifierSchema = obj({
  /** false: kept in the file, not applied */
  enabled: z.boolean().optional(),
  hue: obj({
    center: animNum('hue angle 0..360 (vectorscope; red ≈ 103, skin ≈ 123)', -360, 720),
    width: animNum('width of the fully selected band in degrees', 0, 360).optional(),
    soft: animNum('width of the soft edge on each side in degrees', 0, 180).optional(),
  }).optional(),
  sat: range('saturation (1 = the 100 % circle of the vectorscope)', 4).optional(),
  lum: range('luma Y′ 0..1', 1).optional(),
  /** px (project): the colors the key reads are blurred first (noisy footage) */
  denoise: animNum('blur radius in px of the colors the key reads', 0, 50).optional(),
  /** px (project): blur of the key */
  blur: animNum('blur radius in px of the key', 0, 200).optional(),
  cleanBlack: animNum('key values up to this become 0 (removes speckles)', 0, 0.9).optional(),
  cleanWhite: animNum('key values from 1 - this become 1 (fills holes)', 0, 0.9).optional(),
  invert: z.boolean().optional(),
});

const winCommon = {
  enabled: z.boolean().optional(),
  name: z.string().optional(),
  /** select what is OUTSIDE the shape */
  invert: z.boolean().optional(),
  /** cut this shape out of the other windows */
  subtract: z.boolean().optional(),
  /** width of the soft edge in px, centred on the outline */
  feather: animNum('soft edge width in px', 0).optional(),
};
const rect4 = z.tuple([z.number(), z.number(), z.number(), z.number()], { error: (iss: any) => `expected [x, y, width, height], got ${preview(iss.input)}` });

export const windowSchema = z.discriminatedUnion(
  'type',
  [
    obj({ type: z.literal('ellipse'), center: anim(vec2, '[x, y]').optional(), radius: anim(z.union([z.number().min(0), vec2]), 'a radius or [rx, ry]').optional(), rotation: animNum('degrees').optional(), ...winCommon }),
    obj({ type: z.literal('rect'), rect: anim(rect4, '[x, y, width, height]').optional(), radius: animNum('corner radius', 0).optional(), rotation: animNum('degrees (about the center)').optional(), ...winCommon }),
    obj({ type: z.literal('path'), points: anim(z.array(vec2).min(3).max(64), 'a list of 3..64 points [[x, y], …]'), smooth: z.boolean().optional(), ...winCommon }),
    obj({ type: z.literal('gradient'), from: anim(vec2, '[x, y] (fully selected side)').optional(), to: anim(vec2, '[x, y] (not selected from here on)').optional(), ...winCommon }),
  ],
  {
    error: (iss: any) => (iss.code === 'invalid_union' ? `window "type" must be "ellipse", "rect", "path" or "gradient", got ${preview(iss.input?.type)}` : undefined),
  },
);

export const MAX_WINDOWS = 8;
export const windowsSchema = z.array(windowSchema).max(MAX_WINDOWS, { error: `at most ${MAX_WINDOWS} windows per layer` });

export type Qualifier = z.infer<typeof qualifierSchema>;
export type Window = z.infer<typeof windowSchema>;

// ------------------------------------------------------------------ evaluated values
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** the qualifier of evaluated layer params, or null (absent / switched off) */
export function qualifierOf(p: Record<string, any>): Record<string, any> | null {
  const q = p.qualifier;
  if (!q || q.enabled === false) return null;
  return q;
}
export function windowsOf(p: Record<string, any>): Array<Record<string, any>> {
  return Array.isArray(p.windows) ? p.windows.filter((w: any) => w && w.enabled !== false) : [];
}
export const hasKey = (p: Record<string, any>) => !!qualifierOf(p) || windowsOf(p).length > 0;

/** the qualifier needs neighbouring pixels (denoise / blur) */
export function qualifierSpatial(q: Record<string, any> | null): boolean {
  return !!q && (num(q.denoise, 0) > 0 || num(q.blur, 0) > 0);
}

/** A part of the key that needs pixel positions or neighbours (a LUT cannot hold it), or null. */
export function keySpatial(p: Record<string, any>): string | null {
  const parts: string[] = [];
  if (windowsOf(p).length) parts.push('windows');
  const q = qualifierOf(p);
  if (q && num(q.denoise, 0) > 0) parts.push('qualifier denoise');
  if (q && num(q.blur, 0) > 0) parts.push('qualifier blur');
  return parts.length ? parts.join(', ') : null;
}
/** the same params without the spatial parts of the key */
export function keyWithoutSpatial<T extends Record<string, any>>(p: T): T {
  const { windows: _w, ...rest } = p as Record<string, any>;
  const q = qualifierOf(p);
  if (q) {
    const { denoise: _d, blur: _b, ...qq } = q;
    rest.qualifier = qq;
  }
  return rest as T;
}

// ------------------------------------------------------------------ CPU reference
/** 0 below a, 1 above b, C2-smooth in between (also for a > b) */
export function smoother(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}
const MIN_SOFT = 1e-4;
/** hue keys ignore pixels without color: their hue is noise */
export const GRAY_GUARD: [number, number] = [0.01, 0.04];

function band(v: number, lo: number, hi: number | undefined, soft: number): number {
  const s = Math.max(MIN_SOFT, soft);
  let k = smoother(lo - s, lo, v);
  if (hi !== undefined) k *= 1 - smoother(hi, hi + s, v);
  return k;
}

/** The qualifier part of the key for a display color (0..1, the layer's input), before denoise/blur. */
export function qualifierRaw(q: Record<string, any>, disp: V3): number {
  const c = disp.map((v) => Math.max(0, Math.min(1, v))) as V3;
  const ch = chroma(c[0], c[1], c[2]);
  let k = 1;
  if (q.hue) {
    const hw = num(q.hue.width, 30) / 2;
    const d = Math.abs((((ch.hue - num(q.hue.center, 0) + 540) % 360) + 360) % 360 - 180);
    k *= 1 - smoother(hw, hw + Math.max(MIN_SOFT, num(q.hue.soft, 15)), d);
    k *= smoother(GRAY_GUARD[0], GRAY_GUARD[1], ch.sat);
  }
  if (q.sat) k *= band(ch.sat, num(q.sat.low, 0), q.sat.high === undefined ? undefined : num(q.sat.high, 4), num(q.sat.soft, 0.05));
  if (q.lum) k *= band(ch.y, num(q.lum.low, 0), q.lum.high === undefined ? undefined : num(q.lum.high, 1), num(q.lum.soft, 0.05));
  return q.invert ? 1 - k : k;
}
/** clean black / white: the levels of the (blurred) key */
export function clean(q: Record<string, any>, k: number): number {
  const b = num(q.cleanBlack, 0);
  const w = num(q.cleanWhite, 0);
  if (!b && !w) return k;
  return Math.max(0, Math.min(1, (k - b) / Math.max(1e-4, 1 - b - w)));
}

type P2 = [number, number];

/** a closed polygon for a path window: its points, or a Catmull-Rom curve through them (8 steps per span) */
export function polygonOf(points: P2[], smooth: boolean): P2[] {
  if (!smooth) return points;
  const n = points.length;
  const at = (i: number) => points[((i % n) + n) % n];
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let s = 0; s < 8; s++) {
      const t = s / 8;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  return out;
}

const rot = (p: P2, deg: number): P2 => {
  const a = (-deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c * p[0] - s * p[1], s * p[0] + c * p[1]];
};
function sdEllipse(p: P2, r: P2): number {
  const rx = Math.max(1e-6, r[0]);
  const ry = Math.max(1e-6, r[1]);
  const l = Math.hypot(p[0] / rx, p[1] / ry);
  const lg = Math.hypot(p[0] / (rx * rx), p[1] / (ry * ry));
  return lg > 0 ? ((l - 1) * l) / lg : -Math.min(rx, ry);
}
function sdBox(p: P2, b: P2, rad: number): number {
  const r = Math.min(Math.max(0, rad), b[0], b[1]);
  const qx = Math.abs(p[0]) - b[0] + r;
  const qy = Math.abs(p[1]) - b[1] + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function sdPoly(poly: P2[], p: P2): number {
  let d = Infinity;
  let inside = false;
  let a = poly[poly.length - 1];
  for (const b of poly) {
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const wx = p[0] - a[0];
    const wy = p[1] - a[1];
    const h = Math.max(0, Math.min(1, (wx * ex + wy * ey) / Math.max(ex * ex + ey * ey, 1e-12)));
    d = Math.min(d, (wx - ex * h) ** 2 + (wy - ey * h) ** 2);
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < a[0] + ((p[1] - a[1]) * ex) / ey) inside = !inside;
    a = b;
  }
  return (inside ? -1 : 1) * Math.sqrt(d);
}

/** default size of a window: a share of the box (its width and height) */
export const WINDOW_SIZE = 0.6;

/**
 * A window with its shape filled in. Left out, a shape is centred in the graded object's box
 * (`box` = its width and height in project px) and takes `size` of it: an ellipse 60 % of the box
 * wide and high, a rect the middle 60 %, a gradient from the top edge (selected) to 60 % of the
 * height. A path needs its points.
 */
export function windowShape(w: Record<string, any>, box: readonly [number, number], size = WINDOW_SIZE): Record<string, any> {
  const [bw, bh] = box;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  if (w.type === 'ellipse' && (w.center === undefined || w.radius === undefined))
    return { ...w, center: w.center ?? [r1(bw / 2), r1(bh / 2)], radius: w.radius ?? [r1((bw * size) / 2), r1((bh * size) / 2)] };
  if (w.type === 'rect' && w.rect === undefined) return { ...w, rect: [r1((bw * (1 - size)) / 2), r1((bh * (1 - size)) / 2), r1(bw * size), r1(bh * size)] };
  if (w.type === 'gradient' && (w.from === undefined || w.to === undefined)) return { ...w, from: w.from ?? [r1(bw / 2), 0], to: w.to ?? [r1(bw / 2), r1(bh * size)] };
  return w;
}

/** one window at a box position (before invert / combination); aa: one raster pixel in box px; box: the object's size (shapes left out) */
export function windowValue(w0: Record<string, any>, pos: P2, aa: number, box: readonly [number, number] = [0, 0]): number {
  const w = windowShape(w0, box);
  const f = Math.max(num(w.feather, 0), aa);
  const soft = (d: number) => 1 - smoother(-0.5 * f, 0.5 * f, d);
  switch (w.type) {
    case 'ellipse': {
      const r: P2 = Array.isArray(w.radius) ? [w.radius[0], w.radius[1]] : [num(w.radius, 0), num(w.radius, 0)];
      return soft(sdEllipse(rot([pos[0] - w.center[0], pos[1] - w.center[1]], num(w.rotation, 0)), r));
    }
    case 'rect': {
      const [x, y, rw, rh] = w.rect as number[];
      const c: P2 = [x + rw / 2, y + rh / 2];
      return soft(sdBox(rot([pos[0] - c[0], pos[1] - c[1]], num(w.rotation, 0)), [Math.abs(rw) / 2, Math.abs(rh) / 2], num(w.radius, 0)));
    }
    case 'path':
      return soft(sdPoly(polygonOf(w.points as P2[], !!w.smooth), pos));
    case 'gradient': {
      const ex = w.to[0] - w.from[0];
      const ey = w.to[1] - w.from[1];
      const t = ((pos[0] - w.from[0]) * ex + (pos[1] - w.from[1]) * ey) / Math.max(ex * ex + ey * ey, 1e-9);
      return 1 - smoother(0, 1, t);
    }
  }
  return 0;
}

/** the windows of a layer at a box position: union of the windows, minus the subtracting ones */
export function windowsKey(windows: Array<Record<string, any>>, pos: P2, aa: number, box: readonly [number, number] = [0, 0]): number {
  const adds = windows.filter((w) => !w.subtract);
  let k = adds.length ? 0 : 1;
  for (const w of adds) {
    const v = windowValue(w, pos, aa, box);
    k = Math.max(k, w.invert ? 1 - v : v);
  }
  for (const w of windows.filter((x) => x.subtract)) {
    const v = windowValue(w, pos, aa, box);
    k *= 1 - (w.invert ? 1 - v : v);
  }
  return k;
}

/**
 * The key of a layer for one pixel (CPU reference of the point parts: no denoise / blur): `disp` =
 * the layer's input as a display color, `pos` = box position (needed when the layer has windows).
 */
export function keyCpu(p: Record<string, any>, disp: V3, pos?: P2, aa = 1, box: readonly [number, number] = [0, 0]): number | null {
  const q = qualifierOf(p);
  let k = q ? clean(q, qualifierRaw(q, disp)) : 1;
  const w = windowsOf(p);
  if (w.length) {
    if (!pos) return null;
    k *= windowsKey(w, pos, aa, box);
  }
  return k;
}

// ------------------------------------------------------------------ GPU
/** GLSL helpers of keys (once per shader that has a key) */
export const KEY_LIB = `
float ave_ss(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
float ave_band(float v, vec4 r) { float k = ave_ss(r.x - r.z, r.x, v); return r.w > 0.5 ? k * (1.0 - ave_ss(r.y, r.y + r.z, v)) : k; }
/** qualifier for a display color: h = (center, half width, soft, on), s / l = (low, high, soft, has high; on = soft > 0) */
float ave_qual(vec3 c, vec4 h, vec4 s, vec4 l, float sOn, float lOn, float inv) {
  c = clamp(c, 0.0, 1.0);
  float y = dot(c, vec3(${KR}, ${KG}, ${KB}));
  float cb = (c.b - y) / ${(2 * (1 - KB)).toFixed(6)};
  float cr = (c.r - y) / ${(2 * (1 - KR)).toFixed(6)};
  float sat = length(vec2(cb, cr)) / ${CHROMA_100};
  float k = 1.0;
  if (h.w > 0.5) {
    float hue = degrees(atan(cr, cb));
    float d = abs(mod(hue - h.x + 540.0, 360.0) - 180.0);
    k *= (1.0 - ave_ss(h.y, h.y + h.z, d)) * ave_ss(${GRAY_GUARD[0]}, ${GRAY_GUARD[1]}, sat);
  }
  if (sOn > 0.5) k *= ave_band(sat, s);
  if (lOn > 0.5) k *= ave_band(y, l);
  return inv > 0.5 ? 1.0 - k : k;
}
float ave_clean(float k, vec2 c) { return clamp((k - c.x) / max(1e-4, 1.0 - c.x - c.y), 0.0, 1.0); }
float ave_wsoft(float d, float f) { return 1.0 - ave_ss(-0.5 * f, 0.5 * f, d); }
vec2 ave_wrot(vec2 p, vec2 cs) { return vec2(cs.x * p.x + cs.y * p.y, -cs.y * p.x + cs.x * p.y); }
float ave_sdEllipse(vec2 p, vec2 r) {
  r = max(r, vec2(1e-6));
  float l = length(p / r);
  float lg = length(p / (r * r));
  return lg > 0.0 ? (l - 1.0) * l / lg : -min(r.x, r.y);
}
float ave_sdBox(vec2 p, vec2 b, float rad) {
  rad = clamp(rad, 0.0, min(b.x, b.y));
  vec2 q = abs(p) - b + rad;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rad;
}
float ave_sdPoly(sampler2D t, int n, vec2 p) {
  float d = 1e30;
  bool inside = false;
  vec2 a = texelFetch(t, ivec2(n - 1, 0), 0).xy;
  for (int i = 0; i < n; i++) {
    vec2 b = texelFetch(t, ivec2(i, 0), 0).xy;
    vec2 e = b - a;
    vec2 w = p - a;
    float hh = clamp(dot(w, e) / max(dot(e, e), 1e-12), 0.0, 1.0);
    vec2 q = w - e * hh;
    d = min(d, dot(q, q));
    if ((a.y > p.y) != (b.y > p.y) && p.x < a.x + (p.y - a.y) * e.x / e.y) inside = !inside;
    a = b;
  }
  return (inside ? -1.0 : 1.0) * sqrt(d);
}`;

/** what of the key changes the GLSL (structure): qualifier inline / from a texture, the window types */
export function keyStructure(p: Record<string, any>): string {
  const q = qualifierOf(p);
  const w = windowsOf(p);
  if (!q && !w.length) return '';
  return `K${q ? (qualifierSpatial(q) ? 't' : 'q') : '-'}${w.map((x) => `${x.subtract ? '-' : '+'}${x.type[0]}`).join('')}`;
}

/**
 * GLSL of a layer's key: declarations and an expression of `vec3 kx` (the layer's input, working
 * space) and `vec2 POS` (box px), `ivec2 P`; `aveAA` = one raster px in box px.
 */
export function keyGlsl(p: Record<string, any>, pre: string): { decls: string; expr: string } | null {
  const q = qualifierOf(p);
  const w = windowsOf(p);
  if (!q && !w.length) return null;
  const decls: string[] = [];
  const fns: string[] = [];
  let qe = '1.0';
  if (q) {
    decls.push(`uniform vec2 ${pre}qc;`);
    if (qualifierSpatial(q)) {
      decls.push(`uniform sampler2D ${pre}key;`);
      qe = `ave_clean(texelFetch(${pre}key, P, 0).r, ${pre}qc)`;
    } else {
      decls.push(`uniform vec4 ${pre}qh; uniform vec4 ${pre}qs; uniform vec4 ${pre}ql; uniform vec3 ${pre}qo;`);
      qe = `ave_clean(ave_qual(ave_toDisplay(kx), ${pre}qh, ${pre}qs, ${pre}ql, ${pre}qo.x, ${pre}qo.y, ${pre}qo.z), ${pre}qc)`;
    }
  }
  let we = '1.0';
  if (w.length) {
    const adds = w.map((x, j) => ({ x, j })).filter((o) => !o.x.subtract);
    const subs = w.map((x, j) => ({ x, j })).filter((o) => o.x.subtract);
    const lines: string[] = [];
    for (const [j, x] of w.entries()) {
      const u = `${pre}w${j}`;
      decls.push(`uniform vec4 ${u}a; uniform vec4 ${u}b; uniform vec2 ${u}f;`);
      // a: shape numbers, b: more of them, f: (feather, invert)
      let v: string;
      if (x.type === 'ellipse') v = `ave_wsoft(ave_sdEllipse(ave_wrot(POS - ${u}a.xy, ${u}b.xy), ${u}a.zw), max(${u}f.x, aveAA))`;
      else if (x.type === 'rect') v = `ave_wsoft(ave_sdBox(ave_wrot(POS - ${u}a.xy, ${u}b.xy), ${u}a.zw, ${u}b.z), max(${u}f.x, aveAA))`;
      else if (x.type === 'path') {
        decls.push(`uniform sampler2D ${u}poly; uniform int ${u}n;`);
        v = `ave_wsoft(ave_sdPoly(${u}poly, ${u}n, POS), max(${u}f.x, aveAA))`;
      } else v = `1.0 - ave_ss(0.0, 1.0, dot(POS - ${u}a.xy, ${u}a.zw - ${u}a.xy) / max(dot(${u}a.zw - ${u}a.xy, ${u}a.zw - ${u}a.xy), 1e-9))`;
      lines.push(`float ${u}v = ${v}; ${u}v = ${u}f.y > 0.5 ? 1.0 - ${u}v : ${u}v;`);
    }
    fns.push(`float ${pre}win(vec2 POS) {
  ${lines.join('\n  ')}
  float k = ${adds.length ? '0.0' : '1.0'};
  ${adds.map((o) => `k = max(k, ${pre}w${o.j}v);`).join(' ')}
  ${subs.map((o) => `k *= 1.0 - ${pre}w${o.j}v;`).join(' ')}
  return k;
}`);
    we = `${pre}win(POS)`;
  }
  return { decls: [...decls, ...fns].join('\n'), expr: `(${qe}) * (${we})` };
}

/** uniforms of a layer's key */
export function keyUniforms(p: Record<string, any>, pre: string, box: readonly [number, number] = [0, 0]): Record<string, UniformValue> {
  const u: Record<string, UniformValue> = {};
  const q = qualifierOf(p);
  if (q) {
    u[`${pre}qc`] = [num(q.cleanBlack, 0), num(q.cleanWhite, 0)];
    if (!qualifierSpatial(q)) Object.assign(u, qualifierUniforms(q, pre));
  }
  windowsOf(p).forEach((w0, j) => {
    const w = windowShape(w0, box);
    const n = `${pre}w${j}`;
    const deg = (d: number) => [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)];
    u[`${n}f`] = [num(w.feather, 0), w.invert ? 1 : 0];
    if (w.type === 'ellipse') {
      const r = Array.isArray(w.radius) ? w.radius : [num(w.radius, 0), num(w.radius, 0)];
      u[`${n}a`] = [w.center[0], w.center[1], r[0], r[1]];
      u[`${n}b`] = [...deg(num(w.rotation, 0)), 0, 0];
    } else if (w.type === 'rect') {
      const [x, y, rw, rh] = w.rect;
      u[`${n}a`] = [x + rw / 2, y + rh / 2, Math.abs(rw) / 2, Math.abs(rh) / 2];
      u[`${n}b`] = [...deg(num(w.rotation, 0)), num(w.radius, 0), 0];
    } else if (w.type === 'path') {
      u[`${n}a`] = [0, 0, 0, 0];
      u[`${n}b`] = [0, 0, 0, 0];
      u[`${n}n`] = polygonOf(w.points, !!w.smooth).length;
    } else {
      u[`${n}a`] = [w.from[0], w.from[1], w.to[0], w.to[1]];
      u[`${n}b`] = [0, 0, 0, 0];
    }
  });
  return u;
}

/** the qualifier's numbers as uniforms (inline in a segment, or in the key pass) */
export function qualifierUniforms(q: Record<string, any>, pre: string): Record<string, UniformValue> {
  const soft = (v: number) => Math.max(MIN_SOFT, v);
  return {
    [`${pre}qh`]: q.hue ? [num(q.hue.center, 0), num(q.hue.width, 30) / 2, soft(num(q.hue.soft, 15)), 1] : [0, 0, 1, 0],
    [`${pre}qs`]: q.sat ? [num(q.sat.low, 0), num(q.sat.high, 0), soft(num(q.sat.soft, 0.05)), q.sat.high === undefined ? 0 : 1] : [0, 0, 1, 0],
    [`${pre}ql`]: q.lum ? [num(q.lum.low, 0), num(q.lum.high, 1), soft(num(q.lum.soft, 0.05)), q.lum.high === undefined ? 0 : 1] : [0, 0, 1, 0],
    [`${pre}qo`]: [q.sat ? 1 : 0, q.lum ? 1 : 0, q.invert ? 1 : 0],
  };
}

/** float tables of a layer's key: the polygons of path windows */
export function keyData(p: Record<string, any>, pre: string): Record<string, GradeData> {
  const out: Record<string, GradeData> = {};
  windowsOf(p).forEach((w, j) => {
    if (w.type !== 'path') return;
    const poly = polygonOf(w.points, !!w.smooth);
    const data = new Float32Array(poly.length * 4);
    poly.forEach((pt, i) => data.set([pt[0], pt[1], 0, 0], i * 4));
    out[`${pre}w${j}poly`] = { key: `poly:${JSON.stringify(poly)}`, width: poly.length, height: 1, data };
  });
  return out;
}

// ------------------------------------------------------------------ the eyedropper
/**
 * A qualifier that selects the given display colors (an area picked on the picture): the hue band
 * around their circular mean, saturation and luma ranges around their spread. Grey picks (no hue)
 * get a luma range only.
 */
export function suggestQualifier(colors: V3[]): Qualifier {
  const cs = colors.map((c) => chroma(Math.max(0, Math.min(1, c[0])), Math.max(0, Math.min(1, c[1])), Math.max(0, Math.min(1, c[2]))));
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const q = (arr: number[], f: number) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.max(0, Math.floor(f * (s.length - 1) + 0.5)))];
  };
  const ys = cs.map((c) => c.y);
  const sats = cs.map((c) => c.sat);
  const out: Qualifier = {};
  const satMed = q(sats, 0.5);
  if (satMed >= NEUTRAL_PICK) {
    // circular mean of the hues, weighted by saturation
    let x = 0;
    let y = 0;
    for (const c of cs) {
      x += Math.cos((c.hue * Math.PI) / 180) * c.sat;
      y += Math.sin((c.hue * Math.PI) / 180) * c.sat;
    }
    let center = (Math.atan2(y, x) * 180) / Math.PI;
    if (center < 0) center += 360;
    const dev = cs.map((c) => Math.abs((((c.hue - center + 540) % 360) + 360) % 360 - 180));
    const spread = q(dev, 0.95);
    out.hue = { center: Math.round(center * 10) / 10, width: Math.round(Math.max(12, Math.min(120, 2 * spread + 6))), soft: Math.round(Math.max(8, Math.min(40, spread))) };
    const lo = q(sats, 0.05);
    out.sat = { low: r3(Math.max(0, lo * 0.7)), soft: r3(Math.max(0.03, lo * 0.3)) };
  }
  const ylo = q(ys, 0.05);
  const yhi = q(ys, 0.95);
  const pad = Math.max(0.03, (yhi - ylo) * 0.25);
  out.lum = { low: r3(Math.max(0, ylo - pad)), high: r3(Math.min(1, yhi + pad)), soft: r3(Math.max(0.04, pad)) };
  if (out.lum.low === 0 && out.lum.high === 1) delete out.lum;
  // dark picks: the noise of the shadows would speckle the key; the matte finesse that keeps it clean
  // (measured on dark footage, docs/color.md)
  if (q(ys, 0.5) < DARK_PICK) Object.assign(out, DARK_FINESSE);
  return out;
}

/** below this median saturation a pick is "nearly neutral": its hue is noise, it is selected by luma only */
export const NEUTRAL_PICK = 0.05;

/** what a suggestion was based on (said with it, so a luma-only qualifier is not taken for a mistake) */
export function pickInfo(colors: V3[]): { colors: number; medianSat: number; medianLuma: number; neutral: boolean; dark: boolean } {
  const cs = colors.map((c) => chroma(Math.max(0, Math.min(1, c[0])), Math.max(0, Math.min(1, c[1])), Math.max(0, Math.min(1, c[2]))));
  const med = (a: number[]) => {
    const s2 = [...a].sort((x, y) => x - y);
    return s2.length ? s2[Math.floor((s2.length - 1) / 2 + 0.5)] : 0;
  };
  const medianSat = med(cs.map((c) => c.sat));
  const medianLuma = med(cs.map((c) => c.y));
  return { colors: cs.length, medianSat: Math.round(medianSat * 1000) / 1000, medianLuma: Math.round(medianLuma * 1000) / 1000, neutral: medianSat < NEUTRAL_PICK, dark: medianLuma < DARK_PICK };
}

/** below this median luma a pick is "dark" and gets DARK_FINESSE */
export const DARK_PICK = 0.25;
/** matte finesse for keys on dark, noisy footage (scripts/key-stability.ts) */
export const DARK_FINESSE = { denoise: 3, blur: 1.5, cleanBlack: 0.1, cleanWhite: 0.05 } as const;
