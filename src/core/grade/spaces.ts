// Color spaces of the grading pipeline (docs/color.md): input transfer functions and gamuts, the
// working space (ACEScct: AP1 primaries, ACEScct log encoding) and the output (Rec.709 primaries,
// BT.1886 / pure gamma 2.4). Every transfer function exists twice — TypeScript (the CPU reference,
// LUT export, tests) and GLSL (the renderer) — generated from the same constants below.
//
// Formulas are implemented from the manufacturers' published specifications (Sony S-Log3, ARRI
// LogC3/LogC4, Panasonic V-Log, Canon Log 3 v1.2, Fujifilm F-Log2, Apple Log) and the Academy's
// ACEScct specification (S-2016-001). No third-party code.
import { apply, bradford, glslFloat as F, glslMat3, inv, mul, rgbToXyz, type M3, type V3 } from './matrix.ts';

// ------------------------------------------------------------------ gamuts
type XY = readonly [number, number];
export const D65: XY = [0.3127, 0.329];
export const ACES_WHITE: XY = [0.32168, 0.33767];

export const GAMUTS = {
  rec709: { r: [0.64, 0.33], g: [0.3, 0.6], b: [0.15, 0.06], w: D65 },
  rec2020: { r: [0.708, 0.292], g: [0.17, 0.797], b: [0.131, 0.046], w: D65 },
  ap1: { r: [0.713, 0.293], g: [0.165, 0.83], b: [0.128, 0.044], w: ACES_WHITE },
  sgamut3: { r: [0.73, 0.28], g: [0.14, 0.855], b: [0.1, -0.05], w: D65 },
  sgamut3cine: { r: [0.766, 0.275], g: [0.225, 0.8], b: [0.089, -0.087], w: D65 },
  awg3: { r: [0.684, 0.313], g: [0.221, 0.848], b: [0.0861, -0.102], w: D65 },
  awg4: { r: [0.7347, 0.2653], g: [0.1424, 0.8576], b: [0.0991, -0.0308], w: D65 },
  vgamut: { r: [0.73, 0.28], g: [0.165, 0.84], b: [0.1, -0.03], w: D65 },
  cinemagamut: { r: [0.74, 0.27], g: [0.17, 1.14], b: [0.08, -0.1], w: D65 },
} as const satisfies Record<string, { r: XY; g: XY; b: XY; w: XY }>;
export type GamutId = keyof typeof GAMUTS;

const toXyz = (g: GamutId): M3 => {
  const p = GAMUTS[g];
  return rgbToXyz(p.r, p.g, p.b, p.w);
};

export const AP1_TO_XYZ = toXyz('ap1');
export const XYZ_TO_AP1 = inv(AP1_TO_XYZ);
/** luminance weights of AP1 (row Y of AP1 → XYZ) */
export const AP1_Y: V3 = [AP1_TO_XYZ[3], AP1_TO_XYZ[4], AP1_TO_XYZ[5]];

/** Linear RGB of a gamut → linear AP1 (white adapted to the ACES white with Bradford). */
export function gamutToAp1(g: GamutId): M3 {
  if (g === 'ap1') return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return mul(XYZ_TO_AP1, mul(bradford(GAMUTS[g].w, ACES_WHITE), toXyz(g)));
}
export const REC709_TO_AP1 = gamutToAp1('rec709');
export const AP1_TO_REC709 = inv(REC709_TO_AP1);

// ------------------------------------------------------------------ transfer functions
export interface Transfer {
  /** encoded value → linear (scene or display light) */
  dec(v: number): number;
  /** linear → encoded */
  enc(l: number): number;
  /** GLSL: defines float <name>_dec(float) and float <name>_enc(float) */
  glsl(name: string): string;
}

const sgnPow = (x: number, p: number) => Math.sign(x) * Math.pow(Math.abs(x), p);

