// LUT: a .cube file (1D, 3D, or a 1D shaper + 3D) as one layer of the grade stack (docs/color.md).
// The picture is encoded the way the LUT expects ("space": its input; rec709 = the display picture,
// Rec.709 gamma 2.4), looked up with float precision (tetrahedral or trilinear interpolation computed
// in the shader from a 32-bit float table — no 8-bit hardware filtering), and decoded from "output"
// (default: the same space) back into the working space. Camera log spaces are encoded with their
// curve on full-range code values (what camera LUTs are made for).
import { z } from 'zod';
import type { GradeData, GradeLayerDef, GradeParamMeta } from '../../core/grade/types.ts';
import { apply, glslMat3, inv, type V3 } from '../../core/grade/matrix.ts';
import { COLOR_SPACES, COLOR_SPACE_IDS, TRANSFERS, acescct, gamutToAp1, snapLin, type ColorSpaceId } from '../../core/grade/spaces.ts';
import { evalCube, type CubeLut, type LutInterp } from '../../core/grade/cube.ts';
import { lutStore } from '../../core/grade/lut-store.ts';
import { layerSchema } from './common.ts';

const spaceEnum = z.enum(COLOR_SPACE_IDS as [ColorSpaceId, ...ColorSpaceId[]]);
const params = {
  src: z.string().min(1),
  space: spaceEnum.default('rec709'),
  output: spaceEnum.optional(),
  interpolation: z.enum(['tetrahedral', 'trilinear']).default('tetrahedral'),
};
interface LutParams {
  src: string;
  space: ColorSpaceId;
  output?: ColorSpaceId;
  interpolation: LutInterp;
  /** set by the loader: the asset id of the file */
  asset?: string;
}

const meta: Record<string, GradeParamMeta> = {
  src: { kind: 'string', description: 'the .cube file, relative to the project file (1D, 3D or 1D shaper + 3D)', default: undefined, animatable: false },
  space: { kind: 'enum', description: 'the encoding the LUT expects as input (rec709 = the display picture, Rec.709 gamma 2.4)', default: 'rec709', options: COLOR_SPACE_IDS, animatable: false },
  output: { kind: 'enum', description: 'the encoding of the LUT output (default: the same as "space"; e.g. "rec709" for a camera log → Rec.709 LUT)', default: undefined, options: COLOR_SPACE_IDS, animatable: false },
  interpolation: { kind: 'enum', description: 'tetrahedral (smoother, the usual choice) or trilinear', default: 'tetrahedral', options: ['tetrahedral', 'trilinear'], animatable: false },
};

/** working space (ACEScct) → the encoding of a space (full range) */
export function encodeTo(space: ColorSpaceId, x: V3): V3 {
  const def = COLOR_SPACES[space];
  if (def.transfer === 'acescct' && def.gamut === 'ap1') return [x[0], x[1], x[2]];
  const lin = apply(inv(gamutToAp1(def.gamut)), [acescct.dec(x[0]), acescct.dec(x[1]), acescct.dec(x[2])]).map(snapLin);
  const t = TRANSFERS[def.transfer];
  return [t.enc(lin[0]), t.enc(lin[1]), t.enc(lin[2])];
}
/** the encoding of a space (full range) → working space */
export function decodeFrom(space: ColorSpaceId, v: V3): V3 {
  const def = COLOR_SPACES[space];
  if (def.transfer === 'acescct' && def.gamut === 'ap1') return [v[0], v[1], v[2]];
  const t = TRANSFERS[def.transfer];
  const lin = apply(gamutToAp1(def.gamut), [t.dec(v[0]), t.dec(v[1]), t.dec(v[2])]);
  return [acescct.enc(lin[0]), acescct.enc(lin[1]), acescct.enc(lin[2])];
}

