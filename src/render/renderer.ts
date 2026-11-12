// The frame renderer: renderFrame(ctx, project, frame) draws one frame. It is a pure function of
// (project, frame, decoded media): no clocks, no randomness, no CSS animation. Used by both the
// headless export page and the preview page.
import { reg } from '../core/hub.ts';
import { clamp01, evalAnim, evalDeep } from '../core/anim.ts';
import { IDENTITY, rotateDeg, scale as scaleM, transformRect, translate, type Mat } from '../core/affine.ts';
import { groupContentFrame, itemsAt, trackItemsAt, type DrawItem } from '../core/timeline.ts';
import type { Ctx2D, DrawEnv, EffectDef, EffectEnv, MediaAccess, UnitStyle } from '../core/plugin-types.ts';
import type { Box, RClip, RProject } from '../core/types.ts';
import { roundRectPath } from './draw-utils.ts';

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
}

export function createFrameRenderer(project: RProject, media: MediaAccess, scale: number): FrameRenderer {
  const w = Math.max(2, Math.round(project.width * scale));
  const h = Math.max(2, Math.round(project.height * scale));
  const m = newCanvas(8, 8);
  return { project, scale, pool: new LayerPool(w, h), measure: ctx2d(m), media };
}

export { outputSizeFor as outputSize } from './size.ts';