// ACEScct (S-2016-001)
const CCT_A = 10.5402377416545;
const CCT_B = 0.0729055341958355;
const CCT_X_BRK = 0.0078125;
const CCT_Y_BRK = 0.155251141552511;
export const acescct: Transfer = {
  enc: (l) => (l <= CCT_X_BRK ? CCT_A * l + CCT_B : (Math.log2(l) + 9.72) / 17.52),
  dec: (y) => (y <= CCT_Y_BRK ? (y - CCT_B) / CCT_A : Math.pow(2, y * 17.52 - 9.72)),
  glsl: (n) => `
float ${n}_enc(float l) { return l <= ${F(CCT_X_BRK)} ? ${F(CCT_A)} * l + ${F(CCT_B)} : (log2(l) + 9.72) / 17.52; }
float ${n}_dec(float y) { return y <= ${F(CCT_Y_BRK)} ? (y - ${F(CCT_B)}) / ${F(CCT_A)} : exp2(y * 17.52 - 9.72); }`,
};
/** ACEScct value of linear 0 (black) and of linear 1 (diffuse / display white) */
export const CCT_BLACK = acescct.enc(0);
export const CCT_WHITE = acescct.enc(1);
/** ACEScct value of 18 % grey (0.4135884…) */
export const CCT_GREY = acescct.enc(0.18);

const gamma24: Transfer = {
  dec: (v) => sgnPow(v, 2.4),
  enc: (l) => sgnPow(l, 1 / 2.4),
  glsl: (n) => `
float ${n}_dec(float v) { return sign(v) * pow(abs(v), 2.4); }
float ${n}_enc(float l) { return sign(l) * pow(abs(l), ${F(1 / 2.4)}); }`,
};

const srgb: Transfer = {
  dec: (v) => Math.sign(v) * (Math.abs(v) <= 0.04045 ? Math.abs(v) / 12.92 : Math.pow((Math.abs(v) + 0.055) / 1.055, 2.4)),
  enc: (l) => Math.sign(l) * (Math.abs(l) <= 0.0031308 ? Math.abs(l) * 12.92 : 1.055 * Math.pow(Math.abs(l), 1 / 2.4) - 0.055),
  glsl: (n) => `
float ${n}_dec(float v) { float a = abs(v); return sign(v) * (a <= 0.04045 ? a / 12.92 : pow((a + 0.055) / 1.055, 2.4)); }
float ${n}_enc(float l) { float a = abs(l); return sign(l) * (a <= 0.0031308 ? a * 12.92 : 1.055 * pow(a, ${F(1 / 2.4)}) - 0.055); }`,
};

const linear: Transfer = {
  dec: (v) => v,
  enc: (l) => l,
  glsl: (n) => `
float ${n}_dec(float v) { return v; }
float ${n}_enc(float l) { return l; }`,
};

// Sony S-Log3 (technical summary for S-Gamut3.Cine/S-Log3 and S-Gamut3/S-Log3)
const S3_BRK = 171.2102946929;
const slog3: Transfer = {
  dec: (y) => (y >= S3_BRK / 1023 ? Math.pow(10, (y * 1023 - 420) / 261.5) * 0.19 - 0.01 : ((y * 1023 - 95) * 0.01125) / (S3_BRK - 95)),
  enc: (x) => (x >= 0.01125 ? (420 + Math.log10((x + 0.01) / 0.19) * 261.5) / 1023 : ((x * (S3_BRK - 95)) / 0.01125 + 95) / 1023),
  glsl: (n) => `
float ${n}_dec(float y) { return y >= ${F(S3_BRK / 1023)} ? pow(10.0, (y * 1023.0 - 420.0) / 261.5) * 0.19 - 0.01 : (y * 1023.0 - 95.0) * 0.01125 / ${F(S3_BRK - 95)}; }
float ${n}_enc(float x) { return x >= 0.01125 ? (420.0 + log2((x + 0.01) / 0.19) * ${F(1 / Math.log2(10))} * 261.5) / 1023.0 : (x * ${F((S3_BRK - 95) / 0.01125)} + 95.0) / 1023.0; }`,
};

