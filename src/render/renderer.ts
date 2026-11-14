// The frame renderer: renderFrame(ctx, project, frame) draws one frame. It is a pure function of
// (project, frame, decoded media): no clocks, no randomness, no CSS animation. Used by both the
// headless export page and the preview page.
import { reg } from '../core/hub.ts';
import { clamp01, evalAnim, evalDeep } from '../core/anim.ts';
import { IDENTITY, rotateDeg, scale as scaleM, transformRect, translate, type Mat } from '../core/affine.ts';
import { groupContentFrame, itemsAt, trackItemsAt, type DrawItem } from '../core/timeline.ts';
import type { Ctx2D, DrawEnv, EffectDef, EffectEnv, LayerEnv, MediaAccess, UnitStyle } from '../core/plugin-types.ts';
import type { Box, RClip, RProject } from '../core/types.ts';
import { roundRectPath } from './draw-utils.ts';
import { cropMoves } from '../core/crop.ts';
import { outputSizeFor } from './size.ts';
import { path2D, pathData } from './path-geom.ts';
import { tiltLayer, type Tilt } from './warp3d.ts';
import { compFrame, compProject } from '../plugins/clip-types/comp.ts';
import { clipKey } from '../core/types.ts';
import { effectRun, fxSeed, isGpuEffect, isGpuTransition, transitionRun, withGpu } from './gpu/runs.ts';
import { CSS_COLOR_FX, cssColorOps } from './gpu/css-color.ts';
import type { EffectRun, GpuTex } from './gpu/host.ts';
import { parseColor } from '../core/color.ts';
import { gradeAdjustmentTex, gradeLayerCanvas, gradeSourceEnv, layerGrade, matteBackground, matteEnter, matteLeave, matteSkip, type ActiveGrade } from './grade/apply.ts';

export function newCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * All canvases use the CPU raster path (willReadFrequently) and keep an alpha channel, so preview,
 * frame export and video export rasterize identically. (Opaque canvases make Chromium switch small
 * text to LCD sub-pixel antialiasing, which would make the outputs differ.)
 */
export function ctx2d(c: HTMLCanvasElement): Ctx2D {
  const ctx = c.getContext('2d', { willReadFrequently: true, alpha: true, colorSpace: 'srgb' });
  if (!ctx) throw new Error('canvas 2d context unavailable');
  return ctx;
}

interface Layer {
  canvas: HTMLCanvasElement;
  ctx: Ctx2D;
}

/** Pool of full-size scratch canvases (clip isolation and transitions). */
export class LayerPool {
  private free: Layer[] = [];
  width: number;
  height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }
  acquire(): Layer {
    const l = this.free.pop();
    if (l) return l;
    const canvas = newCanvas(this.width, this.height);
    return { canvas, ctx: ctx2d(canvas) };
  }
  release(l: Layer, rect?: { x: number; y: number; w: number; h: number }): void {
    l.ctx.setTransform(1, 0, 0, 1, 0, 0);
    l.ctx.globalAlpha = 1;
    l.ctx.globalCompositeOperation = 'source-over';
    l.ctx.filter = 'none';
    if (rect) l.ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
    else l.ctx.clearRect(0, 0, this.width, this.height);
    this.free.push(l);
  }
}

const BLEND: Record<string, GlobalCompositeOperation> = {
  normal: 'source-over',
  add: 'lighter',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  difference: 'difference',
  'soft-light': 'soft-light',
  'hard-light': 'hard-light',
  'color-dodge': 'color-dodge',
  'color-burn': 'color-burn',
};

export interface FrameRenderer {
  project: RProject;
  scale: number;
  pool: LayerPool;
  measure: Ctx2D;
  media: MediaAccess;
  /** renderers + canvases of nested compositions, by "<asset>@<scale>" */
  comps: Map<string, { r: FrameRenderer; canvas: HTMLCanvasElement; ctx: Ctx2D }>;
  /** GPU projects: the last frame, still on the GPU (renderFrame with keepGpu) */
  gpuFinal?: GpuTex | null;
}

export function createFrameRenderer(project: RProject, media: MediaAccess, scale: number): FrameRenderer {
  const w = Math.max(2, Math.round(project.width * scale));
  const h = Math.max(2, Math.round(project.height * scale));
  const m = newCanvas(8, 8);
  return { project, scale, pool: new LayerPool(w, h), measure: ctx2d(m), media, comps: new Map() };
}

/** Frame `local` of a comp clip's nested project, rendered at `scale` into a cached canvas. */
function renderComp(r: FrameRenderer, clip: RClip, local: number, scale: number): HTMLCanvasElement | null {
  const all = r.project.comps?.[clip.asset!];
  if (!all) return null;
  const nested = compProject(all, clip);
  const key = `${clip.asset}@${scale}${clip.props.hideTracks?.length ? `-${[...clip.props.hideTracks].sort().join(',')}` : ''}`;
  let e = r.comps.get(key);
  if (!e) {
    const { width, height } = outputSizeFor(nested, scale);
    const canvas = newCanvas(width, height);
    e = { r: createFrameRenderer(nested, r.media, scale), canvas, ctx: ctx2d(canvas) };
    if (r.comps.size > 8) r.comps.clear();
    r.comps.set(key, e);
  }
  renderFrame(e.r, e.ctx, compFrame(clip, local, nested));
  return e.canvas;
}

export { outputSizeFor as outputSize } from './size.ts';

/**
 * Draw `frame` into `ctx` (whose canvas must have the renderer's output size).
 * `keepGpu` (GPU projects, video export): when the frame ends on the GPU, leave it there as
 * `r.gpuFinal` (the canvas is then stale) so the caller can convert it to YUV on the GPU.
 */
export function renderFrame(r: FrameRenderer, ctx: Ctx2D, frame: number, opts: { keepGpu?: boolean } = {}): void {
  if (r.gpuFinal) {
    withGpu(frame, (g) => g.freeTex(r.gpuFinal));
    r.gpuFinal = null;
  }
  matteEnter(r.project);
  try {
    if (r.project.gpu) renderFrameGpu(r, ctx, frame, !!opts.keepGpu);
    else renderFrame2d(r, ctx, frame);
  } finally {
    matteLeave();
  }
}

