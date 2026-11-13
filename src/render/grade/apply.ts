// Where the renderer grades (docs/color.md):
// - media clips (video, image, comp, module): in the SOURCE domain — the frame / image is graded
//   before it is cropped, fitted, transformed, masked and filtered (gradeSourceEnv);
// - other clips, groups and adjustment layers: on their own layer, before their filters
//   (gradeLayerCanvas); a top-level adjustment layer stays on the GPU (gradeAdjustmentTex).
// Monitor-only switches (bypass for A/B compare, drafts while a control is dragged, the key view)
// and the trace used by `ave color sample` live in `gradeView`; none of them is project data.
//
// Key view (`gradeView.matte`, the color page's key preview and `ave frame --matte`): the target
// clip shows a layer's key instead of its picture, on black; nothing is drawn after it, and what is
// below it only when it is an adjustment layer (whose key is computed on that).
import { evalDeep } from '../../core/anim.ts';
import { reg } from '../../core/hub.ts';
import { clipKey, type Box, type RClip } from '../../core/types.ts';
import type { DrawEnv, MediaAccess } from '../../core/plugin-types.ts';
import { inputKey, isPassThrough, odtCpu, resolveInputSpace, type InputSpace } from '../../core/grade/spaces.ts';
import { gradeCpu } from '../../core/grade/reference.ts';
import type { V3 } from '../../core/grade/matrix.ts';
import type { EffectRun, GpuHost, GpuTex } from '../gpu/host.ts';
import { fxSeed, withGpu } from '../gpu/runs.ts';
import { fitRect } from '../draw-utils.ts';
import { cropAt } from '../../core/crop.ts';
import { runGrade, type ActiveLayer, type GradeJob } from './engine.ts';
import type { DrawItem } from '../../core/timeline.ts';
import { hasKey } from '../../core/grade/key.ts';

type Mat = [number, number, number, number, number, number];

export interface ActiveGrade {
  layers: ActiveLayer[];
  space: InputSpace;
  key: string;
}

export interface TraceStage {
  layer: number;
  type: string;
  name?: string;
  working: V3;
  display: V3;
  /** the layer's key over the area (mean; 1 without qualifier and windows) */
  key: number;
}
export interface TraceResult {
  clip: string;
  domain: 'source' | 'layer';
  /** sampled area in the graded raster (px) and the raster's size */
  raster: { x: number; y: number; w: number; h: number; width: number; height: number };
  /** the input there (straight 0..1, in the clip's input space) */
  input: V3;
  /** after the input transform (ACEScct) */
  working0: V3;
  stages: TraceStage[];
  /** the CPU reference of the same stack on the same input (point layers only; null if not available) */
  cpu: { working0: V3; stages: Array<{ layer: number; working: V3; display: V3; key: number }> } | null;
  /** display colors of the area's pixels at the input of layer `suggestAt` (the eyedropper, --suggest-qualifier) */
  pixels?: V3[];
}
export interface TraceRequest {
  clip: string;
  /** canvas px (project coordinates) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** also return the area's pixels at the input of this layer ("grade" index; past the end = the stack's output) */
  suggestAt?: number;
  result?: TraceResult;
}

export interface MatteView {
  /** clip key of the target */
  clip: string;
  /** index of the layer in its "grade" array */
  index: number;
  /** "bw": the key as gray; "highlight": the layer's input where it is selected, gray elsewhere */
  mode: 'bw' | 'highlight';
}

export const gradeView: {
  /** render without grades: all of them, or only these clips (clip keys) */
  bypass: null | 'all' | Set<string>;
  /** clip key → a resolved "grade" array used instead of the clip's own (the color page while dragging) */
  drafts: Map<string, unknown[]>;
  trace: TraceRequest | null;
  /** show a layer's key instead of the picture (monitor / `ave frame --matte`) */
  matte: MatteView | null;
} = { bypass: null, drafts: new Map(), trace: null, matte: null };