/** Draw `frame` into `ctx` (whose canvas must have the renderer's output size). */
export function renderFrame(r: FrameRenderer, ctx: Ctx2D, frame: number): void {
  const p = r.project;
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  if (r.pool.width !== W || r.pool.height !== H) r.pool = new LayerPool(W, H);
  const env: DrawEnv = { project: p, scale: r.scale, frame, time: frame / p.fps, media: r.media, measure: r.measure };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = p.background;
  ctx.fillRect(0, 0, W, H);
  for (const t of p.tracks) {
    if (t.type !== 'visual' || t.hidden) continue;
    for (const it of trackItemsAt(t, frame, p.fps)) drawItem(r, ctx, it, env);
  }
  ctx.restore();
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
    O.ctx.save();
    def.render({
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
  const pos = (p.position === undefined ? [r.project.width / 2, r.project.height / 2] : evalAnim(p.position, local)) as [number, number];
  const anchor = (p.anchor === undefined ? [0.5, 0.5] : evalAnim(p.anchor, local)) as [number, number];
  const sc = p.scale === undefined ? 1 : (evalAnim(p.scale, local) as number | [number, number]);
  let sx = Array.isArray(sc) ? sc[0] : sc;
  let sy = Array.isArray(sc) ? sc[1] : sc;
  if (p.flipX) sx = -sx;
  if (p.flipY) sy = -sy;
  const bs = block?.scale ?? 1;
  const rot = (p.rotation === undefined ? 0 : (evalAnim(p.rotation, local) as number)) + (block?.rotate ?? 0);
  let m: Mat = parent ?? scaleM(IDENTITY, r.scale, r.scale);
  m = translate(m, pos[0] + (block?.dx ?? 0), pos[1] + (block?.dy ?? 0));
  if (rot) m = rotateDeg(m, rot);
  m = scaleM(m, sx * bs, sy * bs);
  m = translate(m, -anchor[0] * box.w, -anchor[1] * box.h);
  return { box, matrix: m, opacity, block };
}

function drawClip(r: FrameRenderer, target: Ctx2D, clip: RClip, local: number, env: DrawEnv, parent?: Mat): void {
  const def = reg().clipTypes.require(clip.type);
  if (def.track !== 'visual') return; // audio clips inside groups
  if (clip.children) {
    drawGroup(r, target, clip, local, env, parent);
    return;
  }
  const g = clipGeometry(r, clip, local, env, parent);
  if (!g || g.opacity <= 0) return;
  const { box, matrix: m, opacity, block } = g;
  const p = clip.props;
  const effEnv: EffectEnv = { scale: r.scale, local, frame: env.frame };

  // ---- filters / effects
  const filterParts: string[] = [];
  let spread = 0;
  const post: Array<{ fn: EffectDef; params: any }> = [];
  let shadow: { color: string; blur: number; offsetX: number; offsetY: number } | null = null;
  for (const f of (p.filters ?? []) as any[]) {
    const e = reg().effects.get(f.type);
    if (!e) continue;
    const params = evalDeep(f, local);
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
  }
  if (block?.blur && block.blur > 0) {
    filterParts.push(`blur(${block.blur * r.scale}px)`);
    spread += block.blur * r.scale * 3;
  }
  const filter = filterParts.join(' ');
  const blend = BLEND[p.blend ?? 'normal'] ?? 'source-over';
  // shadows always need isolation: a shadow drawn inside the clip's own clip path would be cut off
  const isolate = shadow !== null || ((!def.singleDraw || post.length > 0) && (opacity < 1 || filter !== '' || blend !== 'source-over'));

  const drawContent = (ctx: Ctx2D) => {
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    if (def.clipToBox) {
      roundRectPath(ctx, { x: 0, y: 0, w: box.w, h: box.h }, p.radius === undefined ? 0 : (evalAnim(p.radius, local) as number));
      ctx.clip();
    }
    def.draw(ctx, clip, local, box, env);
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
  const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const L = r.pool.acquire();
  try {
    L.ctx.save();
    drawContent(L.ctx);
    L.ctx.restore();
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
    r.pool.release(L, rect);
  }
}

/**
 * A group draws its children (evaluated at the group's content frame) through its own matrix.
 * Opacity < 1, filters, blend or a shadow make it one isolated layer, so the scene fades/filters as a
 * whole; otherwise children are drawn straight into the target (identical to ungrouped clips).
 */
function drawGroup(r: FrameRenderer, target: Ctx2D, g: RClip, local: number, env: DrawEnv, parent?: Mat): void {
  const geo = clipGeometry(r, g, local, env, parent);
  if (!geo || geo.opacity <= 0) return;
  const fps = r.project.fps;
  const f = groupContentFrame(g, local, fps);
  const items = itemsAt(g.children!, f, fps);
  if (!items.length) return;
  const childEnv: DrawEnv = { ...env, frame: f, time: f / fps };
  const p = g.props;
  const effEnv: EffectEnv = { scale: r.scale, local, frame: env.frame };
  const filterParts: string[] = [];
  const post: Array<{ fn: EffectDef; params: any }> = [];
  let shadow: { color: string; blur: number; offsetX: number; offsetY: number } | null = null;
  for (const fx of (p.filters ?? []) as any[]) {
    const e = reg().effects.get(fx.type);
    if (!e) continue;
    const params = evalDeep(fx, local);
    if (e.shadow && !shadow) {
      shadow = e.shadow(params, effEnv);
      continue;
    }
    if (e.filter) {
      const s = e.filter(params, effEnv);
      if (s) filterParts.push(s);
    }
    if (e.postDraw) post.push({ fn: e, params });
  }
  const filter = filterParts.join(' ');
  const blend = BLEND[p.blend ?? 'normal'] ?? 'source-over';
  if (geo.opacity >= 1 && !filter && !shadow && !post.length && blend === 'source-over') {
    for (const it of items) drawItem(r, target, it, childEnv, geo.matrix);
    return;
  }
  const L = r.pool.acquire();
  try {
    for (const it of items) drawItem(r, L.ctx, it, childEnv, geo.matrix);
    const m = geo.matrix;
    for (const e of post) {
      L.ctx.save();
      L.ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
      L.ctx.beginPath();
      L.ctx.rect(0, 0, geo.box.w, geo.box.h);
      L.ctx.clip();
      e.fn.postDraw!(L.ctx, e.params, geo.box, effEnv);
      L.ctx.restore();
    }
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