function renderFrame2d(r: FrameRenderer, ctx: Ctx2D, frame: number): void {
  const p = r.project;
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  if (r.pool.width !== W || r.pool.height !== H) r.pool = new LayerPool(W, H);
  const env: DrawEnv = {
    project: p,
    scale: r.scale,
    frame,
    time: frame / p.fps,
    media: r.media,
    measure: r.measure,
    comp: (clip, local, s) => renderComp(r, clip, local, s),
  };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = matteBackground() ?? p.background;
  ctx.fillRect(0, 0, W, H);
  for (const t of p.tracks) {
    if (t.type !== 'visual' || t.hidden) continue;
    for (const it of trackItemsAt(t, frame, p.fps)) if (!matteSkip(it)) drawItem(r, ctx, it, env);
  }
  ctx.restore();
}

/**
 * A frame of a GPU project. Top-level GPU steps keep the frame on the GPU instead of reading it back
 * after each one: a GPU transition that is the first thing drawn over the background, then any
 * number of adjustment layers whose effects are all GPU effects (opacity and fades included). Before
 * anything is drawn with canvas 2D, the frame is read back once. In preview and `frame` the frame
 * ends in the canvas; in a video export (keepGpu) it stays on the GPU for the YUV conversion.
 * Every mode goes through the same steps, so preview, `frame` and `render` stay identical.
 */
function renderFrameGpu(r: FrameRenderer, ctx: Ctx2D, frame: number, keepGpu: boolean): void {
  const p = r.project;
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  if (r.pool.width !== W || r.pool.height !== H) r.pool = new LayerPool(W, H);
  const env: DrawEnv = {
    project: p,
    scale: r.scale,
    frame,
    time: frame / p.fps,
    media: r.media,
    measure: r.measure,
    comp: (clip, local, s) => renderComp(r, clip, local, s),
  };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = matteBackground() ?? p.background;
  ctx.fillRect(0, 0, W, H);
  /** the frame as it is on the GPU (null: the canvas is up to date) */
  let res: GpuTex | null = null;
  /** nothing but the background has been drawn yet */
  let fresh = true;
  const settle = () => {
    if (!res) return;
    const t = res;
    res = null;
    withGpu(frame, (g) => {
      g.materialize(t, ctx);
      g.freeTex(t);
    });
  };
  try {
    for (const t of p.tracks) {
      if (t.type !== 'visual' || t.hidden) continue;
      for (const it of trackItemsAt(t, frame, p.fps)) {
        if (matteSkip(it)) continue;
        const next = gpuStep(r, ctx, it, env, res, fresh);
        if (next !== undefined) {
          if (next !== res && res) {
            const old = res;
            withGpu(frame, (g) => g.freeTex(old));
          }
          res = next;
          if (next) fresh = false;
          continue;
        }
        settle();
        drawItem(r, ctx, it, env);
        fresh = false;
      }
    }
    if (keepGpu && res) {
      r.gpuFinal = res;
      res = null;
    } else settle();
  } finally {
    if (res) {
      const t = res;
      withGpu(frame, (g) => g.freeTex(t));
    }
    ctx.restore();
  }
}

/** Effects of an adjustment layer that can all run on the GPU, with what it needs; null otherwise. */
function gpuAdjustment(r: FrameRenderer, clip: RClip, local: number, env: DrawEnv): { opacity: number; chain: EffectRun[]; grade: ActiveGrade | null; matrix?: Mat; boxSize?: [number, number] } | null {
  const p = clip.props;
  if (p.mask || (p.blend ?? 'normal') !== 'normal') return null;
  // (switched-off effects are left out; their index still seeds the rest)
  const fx = ((p.filters ?? []) as any[]).map((f, i) => ({ f, i })).filter((x) => x.f.enabled !== false);
  const grade = layerGrade(clip, local);
  if ((!fx.length && !grade) || !fx.every((x) => isGpuEffect(reg().effects.get(x.f.type)))) return null;
  const geo = clipGeometry(r, clip, local, env);
  const opacity = geo ? geo.opacity : 0;
  const W = Math.round(r.project.width * r.scale);
  const H = Math.round(r.project.height * r.scale);
  const chain = fx.map(({ f, i }) =>
    effectRun(reg().effects.get(f.type)!, evalDeep(f, local), r.project, `adjustment layer "${clip.id}"`, { width: W, height: H, scale: r.scale }, {
      time: local,
      frame: env.frame,
      progress: clamp01(local / Math.max(1e-9, clip.duration)),
      pxScale: r.scale,
      seed: fxSeed(clipKey(clip), i),
      contentRect: [0, 0, 1, 1],
    }),
  );
  return { opacity, chain, grade, matrix: geo?.matrix, boxSize: geo ? [geo.box.w, geo.box.h] : undefined };
}

/**
 * One top-level item of a GPU project on the GPU: returns the new GPU-resident frame (or the same
 * one when the item draws nothing), or undefined when the item has to be drawn with canvas 2D.
 */
