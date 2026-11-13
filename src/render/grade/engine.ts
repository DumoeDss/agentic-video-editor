// The GPU side of color grading: a grade stack becomes a few fused fragment shaders that keep every
// value in 32-bit float from the input to the dithered 8-bit output (docs/color.md).
//
//   input (8-bit, the source frame or a layer) ─ seg: unpremultiply, input transform → ACEScct,
//   layers … ─ [blur of the luminance for midtone detail] ─ seg: layers … ─ [effect layer: display
//   picture → the effect's own passes → back] ─ … ─ last seg: output transform (Rec.709 γ2.4),
//   mix with the original (adjustment opacity), dither, quantize → 8-bit straight RGBA.
//
// Between segments the picture is an RGBA32F texture in the working space. Programs are cached by
// their GLSL text (the host's cache): the text depends only on the stack's structure, every value
// is a uniform, so dragging a control never recompiles.
import { reg } from '../../core/hub.ts';
import type { EffectDef, UniformValue } from '../../core/plugin-types.ts';
import type { RProject } from '../../core/types.ts';
import type { GradeData, GradeEnv, GradeLayerDef } from '../../core/grade/types.ts';
import { colorLibGlsl, idtGlsl, inputKey, type InputSpace } from '../../core/grade/spaces.ts';
import type { EffectRun, GpuHost, GpuTex } from '../gpu/host.ts';
import { effectRun } from '../gpu/runs.ts';
import { DETAIL } from '../../plugins/grade-layers/primary.ts';
import { hasKey, KEY_LIB, keyData, keyGlsl, keyStructure, keyUniforms, qualifierOf, qualifierSpatial, qualifierUniforms } from '../../core/grade/key.ts';

/** One evaluated, enabled, non-neutral layer of a stack. */
export interface ActiveLayer {
  /** index in the "grade" array (prefix of its uniforms, seed of effect layers) */
  index: number;
  def: GradeLayerDef;
  p: Record<string, any>;
  opacity: number;
}

export interface GradeJob {
  layers: ActiveLayer[];
  space: InputSpace;
  /** the 8-bit input: premultiplied (uploaded canvas / image) or straight (a GPU-resident frame) */
  input: GpuTex;
  inputStraight: boolean;
  /** GPU effects of "filters" run after the grade, on the display picture, before the output (adjustment layers) */
  after?: EffectRun[];
  /** < 1: the result is mixed with the input (an adjustment layer's opacity) */
  mix: number;
  frame: number;
  local: number;
  seed: number;
  /** offset of the input in the frame (device px), so the dither pattern is tied to the frame */
  offset: [number, number];
  project: RProject;
  /** for messages: 'clip "shot3"' */
  where: string;
  pxScale: number;
  /**
   * debugging (`ave color sample`, tests): stop after this many layers and return the working
   * space (RGBA32F: ACEScct, alpha) instead of the 8-bit output
   */
  stopAfter?: number;
  /**
   * raster px (pixel centers) → the graded object's box (project px), [a, b, c, d, e, f]:
   * box = (a·x + c·y + e, b·x + d·y + f). Windows are drawn in box coordinates; radii of the key in
   * project px. Default: 1 / pxScale (the raster is the frame).
   */
  box?: [number, number, number, number, number, number];
  /** the graded object's box size (project px): windows written without a shape are centred in it; default: the raster in box px */
  boxSize?: [number, number];
  /**
   * key view: the key of the layer with this index ("grade" array) instead of the picture — "bw":
   * the key as gray (8-bit, dithered), "highlight": the layer's input where it is selected, gray
   * elsewhere. With `float` the key itself (RGBA32F: key, 0, 0, alpha).
   */
  matte?: { index: number; mode: 'bw' | 'highlight'; float?: boolean };
}