// ARRI LogC3 (ALEXA, EI 800, scene-linear parameters)
const L3 = { cut: 0.010591, a: 5.555556, b: 0.052272, c: 0.24719, d: 0.385537, e: 5.367655, f: 0.092809 };
const logc3: Transfer = {
  dec: (t) => (t > L3.e * L3.cut + L3.f ? (Math.pow(10, (t - L3.d) / L3.c) - L3.b) / L3.a : (t - L3.f) / L3.e),
  enc: (x) => (x > L3.cut ? L3.c * Math.log10(L3.a * x + L3.b) + L3.d : L3.e * x + L3.f),
  glsl: (n) => `
float ${n}_dec(float t) { return t > ${F(L3.e * L3.cut + L3.f)} ? (pow(10.0, (t - ${F(L3.d)}) / ${F(L3.c)}) - ${F(L3.b)}) / ${F(L3.a)} : (t - ${F(L3.f)}) / ${F(L3.e)}; }
float ${n}_enc(float x) { return x > ${F(L3.cut)} ? ${F(L3.c)} * log2(${F(L3.a)} * x + ${F(L3.b)}) * ${F(1 / Math.log2(10))} + ${F(L3.d)} : ${F(L3.e)} * x + ${F(L3.f)}; }`,
};

// ARRI LogC4
const L4a = (2 ** 18 - 16) / 117.45;
const L4b = (1023 - 95) / 1023;
const L4c = 95 / 1023;
const L4s = (7 * Math.log(2) * 2 ** (7 - (14 * L4c) / L4b)) / (L4a * L4b);
const L4t = (2 ** (14 * (-L4c / L4b) + 6) - 64) / L4a;
const logc4: Transfer = {
  dec: (y) => (y >= 0 ? (2 ** (14 * ((y - L4c) / L4b) + 6) - 64) / L4a : y * L4s + L4t),
  enc: (x) => (x >= L4t ? ((Math.log2(L4a * x + 64) - 6) / 14) * L4b + L4c : (x - L4t) / L4s),
  glsl: (n) => `
float ${n}_dec(float y) { return y >= 0.0 ? (exp2(14.0 * ((y - ${F(L4c)}) / ${F(L4b)}) + 6.0) - 64.0) / ${F(L4a)} : y * ${F(L4s)} + ${F(L4t)}; }
float ${n}_enc(float x) { return x >= ${F(L4t)} ? ((log2(${F(L4a)} * x + 64.0) - 6.0) / 14.0) * ${F(L4b)} + ${F(L4c)} : (x - ${F(L4t)}) / ${F(L4s)}; }`,
};

// Panasonic V-Log
const VL = { cut1: 0.01, cut2: 0.181, b: 0.00873, c: 0.241514, d: 0.598206 };
const vlog: Transfer = {
  dec: (y) => (y < VL.cut2 ? (y - 0.125) / 5.6 : Math.pow(10, (y - VL.d) / VL.c) - VL.b),
  enc: (x) => (x < VL.cut1 ? 5.6 * x + 0.125 : VL.c * Math.log10(x + VL.b) + VL.d),
  glsl: (n) => `
float ${n}_dec(float y) { return y < ${F(VL.cut2)} ? (y - 0.125) / 5.6 : pow(10.0, (y - ${F(VL.d)}) / ${F(VL.c)}) - ${F(VL.b)}; }
float ${n}_enc(float x) { return x < ${F(VL.cut1)} ? 5.6 * x + 0.125 : ${F(VL.c)} * log2(x + ${F(VL.b)}) * ${F(1 / Math.log2(10))} + ${F(VL.d)}; }`,
};

// Canon Log 3 (v1.2); the curve is defined on reflection, scene linear = reflection × 0.9
const C3 = { t1: 0.097465473, t2: 0.15277891, a: 0.36726845, k: 14.98325, b1: 0.12783901, s: 1.9754798, b2: 0.12512219, b3: 0.12240537 };
const clog3Refl = (y: number) =>
  y < C3.t1 ? -(Math.pow(10, (C3.b1 - y) / C3.a) - 1) / C3.k : y <= C3.t2 ? (y - C3.b2) / C3.s : (Math.pow(10, (y - C3.b3) / C3.a) - 1) / C3.k;