function gpuStep(r: FrameRenderer, ctx: Ctx2D, it: DrawItem, env: DrawEnv, res: GpuTex | null, fresh: boolean): GpuTex | null | undefined {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  if (it.kind === 'clip' && it.clip.type === 'adjustment') {
    const a = gpuAdjustment(r, it.clip, it.local, env);
    if (!a) return undefined;
    if (a.opacity <= 0) return res;
    if (a.grade) {
      // color grade (+ the layer's GPU filters) and the opacity mix in one go, from the 8-bit frame
      const grade = a.grade;
      return withGpu(env.frame, (g) => {
        const input = res ?? g.uploadRect(ctx.canvas, { x: 0, y: 0, w: W, h: H });
        try {
          return gradeAdjustmentTex(g, r, input, !!res, it.clip, it.local, env.frame, grade, a.chain, Math.min(1, a.opacity), a.matrix, a.boxSize);
        } finally {
          if (!res) g.freeTex(input);
        }
      });
    }
    return withGpu(env.frame, (g) => {
      const input = res ? g.premul(res) : g.uploadRect(ctx.canvas, { x: 0, y: 0, w: W, h: H });
      try {
        return g.chainTex(input, a.chain, null, Math.min(1, a.opacity));
      } finally {
        g.freeTex(input);
      }
    });
  }
  if (it.kind === 'transition' && fresh && !res) {
    const def = reg().transitions.get(it.transition.type);
    if (!isGpuTransition(def)) return undefined;
    const A = r.pool.acquire();
    const B = r.pool.acquire();
    try {
      drawClip(r, A.ctx, it.a, it.localA, env);
      drawClip(r, B.ctx, it.b, it.localB, env);
      const tl = (env.frame - it.transition.startFrame) / r.project.fps;
      const run = transitionRun(def!, evalDeep(it.transition.params, tl), r.project, `"${it.a.id}" → "${it.b.id}"`, { width: W, height: H, scale: r.scale }, {
        time: tl,
        frame: env.frame,
        progress: it.progress,
        pxScale: r.scale,
        seed: fxSeed(clipKey(it.b), -1),
      });
      const bg = parseColor(r.project.background) ?? [0, 0, 0, 1];
      const under: [number, number, number, number] = [(bg[0] / 255) * bg[3], (bg[1] / 255) * bg[3], (bg[2] / 255) * bg[3], bg[3]];
      return withGpu(env.frame, (g) => g.transitionTex(A.canvas, B.canvas, run, under));
    } finally {
      r.pool.release(A);
      r.pool.release(B);
    }
  }
  return undefined;
}

/** Hand the GPU-resident last frame (renderFrame with keepGpu) to `fn`, then free it; false if there is none. */
export function takeGpuFinal(r: FrameRenderer, frame: number, fn: (g: import('./gpu/host.ts').GpuHost, t: GpuTex) => void): boolean {
  const t = r.gpuFinal;
  if (!t) return false;
  r.gpuFinal = null;
  withGpu(frame, (g) => {
    try {
      fn(g, t);
    } finally {
      g.freeTex(t);
    }
  });
  return true;
}

function drawItem(r: FrameRenderer, target: Ctx2D, it: DrawItem, env: DrawEnv, parent?: Mat): void {
  if (it.kind === 'clip') {
    drawClip(r, target, it.clip, it.local, env, parent);
    return;
  }
  const def = reg().transitions.require(it.transition.type);
  const A = r.pool.acquire();
  const B = r.pool.acquire();
  const O = r.pool.acquire();
  try {
    drawClip(r, A.ctx, it.a, it.localA, env, parent);
    drawClip(r, B.ctx, it.b, it.localB, env, parent);
    if (isGpuTransition(def)) {
      // GPU transition: params are keyframed in transition-local time (0 = window start)
      const tl = (env.frame - it.transition.startFrame) / r.project.fps;
      const params = evalDeep(it.transition.params, tl);
      const size = { width: O.canvas.width, height: O.canvas.height, scale: r.scale };
      const run = transitionRun(def, params, r.project, `"${it.a.id}" → "${it.b.id}"`, size, {
        time: tl,
        frame: env.frame,
        progress: it.progress,
        pxScale: r.scale,
        seed: fxSeed(clipKey(it.b), -1),
      });
      withGpu(env.frame, (g) => g.transition(O.ctx, A.canvas, B.canvas, run));
    } else {
      O.ctx.save();
      def.render!({
        ctx: O.ctx,
        from: A.canvas,
        to: B.canvas,
        progress: it.progress,
        params: evalDeep(it.transition.params, it.localB),
        width: O.canvas.width,
        height: O.canvas.height,
        scale: r.scale,
        frame: env.frame,
      });
      O.ctx.restore();
    }
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalAlpha = 1;
    target.globalCompositeOperation = 'source-over';
    target.filter = 'none';
    target.drawImage(O.canvas, 0, 0);
    target.restore();
  } finally {
    r.pool.release(A);
    r.pool.release(B);
    r.pool.release(O);
  }
}

export interface ClipGeometry {
  box: Box;
  matrix: Mat;
  opacity: number;
  block: UnitStyle | null;
}

/**
 * Transform + opacity of a clip at local time (also used by `ave layout` and the debug boxes).
 * `parent` = the enclosing group's matrix (default: the root render scale).
 */
export function clipGeometry(r: FrameRenderer, clip: RClip, local: number, env: DrawEnv, parent?: Mat): ClipGeometry | null {
  const def = reg().clipTypes.require(clip.type);
  const p = clip.props;
  const box: Box = clip.size ? { w: clip.size[0], h: clip.size[1] } : def.measure ? def.measure(clip, env) : { w: r.project.width, h: r.project.height };
  let opacity = p.opacity === undefined ? 1 : (evalAnim(p.opacity, local) as number);
  if (p.fadeIn && local < p.fadeIn) opacity *= clamp01(local / p.fadeIn);
  if (p.fadeOut && local > clip.duration - p.fadeOut) opacity *= clamp01((clip.duration - local) / p.fadeOut);
  const block = def.blockStyle ? def.blockStyle(clip, local, env) : null;
  if (block) {
    if (block.visible === false) return null;
    if (block.opacity !== undefined) opacity *= block.opacity;
  }
  const pb = env.parentBox;
  const pos = (p.position === undefined ? (pb ? [pb.w / 2, pb.h / 2] : [r.project.width / 2, r.project.height / 2]) : evalAnim(p.position, local)) as [number, number];
  const anchor = (p.anchor === undefined ? [0.5, 0.5] : evalAnim(p.anchor, local)) as [number, number];
  const sc = p.scale === undefined ? 1 : (evalAnim(p.scale, local) as number | [number, number]);
  let sx = Array.isArray(sc) ? sc[0] : sc;
  let sy = Array.isArray(sc) ? sc[1] : sc;
  if (p.flipX) sx = -sx;
  if (p.flipY) sy = -sy;
  const bs = block?.scale ?? 1;
  const rot = (p.rotation === undefined ? 0 : (evalAnim(p.rotation, local) as number)) + (block?.rotate ?? 0);
  let m: Mat = parent ?? scaleM(IDENTITY, r.scale, r.scale);
  const j = jitter(r, clip, local, env);
  if (j) {
    m = translate(m, pos[0] + (block?.dx ?? 0) + j.dx, pos[1] + (block?.dy ?? 0) + j.dy);
    if (rot + j.rotate) m = rotateDeg(m, rot + j.rotate);
  } else {
    m = translate(m, pos[0] + (block?.dx ?? 0), pos[1] + (block?.dy ?? 0));
    if (rot) m = rotateDeg(m, rot);
  }
  m = scaleM(m, sx * bs, sy * bs);
  m = translate(m, -anchor[0] * box.w, -anchor[1] * box.h);
  return { box, matrix: m, opacity, block };
}

