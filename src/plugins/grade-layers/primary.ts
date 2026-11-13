// Primary grade: white balance, offset (exposure), contrast/pivot, lift/gamma/gain, saturation,
// shadows/highlights/whites/blacks and midtone detail — one layer of the grade stack.
//
// Order and domains (docs/color.md):
//   temperature/tint  linear AP1, Bradford adaptation
//   offset            ACEScct: + stops / 17.52 (= exposure in stops, per channel)
//   lift/gain/gamma   ACEScct, normalized so 0 = black and 1 = display white:
//   (R, G, B)         u' = u·G + L·(1 − u), then u'^(2^(−2·gamma)), per channel; lift's master too
//                     (it adds a neutral floor). The values are calibrated on the Rec.709 output so
//                     that small pushes feel like a display-referred grade: gain g puts display white at
//                     g (G = 1 + 0.2843·log2 g, the log-space slope of that), lift l puts display black
//                     at l (L = the ACEScct position of l, negative = the mirror image: crushes).
//   contrast, pivot,  on the LUMINANCE (AP1, linear light): its ACEScct position goes through the
//   gain/gamma master S-curve contrast (slope `contrast` at `pivot`, default 0.4136 = 18 % grey; black and
//                     display white pinned: never crushes or clips by itself), then gain and gamma
//                     masters; every channel is multiplied by the same factor, so hue and saturation of
//                     colors are kept (like a luminance-only "Y" master)
//   saturation        ACEScct around the AP1 luminance
//   shadows … blacks  luminance-driven, hue-preserving: light × 2^stops (weighted by tonal band);
//                     a multiplication, so they deepen or lift without ever crushing to black
//   (offset is a log offset like Resolve's in ACEScct: exact stops above the ACEScct toe, i.e. display
//    above ~13 %; nearer to black it shifts the floor)
//   midtoneDetail     local contrast of the luminance (needs a blurred copy: a separate pass)
import type { GradeLayerDef } from '../../core/grade/types.ts';
import { AP1_Y, CCT_BLACK, CCT_GREY, CCT_WHITE, acescct } from '../../core/grade/spaces.ts';
import { whiteBalanceMatrix } from '../../core/grade/whitebalance.ts';
import { apply, type M3, type V3 } from '../../core/grade/matrix.ts';
import { animNum } from '../../core/schema-parts.ts';
import { layerSchema, numMeta, wheel, wheelMeta } from './common.ts';

const R = CCT_WHITE - CCT_BLACK;
/** tonal band centers/widths on u (0 = black, 1 = display white, ACEScct) */
export const TONE_BANDS = { shadows: [0.45, 0.15], highlights: [0.9, 0.1], whites: [0.88, 1.02], blacks: [0, 0.25] } as const;
/** midtone detail: blur sigma as a fraction of the picture height, gain, band */
export const DETAIL = { sigma: 0.006, gain: 1.5, center: 0.55, width: 0.25 } as const;

const W0: [number, number, number, number] = [0, 0, 0, 0];
const W1: [number, number, number, number] = [1, 1, 1, 1];

const params = {
  lift: wheel('shadows: raise (+) / lower (−) black, white stays; 0 = neutral', W0, -1, 1),
  gamma: wheel('midtones: brighter (+) / darker (−); 0 = neutral', W0, -1, 1),
  gain: wheel('highlights: multiply, black stays; 1 = neutral', W1, 0, 4),
  offset: wheel('everything: + / − stops of exposure; 0 = neutral', W0, -8, 8),
  temperature: animNum('mired shift: + warmer, − cooler', -100, 100).default(0),
  tint: animNum('+ magenta, − green', -100, 100).default(0),
  contrast: animNum('contrast around the pivot (1 = unchanged)', 0, 4).default(1),
  pivot: animNum('pivot of the contrast (ACEScct; 0.4136 = 18 % grey)', 0, 1).default(Math.round(CCT_GREY * 10000) / 10000),
  saturation: animNum('saturation (1 = unchanged, 0 = gray)', 0, 4).default(1),
  shadows: animNum('stops added in the shadows', -4, 4).default(0),
  highlights: animNum('stops added in the highlights', -4, 4).default(0),
  whites: animNum('stops added to the brightest tones', -4, 4).default(0),
  blacks: animNum('stops added to the darkest tones', -4, 4).default(0),
  midtoneDetail: animNum('local contrast of the midtones (+ crisper, − softer)', -1, 1).default(0),
};

export interface PrimaryParams {
  lift: number[];
  gamma: number[];
  gain: number[];
  offset: number[];
  temperature: number;
  tint: number;
  contrast: number;
  pivot: number;
  saturation: number;
  shadows: number;
  highlights: number;
  whites: number;
  blacks: number;
  midtoneDetail: number;
}

