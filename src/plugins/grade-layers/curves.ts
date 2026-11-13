// Curves: custom tone curves (luma, red, green, blue) and the hue curves (hue vs hue / saturation /
// luma, luma vs saturation, saturation vs saturation) — one layer of the grade stack, on the display
// picture of the layer's input (Rec.709 gamma 2.4: the waveform's scale; docs/color.md).
//
//   luma        the curve maps Y′ (Rec.709 luma); the color differences (Cb, Cr) are kept
//   red/green/blue  each channel through its own curve (after luma)
//   hueHue      hue (vectorscope angle) → degrees added to the hue
//   hueSat      hue → saturation × y          hueLum  hue → luma × y (weighted by saturation)
//   lumSat      luma 0..1 → saturation × y    satSat  saturation 0..1 → saturation × y
// Points: see src/core/grade/curve.ts. The baked tables (4096 samples) go to the GPU as one float
// texture; the CPU reference reads the same tables the same way.
import { z } from 'zod';
import type { GradeData, GradeLayerDef, GradeParamMeta } from '../../core/grade/types.ts';
import type { V3 } from '../../core/grade/matrix.ts';
import { glslFloat as f } from '../../core/grade/matrix.ts';
import { CHROMA_100, KB, KG, KR } from '../../core/grade/hue.ts';
import { CURVE_SIZE, bakeHue, bakeRange, bakeTone, evalHue, evalRange, evalTone, toneIsIdentity, type CurvePoint, type ToneCurve } from '../../core/grade/curve.ts';
import { anim } from '../../core/schema-parts.ts';
import { preview } from '../../core/strings.ts';
import { layerSchema } from './common.ts';

export const TONE_KEYS = ['luma', 'red', 'green', 'blue'] as const;
export const HUE_KEYS = ['hueHue', 'hueSat', 'hueLum', 'lumSat', 'satSat'] as const;
export type CurveKey = (typeof TONE_KEYS)[number] | (typeof HUE_KEYS)[number];

/** x / y ranges and the neutral y of every curve */
export const CURVE_INFO: Record<CurveKey, { x: [number, number]; y: [number, number]; neutral: number | null; handles: boolean; periodic: boolean; description: string }> = {
  luma: { x: [0, 1], y: [0, 1], neutral: null, handles: true, periodic: false, description: 'luma Y′ in → out (color differences kept)' },
  red: { x: [0, 1], y: [0, 1], neutral: null, handles: true, periodic: false, description: 'red in → out' },
  green: { x: [0, 1], y: [0, 1], neutral: null, handles: true, periodic: false, description: 'green in → out' },
  blue: { x: [0, 1], y: [0, 1], neutral: null, handles: true, periodic: false, description: 'blue in → out' },
  hueHue: { x: [0, 360], y: [-180, 180], neutral: 0, handles: false, periodic: true, description: 'hue (degrees) → degrees added to the hue' },
  hueSat: { x: [0, 360], y: [0, 4], neutral: 1, handles: false, periodic: true, description: 'hue (degrees) → saturation × y' },
  hueLum: { x: [0, 360], y: [0, 4], neutral: 1, handles: false, periodic: true, description: 'hue (degrees) → luma × y (more on saturated colors)' },
  lumSat: { x: [0, 1], y: [0, 4], neutral: 1, handles: false, periodic: false, description: 'luma 0..1 → saturation × y' },
  satSat: { x: [0, 1], y: [0, 4], neutral: 1, handles: false, periodic: false, description: 'saturation 0..1 → saturation × y' },
};
const BITS: Record<CurveKey, number> = { luma: 1, red: 2, green: 4, blue: 8, hueHue: 16, hueSat: 32, hueLum: 64, lumSat: 128, satSat: 256 };

function pointsSchema(key: CurveKey) {
  const info = CURVE_INFO[key];
  const [x0, x1] = info.x;
  const [y0, y1] = info.y;
  const shape = info.handles ? '[x, y] or [x, y, inDx, inDy, outDx, outDy]' : '[x, y]';
  const point = z.array(z.number()).superRefine((p, ctx) => {
    if (!(p.length === 2 || (info.handles && p.length === 6))) {
      ctx.addIssue({ code: 'custom', message: `a point is ${shape}, got ${preview(p)}` });
      return;
    }
    if (p[0] < x0 || p[0] > x1) ctx.addIssue({ code: 'custom', path: [0], message: `x must be ${x0}..${x1}, got ${p[0]}` });
    if (p[1] < y0 || p[1] > y1) ctx.addIssue({ code: 'custom', path: [1], message: `y must be ${y0}..${y1}, got ${p[1]}` });
  });
  return anim(z.array(point), `a list of points ${shape} (x ${x0}..${x1}, y ${y0}..${y1})`).optional();
}

const params = Object.fromEntries([...TONE_KEYS, ...HUE_KEYS].map((k) => [k, pointsSchema(k)])) as Record<CurveKey, ReturnType<typeof pointsSchema>>;

type CurvesParams = Partial<Record<CurveKey, CurvePoint[]>>;