/** Transform jitter from effects with an `offset` hook (shake); null when there is none. */
function jitter(r: FrameRenderer, clip: RClip, local: number, env: DrawEnv): { dx: number; dy: number; rotate: number } | null {
  const fx = clip.props.filters as any[] | undefined;
  if (!fx?.length) return null;
  let out: { dx: number; dy: number; rotate: number } | null = null;
  for (const f of fx) {
    if (f.enabled === false) continue;
    const e = reg().effects.get(f.type);
    if (!e?.offset) continue;
    const o = e.offset(evalDeep(f, local), { scale: r.scale, local, frame: env.frame });
    out ??= { dx: 0, dy: 0, rotate: 0 };
    out.dx += o.dx ?? 0;
    out.dy += o.dy ?? 0;
    out.rotate += o.rotate ?? 0;
  }
  return out;
}

interface DrawOpts {
  /** a motion-blur sub-sample: do not blur again */
  noMotionBlur?: boolean;
  /** a motion-trail copy: no trail of its own */
  noTrail?: boolean;
}

// ------------------------------------------------------------------ motion trail (echo)
/** The clip's motion-trail settings at local time, or null. */
function echoOf(clip: RClip, local: number): { count: number; interval: number; decay: number } | null {
  for (const f of (clip.props.filters ?? []) as any[]) {
    if (f.enabled === false) continue;
    const e = reg().effects.get(f.type);
    if (e?.echo) return e.echo(evalDeep(f, local));
  }
  return null;
}

/** Fading copies of the clip at earlier moments of its own timeline, oldest first (under the clip). */
function drawEcho(r: FrameRenderer, target: Ctx2D, clip: RClip, local: number, env: DrawEnv, parent: Mat | undefined, e: { count: number; interval: number; decay: number }): void {
  for (let k = e.count; k >= 1; k--) {
    const t = local - k * e.interval;
    if (t < 0) continue;
    const L = r.pool.acquire();
    try {
      drawClip(r, L.ctx, clip, t, env, parent, { noMotionBlur: true, noTrail: true });
      target.save();
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.globalAlpha = Math.pow(e.decay, k);
      target.globalCompositeOperation = 'source-over';
      target.filter = 'none';
      target.drawImage(L.canvas, 0, 0);
      target.restore();
    } finally {
      r.pool.release(L);
    }
  }
}

// ------------------------------------------------------------------ motion blur
/** Motion blur settings for a clip: its own "motionBlur", else the project's. */
export function motionBlurFor(project: RProject, clip: RClip): { samples: number; shutter: number } | null {
  const v = clip.props.motionBlur;
  if (v === false) return null;
  if (v === true) return { samples: 8, shutter: 0.5 };
  if (v && typeof v === 'object') return { samples: v.samples ?? 8, shutter: v.shutter ?? 0.5 };
  return project.motionBlur ?? null;
}

function textAnimating(clip: RClip, local: number): boolean {
  const p = clip.props;
  const ai = p.animIn ? (p.animIn.duration ?? 1.5) : -1;
  const ao = p.animOut ? (p.animOut.duration ?? 1.5) : -1;
  return local < ai + 0.05 || (ao >= 0 && local > clip.duration - ao - 0.05);
}

/** Does the clip move during the shutter interval? (Static clips are drawn once.) */
function moving(r: FrameRenderer, clip: RClip, local: number, env: DrawEnv, parent: Mat | undefined, shutter: number): boolean {
  if (clip.type === 'module' || clip.type === 'comp') return true;
  if (clip.type === 'text' && textAnimating(clip, local)) return true;
  const p = clip.props;
  if (Array.isArray(p.rotateX) || Array.isArray(p.rotateY) || Array.isArray(p.perspective)) return true;
  const dt = shutter / r.project.fps / 2;
  const a = clipGeometry(r, clip, local - dt, env, parent);
  const b = clipGeometry(r, clip, local + dt, env, parent);
  if (!a || !b) return !!a !== !!b;
  for (let i = 0; i < 6; i++) if (Math.abs(a.matrix[i] - b.matrix[i]) > 1e-4) return true;
  // a crop pan or zoom moves the picture inside a still box
  if (p.crop && clip.asset) {
    const src = r.project.assets[clip.asset];
    if (src?.width && src.height && cropMoves(p.crop, local - dt, local + dt, src.width, src.height, a.box.w, a.box.h)) return true;
  }
  return Math.abs(a.opacity - b.opacity) > 1e-4;
}

/**
 * Sub-frame motion blur: the clip is drawn at `samples` instants spread over the shutter interval
 * (a fraction of a frame centered on the frame time) and the results are averaged.
 */