/** log-space slope that puts display white (Rec.709, gamma 2.4) at `g` */
export const gainSlope = (g: number) => Math.max(0.01, 1 + ((2.4 / 17.52) * Math.log2(Math.max(1e-4, g))) / R);
/** normalized ACEScct position of a display black level `l` (negative: mirrored) */
export const liftPos = (l: number) => (l === 0 ? 0 : Math.sign(l) * ((acescct.enc(Math.pow(Math.abs(l), 2.4)) - CCT_BLACK) / R));

/**
 * Contrast as an S-curve on u (0 = black, 1 = display white): slope `c` at the pivot `p`, black and
 * white stay; below black and above white the values continue with slope 1.
 */
export function sCurve(u: number, p: number, c: number): number {
  if (u <= 0 || u >= 1) return u;
  return u <= p ? p * Math.pow(u / p, c) : 1 - (1 - p) * Math.pow((1 - u) / (1 - p), c);
}

/** Values the stage works with (shared by the GLSL uniforms and the CPU reference). */
export function primaryState(p: PrimaryParams) {
  const wbOn = p.temperature !== 0 || p.tint !== 0;
  const off: V3 = [0, 1, 2].map((i) => (p.offset[i] + p.offset[3]) / 17.52) as V3;
  // per channel: lift (with its master: a neutral floor) and the color of gain and gamma
  const lift: V3 = [0, 1, 2].map((i) => liftPos(p.lift[i] + p.lift[3])) as V3;
  const gain: V3 = [0, 1, 2].map((i) => gainSlope(p.gain[i])) as V3;
  const gexp: V3 = [0, 1, 2].map((i) => Math.pow(2, -2 * p.gamma[i])) as V3;
  const lggOn = lift.some((v) => v !== 0) || gain.some((v) => v !== 1) || gexp.some((v) => v !== 1);
  // on the luminance (every channel × the same factor: hue and saturation kept): contrast and the
  // masters of gain and gamma
  const gainM = gainSlope(p.gain[3]);
  const gexpM = Math.pow(2, -2 * p.gamma[3]);
  // stops: light is multiplied by 2^(weighted sum) — the same factor on R, G, B (hue kept), never below black
  const tone = [p.shadows, p.highlights, p.whites, p.blacks] as [number, number, number, number];
  return {
    wbOn,
    wb: wbOn ? whiteBalanceMatrix(p.temperature, p.tint) : ([1, 0, 0, 0, 1, 0, 0, 0, 1] as M3),
    off,
    conOn: p.contrast !== 1,
    con: p.contrast,
    piv: p.pivot,
    /** the pivot on u (0 = black, 1 = display white), kept inside */
    pivU: Math.max(0.02, Math.min(0.98, (p.pivot - CCT_BLACK) / R)),
    lggOn,
    lift,
    gain,
    gexp,
    lumOn: p.contrast !== 1 || gainM !== 1 || gexpM !== 1,
    gainM,
    gexpM,
    sat: p.saturation,
    toneOn: tone.some((v) => v !== 0),
    tone,
    det: p.midtoneDetail,
  };
}

const g = (q: number) => Math.exp(-q * q);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lumCct = (x: V3) => acescct.enc(Math.max(-0.01, AP1_Y[0] * acescct.dec(x[0]) + AP1_Y[1] * acescct.dec(x[1]) + AP1_Y[2] * acescct.dec(x[2])));

/** Tonal band weights of the shadows/highlights/whites/blacks controls at luminance position u. */
export function toneWeights(u: number): [number, number, number, number] {
  const B = TONE_BANDS;
  return [g((u - B.shadows[0]) / B.shadows[1]), g((u - B.highlights[0]) / B.highlights[1]), smooth(B.whites[0], B.whites[1], u), 1 - smooth(B.blacks[0], B.blacks[1], u)];
}