function glslCodec(pre: string, space: ColorSpaceId, dir: 'enc' | 'dec'): string {
  const def = COLOR_SPACES[space];
  const name = `${pre}${dir}`;
  if (def.transfer === 'acescct' && def.gamut === 'ap1') return `vec3 ${name}(vec3 v) { return v; }`;
  const t = TRANSFERS[def.transfer];
  const tf = `${pre}${dir}tf`;
  if (dir === 'enc')
    return `${t.glsl(tf)}
const mat3 ${pre}encM = ${glslMat3(inv(gamutToAp1(def.gamut)))};
vec3 ${name}(vec3 x) { vec3 l = ave_snapLin(${pre}encM * ave_cct2lin(x)); return vec3(${tf}_enc(l.r), ${tf}_enc(l.g), ${tf}_enc(l.b)); }`;
  return `${t.glsl(tf)}
const mat3 ${pre}decM = ${glslMat3(gamutToAp1(def.gamut))};
vec3 ${name}(vec3 v) { return ave_lin2cct(${pre}decM * vec3(${tf}_dec(v.r), ${tf}_dec(v.g), ${tf}_dec(v.b))); }`;
}

const W1 = 4096;
const NONE: GradeData = { key: 'lut:none', width: 1, height: 1, data: new Float32Array(4) };

function lutOf(p: LutParams): { version: string; lut: CubeLut } {
  const e = p.asset ? lutStore.get(p.asset) : undefined;
  if (!e) throw new Error(`the LUT file "${p.src}" is not loaded`);
  return e;
}