function drawMotionBlurred(r: FrameRenderer, target: Ctx2D, clip: RClip, local: number, env: DrawEnv, parent: Mat | undefined, mb: { samples: number; shutter: number }) {
  const N = mb.samples;
  const acc = r.pool.acquire();
  try {
    for (let k = 0; k < N; k++) {
      const sub = local + ((k + 0.5) / N - 0.5) * (mb.shutter / r.project.fps);
      const S = r.pool.acquire();
      try {
        drawClip(r, S.ctx, clip, sub, env, parent, { noMotionBlur: true });
        acc.ctx.save();
        acc.ctx.globalCompositeOperation = 'lighter';
        acc.ctx.globalAlpha = 1 / N;
        acc.ctx.drawImage(S.canvas, 0, 0);
        acc.ctx.restore();
      } finally {
        r.pool.release(S);
      }
    }
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalAlpha = 1;
    target.filter = 'none';
    target.globalCompositeOperation = 'source-over';
    target.drawImage(acc.canvas, 0, 0);
    target.restore();
  } finally {
    r.pool.release(acc);
  }
}

// ------------------------------------------------------------------ masks
/** Cut the layer `ctx` (device pixels) to the clip's mask: a shape, or another clip's alpha. */
function applyMask(r: FrameRenderer, ctx: Ctx2D, clip: RClip, local: number, env: DrawEnv, parent: Mat | undefined): void {
  const mask = clip.props.mask;
  const M = r.pool.acquire();
  let F: ReturnType<LayerPool['acquire']> | null = null;
  try {
    const pm = parent ?? scaleM(IDENTITY, r.scale, r.scale);
    if (mask.type === 'clip') {
      const mc = clip.maskClip;
      if (mc) drawClip(r, M.ctx, mc, local + (clip.startFrame - mc.startFrame) / r.project.fps, env, parent, { noMotionBlur: true });
    } else {
      M.ctx.save();
      M.ctx.setTransform(pm[0], pm[1], pm[2], pm[3], pm[4], pm[5]);
      M.ctx.fillStyle = '#ffffff';
      if (mask.type === 'rect') {
        const [x, y, w, h] = evalAnim(mask.rect, local) as [number, number, number, number];
        roundRectPath(M.ctx, { x, y, w, h }, mask.radius === undefined ? 0 : (evalAnim(mask.radius, local) as number));
        M.ctx.fill();
      } else if (mask.type === 'ellipse') {
        const [cx, cy] = evalAnim(mask.center, local) as [number, number];
        const rr = evalAnim(mask.radius, local) as number | [number, number];
        const [rx, ry] = Array.isArray(rr) ? rr : [rr, rr];
        M.ctx.beginPath();
        M.ctx.ellipse(cx, cy, Math.max(0, rx), Math.max(0, ry), 0, 0, Math.PI * 2);
        M.ctx.fill();
      } else if (mask.type === 'path') {
        const d = pathData({ d: mask.d, points: mask.points, smooth: mask.smooth, closed: true });
        if (d) M.ctx.fill(path2D(d));
      }
      M.ctx.restore();
    }
    let src = M;
    const feather = mask.feather === undefined ? 0 : (evalAnim(mask.feather, local) as number);
    if (feather > 0) {
      F = r.pool.acquire();
      F.ctx.save();
      F.ctx.filter = `blur(${feather * Math.sqrt(Math.abs(pm[0] * pm[3] - pm[1] * pm[2]))}px)`;
      F.ctx.drawImage(M.canvas, 0, 0);
      F.ctx.restore();
      src = F;
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.globalCompositeOperation = mask.invert ? 'destination-out' : 'destination-in';
    ctx.drawImage(src.canvas, 0, 0);
    ctx.restore();
  } finally {
    r.pool.release(M);
    if (F) r.pool.release(F);
  }
}

// ------------------------------------------------------------------ 3D tilt
/** rotateX / rotateY of a clip at local time (pivot = its anchor point on screen); null when flat. */
function tiltFor(r: FrameRenderer, clip: RClip, local: number, m: Mat, box: Box): Tilt | null {
  const p = clip.props;
  if (p.rotateX === undefined && p.rotateY === undefined) return null;
  const rx = p.rotateX === undefined ? 0 : (evalAnim(p.rotateX, local) as number);
  const ry = p.rotateY === undefined ? 0 : (evalAnim(p.rotateY, local) as number);
  if (Math.abs(rx) < 1e-6 && Math.abs(ry) < 1e-6) return null;
  const anchor = (p.anchor === undefined ? [0.5, 0.5] : evalAnim(p.anchor, local)) as [number, number];
  const lx = anchor[0] * box.w;
  const ly = anchor[1] * box.h;
  const d = (p.perspective === undefined ? 1000 : (evalAnim(p.perspective, local) as number)) * r.scale;
  return { rx, ry, d, cx: m[0] * lx + m[2] * ly + m[4], cy: m[1] * lx + m[3] * ly + m[5] };
}

interface LayerFx {
  fn: EffectDef;
  params: any;
  /** index in the clip's "filters" (seed of GPU effects) */
  i: number;
}

/**
 * Apply a clip's layer effects in order: canvas-2D `layer` effects one by one, consecutive GPU
 * effects as one GPU chain (one upload, one read-back).
 */
function applyLayerFx(
  r: FrameRenderer,
  ctx: Ctx2D,
  rect: { x: number; y: number; w: number; h: number },
  fx: LayerFx[],
  lenv: LayerEnv,
  o: { clip: RClip; local: number; frame: number; content: { x0: number; y0: number; x1: number; y1: number }; backdrop?: HTMLCanvasElement },
): void {
  let i = 0;
  while (i < fx.length) {
    if (!isGpuEffect(fx[i].fn)) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      fx[i].fn.layer!(ctx, rect, fx[i].params, lenv);
      ctx.restore();
      i++;
      continue;
    }
    const c = o.content;
    const contentRect: [number, number, number, number] = [(c.x0 - rect.x) / rect.w, 1 - (c.y1 - rect.y) / rect.h, (c.x1 - rect.x) / rect.w, 1 - (c.y0 - rect.y) / rect.h];
    const chain: EffectRun[] = [];
    const where = `clip "${o.clip.id}"`;
    for (; i < fx.length && isGpuEffect(fx[i].fn); i++) {
      chain.push(
        effectRun(fx[i].fn, fx[i].params, r.project, where, { width: rect.w, height: rect.h, scale: r.scale }, {
          time: o.local,
          frame: o.frame,
          progress: clamp01(o.local / Math.max(1e-9, o.clip.duration)),
          pxScale: r.scale,
          seed: fxSeed(clipKey(o.clip), fx[i].i),
          contentRect,
        }),
      );
    }
    withGpu(o.frame, (g) => g.effects(ctx, rect, chain, o.backdrop));
  }
}