const C3X1 = clog3Refl(C3.t1);
const C3X2 = clog3Refl(C3.t2);
const clog3: Transfer = {
  dec: (y) => clog3Refl(y) * 0.9,
  enc: (x0) => {
    const x = x0 / 0.9;
    return x < C3X1 ? -C3.a * Math.log10(-x * C3.k + 1) + C3.b1 : x <= C3X2 ? C3.s * x + C3.b2 : C3.a * Math.log10(x * C3.k + 1) + C3.b3;
  },
  glsl: (n) => `
float ${n}_dec(float y) { float x = y < ${F(C3.t1)} ? -(pow(10.0, (${F(C3.b1)} - y) / ${F(C3.a)}) - 1.0) / ${F(C3.k)} : y <= ${F(C3.t2)} ? (y - ${F(C3.b2)}) / ${F(C3.s)} : (pow(10.0, (y - ${F(C3.b3)}) / ${F(C3.a)}) - 1.0) / ${F(C3.k)}; return x * 0.9; }
float ${n}_enc(float x0) { float x = x0 / 0.9; float L = ${F(1 / Math.log2(10))}; return x < ${F(C3X1)} ? -${F(C3.a)} * log2(-x * ${F(C3.k)} + 1.0) * L + ${F(C3.b1)} : x <= ${F(C3X2)} ? ${F(C3.s)} * x + ${F(C3.b2)} : ${F(C3.a)} * log2(x * ${F(C3.k)} + 1.0) * L + ${F(C3.b3)}; }`,
};

// Fujifilm F-Log2
const FL = { cut1: 0.000889, cut2: 0.100686685370811, a: 5.555556, b: 0.064829, c: 0.245281, d: 0.384316, e: 8.799461, f: 0.092864 };
const flog2: Transfer = {
  dec: (y) => (y < FL.cut2 ? (y - FL.f) / FL.e : Math.pow(10, (y - FL.d) / FL.c) / FL.a - FL.b / FL.a),
  enc: (x) => (x < FL.cut1 ? FL.e * x + FL.f : FL.c * Math.log10(FL.a * x + FL.b) + FL.d),
  glsl: (n) => `
float ${n}_dec(float y) { return y < ${F(FL.cut2)} ? (y - ${F(FL.f)}) / ${F(FL.e)} : pow(10.0, (y - ${F(FL.d)}) / ${F(FL.c)}) / ${F(FL.a)} - ${F(FL.b / FL.a)}; }
float ${n}_enc(float x) { return x < ${F(FL.cut1)} ? ${F(FL.e)} * x + ${F(FL.f)} : ${F(FL.c)} * log2(${F(FL.a)} * x + ${F(FL.b)}) * ${F(1 / Math.log2(10))} + ${F(FL.d)}; }`,
};

// Apple Log
const AL = { r0: -0.05641088, rt: 0.01, c: 47.28711236, beta: 0.00964052, gamma: 0.08550479, delta: 0.69336945 };
const ALPt = AL.c * (AL.rt - AL.r0) ** 2;
const applelog: Transfer = {
  dec: (y) => (y >= ALPt ? Math.pow(2, (y - AL.delta) / AL.gamma) - AL.beta : y >= 0 ? Math.sqrt(y / AL.c) + AL.r0 : AL.r0),
  enc: (x) => (x >= AL.rt ? AL.gamma * Math.log2(x + AL.beta) + AL.delta : x >= AL.r0 ? AL.c * (x - AL.r0) ** 2 : 0),
  glsl: (n) => `
float ${n}_dec(float y) { return y >= ${F(ALPt)} ? exp2((y - ${F(AL.delta)}) / ${F(AL.gamma)}) - ${F(AL.beta)} : y >= 0.0 ? sqrt(y / ${F(AL.c)}) + ${F(AL.r0)} : ${F(AL.r0)}; }
float ${n}_enc(float x) { return x >= ${F(AL.rt)} ? ${F(AL.gamma)} * log2(x + ${F(AL.beta)}) + ${F(AL.delta)} : x >= ${F(AL.r0)} ? ${F(AL.c)} * (x - ${F(AL.r0)}) * (x - ${F(AL.r0)}) : 0.0; }`,
};