/** CPU reference of the primary stage (without midtone detail, which needs neighbours). */
export function primaryCpu(p: PrimaryParams, x0: V3): V3 {
  const s = primaryState(p);
  let x = [...x0] as V3;
  if (s.wbOn) {
    const l = apply(s.wb, x.map((v) => acescct.dec(v)));
    x = l.map((v) => acescct.enc(v)) as V3;
  }
  x = x.map((v, i) => v + s.off[i]) as V3;
  if (s.lggOn) {
    x = x.map((v, i) => {
      let u = (v - CCT_BLACK) / R;
      u = u * s.gain[i] + s.lift[i] * (1 - u);
      u = Math.sign(u) * Math.pow(Math.abs(u), s.gexp[i]);
      return CCT_BLACK + u * R;
    }) as V3;
  }
  if (s.lumOn) {
    const lin = x.map((v) => acescct.dec(v));
    const Y = lin[0] * AP1_Y[0] + lin[1] * AP1_Y[1] + lin[2] * AP1_Y[2];
    if (Y > 1e-7) {
      let u = (acescct.enc(Y) - CCT_BLACK) / R;
      if (s.conOn) u = sCurve(u, s.pivU, s.con);
      u = Math.pow(u * s.gainM, s.gexpM);
      const k = acescct.dec(CCT_BLACK + u * R) / Y;
      x = lin.map((v) => acescct.enc(v * k)) as V3;
    }
  }
  if (s.sat !== 1) {
    const y = x[0] * AP1_Y[0] + x[1] * AP1_Y[1] + x[2] * AP1_Y[2];
    x = x.map((v) => y + (v - y) * s.sat) as V3;
  }
  if (s.toneOn) {
    const w = toneWeights((lumCct(x) - CCT_BLACK) / R);
    const k = Math.pow(2, s.tone[0] * w[0] + s.tone[1] * w[1] + s.tone[2] * w[2] + s.tone[3] * w[3]);
    x = x.map((v) => acescct.enc(acescct.dec(v) * k)) as V3;
  }
  return x;
}

const f = (v: number) => (Number.isInteger(v) ? `${v}.0` : String(v));