// ------------------------------------------------------------------ shader text
const DITHER = `
uniform float aveSeedD;
uniform vec2 aveOff;
float aveNoise(ivec2 p, uint ch) {
  uint h = ave_pcg(uint(p.x) ^ ave_pcg(uint(p.y) ^ ave_pcg(uint(int(frame)) ^ ave_pcg(uint(aveSeedD) * 4u + ch))));
  return float(h >> 8u) / 16777216.0;
}
/** 8-bit quantization with rectangular dither (±0.5 LSB): values within 0.01 LSB of a code stay that code */
float aveQ(float v, float u) {
  float q = clamp(v, 0.0, 1.0) * 255.0;
  float n = floor(q + 0.5);
  return (abs(q - n) < 0.01 ? n : min(255.0, floor(q + u))) / 255.0;
}`;

interface SegSpec {
  first: boolean;
  straight: boolean;
  /** the original (aveOrig = the job's input) is straight alpha */
  origStraight: boolean;
  last: 'final' | 'working' | 'display' | 'matte';
  mix: boolean;
  /** an effect layer ran just before: mix its result in with this layer's opacity */
  afterFx: ActiveLayer | null;
  /** the first layer of this segment reads the blurred luminance of its input */
  blur: ActiveLayer | null;
  layers: ActiveLayer[];
  /** last = 'matte': the key of this layer at the end of the segment */
  matte: { l: ActiveLayer | null; mode: 'bw' | 'highlight'; float: boolean } | null;
}

function segmentGlsl(space: InputSpace, s: SegSpec): string {
  const decls: string[] = [];
  const body: string[] = [];
  /** the key of a layer as a GLSL expression of `kx` (its input), or null */
  const keyOf = (l: ActiveLayer) => {
    const k = keyGlsl(l.p, `L${l.index}_`);
    if (k) decls.push(k.decls);
    return k?.expr ?? null;
  };
  for (const l of s.layers) {
    const pre = `L${l.index}_`;
    const g = l.def.glsl!(l.p, pre);
    decls.push(`uniform float ${pre}op;`, g.decls);
    const disp = l.def.domain === 'display';
    const k = keyOf(l);
    body.push(`  { // layer ${l.index}: ${l.def.name}
  vec3 x0 = x;${k ? `\n  vec3 kx = x0;\n  float ${pre}k = ${k};` : ''}${disp ? '\n  x = ave_toDisplay(x);' : ''}
  vec3 xin = x;${g.body}${disp ? '\n  x = ave_fromDisplay(x);' : ''}
  x = mix(x0, x, ${pre}op${k ? ` * ${pre}k` : ''});
  }`);
  }
  const fxKey = s.afterFx ? keyOf(s.afterFx) : null;
  if (s.afterFx) decls.push(`uniform sampler2D aveFx; uniform float L${s.afterFx.index}_op;`);
  const matteKey = s.matte?.l ? keyOf(s.matte.l) : null;
  const keyed = !!s.matte || s.layers.some((l) => hasKey(l.p)) || !!fxKey;
  return `${colorLibGlsl()}
${s.first ? idtGlsl(space) : ''}
uniform sampler2D aveSrc;
${s.mix ? 'uniform sampler2D aveOrig; uniform float aveMix;' : ''}
${s.last === 'final' || (s.last === 'matte' && !s.matte!.float) ? DITHER : ''}
${keyed ? `${KEY_LIB}\nuniform vec3 aveBoxX; uniform vec3 aveBoxY; uniform float aveAA;` : ''}
${decls.join('\n')}
vec4 effect(vec2 uv) {
  ivec2 P = ivec2(gl_FragCoord.xy);${keyed ? '\n  vec2 POS = vec2(dot(aveBoxX, vec3(vec2(P) + 0.5, 1.0)), dot(aveBoxY, vec3(vec2(P) + 0.5, 1.0)));' : ''}
  vec4 s = texelFetch(aveSrc, P, 0);
  ${
    s.first
      ? `float a = s.a;
  vec3 v = ${s.straight ? 's.rgb' : 'a > 0.0 ? s.rgb / a : vec3(0.0)'};
  vec3 x = ave_idt(v);`
      : `float a = s.a;
  vec3 x = s.rgb;`
  }${
    s.afterFx
      ? `
  { vec4 fx = texelFetch(aveFx, P, 0); vec3 fv = fx.a > 1e-6 ? fx.rgb / fx.a : vec3(0.0);${fxKey ? ` vec3 kx = x; float fk = ${fxKey};` : ''} x = mix(x, ave_fromDisplay(fv), L${s.afterFx.index}_op${fxKey ? ' * fk' : ''}); }`
      : ''
  }
${body.join('\n')}
  ${
    s.last === 'matte'
      ? matteOut(s.matte!, matteKey)
      : s.last === 'working'
      ? 'return vec4(x, a);'
      : s.last === 'display'
        ? 'vec3 o = clamp(ave_toDisplay(x), 0.0, 1.0);\n  return vec4(o * a, a);'
        : `vec3 o = clamp(ave_toDisplay(x), 0.0, 1.0);${
            s.mix
              ? `
  { vec4 s0 = texelFetch(aveOrig, P, 0); vec3 v0 = ${s.origStraight ? 's0.rgb' : 's0.a > 0.0 ? s0.rgb / s0.a : vec3(0.0)'}; o = mix(v0, o, aveMix); }`
              : ''
          }
  ivec2 Q = P + ivec2(aveOff);
  return vec4(aveQ(o.r, aveNoise(Q, 0u)), aveQ(o.g, aveNoise(Q, 1u)), aveQ(o.b, aveNoise(Q, 2u)), a);`
  }
}`;
}