export const TRANSFERS = { gamma24, srgb, linear, acescct, slog3, logc3, logc4, vlog, clog3, flog2, applelog } as const;
export type TransferId = keyof typeof TRANSFERS;

// ------------------------------------------------------------------ input color spaces
export interface ColorSpaceDef {
  transfer: TransferId;
  gamut: GamutId;
  /** camera log: the curve is defined on the code values of a legal-range (video levels) signal */
  camera: boolean;
  description: string;
}

export const COLOR_SPACES = {
  rec709: { transfer: 'gamma24', gamut: 'rec709', camera: false, description: 'Rec.709 / BT.1886 (gamma 2.4) — the default: what the canvas and every other clip use' },
  srgb: { transfer: 'srgb', gamut: 'rec709', camera: false, description: 'sRGB (piecewise sRGB curve, Rec.709 primaries)' },
  'linear-rec709': { transfer: 'linear', gamut: 'rec709', camera: false, description: 'linear light, Rec.709 primaries' },
  acescct: { transfer: 'acescct', gamut: 'ap1', camera: false, description: 'ACEScct (the working space itself)' },
  acescg: { transfer: 'linear', gamut: 'ap1', camera: false, description: 'ACEScg (linear AP1)' },
  'slog3-sgamut3': { transfer: 'slog3', gamut: 'sgamut3', camera: true, description: 'Sony S-Log3 / S-Gamut3' },
  'slog3-sgamut3cine': { transfer: 'slog3', gamut: 'sgamut3cine', camera: true, description: 'Sony S-Log3 / S-Gamut3.Cine' },
  'logc3-awg3': { transfer: 'logc3', gamut: 'awg3', camera: true, description: 'ARRI LogC3 (EI 800) / ALEXA Wide Gamut 3' },
  'logc4-awg4': { transfer: 'logc4', gamut: 'awg4', camera: true, description: 'ARRI LogC4 / ARRI Wide Gamut 4' },
  'vlog-vgamut': { transfer: 'vlog', gamut: 'vgamut', camera: true, description: 'Panasonic V-Log / V-Gamut' },
  'clog3-cinemagamut': { transfer: 'clog3', gamut: 'cinemagamut', camera: true, description: 'Canon Log 3 / Cinema Gamut' },
  'flog2-fgamut': { transfer: 'flog2', gamut: 'rec2020', camera: true, description: 'Fujifilm F-Log2 / F-Gamut (= Rec.2020 primaries)' },
  'applelog-rec2020': { transfer: 'applelog', gamut: 'rec2020', camera: true, description: 'Apple Log / Rec.2020 primaries' },
} as const satisfies Record<string, ColorSpaceDef>;
export type ColorSpaceId = keyof typeof COLOR_SPACES;
export const COLOR_SPACE_IDS = Object.keys(COLOR_SPACES) as ColorSpaceId[];

/** A clip's "colorSpace" field, resolved. */
export interface InputSpace {
  id: ColorSpaceId;
  /** map the decoded full-range picture back to the code values of a legal-range signal before the curve */
  legal: boolean;
  /** scene → display highlight roll-off (Rec.709 camera curve with a soft knee) */
  toneMap: 'soft' | 'none';
}