/**
 * When the layer effects end with a GPU effect and every CSS filter is a color function, the CSS
 * filters become one more pass of that GPU chain (src/render/gpu/css-color.ts), in place.
 */
function fuseColorFilters(layerFx: LayerFx[], filterParts: string[]): void {
  if (!filterParts.length || !layerFx.length || !isGpuEffect(layerFx[layerFx.length - 1].fn)) return;
  const ops = cssColorOps(filterParts);
  if (!ops) return;
  layerFx.push({ fn: CSS_COLOR_FX, params: { ops }, i: -1 });
  filterParts.length = 0;
}

function layerEnv(r: FrameRenderer, local: number, env: DrawEnv, m: Mat, box: Box): LayerEnv {
  return {
    scale: r.scale,
    local,
    frame: env.frame,
    matrix: m,
    box,
    scratch: () => {
      const l = r.pool.acquire();
      return { canvas: l.canvas, ctx: l.ctx, release: () => r.pool.release(l) };
    },
  };
}

function drawClip(r: FrameRenderer, target: Ctx2D, clip: RClip, local: number, env: DrawEnv, parent?: Mat, opts: DrawOpts = {}): void {
  const def = reg().clipTypes.require(clip.type);
  if (def.track !== 'visual') return; // audio clips inside groups
  if (!opts.noTrail && clip.type !== 'adjustment') {
    const echo = echoOf(clip, local);
    if (echo) drawEcho(r, target, clip, local, env, parent, echo);
  }
  if (!opts.noMotionBlur && clip.type !== 'adjustment') {
    const mb = motionBlurFor(r.project, clip);
    if (mb && moving(r, clip, local, env, parent, mb.shutter)) {
      drawMotionBlurred(r, target, clip, local, env, parent, mb);
      return;
    }
  }
  if (clip.children) {
    drawGroup(r, target, clip, local, env, parent);
    return;
  }
  if (clip.type === 'adjustment') {
    drawAdjustment(r, target, clip, local, env, parent);
    return;
  }
  const g = clipGeometry(r, clip, local, env, parent);
  if (!g || g.opacity <= 0) return;
  const { box, matrix: m, opacity, block } = g;
  const p = clip.props;
  const effEnv: EffectEnv = { scale: r.scale, local, frame: env.frame };
  // color grade (src/render/grade/apply.ts): media clips get graded source pictures, others a graded layer
  const denv = gradeSourceEnv(r, clip, local, env, { matrix: m, box }) ?? env;
  const lg = denv === env ? layerGrade(clip, local) : null;

  // ---- filters / effects
  const filterParts: string[] = [];
  let spread = 0;
  const post: Array<{ fn: EffectDef; params: any }> = [];
  const layerFx: LayerFx[] = [];
  let shadow: { color: string; blur: number; offsetX: number; offsetY: number } | null = null;
  for (const [fi, f] of ((p.filters ?? []) as any[]).entries()) {
    if (f.enabled === false) continue;
    const e = reg().effects.get(f.type);
    if (!e) continue;
    const params = evalDeep(f, local);
    if (isGpuEffect(e)) {
      if (e.spread) spread += Math.max(0, e.spread(params, effEnv));
      layerFx.push({ fn: e, params, i: fi });
      continue;
    }
    if (e.shadow && !shadow) {
      shadow = e.shadow(params, effEnv);
      spread += Math.abs(shadow.offsetX) + Math.abs(shadow.offsetY) + shadow.blur * 1.5;
      continue;
    }
    if (e.filter) {
      const s = e.filter(params, effEnv);
      if (s) filterParts.push(s);
    }
    if (e.spread) spread += Math.max(0, e.spread(params, effEnv));
    if (e.postDraw) post.push({ fn: e, params });
    if (e.layer) layerFx.push({ fn: e, params, i: fi });
  }
  if (block?.blur && block.blur > 0) {
    filterParts.push(`blur(${block.blur * r.scale}px)`);
    spread += block.blur * r.scale * 3;
  }
  // a GPU effect chain at the end of the list takes the CSS color filters as its last pass (no CPU filter)
  fuseColorFilters(layerFx, filterParts);
  const filter = filterParts.join(' ');
  const blend = BLEND[p.blend ?? 'normal'] ?? 'source-over';
  // shadows always need isolation: a shadow drawn inside the clip's own clip path would be cut off;
  // masks and layer effects work on the clip's own layer
  const tilt = tiltFor(r, clip, local, m, box);
  const isolate = tilt !== null || shadow !== null || !!p.mask || layerFx.length > 0 || lg !== null || ((!def.singleDraw || post.length > 0) && (opacity < 1 || filter !== '' || blend !== 'source-over'));

  const drawContent = (ctx: Ctx2D) => {
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    if (def.clipToBox) {
      roundRectPath(ctx, { x: 0, y: 0, w: box.w, h: box.h }, p.radius === undefined ? 0 : (evalAnim(p.radius, local) as number));
      ctx.clip();
    }
    def.draw(ctx, clip, local, box, denv);
    for (const e of post) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, box.w, box.h);
      ctx.clip();
      e.fn.postDraw!(ctx, e.params, box, effEnv);
      ctx.restore();
    }
  };

  if (!isolate) {
    target.save();
    target.globalAlpha = opacity;
    target.filter = filter || 'none';
    target.globalCompositeOperation = blend;
    drawContent(target);
    target.restore();
    return;
  }

  // isolated: draw into a scratch layer, then composite with opacity/filter/blend in one go
  const ov = def.overflow ? def.overflow(clip, local, box, env) : 0;
  const b = transformRect(m, -ov, -ov, box.w + 2 * ov, box.h + 2 * ov);
  const W = target.canvas.width;
  const H = target.canvas.height;
  const x0 = Math.max(0, Math.floor(b.x0 - spread - 2));
  const y0 = Math.max(0, Math.floor(b.y0 - spread - 2));
  const x1 = Math.min(W, Math.ceil(b.x1 + spread + 2));
  const y1 = Math.min(H, Math.ceil(b.y1 + spread + 2));
  if (x1 <= x0 || y1 <= y0) return;
  let rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const L = r.pool.acquire();
  try {
    L.ctx.save();
    drawContent(L.ctx);
    L.ctx.restore();
    if (lg) gradeLayerCanvas(r, L.ctx, rect, clip, local, env.frame, lg, undefined, m, [box.w, box.h]);
    if (layerFx.length) {
      const lenv = layerEnv(r, local, env, m, box);
      const cb = transformRect(m, 0, 0, box.w, box.h);
      applyLayerFx(r, L.ctx, rect, layerFx, lenv, { clip, local, frame: env.frame, content: cb, backdrop: target.canvas });
    }
    if (tilt) rect = tiltLayer(L.ctx, rect, tilt);
    if (p.mask) applyMask(r, L.ctx, clip, local, env, parent);
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalAlpha = opacity;
    target.filter = filter || 'none';
    target.globalCompositeOperation = blend;
    if (shadow) {
      target.shadowColor = shadow.color;
      target.shadowBlur = shadow.blur;
      target.shadowOffsetX = shadow.offsetX;
      target.shadowOffsetY = shadow.offsetY;
    }
    target.drawImage(L.canvas, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
    target.restore();
  } finally {
    // masks/layer effects may have touched the whole layer
    r.pool.release(L, p.mask || layerFx.length || tilt || lg ? undefined : rect);
  }
}