/** the end of a segment that shows a layer's key instead of the picture */
function matteOut(m: NonNullable<SegSpec['matte']>, key: string | null): string {
  const k = `vec3 kx = x;\n  float km = ${key ?? '1.0'};`;
  if (m.float) return `${k}\n  return vec4(km, 0.0, 0.0, a);`;
  const o =
    m.mode === 'bw'
      ? 'vec3 o = vec3(km);'
      : // the layer's input where it is selected; a flat, darker gray picture elsewhere
        'vec3 c = clamp(ave_toDisplay(x), 0.0, 1.0);\n  vec3 o = mix(vec3(0.18 + 0.4 * dot(c, vec3(0.2126, 0.7152, 0.0722))), c, km);';
  return `${k}\n  ${o}
  ivec2 Q = P + ivec2(aveOff);
  return vec4(aveQ(o.r, aveNoise(Q, 0u)), aveQ(o.g, aveNoise(Q, 1u)), aveQ(o.b, aveNoise(Q, 2u)), a);`;
}

/** premultiplied display picture (float) + original → mix, dither, 8-bit straight */
function finishGlsl(mix: boolean, straight: boolean): string {
  return `${DITHER}
uniform sampler2D aveSrc;
${mix ? 'uniform sampler2D aveOrig; uniform float aveMix;' : ''}
vec4 effect(vec2 uv) {
  ivec2 P = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(aveSrc, P, 0);
  float a = s.a;
  vec3 o = clamp(a > 1e-6 ? s.rgb / a : vec3(0.0), 0.0, 1.0);
  ${mix ? `{ vec4 s0 = texelFetch(aveOrig, P, 0); vec3 v0 = ${straight ? 's0.rgb' : 's0.a > 0.0 ? s0.rgb / s0.a : vec3(0.0)'}; o = mix(v0, o, aveMix); a = mix(s0.a, a, aveMix); }` : ''}
  ivec2 Q = P + ivec2(aveOff);
  return vec4(aveQ(o.r, aveNoise(Q, 0u)), aveQ(o.g, aveNoise(Q, 1u)), aveQ(o.b, aveNoise(Q, 2u)), a);
}`;
}