// ------------------------------------------------------------------ key view: what is drawn
let matteDrawn = false;
const containsCache = new WeakMap<RClip, boolean>();
function contains(g: RClip, key: string): boolean {
  let v = containsCache.get(g);
  if (v === undefined) {
    v = (g.children ?? []).some((c) => clipKey(c) === key || contains(c, key));
    containsCache.set(g, v);
  }
  return v;
}
let targetBelow = false;
/** nesting of renderFrame (comps render their own frames): the key view acts on the top level only */
let depth = 0;
export function matteLeave(): void {
  depth = Math.max(0, depth - 1);
}
/** renderFrame starts (a frame, or a comp's frame inside one): the key view starts over at the top level */
export function matteEnter(project: { tracks: Array<{ clips?: RClip[] }> } | null): void {
  depth++;
  if (depth !== 1) return;
  matteDrawn = false;
  targetBelow = false;
  const m = gradeView.matte;
  if (!m || !project) return;
  const find = (cs: RClip[] | undefined): RClip | undefined => {
    for (const c of cs ?? []) {
      if (clipKey(c) === m.clip) return c;
      const d = find(c.children);
      if (d) return d;
    }
    return undefined;
  };
  for (const t of project.tracks) {
    const c = find(t.clips);
    if (c) {
      targetBelow = c.type === 'adjustment';
      break;
    }
  }
}
/** the background of a frame in the key view */
export const matteBackground = () => (gradeView.matte && depth === 1 ? '#000000' : null);
/** Leave this item out of the frame (key view)? */
export function matteSkip(it: DrawItem): boolean {
  const m = gradeView.matte;
  if (!m || depth !== 1) return false;
  if (matteDrawn) return true;
  const clips = it.kind === 'clip' ? [it.clip] : [it.a, it.b];
  if (clips.some((c) => clipKey(c) === m.clip || contains(c, m.clip))) return false;
  return !targetBelow;
}
const matteFor = (clip: RClip): MatteView | null => (gradeView.matte && gradeView.matte.clip === clipKey(clip) ? gradeView.matte : null);

const SOURCE_MEDIA = new Set(['video', 'image', 'comp', 'module']);

/** Is the clip graded in the source domain (media clips)? */
export function gradesSource(clip: RClip): boolean {
  return SOURCE_MEDIA.has(reg().clipTypes.get(clip.type)?.media ?? '');
}