/**
 * A group draws its children (evaluated at the group's content frame) through its own matrix.
 * Opacity < 1, filters, blend, a shadow, a mask or layer effects make it one isolated layer, so the
 * scene fades/filters as a whole; otherwise children are drawn straight into the target (identical
 * to ungrouped clips). `clip: true` cuts the children to the group box (rounded by `radius`).
 */
function drawGroup(r: FrameRenderer, target: Ctx2D, g: RClip, local: number, env: DrawEnv, parent?: Mat): void {
  const geo = clipGeometry(r, g, local, env, parent);
  if (!geo || geo.opacity <= 0) return;
  const fps = r.project.fps;
  const f = groupContentFrame(g, local, fps);
  const items = itemsAt(g.children!, f, fps);
  if (!items.length) return;
  const childEnv: DrawEnv = { ...env, frame: f, time: f / fps, parentBox: geo.box };
  const p = g.props;
  const effEnv: EffectEnv = { scale: r.scale, local, frame: env.frame };
  const filterParts: string[] = [];
  const post: Array<{ fn: EffectDef; params: any }> = [];
  const layerFx: LayerFx[] = [];
  let shadow: { color: string; blur: number; offsetX: number; offsetY: number } | null = null;
  for (const [fi, fx] of ((p.filters ?? []) as any[]).entries()) {
    if (fx.enabled === false) continue;
    const e = reg().effects.get(fx.type);
    if (!e) continue;
    const params = evalDeep(fx, local);
    if (isGpuEffect(e)) {
      layerFx.push({ fn: e, params, i: fi });
      continue;
    }
    if (e.shadow && !shadow) {
      shadow = e.shadow(params, effEnv);
      continue;
    }
    if (e.filter) {
      const s = e.filter(params, effEnv);
      if (s) filterParts.push(s);
    }
    if (e.postDraw) post.push({ fn: e, params });
    if (e.layer) layerFx.push({ fn: e, params, i: fi });
  }
  // a GPU effect chain at the end of the list takes the CSS color filters as its last pass (no CPU filter)
  fuseColorFilters(layerFx, filterParts);
  // an adjustment layer inside the group acts on the group's own content: the group is one layer
  const hasAdjustment = items.some((it) => it.kind === 'clip' && it.clip.type === 'adjustment');
  const filter = filterParts.join(' ');
  const blend = BLEND[p.blend ?? 'normal'] ?? 'source-over';
  const m = geo.matrix;
  const drawChildren = (ctx: Ctx2D) => {
    if (p.clip) {
      ctx.save();
      ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
      roundRectPath(ctx, { x: 0, y: 0, w: geo.box.w, h: geo.box.h }, p.radius === undefined ? 0 : (evalAnim(p.radius, local) as number));
      ctx.clip();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    for (const it of items) if (!matteSkip(it)) drawItem(r, ctx, it, childEnv, m);
    if (p.clip) ctx.restore();
  };
  const tilt = tiltFor(r, g, local, m, geo.box);
  const lg = layerGrade(g, local);
  if (geo.opacity >= 1 && !filter && !shadow && !post.length && !layerFx.length && !p.mask && !tilt && blend === 'source-over' && !hasAdjustment && !lg) {
    drawChildren(target);
    return;
  }
  const L = r.pool.acquire();
  try {
    drawChildren(L.ctx);
    for (const e of post) {
      L.ctx.save();
      L.ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
      L.ctx.beginPath();
      L.ctx.rect(0, 0, geo.box.w, geo.box.h);
      L.ctx.clip();
      e.fn.postDraw!(L.ctx, e.params, geo.box, effEnv);
      L.ctx.restore();
    }
    if (lg) gradeLayerCanvas(r, L.ctx, { x: 0, y: 0, w: L.canvas.width, h: L.canvas.height }, g, local, env.frame, lg, undefined, m, [geo.box.w, geo.box.h]);
    if (layerFx.length) {
      const lenv = layerEnv(r, local, env, m, geo.box);
      const full = { x: 0, y: 0, w: L.canvas.width, h: L.canvas.height };
      const cb = transformRect(m, 0, 0, geo.box.w, geo.box.h);
      applyLayerFx(r, L.ctx, full, layerFx, lenv, { clip: g, local, frame: env.frame, content: cb, backdrop: target.canvas });
    }
    if (tilt) {
      // children cut to the box (`clip`) stay inside it: warp only that region; otherwise the whole layer
      let rect = { x: 0, y: 0, w: L.canvas.width, h: L.canvas.height };
      if (p.clip && !layerFx.length) {
        const b = transformRect(m, 0, 0, geo.box.w, geo.box.h);
        const x0 = Math.max(0, Math.floor(b.x0) - 2);
        const y0 = Math.max(0, Math.floor(b.y0) - 2);
        rect = { x: x0, y: y0, w: Math.min(L.canvas.width, Math.ceil(b.x1) + 2) - x0, h: Math.min(L.canvas.height, Math.ceil(b.y1) + 2) - y0 };
      }
      if (rect.w > 0 && rect.h > 0) tiltLayer(L.ctx, rect, tilt);
    }
    if (p.mask) applyMask(r, L.ctx, g, local, env, parent);
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalAlpha = geo.opacity;
    target.filter = filter || 'none';
    target.globalCompositeOperation = blend;
    if (shadow) {
      target.shadowColor = shadow.color;
      target.shadowBlur = shadow.blur;
      target.shadowOffsetX = shadow.offsetX;
      target.shadowOffsetY = shadow.offsetY;
    }
    target.drawImage(L.canvas, 0, 0);
    target.restore();
  } finally {
    r.pool.release(L);
  }
}

/**
 * Adjustment layer: its filters act on everything drawn below it so far (lower tracks, earlier clips
 * of its track; inside a group: the group's content). The processed picture is put over the original
 * with the layer's opacity (fades, keyframes), blend mode and mask.
 */
function drawAdjustment(r: FrameRenderer, target: Ctx2D, clip: RClip, local: number, env: DrawEnv, parent?: Mat): void {
  const geo = clipGeometry(r, clip, local, env, parent);
  if (!geo || geo.opacity <= 0) return;
  const p = clip.props;
  const effEnv: EffectEnv = { scale: r.scale, local, frame: env.frame };
  const filterParts: string[] = [];
  const layerFx: LayerFx[] = [];
  const post: Array<{ fn: EffectDef; params: any }> = [];
  for (const [fi, f] of ((p.filters ?? []) as any[]).entries()) {
    if (f.enabled === false) continue;
    const e = reg().effects.get(f.type);
    if (!e) continue;
    const params = evalDeep(f, local);
    if (isGpuEffect(e) || e.layer) layerFx.push({ fn: e, params, i: fi });
    else if (e.postDraw) post.push({ fn: e, params });
    else if (e.filter) {
      const s = e.filter(params, effEnv);
      if (s) filterParts.push(s);
    }
  }
  // a GPU effect chain at the end of the list takes the CSS color filters as its last pass (no CPU filter)
  fuseColorFilters(layerFx, filterParts);
  const lg = layerGrade(clip, local);
  if (!layerFx.length && !filterParts.length && !post.length && !lg) return;
  const W = target.canvas.width;
  const H = target.canvas.height;
  const full = { x: 0, y: 0, w: W, h: H };
  // only GPU effects at full strength: process the picture in place (one upload, one read-back,
  // no copy and no compositing on the CPU)
  if (geo.opacity >= 1 && !p.mask && (p.blend ?? 'normal') === 'normal' && !filterParts.length && !post.length && layerFx.every((e) => isGpuEffect(e.fn))) {
    if (lg) {
      // the color grade and then the GPU filters in one go
      const runs = layerFx.map((fx) =>
        effectRun(fx.fn, fx.params, r.project, `adjustment layer "${clip.id}"`, { width: W, height: H, scale: r.scale }, {
          time: local,
          frame: env.frame,
          progress: clamp01(local / Math.max(1e-9, clip.duration)),
          pxScale: r.scale,
          seed: fxSeed(clipKey(clip), fx.i),
          contentRect: [0, 0, 1, 1],
        }),
      );
      gradeLayerCanvas(r, target, full, clip, local, env.frame, lg, runs, geo.matrix, [geo.box.w, geo.box.h]);
      return;
    }
    applyLayerFx(r, target, full, layerFx, layerEnv(r, local, env, geo.matrix, geo.box), { clip, local, frame: env.frame, content: { x0: 0, y0: 0, x1: W, y1: H } });
    return;
  }
  const L = r.pool.acquire();
  try {
    L.ctx.save();
    L.ctx.setTransform(1, 0, 0, 1, 0, 0);
    L.ctx.globalCompositeOperation = 'copy';
    L.ctx.drawImage(target.canvas, 0, 0);
    L.ctx.restore();
    if (lg) gradeLayerCanvas(r, L.ctx, full, clip, local, env.frame, lg, undefined, geo.matrix, [geo.box.w, geo.box.h]);
    if (layerFx.length) {
      const m = geo.matrix;
      applyLayerFx(r, L.ctx, full, layerFx, layerEnv(r, local, env, m, geo.box), { clip, local, frame: env.frame, content: { x0: 0, y0: 0, x1: W, y1: H } });
    }
    for (const e of post) {
      // drawing effects (vignette …) over the whole box of the layer
      const m = geo.matrix;
      L.ctx.save();
      L.ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
      L.ctx.beginPath();
      L.ctx.rect(0, 0, geo.box.w, geo.box.h);
      L.ctx.clip();
      e.fn.postDraw!(L.ctx, e.params, geo.box, effEnv);
      L.ctx.restore();
    }
    if (p.mask) applyMask(r, L.ctx, clip, local, env, parent);
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalAlpha = geo.opacity;
    target.filter = filterParts.join(' ') || 'none';
    target.globalCompositeOperation = BLEND[p.blend ?? 'normal'] ?? 'source-over';
    target.drawImage(L.canvas, 0, 0);
    target.restore();
  } finally {
    r.pool.release(L);
  }
}