const meta: Record<string, GradeParamMeta> = Object.fromEntries(
  [...TONE_KEYS, ...HUE_KEYS].map((k) => {
    const i = CURVE_INFO[k];
    return [k, { kind: 'curve', description: `${i.description}; points ${i.handles ? '[x, y] (smooth) or [x, y, inDx, inDy, outDx, outDy] (Bezier handles)' : '[x, y]'}, x ${i.x[0]}..${i.x[1]}, y ${i.y[0]}..${i.y[1]}${i.neutral !== null ? `, ${i.neutral} = unchanged` : ''}`, default: undefined, min: i.y[0], max: i.y[1], animatable: true } satisfies GradeParamMeta];
  }),
);

/** Is this curve doing nothing? */
export function curveIsNeutral(key: CurveKey, pts: readonly CurvePoint[] | undefined): boolean {
  const info = CURVE_INFO[key];
  if (!pts || !pts.length) return true;
  if (info.neutral === null) return toneIsIdentity(pts);
  return pts.every((p) => Math.abs(p[1] - info.neutral!) < 1e-9);
}

interface Baked {
  key: string;
  on: number;
  tone: Record<(typeof TONE_KEYS)[number], ToneCurve>;
  hue: Record<(typeof HUE_KEYS)[number], Float32Array>;
  data: Float32Array;
}
const bakedCache = new Map<string, Baked>();

/** Bake every curve of a layer (cached by the points). */
export function bakeCurves(p: CurvesParams): Baked {
  const sig = JSON.stringify([...TONE_KEYS, ...HUE_KEYS].map((k) => p[k] ?? null));
  let b = bakedCache.get(sig);
  if (b) return b;
  let on = 0;
  for (const k of [...TONE_KEYS, ...HUE_KEYS]) if (!curveIsNeutral(k, p[k])) on |= BITS[k];
  const tone = Object.fromEntries(TONE_KEYS.map((k) => [k, bakeTone(p[k])])) as Baked['tone'];
  const hue = {
    hueHue: bakeHue(p.hueHue, 0),
    hueSat: bakeHue(p.hueSat, 1),
    hueLum: bakeHue(p.hueLum, 1),
    lumSat: bakeRange(p.lumSat, 1),
    satSat: bakeRange(p.satSat, 1),
  };
  // the texture: row 0 = luma, red, green, blue; row 1 = hueHue, hueSat, hueLum, lumSat; row 2 = satSat
  const data = new Float32Array(CURVE_SIZE * 3 * 4);
  for (let i = 0; i < CURVE_SIZE; i++) {
    data.set([tone.luma.table[i], tone.red.table[i], tone.green.table[i], tone.blue.table[i]], i * 4);
    data.set([hue.hueHue[i], hue.hueSat[i], hue.hueLum[i], hue.lumSat[i]], (CURVE_SIZE + i) * 4);
    data.set([hue.satSat[i], 0, 0, 0], (2 * CURVE_SIZE + i) * 4);
  }
  let h = 2166136261;
  for (let i = 0; i < sig.length; i++) h = Math.imul(h ^ sig.charCodeAt(i), 16777619) >>> 0;
  b = { key: `curves:${h.toString(16)}:${sig.length}`, on, tone, hue, data };
  if (bakedCache.size > 64) bakedCache.delete(bakedCache.keys().next().value as string);
  bakedCache.set(sig, b);
  return b;
}

/** CPU reference: display value in → display value out (the shader's formulas, float64). */
export function curvesCpu(p: CurvesParams, v: V3): V3 {
  const b = bakeCurves(p);
  let [r, g, bl] = v;
  if (b.on & BITS.luma) {
    const y = KR * r + KG * g + KB * bl;
    const d = evalTone(b.tone.luma, y) - y;
    r += d;
    g += d;
    bl += d;
  }
  if (b.on & BITS.red) r = evalTone(b.tone.red, r);
  if (b.on & BITS.green) g = evalTone(b.tone.green, g);
  if (b.on & BITS.blue) bl = evalTone(b.tone.blue, bl);
  if (b.on & 496) {
    let y = KR * r + KG * g + KB * bl;
    let cb = (bl - y) / (2 * (1 - KB));
    let cr = (r - y) / (2 * (1 - KR));
    const c = Math.hypot(cb, cr);
    if (c > 1e-7) {
      const sat = c / CHROMA_100;
      let hue = (Math.atan2(cr, cb) * 180) / Math.PI;
      if (hue < 0) hue += 360;
      if (b.on & BITS.hueHue) {
        const a = (evalHue(b.hue.hueHue, hue) * Math.PI) / 180;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        [cb, cr] = [cb * ca - cr * sa, cb * sa + cr * ca];
      }
      let k = 1;
      if (b.on & BITS.hueSat) k *= evalHue(b.hue.hueSat, hue);
      if (b.on & BITS.lumSat) k *= evalRange(b.hue.lumSat, y);
      if (b.on & BITS.satSat) k *= evalRange(b.hue.satSat, sat);
      cb *= k;
      cr *= k;
      if (b.on & BITS.hueLum) y *= 1 + (evalHue(b.hue.hueLum, hue) - 1) * Math.min(1, Math.max(0, sat / 0.2));
      r = y + 2 * (1 - KR) * cr;
      bl = y + 2 * (1 - KB) * cb;
      g = (y - KR * r - KB * bl) / KG;
    }
  }
  return [r, g, bl];
}