const primary: GradeLayerDef = {
  name: 'primary',
  description: 'primary grade: color wheels (lift, gamma, gain, offset as [R, G, B, master]), temperature/tint, contrast/pivot, saturation, shadows/highlights/whites/blacks, midtone detail',
  kind: 'point',
  domain: 'log',
  params,
  schema: () => layerSchema('primary', params),
  meta: {
    lift: wheelMeta('shadows: raise / lower black (white stays)', W0, -1, 1, [-0.25, 0.25]),
    gamma: wheelMeta('midtones: brighter (+) / darker (−)', W0, -1, 1, [-0.25, 0.25]),
    gain: wheelMeta('highlights: multiply (black stays)', W1, 0, 4, [0.75, 1.25], '×'),
    offset: wheelMeta('everything: exposure in stops', W0, -8, 8, [-2, 2], 'stops'),
    temperature: numMeta('+ warmer, − cooler (mired)', 0, -100, 100, [-40, 40], 'mired'),
    tint: numMeta('+ magenta, − green', 0, -100, 100, [-40, 40]),
    contrast: numMeta('contrast around the pivot (1 = unchanged)', 1, 0, 4, [0.6, 1.6], '×'),
    pivot: numMeta('pivot of the contrast (ACEScct; 0.4136 = 18 % grey)', Math.round(CCT_GREY * 10000) / 10000, 0, 1, [0.25, 0.55]),
    saturation: numMeta('saturation (1 = unchanged)', 1, 0, 4, [0, 2], '×'),
    shadows: numMeta('stops added in the shadows', 0, -4, 4, [-1, 1], 'stops'),
    highlights: numMeta('stops added in the highlights', 0, -4, 4, [-1, 1], 'stops'),
    whites: numMeta('stops added to the brightest tones', 0, -4, 4, [-1, 1], 'stops'),
    blacks: numMeta('stops added to the darkest tones', 0, -4, 4, [-1, 1], 'stops'),
    midtoneDetail: numMeta('local contrast of the midtones', 0, -1, 1, [-1, 1]),
  },
  structure: (p: PrimaryParams) => (p.midtoneDetail !== 0 ? 'detail' : ''),
  needsBlur: (p: PrimaryParams) => p.midtoneDetail !== 0,
  spatial: (p: PrimaryParams) => (p.midtoneDetail !== 0 ? 'midtoneDetail (local contrast)' : null),
  withoutSpatial: (p: PrimaryParams) => ({ ...p, midtoneDetail: 0 }),
  glsl(p: PrimaryParams, pre: string) {
    const B = TONE_BANDS;
    const D = DETAIL;
    const detail = p.midtoneDetail !== 0;
    return {
      decls: `
uniform mat3 ${pre}wb; uniform int ${pre}wbOn; uniform vec3 ${pre}off;
uniform int ${pre}conOn; uniform float ${pre}con; uniform float ${pre}piv;
float ${pre}scurve(float u) {
  if (u <= 0.0 || u >= 1.0) return u;
  return u <= ${pre}piv ? ${pre}piv * pow(u / ${pre}piv, ${pre}con) : 1.0 - (1.0 - ${pre}piv) * pow((1.0 - u) / (1.0 - ${pre}piv), ${pre}con);
}
uniform int ${pre}lggOn; uniform vec3 ${pre}lift; uniform vec3 ${pre}gain; uniform vec3 ${pre}gexp;
uniform int ${pre}lumOn; uniform float ${pre}gainM; uniform float ${pre}gexpM;
uniform float ${pre}sat; uniform int ${pre}toneOn; uniform vec4 ${pre}tone;
${detail ? `uniform float ${pre}det; uniform sampler2D ${pre}blur;` : ''}`,
      body: `
  if (${pre}wbOn == 1) x = ave_lin2cct(${pre}wb * ave_cct2lin(x));
  x += ${pre}off;
  if (${pre}lggOn == 1) {
    vec3 u = (x - AVE_CCT_BLACK) / (AVE_CCT_WHITE - AVE_CCT_BLACK);
    u = u * ${pre}gain + ${pre}lift * (1.0 - u);
    u = sign(u) * pow(abs(u), ${pre}gexp);
    x = AVE_CCT_BLACK + u * (AVE_CCT_WHITE - AVE_CCT_BLACK);
  }
  if (${pre}lumOn == 1) {
    // contrast and the masters of gain / gamma on the luminance: every channel × the same factor
    vec3 lin = ave_cct2lin(x);
    float Y = dot(lin, AVE_AP1_Y);
    if (Y > 1e-7) {
      float u = (ave_cct_enc(Y) - AVE_CCT_BLACK) / (AVE_CCT_WHITE - AVE_CCT_BLACK);
      if (${pre}conOn == 1) u = ${pre}scurve(u);
      u = pow(u * ${pre}gainM, ${pre}gexpM);
      x = ave_lin2cct(lin * (ave_cct_dec(AVE_CCT_BLACK + u * (AVE_CCT_WHITE - AVE_CCT_BLACK)) / Y));
    }
  }
  if (${pre}sat != 1.0) { float y = dot(x, AVE_AP1_Y); x = y + (x - y) * ${pre}sat; }
  if (${pre}toneOn == 1) {
    float yu = (ave_lumCct(x) - AVE_CCT_BLACK) / (AVE_CCT_WHITE - AVE_CCT_BLACK);
    float qs = (yu - ${f(B.shadows[0])}) / ${f(B.shadows[1])};
    float qh = (yu - ${f(B.highlights[0])}) / ${f(B.highlights[1])};
    float st = ${pre}tone.x * exp(-qs * qs) + ${pre}tone.y * exp(-qh * qh)
       + ${pre}tone.z * smoothstep(${f(B.whites[0])}, ${f(B.whites[1])}, yu) + ${pre}tone.w * (1.0 - smoothstep(${f(B.blacks[0])}, ${f(B.blacks[1])}, yu));
    x = ave_lin2cct(ave_cct2lin(x) * exp2(st));
  }${
    detail
      ? `
  {
    float yin = ave_lumCct(xin);
    float yb = texelFetch(${pre}blur, P, 0).r;
    float qd = ((yin - AVE_CCT_BLACK) / (AVE_CCT_WHITE - AVE_CCT_BLACK) - ${f(D.center)}) / ${f(D.width)};
    x += ${pre}det * ${f(D.gain)} * (yin - yb) * exp(-qd * qd);
  }`
      : ''
  }`,
    };
  },
  uniforms(p: PrimaryParams, pre: string) {
    const s = primaryState(p);
    const u: Record<string, number | number[]> = {
      [`${pre}wb`]: [s.wb[0], s.wb[3], s.wb[6], s.wb[1], s.wb[4], s.wb[7], s.wb[2], s.wb[5], s.wb[8]],
      [`${pre}wbOn`]: s.wbOn ? 1 : 0,
      [`${pre}off`]: s.off,
      [`${pre}conOn`]: s.conOn ? 1 : 0,
      [`${pre}con`]: s.con,
      [`${pre}piv`]: s.pivU,
      [`${pre}lggOn`]: s.lggOn ? 1 : 0,
      [`${pre}lift`]: s.lift,
      [`${pre}gain`]: s.gain,
      [`${pre}gexp`]: s.gexp,
      [`${pre}lumOn`]: s.lumOn ? 1 : 0,
      [`${pre}gainM`]: s.gainM,
      [`${pre}gexpM`]: s.gexpM,
      [`${pre}sat`]: s.sat,
      [`${pre}toneOn`]: s.toneOn ? 1 : 0,
      [`${pre}tone`]: s.tone,
    };
    if (p.midtoneDetail !== 0) u[`${pre}det`] = p.midtoneDetail;
    return u;
  },
  cpu: (p: PrimaryParams, x: V3) => primaryCpu(p, x),
  neutral(p: PrimaryParams) {
    const s = primaryState(p);
    return !s.wbOn && s.off.every((v) => v === 0) && !s.lumOn && !s.lggOn && s.sat === 1 && !s.toneOn && p.midtoneDetail === 0;
  },
};

export default primary;