/** The clip's grade at local time: enabled, non-neutral layers + its input space; null = nothing to do. */
export function activeGrade(clip: RClip, local: number): ActiveGrade | null {
  const key = clipKey(clip);
  const bp = gradeView.bypass;
  if (bp === 'all' || (bp instanceof Set && bp.has(key))) return null;
  const raw = gradeView.drafts.get(key) ?? clip.props.grade;
  const space = resolveInputSpace(gradesSource(clip) ? clip.props.colorSpace : undefined);
  const layers: ActiveLayer[] = [];
  const mt = matteFor(clip);
  if (Array.isArray(raw)) {
    raw.forEach((l0: any, index: number) => {
      if (!l0) return;
      const shown = mt?.index === index;
      if (l0.enabled === false && !shown) return;
      const def = reg().gradeLayers.get(l0.type);
      if (!def) return;
      const p = evalDeep(l0, local);
      const opacity = Math.max(0, Math.min(1, p.opacity ?? 1));
      if (!shown && (opacity <= 0 || def.neutral?.(p))) return;
      layers.push({ index, def, p, opacity });
    });
  }
  if (!layers.length && isPassThrough(space) && !mt) return null;
  return { layers, space, key: `${inputKey(space)}#${mt ? `m${mt.index}${mt.mode}#` : ''}${JSON.stringify(layers.map((l) => [l.index, l.p, l.opacity]))}` };
}

function job(r: { project: any; scale: number }, clip: RClip, local: number, frame: number, ag: ActiveGrade, input: GpuTex, o: Partial<GradeJob> = {}): GradeJob {
  const mt = matteFor(clip);
  if (mt) matteDrawn = true;
  return {
    matte: mt ? { index: mt.index, mode: mt.mode } : undefined,
    layers: ag.layers,
    space: ag.space,
    input,
    inputStraight: false,
    mix: 1,
    frame,
    local,
    seed: fxSeed(clipKey(clip), 4001),
    offset: [0, 0],
    project: r.project,
    where: `clip "${clip.id}"`,
    pxScale: r.scale,
    ...o,
  };
}

// ------------------------------------------------------------------ tracing (`ave color sample`)
function readAvg(g: GpuHost, t: GpuTex, x: number, y: number, w: number, h: number): number[] {
  const d = g.readFloat(t, x, y, w, h);
  const s = [0, 0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 4; c++) s[c] += d[i + c];
  const n = d.length / 4;
  return s.map((v) => v / n);
}

function traceRun(g: GpuHost, jb: GradeJob, clip: RClip, domain: 'source' | 'layer', rx: number, ry: number, rw: number, rh: number): void {
  const req = gradeView.trace!;
  const W = jb.input.w;
  const H = jb.input.h;
  const x = Math.max(0, Math.min(W - 1, Math.round(rx)));
  const y = Math.max(0, Math.min(H - 1, Math.round(ry)));
  const w = Math.max(1, Math.min(W - x, Math.round(rw)));
  const h = Math.max(1, Math.min(H - y, Math.round(rh)));
  const inp = readAvg(g, jb.input, x, y, w, h);
  const input: V3 = jb.inputStraight ? [inp[0], inp[1], inp[2]] : inp[3] > 0 ? [inp[0] / inp[3], inp[1] / inp[3], inp[2] / inp[3]] : [0, 0, 0];
  const at = (k: number): V3 => {
    const t = runGrade(g, { ...jb, stopAfter: k });
    try {
      const v = readAvg(g, t, x, y, w, h);
      return [v[0], v[1], v[2]];
    } finally {
      g.freeTex(t);
    }
  };
  const working0 = at(0);
  const keyAt = (l: ActiveLayer): number => {
    if (!hasKey(l.p)) return 1;
    const t = runGrade(g, { ...jb, matte: { index: l.index, mode: 'bw', float: true } });
    try {
      return readAvg(g, t, x, y, w, h)[0];
    } finally {
      g.freeTex(t);
    }
  };
  const stages: TraceStage[] = jb.layers.map((l, k) => {
    const wv = at(k + 1);
    return { layer: l.index, type: l.def.name, name: l.p.name, working: wv, display: odtCpu(wv), key: keyAt(l) };
  });
  let pixels: V3[] | undefined;
  if (req.suggestAt !== undefined) {
    const n = jb.layers.filter((l) => l.index < req.suggestAt!).length;
    const t = runGrade(g, { ...jb, stopAfter: n });
    try {
      const d = g.readFloat(t, x, y, w, h);
      const step = Math.max(1, Math.floor(d.length / 4 / 4096));
      pixels = [];
      for (let i = 0; i < d.length / 4; i += step) pixels.push(odtCpu([d[i * 4], d[i * 4 + 1], d[i * 4 + 2]]));
    } finally {
      g.freeTex(t);
    }
  }
  // the CPU reference per pixel of the area, averaged like the GPU values (the grade is not linear)
  const px = g.readFloat(jb.input, x, y, w, h);
  const layers = jb.layers.map((l) => ({ ...l.p, opacity: l.opacity }));
  const env = { width: W, height: H, frame: jb.frame, local: jb.local };
  const box = jb.box ?? [1 / jb.pxScale, 0, 0, 1 / jb.pxScale, 0, 0];
  const aa = Math.sqrt(Math.abs(box[0] * box[3] - box[1] * box[2])) || 1;
  let cpu: TraceResult['cpu'] = null;
  const n = px.length / 4;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    const v: V3 = jb.inputStraight ? [px[i], px[i + 1], px[i + 2]] : a > 0 ? [px[i] / a, px[i + 1] / a, px[i + 2] / a] : [0, 0, 0];
    const qx = x + ((i / 4) % w) + 0.5;
    const qy = y + Math.floor(i / 4 / w) + 0.5;
    const c = gradeCpu(layers, jb.space, v, env, [box[0] * qx + box[2] * qy + box[4], box[1] * qx + box[3] * qy + box[5]], aa, jb.boxSize ?? [W * aa, H * aa]);
    if (!c) {
      cpu = null;
      break;
    }
    if (!cpu) cpu = { working0: [0, 0, 0], stages: c.stages.map((s) => ({ layer: s.layer, working: [0, 0, 0] as V3, display: [0, 0, 0] as V3, key: 0 })) };
    for (let k = 0; k < 3; k++) cpu.working0[k] += c.working0[k] / n;
    c.stages.forEach((s, j) => {
      for (let k = 0; k < 3; k++) {
        cpu!.stages[j].working[k] += s.working[k] / n;
        cpu!.stages[j].display[k] += s.display[k] / n;
      }
      cpu!.stages[j].key += s.key / n;
    });
  }
  req.result = { clip: clip.id, domain, raster: { x, y, w, h, width: W, height: H }, input, working0, stages, cpu, pixels };
}