const N = CURVE_SIZE;
const curves: GradeLayerDef = {
  name: 'curves',
  description:
    'curves: custom tone curves (luma, red, green, blue; x/y 0..1 on the display picture, smooth points or Bezier handles) and hue curves (hueHue, hueSat, hueLum by vectorscope angle; lumSat, satSat)',
  kind: 'point',
  domain: 'display',
  params,
  schema: () => layerSchema('curves', params),
  meta,
  glsl(_p: CurvesParams, pre: string) {
    return {
      decls: `
uniform int ${pre}on; uniform vec4 ${pre}s0; uniform vec4 ${pre}s1; uniform sampler2D ${pre}tab;
float ${pre}tone(float x, int ch) {
  if (x < 0.0) return texelFetch(${pre}tab, ivec2(0, 0), 0)[ch] + ${pre}s0[ch] * x;
  if (x > 1.0) return texelFetch(${pre}tab, ivec2(${N - 1}, 0), 0)[ch] + ${pre}s1[ch] * (x - 1.0);
  float q = x * ${f(N - 1)}; int i = min(int(q), ${N - 2}); float t = q - float(i);
  return mix(texelFetch(${pre}tab, ivec2(i, 0), 0)[ch], texelFetch(${pre}tab, ivec2(i + 1, 0), 0)[ch], t);
}
float ${pre}hue(float deg, int ch) {
  float q = deg / 360.0 * ${f(N)}; int i = int(floor(q)) % ${N}; int j = (i + 1) % ${N}; float t = q - floor(q);
  return mix(texelFetch(${pre}tab, ivec2(i, 1), 0)[ch], texelFetch(${pre}tab, ivec2(j, 1), 0)[ch], t);
}
float ${pre}range(float x, int row, int ch) {
  float q = clamp(x, 0.0, 1.0) * ${f(N - 1)}; int i = min(int(q), ${N - 2}); float t = q - float(i);
  return mix(texelFetch(${pre}tab, ivec2(i, row), 0)[ch], texelFetch(${pre}tab, ivec2(i + 1, row), 0)[ch], t);
}`,
      body: `
  {
    int on = ${pre}on;
    const vec3 K = vec3(${f(KR)}, ${f(KG)}, ${f(KB)});
    if ((on & 1) != 0) { float y = dot(x, K); x += ${pre}tone(y, 0) - y; }
    if ((on & 2) != 0) x.r = ${pre}tone(x.r, 1);
    if ((on & 4) != 0) x.g = ${pre}tone(x.g, 2);
    if ((on & 8) != 0) x.b = ${pre}tone(x.b, 3);
    if ((on & 496) != 0) {
      float y = dot(x, K);
      float cb = (x.b - y) / ${f(2 * (1 - KB))};
      float cr = (x.r - y) / ${f(2 * (1 - KR))};
      float c = length(vec2(cb, cr));
      if (c > 1e-7) {
        float sat = c / ${f(CHROMA_100)};
        float hue = degrees(atan(cr, cb)); if (hue < 0.0) hue += 360.0;
        if ((on & 16) != 0) { float a = radians(${pre}hue(hue, 0)); float ca = cos(a), sa = sin(a); vec2 q = vec2(cb * ca - cr * sa, cb * sa + cr * ca); cb = q.x; cr = q.y; }
        float k = 1.0;
        if ((on & 32) != 0) k *= ${pre}hue(hue, 1);
        if ((on & 128) != 0) k *= ${pre}range(y, 1, 3);
        if ((on & 256) != 0) k *= ${pre}range(sat, 2, 0);
        cb *= k; cr *= k;
        if ((on & 64) != 0) y *= 1.0 + (${pre}hue(hue, 2) - 1.0) * clamp(sat / 0.2, 0.0, 1.0);
        float r = y + ${f(2 * (1 - KR))} * cr;
        float b = y + ${f(2 * (1 - KB))} * cb;
        x = vec3(r, (y - ${f(KR)} * r - ${f(KB)} * b) / ${f(KG)}, b);
      }
    }
  }`,
    };
  },
  uniforms(p: CurvesParams, pre: string) {
    const b = bakeCurves(p);
    return {
      [`${pre}on`]: b.on,
      [`${pre}s0`]: TONE_KEYS.map((k) => b.tone[k].slope0),
      [`${pre}s1`]: TONE_KEYS.map((k) => b.tone[k].slope1),
    };
  },
  data(p: CurvesParams): Record<string, GradeData> {
    const b = bakeCurves(p);
    return { tab: { key: b.key, width: N, height: 3, data: b.data } };
  },
  cpu: (p: CurvesParams, x: V3) => curvesCpu(p, x),
  neutral: (p: CurvesParams) => [...TONE_KEYS, ...HUE_KEYS].every((k) => curveIsNeutral(k, p[k])),
  spatial: () => null,
};

export default curves;