const lut: GradeLayerDef = {
  name: 'lut',
  description: 'a .cube LUT file (1D, 3D or 1D shaper + 3D) as a layer: "src" (relative to the project), "space" (the encoding it expects: rec709 = the display picture), "output", "interpolation" (tetrahedral / trilinear)',
  kind: 'point',
  domain: 'log',
  params,
  schema: () => layerSchema('lut', params),
  meta,
  structure: (p: LutParams) => `${p.space}>${p.output ?? p.space}`,
  glsl(p: LutParams, pre: string) {
    return {
      decls: `
${glslCodec(pre, p.space, 'enc')}
${glslCodec(pre, p.output ?? p.space, 'dec')}
uniform sampler2D ${pre}l1; uniform sampler2D ${pre}l3;
uniform int ${pre}n1; uniform int ${pre}n3; uniform int ${pre}tet;
uniform vec3 ${pre}min1; uniform vec3 ${pre}max1; uniform vec3 ${pre}min3; uniform vec3 ${pre}max3;
vec3 ${pre}at1(int i) { return texelFetch(${pre}l1, ivec2(i % ${W1}, i / ${W1}), 0).rgb; }
float ${pre}ch1(float t, int c) { int i = min(int(t), ${pre}n1 - 2); return mix(${pre}at1(i)[c], ${pre}at1(i + 1)[c], t - float(i)); }
vec3 ${pre}lut1(vec3 v) {
  vec3 t = clamp((v - ${pre}min1) / (${pre}max1 - ${pre}min1), 0.0, 1.0) * float(${pre}n1 - 1);
  return vec3(${pre}ch1(t.r, 0), ${pre}ch1(t.g, 1), ${pre}ch1(t.b, 2));
}
vec3 ${pre}at3(int r, int g, int b) { return texelFetch(${pre}l3, ivec2(r + ${pre}n3 * g, b), 0).rgb; }
vec3 ${pre}lut3(vec3 v) {
  int n = ${pre}n3;
  vec3 q = clamp((v - ${pre}min3) / (${pre}max3 - ${pre}min3), 0.0, 1.0) * float(n - 1);
  ivec3 i = min(ivec3(q), ivec3(n - 2));
  vec3 fr = q - vec3(i);
  vec3 c000 = ${pre}at3(i.r, i.g, i.b), c111 = ${pre}at3(i.r + 1, i.g + 1, i.b + 1);
  if (${pre}tet == 0) {
    vec3 c100 = ${pre}at3(i.r + 1, i.g, i.b), c010 = ${pre}at3(i.r, i.g + 1, i.b), c001 = ${pre}at3(i.r, i.g, i.b + 1);
    vec3 c110 = ${pre}at3(i.r + 1, i.g + 1, i.b), c101 = ${pre}at3(i.r + 1, i.g, i.b + 1), c011 = ${pre}at3(i.r, i.g + 1, i.b + 1);
    vec3 x00 = mix(c000, c100, fr.r), x10 = mix(c010, c110, fr.r), x01 = mix(c001, c101, fr.r), x11 = mix(c011, c111, fr.r);
    return mix(mix(x00, x10, fr.g), mix(x01, x11, fr.g), fr.b);
  }
  vec3 a, b; float w0, wa, wb, wc;
  if (fr.r >= fr.g) {
    if (fr.g >= fr.b) { a = ${pre}at3(i.r + 1, i.g, i.b); b = ${pre}at3(i.r + 1, i.g + 1, i.b); w0 = 1.0 - fr.r; wa = fr.r - fr.g; wb = fr.g - fr.b; wc = fr.b; }
    else if (fr.r >= fr.b) { a = ${pre}at3(i.r + 1, i.g, i.b); b = ${pre}at3(i.r + 1, i.g, i.b + 1); w0 = 1.0 - fr.r; wa = fr.r - fr.b; wb = fr.b - fr.g; wc = fr.g; }
    else { a = ${pre}at3(i.r, i.g, i.b + 1); b = ${pre}at3(i.r + 1, i.g, i.b + 1); w0 = 1.0 - fr.b; wa = fr.b - fr.r; wb = fr.r - fr.g; wc = fr.g; }
  } else {
    if (fr.b >= fr.g) { a = ${pre}at3(i.r, i.g, i.b + 1); b = ${pre}at3(i.r, i.g + 1, i.b + 1); w0 = 1.0 - fr.b; wa = fr.b - fr.g; wb = fr.g - fr.r; wc = fr.r; }
    else if (fr.b >= fr.r) { a = ${pre}at3(i.r, i.g + 1, i.b); b = ${pre}at3(i.r, i.g + 1, i.b + 1); w0 = 1.0 - fr.g; wa = fr.g - fr.b; wb = fr.b - fr.r; wc = fr.r; }
    else { a = ${pre}at3(i.r, i.g + 1, i.b); b = ${pre}at3(i.r + 1, i.g + 1, i.b); w0 = 1.0 - fr.g; wa = fr.g - fr.r; wb = fr.r - fr.b; wc = fr.b; }
  }
  return w0 * c000 + wa * a + wb * b + wc * c111;
}`,
      body: `
  {
    vec3 v = ${pre}enc(x);
    if (${pre}n1 > 0) v = ${pre}lut1(v);
    if (${pre}n3 > 0) v = ${pre}lut3(v);
    x = ${pre}dec(v);
  }`,
    };
  },
  uniforms(p: LutParams, pre: string) {
    const { lut: l } = lutOf(p);
    return {
      [`${pre}n1`]: l.data1 ? l.size1! : 0,
      [`${pre}n3`]: l.data3 ? l.size3! : 0,
      [`${pre}tet`]: p.interpolation === 'trilinear' ? 0 : 1,
      [`${pre}min1`]: l.min1,
      [`${pre}max1`]: l.max1,
      [`${pre}min3`]: l.min3,
      [`${pre}max3`]: l.max3,
    };
  },
  data(p: LutParams): Record<string, GradeData> {
    const { version, lut: l } = lutOf(p);
    const out: Record<string, GradeData> = { l1: NONE, l3: NONE };
    if (l.data1 && l.size1) {
      const w = Math.min(W1, l.size1);
      const h = Math.ceil(l.size1 / W1);
      const d = new Float32Array(w * h * 4);
      for (let i = 0; i < l.size1; i++) d.set([l.data1[i * 3], l.data1[i * 3 + 1], l.data1[i * 3 + 2], 1], i * 4);
      out.l1 = { key: `lut1:${p.asset}:${version}`, width: w, height: h, data: d };
    }
    if (l.data3 && l.size3) {
      const n = l.size3;
      const d = new Float32Array(n * n * n * 4);
      for (let i = 0; i < n * n * n; i++) d.set([l.data3[i * 3], l.data3[i * 3 + 1], l.data3[i * 3 + 2], 1], i * 4);
      out.l3 = { key: `lut3:${p.asset}:${version}`, width: n * n, height: n, data: d };
    }
    return out;
  },
  cpu(p: LutParams, x: V3): V3 {
    const { lut: l } = lutOf(p);
    return decodeFrom(p.output ?? p.space, evalCube(l, encodeTo(p.space, x), p.interpolation));
  },
  neutral: () => false,
  spatial: () => null,
};

export default lut;