const wantsTrace = (clip: RClip) => !!gradeView.trace && !gradeView.trace.result && gradeView.trace.clip === clip.id;

// ------------------------------------------------------------------ source domain
interface OutEntry {
  src: object;
  key: string;
  canvas: HTMLCanvasElement;
}
const outs: OutEntry[] = [];
const spare: HTMLCanvasElement[] = [];
let upCache: { host: GpuHost; src: object; tex: GpuTex } | null = null;

function outCanvas(w: number, h: number): HTMLCanvasElement {
  const i = spare.findIndex((c) => c.width === w && c.height === h);
  if (i >= 0) return spare.splice(i, 1)[0];
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
const ctxOf = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true, alpha: true, colorSpace: 'srgb' })!;

function sizeOf(s: any): [number, number] {
  if (typeof s.videoWidth === 'number' && s.videoWidth > 0) return [s.videoWidth, s.videoHeight];
  if (typeof s.naturalWidth === 'number' && s.naturalWidth > 0) return [s.naturalWidth, s.naturalHeight];
  return [s.width, s.height];
}

/** Upload a source; images and decoded frames (stable contents) stay on the GPU for the next draft. */
function upload(g: GpuHost, src: CanvasImageSource, w: number, h: number, alpha: boolean, stable: boolean): { tex: GpuTex; owned: boolean } {
  if (stable && upCache && upCache.host === g && upCache.src === src) return { tex: upCache.tex, owned: false };
  let s: TexImageSource = src as TexImageSource;
  if (alpha && typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap) {
    // a canvas is premultiplied on upload; an ImageBitmap's alpha handling is the browser's choice
    const c = outCanvas(w, h);
    const cx = ctxOf(c);
    cx.clearRect(0, 0, w, h);
    cx.drawImage(src, 0, 0);
    s = c;
    spare.push(c);
  }
  const tex = g.uploadSource(s, w, h);
  if (!stable) return { tex, owned: true };
  if (upCache) {
    if (upCache.host === g) g.freeTex(upCache.tex);
  }
  upCache = { host: g, src, tex };
  return { tex, owned: false };
}

/** Inverse of a 2D affine matrix applied to a point. */
function invPoint(m: Mat, X: number, Y: number): [number, number] {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  const x = X - e;
  const y = Y - f;
  return [(d * x - c * y) / det, (-b * x + a * y) / det];
}

/** raster px of a layer (device px from `rect`) → box px of the clip whose matrix is `m` (box → device) */
function layerBox(m: Mat | undefined, rect: { x: number; y: number }, scale: number): Mat {
  if (!m) return [1 / scale, 0, 0, 1 / scale, rect.x / scale, rect.y / scale];
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c || 1;
  const ia = d / det;
  const ib = -b / det;
  const ic = -c / det;
  const id = a / det;
  const ie = -(ia * e + ic * f);
  const iff = -(ib * e + id * f);
  return [ia, ib, ic, id, ia * rect.x + ic * rect.y + ie, ib * rect.x + id * rect.y + iff];
}