export function resolveInputSpace(v: unknown): InputSpace {
  const o = (typeof v === 'string' ? { space: v } : (v ?? { space: 'rec709' })) as { space: ColorSpaceId; range?: 'legal' | 'full'; toneMap?: 'soft' | 'none' };
  const def: ColorSpaceDef = COLOR_SPACES[o.space] ?? COLOR_SPACES.rec709;
  return { id: o.space in COLOR_SPACES ? o.space : 'rec709', legal: def.camera ? o.range !== 'full' : o.range === 'legal', toneMap: o.toneMap ?? (def.camera ? 'soft' : 'none') };
}

export const inputKey = (s: InputSpace) => `${s.id}|${s.legal ? 'L' : 'F'}|${s.toneMap}`;
export const isPassThrough = (s: InputSpace) => s.id === 'rec709' && !s.legal && s.toneMap === 'none';

/** full-range value → code value of a 10-bit legal-range signal (0..1) */
export const fullToLegal = (v: number) => (64 + 876 * v) / 1023;

/**
 * The "soft" roll-off of scene-linear light: Rec.709 camera OETF, a C1 knee above 0.8, BT.1886
 * decoding. Negative values (colors outside the working gamut) get the mirror image, so they stay
 * bounded too.
 */
export function softTone(s: number): number {
  const a = Math.abs(s);
  let V = a < 0.018 ? 4.5 * a : 1.099 * Math.pow(a, 0.45) - 0.099;
  if (V > 0.8) V = 0.8 + 0.2 * (1 - Math.exp(-(V - 0.8) / 0.2));
  return Math.sign(s) * Math.pow(V, 2.4);
}
const SOFT_GLSL = `
float ave_softTone(float s) {
  float a = abs(s);
  float V = a < 0.018 ? 4.5 * a : 1.099 * pow(a, 0.45) - 0.099;
  if (V > 0.8) V = 0.8 + 0.2 * (1.0 - exp(-(V - 0.8) / 0.2));
  return sign(s) * pow(V, 2.4);
}`;

// ------------------------------------------------------------------ CPU reference of the conversions
export const lin2cct = (v: readonly number[]): V3 => [acescct.enc(v[0]), acescct.enc(v[1]), acescct.enc(v[2])];
export const cct2lin = (v: readonly number[]): V3 => [acescct.dec(v[0]), acescct.dec(v[1]), acescct.dec(v[2])];

/** input picture value (straight, 0..1) → working space (ACEScct) */
export function idtCpu(space: InputSpace, v: readonly number[]): V3 {
  const def = COLOR_SPACES[space.id];
  const tf = TRANSFERS[def.transfer];
  const s = space.legal ? v.map(fullToLegal) : v;
  if (def.transfer === 'acescct' && def.gamut === 'ap1') return [s[0], s[1], s[2]];
  let lin = apply(gamutToAp1(def.gamut), [tf.dec(s[0]), tf.dec(s[1]), tf.dec(s[2])]);
  if (space.toneMap === 'soft') lin = [softTone(lin[0]), softTone(lin[1]), softTone(lin[2])];
  return lin2cct(lin);
}

/** working space → display (Rec.709 primaries, gamma 2.4), not clipped */
/**
 * A channel within 2^-20 of the brightest channel's magnitude is 0 before a display encoding: the
 * float round-off of the color matrices leaves a few 1e-7 (relative to the brightest channel) on a
 * channel that is 0 — pure green in, red 0 out — and the 1/2.4 power would show it as half a code.
 * Relative, so the shadows of dark colors keep every value.
 */
export const LIN_SNAP = 2 ** -20;
export function snapLin(l: readonly number[]): V3 {
  const m = Math.max(Math.abs(l[0]), Math.abs(l[1]), Math.abs(l[2])) * LIN_SNAP;
  return [Math.abs(l[0]) < m ? 0 : l[0], Math.abs(l[1]) < m ? 0 : l[1], Math.abs(l[2]) < m ? 0 : l[2]];
}

export function odtCpu(x: readonly number[]): V3 {
  const l = apply(AP1_TO_REC709, cct2lin(x));
  const s = snapLin(l);
  return [gamma24.enc(s[0]), gamma24.enc(s[1]), gamma24.enc(s[2])];
}