const LUM = `${colorLibGlsl()}
uniform sampler2D aveSrc;
vec4 effect(vec2 uv) { vec4 s = texelFetch(aveSrc, ivec2(gl_FragCoord.xy), 0); return vec4(ave_lumCct(s.rgb), 0.0, 0.0, 1.0); }`;

const BLUR = `
uniform sampler2D aveSrc;
uniform vec2 aveDir;
uniform float aveSigma;
uniform int aveRad;
vec4 effect(vec2 uv) {
  ivec2 P = ivec2(gl_FragCoord.xy);
  ivec2 hi = textureSize(aveSrc, 0) - 1;
  float sum = 0.0, wsum = 0.0;
  for (int k = -aveRad; k <= aveRad; k++) {
    float w = exp(-float(k * k) / (2.0 * aveSigma * aveSigma));
    sum += w * texelFetch(aveSrc, clamp(P + ivec2(aveDir) * k, ivec2(0), hi), 0).r;
    wsum += w;
  }
  return vec4(sum / wsum, 0.0, 0.0, 1.0);
}`;

/** the qualifier of a layer → its raw key (invert included; clean comes after the blur) in .r */
const KEYPASS = `${colorLibGlsl()}
${KEY_LIB}
uniform sampler2D aveSrc;
uniform vec4 Q_qh; uniform vec4 Q_qs; uniform vec4 Q_ql; uniform vec3 Q_qo;
vec4 effect(vec2 uv) { vec4 s = texelFetch(aveSrc, ivec2(gl_FragCoord.xy), 0); return vec4(ave_qual(ave_toDisplay(s.rgb), Q_qh, Q_qs, Q_ql, Q_qo.x, Q_qo.y, Q_qo.z), 0.0, 0.0, 1.0); }`;

/** separable Gaussian of all four channels (the colors a qualifier reads, denoised) */
const BLUR4 = `
uniform sampler2D aveSrc;
uniform vec2 aveDir;
uniform float aveSigma;
uniform int aveRad;
vec4 effect(vec2 uv) {
  ivec2 P = ivec2(gl_FragCoord.xy);
  ivec2 hi = textureSize(aveSrc, 0) - 1;
  vec4 sum = vec4(0.0);
  float wsum = 0.0;
  for (int k = -aveRad; k <= aveRad; k++) {
    float w = exp(-float(k * k) / (2.0 * aveSigma * aveSigma));
    sum += w * texelFetch(aveSrc, clamp(P + ivec2(aveDir) * k, ivec2(0), hi), 0);
    wsum += w;
  }
  return sum / wsum;
}`;

const glslCache = new Map<string, string>();
function cached(key: string, make: () => string): string {
  let s = glslCache.get(key);
  if (s === undefined) {
    s = make();
    if (glslCache.size > 200) glslCache.clear();
    glslCache.set(key, s);
  }
  return s;
}

const segKey = (space: InputSpace, s: SegSpec) =>
  [
    inputKey(space),
    s.first,
    s.straight,
    s.origStraight,
    s.last,
    s.mix,
    s.afterFx ? `${s.afterFx.index}${keyStructure(s.afterFx.p)}` : '-',
    s.blur?.index ?? '-',
    s.matte ? `m${s.matte.l?.index ?? '-'}${s.matte.mode}${s.matte.float ? 'f' : ''}${s.matte.l ? keyStructure(s.matte.l.p) : ''}` : '-',
    ...s.layers.map((l) => `${l.index}:${l.def.name}:${l.def.structure?.(l.p) ?? ''}${keyStructure(l.p)}`),
  ].join('|');