/** source px of a media clip (a w × h raster) → its box px: the inverse of sourcePoint without the matrix */
function sourceBox(clip: RClip, local: number, env: DrawEnv, box: Box, nw: number, nh: number): Mat {
  if (clip.type === 'module') return [box.w / nw, 0, 0, box.h / nh, 0, 0];
  const p = clip.props;
  const dims = clip.type === 'comp' ? env.project.comps?.[clip.asset!] : env.project.assets[clip.asset!];
  const srcW = dims?.width ?? nw;
  const srcH = dims?.height ?? nh;
  // the same crop as the drawing (fractions, a source rect, or an aspect + center: src/core/crop.ts)
  const c = cropAt(p.crop, local, srcW, srcH, box.w, box.h);
  const l = c.l;
  const t = c.t;
  const sw = srcW * (1 - l - c.r);
  const sh = srcH * (1 - t - c.b);
  const dest = fitRect(p.fit ?? 'cover', box, sw, sh);
  const ax = ((srcW / nw) * dest.w) / sw;
  const ay = ((srcH / nh) * dest.h) / sh;
  return [ax, 0, 0, ay, dest.x - (l * srcW * dest.w) / sw, dest.y - (t * srcH * dest.h) / sh];
}

/** canvas px → source px of a media clip (inverse of drawMedia / the module draw). */
function sourcePoint(clip: RClip, local: number, env: DrawEnv, scale: number, m: Mat, box: Box, nw: number, nh: number, X: number, Y: number): [number, number] {
  const [bx, by] = invPoint(m, X * scale, Y * scale);
  if (clip.type === 'module') return [(bx / box.w) * nw, (by / box.h) * nh];
  const p = clip.props;
  const dims = clip.type === 'comp' ? env.project.comps?.[clip.asset!] : env.project.assets[clip.asset!];
  const srcW = dims?.width ?? nw;
  const srcH = dims?.height ?? nh;
  const c = cropAt(p.crop, local, srcW, srcH, box.w, box.h);
  const l = c.l;
  const t = c.t;
  const sw = srcW * (1 - l - c.r);
  const sh = srcH * (1 - t - c.b);
  const dest = fitRect(p.fit ?? 'cover', box, sw, sh);
  const sx = l * srcW + ((bx - dest.x) / dest.w) * sw;
  const sy = t * srcH + ((by - dest.y) / dest.h) * sh;
  return [(sx * nw) / srcW, (sy * nh) / srcH];
}

function gradedSource(r: { project: any; scale: number }, clip: RClip, local: number, env: DrawEnv, ag: ActiveGrade, src: CanvasImageSource, geo: { matrix: Mat; box: Box }): CanvasImageSource {
  const [w, h] = sizeOf(src);
  if (!(w > 0 && h > 0)) return src;
  const stable = (typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap) || (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement);
  const key = `${clipKey(clip)}|${env.frame}|${ag.key}`;
  const trace = wantsTrace(clip);
  if (stable && !trace) {
    const i = outs.findIndex((o) => o.src === src && o.key === key);
    if (i >= 0) {
      const [o] = outs.splice(i, 1);
      outs.push(o);
      return o.canvas;
    }
  }
  const asset = clip.asset ? env.project.assets[clip.asset] : undefined;
  const alpha = clip.type === 'module' || clip.type === 'comp' || !!asset?.hasAlpha;
  const canvas = outCanvas(w, h);
  withGpu(env.frame, (g) => {
    const up = upload(g, src, w, h, alpha, stable);
    try {
      const jb = job(r, clip, local, env.frame, ag, up.tex, { box: sourceBox(clip, local, env, geo.box, w, h), boxSize: [geo.box.w, geo.box.h] });
      if (trace) {
        const req = gradeView.trace!;
        const [x0, y0] = sourcePoint(clip, local, env, r.scale, geo.matrix, geo.box, w, h, req.x, req.y);
        const [x1, y1] = sourcePoint(clip, local, env, r.scale, geo.matrix, geo.box, w, h, req.x + req.w, req.y + req.h);
        traceRun(g, jb, clip, 'source', Math.min(x0, x1), Math.min(y0, y1), Math.max(1, Math.abs(x1 - x0)), Math.max(1, Math.abs(y1 - y0)));
      }
      const out = runGrade(g, jb);
      try {
        g.materialize(out, ctxOf(canvas), 0, 0);
      } finally {
        g.freeTex(out);
      }
    } finally {
      if (up.owned) g.freeTex(up.tex);
    }
  });
  if (stable) {
    outs.push({ src, key, canvas });
    while (outs.length > 6) spare.push(outs.shift()!.canvas);
  } else spare.push(canvas);
  return canvas;
}

