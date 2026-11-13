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
  last: 'final' | 'working' | 'display';
  mix: boolean;
  /** an effect layer ran just before: mix its result in with this layer's opacity */
  afterFx: ActiveLayer | null;
  /** the first layer of this segment reads the blurred luminance of its input */
  blur: ActiveLayer | null;
  layers: ActiveLayer[];
}

function segmentGlsl(space: InputSpace, s: SegSpec): string {
  const decls: string[] = [];
  const body: string[] = [];
  for (const l of s.layers) {
    const pre = `L${l.index}_`;
    const g = l.def.glsl!(l.p, pre);
    decls.push(`uniform float ${pre}op;`, g.decls);
    const disp = l.def.domain === 'display';
    body.push(`  { // layer ${l.index}: ${l.def.name}
  vec3 x0 = x;${disp ? '\n  x = ave_toDisplay(x);' : ''}
  vec3 xin = x;${g.body}${disp ? '\n  x = ave_fromDisplay(x);' : ''}
  x = mix(x0, x, ${pre}op);
  }`);
  }
  if (s.afterFx) decls.push(`uniform sampler2D aveFx; uniform float L${s.afterFx.index}_op;`);
  return `${colorLibGlsl()}
${s.first ? idtGlsl(space) : ''}
uniform sampler2D aveSrc;
${s.mix ? 'uniform sampler2D aveOrig; uniform float aveMix;' : ''}
${s.last === 'final' ? DITHER : ''}
${decls.join('\n')}
vec4 effect(vec2 uv) {
  ivec2 P = ivec2(gl_FragCoord.xy);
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
  { vec4 fx = texelFetch(aveFx, P, 0); vec3 fv = fx.a > 1e-6 ? fx.rgb / fx.a : vec3(0.0); x = mix(x, ave_fromDisplay(fv), L${s.afterFx.index}_op); }`
      : ''
  }
${body.join('\n')}
  ${
    s.last === 'working'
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
  [inputKey(space), s.first, s.straight, s.origStraight, s.last, s.mix, s.afterFx?.index ?? '-', s.blur?.index ?? '-', ...s.layers.map((l) => `${l.index}:${l.def.name}:${l.def.structure?.(l.p) ?? ''}`)].join('|');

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

function layerUniforms(l: ActiveLayer, env: GradeEnv): Record<string, UniformValue> {
  const pre = `L${l.index}_`;
  return { [`${pre}op`]: l.opacity, ...(l.def.uniforms ? l.def.uniforms(l.p, pre, env) : {}) };
}

function effectRunOf(l: ActiveLayer, job: GradeJob, w: number, h: number): EffectRun {
  const def = reg().effects.get(String(l.p.effect)) as EffectDef;
  const { type: _t, effect: _e, name: _n, enabled: _en, opacity: _o, notes: _no, ...params } = l.p;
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
 * working space as RGBA32F). The input stays owned by the caller.
 */
export function runGrade(g: GpuHost, job: GradeJob): GpuTex {
  const W = job.input.w;
  const H = job.input.h;
  const env: GradeEnv = { width: W, height: H, frame: job.frame, local: job.local };
  const runEnv = { frame: job.frame, time: job.local, pxScale: job.pxScale, seed: job.seed };
  const layers = job.stopAfter !== undefined ? job.layers.slice(0, job.stopAfter) : job.layers;
  const debug = job.stopAfter !== undefined;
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

  /** run the pending layers as one segment */
  const flush = (last: SegSpec['last'] | null) => {
    const first = work === null;
    const spec: SegSpec = { first, straight: first && job.inputStraight, origStraight: job.inputStraight, last: last ?? 'working', mix: last === 'final' && job.mix < 1, afterFx, blur: blurFor, layers: pending };
    const glsl = cached(segKey(job.space, spec), () => segmentGlsl(job.space, spec));
    const out = take(g.target(W, H, last === 'final' ? 'u8' : 'f32'));
    const tex: Record<string, GpuTex> = { aveSrc: work ?? job.input };
    if (spec.mix) tex.aveOrig = job.input;
    if (afterFx && fx) tex.aveFx = fx;
    if (blurFor && blur) tex[`L${blurFor.index}_blur`] = blur;
    const uni: Record<string, UniformValue> = { aveSeedD: job.seed, aveOff: job.offset, aveMix: job.mix };
    for (const l of pending) {
      Object.assign(uni, layerUniforms(l, env));
      if (l.def.data) for (const [name, d] of Object.entries(l.def.data(l.p, env))) tex[`L${l.index}_${name}`] = dataTex(g, d);
    }
    if (afterFx) Object.assign(uni, { [`L${afterFx.index}_op`]: afterFx.opacity });
    g.pass(glsl, `color grade (${job.where})`, out, tex, uni, runEnv);
    drop(work);
    drop(fx);
    drop(blur);
    work = out;
    fx = null;
    blur = null;
    pending = [];
    afterFx = null;
    blurFor = null;
  };

  try {
    for (const l of layers) {
      if (l.def.kind === 'effect') {
        flush(null);
        // the working picture as premultiplied display values, then the effect's own passes
        const disp = take(g.target(W, H, 'f32'));
        g.pass(cached('todisp', () => `${colorLibGlsl()}\nuniform sampler2D aveSrc;\nvec4 effect(vec2 uv) { vec4 s = texelFetch(aveSrc, ivec2(gl_FragCoord.xy), 0); vec3 o = clamp(ave_toDisplay(s.rgb), 0.0, 1.0); return vec4(o * s.a, s.a); }`), `color grade (${job.where})`, disp, { aveSrc: work! }, {}, runEnv);
        fx = take(g.chainTex(disp, [effectRunOf(l, job, W, H)], null, 1, true, true));
        drop(disp);
        afterFx = l;
        continue;
      }
      if (l.def.needsBlur?.(l.p)) {
        flush(null);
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
    if (debug) {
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