// ------------------------------------------------------------------ running
/** float tables of layers (curves, LUTs) on the GPU, by content key; a few dozen per GPU host */
const dataTexs = new WeakMap<GpuHost, Map<string, GpuTex>>();
function dataTex(g: GpuHost, d: GradeData): GpuTex {
  let m = dataTexs.get(g);
  if (!m) dataTexs.set(g, (m = new Map()));
  let t = m.get(d.key);
  if (t) {
    m.delete(d.key);
    m.set(d.key, t);
    return t;
  }
  t = g.uploadFloat(d.data, d.width, d.height);
  m.set(d.key, t);
  while (m.size > 32) {
    const [k, old] = m.entries().next().value as [string, GpuTex];
    m.delete(k);
    g.freeTex(old);
  }
  return t;
}

function layerUniforms(l: ActiveLayer, env: GradeEnv, box: [number, number]): Record<string, UniformValue> {
  const pre = `L${l.index}_`;
  return { [`${pre}op`]: l.opacity, ...(l.def.uniforms ? l.def.uniforms(l.p, pre, env) : {}), ...keyUniforms(l.p, pre, box) };
}

/** float tables of a layer: its own (curves, LUTs) and those of its key (polygons), by sampler name */
function layerData(l: ActiveLayer, env: GradeEnv): Record<string, GradeData> {
  const own = l.def.data ? Object.fromEntries(Object.entries(l.def.data(l.p, env)).map(([k, d]) => [`L${l.index}_${k}`, d])) : {};
  return { ...own, ...keyData(l.p, `L${l.index}_`) };
}

function effectRunOf(l: ActiveLayer, job: GradeJob, w: number, h: number): EffectRun {
  const def = reg().effects.get(String(l.p.effect)) as EffectDef;
  const { type: _t, effect: _e, name: _n, enabled: _en, opacity: _o, notes: _no, qualifier: _q, windows: _w, ...params } = l.p;
  return effectRun(def, { type: l.p.effect, ...params }, job.project, `grade layer ${l.index} "${l.p.effect}" (${job.where})`, { width: w, height: h, scale: job.pxScale }, {
    time: job.local,
    frame: job.frame,
    progress: 0,
    pxScale: job.pxScale,
    seed: (job.seed + l.index * 7919) & 0xffff,
    contentRect: [0, 0, 1, 1],
  });
}

/**
 * Run a grade on the GPU. Returns an 8-bit straight-alpha texture (or, with `stopAfter`, the
 * working space as RGBA32F; with `matte`, a layer's key). The input stays owned by the caller.
 */