/** display value (Rec.709, gamma 2.4) → working space */
export function fromDisplayCpu(v: readonly number[]): V3 {
  return lin2cct(apply(REC709_TO_AP1, [gamma24.dec(v[0]), gamma24.dec(v[1]), gamma24.dec(v[2])]));
}

// ------------------------------------------------------------------ GLSL library
/** Conversions every grading shader gets: ACEScct, the output transform and the display bridge. */
export function colorLibGlsl(): string {
  return `
// ---- ave color library (src/core/grade/spaces.ts)
${acescct.glsl('ave_cct')}
${gamma24.glsl('ave_g24')}
${SOFT_GLSL}
const mat3 AVE_709_TO_AP1 = ${glslMat3(REC709_TO_AP1)};
const mat3 AVE_AP1_TO_709 = ${glslMat3(AP1_TO_REC709)};
const vec3 AVE_AP1_Y = vec3(${F(AP1_Y[0])}, ${F(AP1_Y[1])}, ${F(AP1_Y[2])});
const float AVE_CCT_BLACK = ${F(CCT_BLACK)};
const float AVE_CCT_WHITE = ${F(CCT_WHITE)};
vec3 ave_lin2cct(vec3 l) { return vec3(ave_cct_enc(l.r), ave_cct_enc(l.g), ave_cct_enc(l.b)); }
vec3 ave_cct2lin(vec3 x) { return vec3(ave_cct_dec(x.r), ave_cct_dec(x.g), ave_cct_dec(x.b)); }
/** working (ACEScct) → display Rec.709 gamma 2.4, not clipped */
vec3 ave_snapLin(vec3 l) { vec3 a = abs(l); return l * step(vec3(max(max(a.r, a.g), a.b) * ${F(2 ** -20)}), a); }
vec3 ave_toDisplay(vec3 x) { vec3 l = ave_snapLin(AVE_AP1_TO_709 * ave_cct2lin(x)); return vec3(ave_g24_enc(l.r), ave_g24_enc(l.g), ave_g24_enc(l.b)); }
/** display Rec.709 gamma 2.4 → working (ACEScct) */
vec3 ave_fromDisplay(vec3 v) { return ave_lin2cct(AVE_709_TO_AP1 * vec3(ave_g24_dec(v.r), ave_g24_dec(v.g), ave_g24_dec(v.b))); }
/** luminance (AP1 weights, computed in linear light) of a working value, back in ACEScct */
float ave_lumCct(vec3 x) { return ave_cct_enc(max(dot(ave_cct2lin(x), AVE_AP1_Y), -0.01)); }
`;
}

/** GLSL: vec3 ave_idt(vec3 v) for one input space (straight input picture value → working). */
export function idtGlsl(space: InputSpace): string {
  const def = COLOR_SPACES[space.id];
  if (def.transfer === 'gamma24' && def.gamut === 'rec709' && !space.legal && space.toneMap === 'none') return 'vec3 ave_idt(vec3 v) { return ave_fromDisplay(v); }';
  if (def.transfer === 'acescct' && def.gamut === 'ap1') return `vec3 ave_idt(vec3 v) { return ${space.legal ? '(64.0 + 876.0 * v) / 1023.0' : 'v'}; }`;
  const tf = TRANSFERS[def.transfer];
  return `${tf.glsl('ave_in')}
const mat3 AVE_IN_TO_AP1 = ${glslMat3(gamutToAp1(def.gamut))};
vec3 ave_idt(vec3 v) {
  ${space.legal ? 'v = (64.0 + 876.0 * v) / 1023.0;' : ''}
  vec3 l = AVE_IN_TO_AP1 * vec3(ave_in_dec(v.r), ave_in_dec(v.g), ave_in_dec(v.b));
  ${space.toneMap === 'soft' ? 'l = vec3(ave_softTone(l.r), ave_softTone(l.g), ave_softTone(l.b));' : ''}
  return ave_lin2cct(l);
}`;
}