/**
 * A DrawEnv whose media accessors return the graded picture, for a media clip with an active grade
 * (or a color space); null for anything else.
 */
export function gradeSourceEnv(r: { project: any; scale: number }, clip: RClip, local: number, env: DrawEnv, geo: { matrix: Mat; box: Box }): DrawEnv | null {
  if (!gradesSource(clip)) return null;
  const ag = activeGrade(clip, local);
  if (!ag) return null;
  const grade = <T extends CanvasImageSource | null | undefined>(s: T): T => (s ? (gradedSource(r, clip, local, env, ag, s, geo) as T) : s);
  const m = env.media;
  const media: MediaAccess = {
    image: (a) => grade(m.image(a)),
    videoFrame: (c, a, t) => grade(m.videoFrame(c, a, t)),
    moduleFrame: m.moduleFrame ? (c, l) => grade(m.moduleFrame!(c, l)) : undefined,
  };
  return { ...env, media, comp: env.comp ? (c, l, s) => grade(env.comp!(c, l, s)) : undefined };
}

// ------------------------------------------------------------------ layer domain
/** The grade of a clip graded on its own layer (not a media clip), or null. */
export function layerGrade(clip: RClip, local: number): ActiveGrade | null {
  if (!clip.props.grade?.length && !gradeView.drafts.has(clipKey(clip))) return null;
  if (gradesSource(clip)) return null;
  return activeGrade(clip, local);
}

/** Grade a layer canvas in place inside `rect` (device px); `after`: GPU effects to run on the graded picture. */
export function gradeLayerCanvas(
  r: { project: any; scale: number },
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; w: number; h: number },
  clip: RClip,
  local: number,
  frame: number,
  ag: ActiveGrade,
  after?: EffectRun[],
  matrix?: Mat,
  boxSize?: [number, number],
): void {
  if (rect.w < 1 || rect.h < 1) return;
  withGpu(frame, (g) => {
    const input = g.uploadRect(ctx.canvas, rect);
    try {
      const mt = matteFor(clip);
      const jb = job(r, clip, local, frame, ag, input, { offset: [rect.x, rect.y], after: mt ? undefined : after, box: layerBox(matrix, rect, r.scale), boxSize: boxSize ?? [r.project.width, r.project.height] });
      if (wantsTrace(clip)) {
        const t = gradeView.trace!;
        traceRun(g, jb, clip, 'layer', t.x * r.scale - rect.x, t.y * r.scale - rect.y, t.w * r.scale, t.h * r.scale);
      }
      const out = runGrade(g, jb);
      try {
        g.materialize(out, ctx, rect.x, rect.y);
      } finally {
        g.freeTex(out);
      }
    } finally {
      g.freeTex(input);
    }
  });
}

/**
 * A top-level adjustment layer on a GPU-resident frame: grade (+ its GPU filters) and the opacity
 * mix, all on the GPU. `input`: the frame (8-bit; straight when it is the resident frame).
 */
export function gradeAdjustmentTex(
  g: GpuHost,
  r: { project: any; scale: number },
  input: GpuTex,
  straight: boolean,
  clip: RClip,
  local: number,
  frame: number,
  ag: ActiveGrade,
  after: EffectRun[],
  mix: number,
  matrix?: Mat,
  boxSize?: [number, number],
): GpuTex {
  const mt = matteFor(clip);
  const jb = job(r, clip, local, frame, ag, input, { inputStraight: straight, after: mt ? [] : after, mix: mt ? 1 : mix, box: layerBox(matrix, { x: 0, y: 0 }, r.scale), boxSize: boxSize ?? [r.project.width, r.project.height] });
  if (wantsTrace(clip)) {
    const t = gradeView.trace!;
    traceRun(g, jb, clip, 'layer', t.x * r.scale, t.y * r.scale, t.w * r.scale, t.h * r.scale);
  }
  return runGrade(g, jb);
}