export function runGrade(g: GpuHost, job: GradeJob): GpuTex {
  const W = job.input.w;
  const H = job.input.h;
  const env: GradeEnv = { width: W, height: H, frame: job.frame, local: job.local };
  const runEnv = { frame: job.frame, time: job.local, pxScale: job.pxScale, seed: job.seed };
  const mt = job.matte;
  const matteAt = mt ? job.layers.findIndex((l) => l.index === mt.index) : -1;
  const layers = job.stopAfter !== undefined ? job.layers.slice(0, job.stopAfter) : mt ? job.layers.slice(0, Math.max(0, matteAt)) : job.layers;
  const matteLayer = matteAt >= 0 ? job.layers[matteAt] : null;
  const debug = job.stopAfter !== undefined;
  // raster px → box px (windows), and the size of a raster px in box px (radii of the key, antialiasing)
  const box = job.box ?? [1 / job.pxScale, 0, 0, 1 / job.pxScale, 0, 0];
  const aa = Math.sqrt(Math.abs(box[0] * box[3] - box[1] * box[2])) || 1;
  const boxUni: Record<string, UniformValue> = { aveBoxX: [box[0], box[2], box[4]], aveBoxY: [box[1], box[3], box[5]], aveAA: aa };
  const boxSize: [number, number] = job.boxSize ?? [W * aa, H * aa];
  const live = new Set<GpuTex>();
  const take = (t: GpuTex) => (live.add(t), t);
  const drop = (t: GpuTex | null) => {
    if (t && live.has(t)) {
      live.delete(t);
      g.freeTex(t);
    }
  };
  let work: GpuTex | null = null; // working space (RGBA32F) between segments
  let fx: GpuTex | null = null; // result of an effect layer (premultiplied display, float)
  let blur: GpuTex | null = null;
  let pending: ActiveLayer[] = [];
  let afterFx: ActiveLayer | null = null;
  let blurFor: ActiveLayer | null = null;
  /** more textures for the next segment (keys of layers: `L<i>_key`) */
  let extra: Record<string, GpuTex> = {};

  /** run the pending layers as one segment */
  const flush = (last: SegSpec['last'] | null) => {
    const first = work === null;
    const matte = last === 'matte' ? { l: matteLayer, mode: mt!.mode, float: !!mt!.float } : null;
    const spec: SegSpec = {
      first,
      straight: first && job.inputStraight,
      origStraight: job.inputStraight,
      last: last ?? 'working',
      mix: last === 'final' && job.mix < 1,
      afterFx,
      blur: blurFor,
      layers: pending,
      matte,
    };
    const glsl = cached(segKey(job.space, spec), () => segmentGlsl(job.space, spec));
    const out = take(g.target(W, H, last === 'final' || (last === 'matte' && !mt!.float) ? 'u8' : 'f32'));
    const tex: Record<string, GpuTex> = { aveSrc: work ?? job.input, ...extra };
    if (spec.mix) tex.aveOrig = job.input;
    if (afterFx && fx) tex.aveFx = fx;
    if (blurFor && blur) tex[`L${blurFor.index}_blur`] = blur;
    const uni: Record<string, UniformValue> = { aveSeedD: job.seed, aveOff: job.offset, aveMix: job.mix, ...boxUni };
    const keyed = [...pending, ...(afterFx ? [afterFx] : []), ...(matte?.l ? [matte.l] : [])];
    for (const l of pending) Object.assign(uni, layerUniforms(l, env, boxSize));
    for (const l of keyed) for (const [name, d] of Object.entries(layerData(l, env))) tex[name] = dataTex(g, d);
    if (afterFx) Object.assign(uni, { [`L${afterFx.index}_op`]: afterFx.opacity }, keyUniforms(afterFx.p, `L${afterFx.index}_`, boxSize));
    if (matte?.l) Object.assign(uni, keyUniforms(matte.l.p, `L${matte.l.index}_`, boxSize));
    g.pass(glsl, `color grade (${job.where})`, out, tex, uni, runEnv);
    drop(work);
    drop(fx);
    drop(blur);
    for (const t of Object.values(extra)) drop(t);
    work = out;
    fx = null;
    blur = null;
    pending = [];
    afterFx = null;
    blurFor = null;
    extra = {};
  };

  /** Gaussian of a texture (σ in raster px), `four`: all channels, else .r */
  const gauss = (src: GpuTex, sigma: number, four: boolean): GpuTex => {
    const s = Math.max(0.3, sigma);
    const rad = Math.min(300, Math.ceil(s * 3));
    const code = four ? cached('blur4', () => BLUR4) : BLUR;
    const a = take(g.target(W, H, 'f32'));
    g.pass(code, `color grade key (${job.where})`, a, { aveSrc: src }, { aveDir: [1, 0], aveSigma: s, aveRad: rad }, runEnv);
    const b = take(g.target(W, H, 'f32'));
    g.pass(code, `color grade key (${job.where})`, b, { aveSrc: a }, { aveDir: [0, 1], aveSigma: s, aveRad: rad }, runEnv);
    drop(a);
    return b;
  };
  /**
   * The key texture of a layer whose qualifier needs neighbours: from its input (`work`, flushed
   * just before): denoise (blur of the colors) → qualifier → blur of the key. Bound as `L<i>_key`.
   */
  const keyTexture = (l: ActiveLayer) => {
    const q = qualifierOf(l.p)!;
    const den = Number(q.denoise) || 0;
    const bl = Number(q.blur) || 0;
    const colors = den > 0 ? gauss(work!, den / aa, true) : work!;
    const raw = take(g.target(W, H, 'f32'));
    g.pass(KEYPASS, `color grade key (${job.where})`, raw, { aveSrc: colors }, qualifierUniforms(q, 'Q_'), runEnv);
    if (colors !== work) drop(colors);
    let k = raw;
    if (bl > 0) {
      k = gauss(raw, bl / aa, false);
      drop(raw);
    }
    extra[`L${l.index}_key`] = k;
  };
  const spatialKey = (l: ActiveLayer) => qualifierSpatial(qualifierOf(l.p));

  try {
    for (const l of layers) {
      if (l.def.kind === 'effect') {
        flush(null);
        // its key (when the qualifier needs neighbours) reads the effect's input
        if (spatialKey(l)) keyTexture(l);
        // the working picture as premultiplied display values, then the effect's own passes
        const disp = take(g.target(W, H, 'f32'));
        g.pass(cached('todisp', () => `${colorLibGlsl()}\nuniform sampler2D aveSrc;\nvec4 effect(vec2 uv) { vec4 s = texelFetch(aveSrc, ivec2(gl_FragCoord.xy), 0); vec3 o = clamp(ave_toDisplay(s.rgb), 0.0, 1.0); return vec4(o * s.a, s.a); }`), `color grade (${job.where})`, disp, { aveSrc: work! }, {}, runEnv);
        fx = take(g.chainTex(disp, [effectRunOf(l, job, W, H)], null, 1, true, true));
        drop(disp);
        afterFx = l;
        continue;
      }
      const needBlur = !!l.def.needsBlur?.(l.p);
      if (needBlur || spatialKey(l)) flush(null);
      if (spatialKey(l)) keyTexture(l);
      if (needBlur) {
        // blurred luminance (ACEScct) of this layer's input
        const sigma = Math.max(0.5, DETAIL.sigma * H);
        const rad = Math.min(200, Math.ceil(sigma * 3));
        const lum = take(g.target(W, H, 'f32'));
        g.pass(LUM, `color grade detail (${job.where})`, lum, { aveSrc: work! }, {}, runEnv);
        const bh = take(g.target(W, H, 'f32'));
        g.pass(BLUR, `color grade detail (${job.where})`, bh, { aveSrc: lum }, { aveDir: [1, 0], aveSigma: sigma, aveRad: rad }, runEnv);
        drop(lum);
        const bv = take(g.target(W, H, 'f32'));
        g.pass(BLUR, `color grade detail (${job.where})`, bv, { aveSrc: bh }, { aveDir: [0, 1], aveSigma: sigma, aveRad: rad }, runEnv);
        drop(bh);
        blur = bv;
        blurFor = l;
      }
      pending.push(l);
    }
    if (mt) {
      // the key of the layer at its input (the layers before it have run)
      if (matteLayer && spatialKey(matteLayer)) {
        flush(null);
        keyTexture(matteLayer);
      }
      flush('matte');
    } else if (debug) {
      flush('working');
    } else if (job.after?.length) {
      flush('display');
      const fxOut = take(g.chainTex(work!, job.after, null, 1, true));
      const out = take(g.target(W, H, 'u8'));
      const tex: Record<string, GpuTex> = { aveSrc: fxOut };
      if (job.mix < 1) tex.aveOrig = job.input;
      g.pass(cached(`finish|${job.mix < 1}|${job.inputStraight}`, () => finishGlsl(job.mix < 1, job.inputStraight)), `color grade (${job.where})`, out, tex, { aveSeedD: job.seed, aveOff: job.offset, aveMix: job.mix }, runEnv);
      drop(fxOut);
      drop(work);
      work = out;
    } else flush('final');
    const res = work!;
    live.delete(res);
    return res;
  } finally {
    for (const t of live) g.freeTex(t);
  }
}
