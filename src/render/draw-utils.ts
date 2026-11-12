// Canvas helpers shared by clip-type plugins. Browser-only at call time (no DOM access at import).
import { evalAnim, isKeyframed } from '../core/anim.ts';
import type { Box } from '../core/types.ts';
import type { Ctx2D } from '../core/plugin-types.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Rectangle (in box coordinates) where a source of size sw x sh is drawn for a fit mode. */
export function fitRect(fit: string, box: Box, sw: number, sh: number): Rect {
  if (fit === 'fill') return { x: 0, y: 0, w: box.w, h: box.h };
  let s: number;
  if (fit === 'contain') s = Math.min(box.w / sw, box.h / sh);
  else if (fit === 'none') s = 1;
  else s = Math.max(box.w / sw, box.h / sh); // cover
  const w = sw * s;
  const h = sh * s;
  return { x: (box.w - w) / 2, y: (box.h - h) / 2, w, h };
}

export function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, x1 - x), h: Math.max(0, y1 - y) };
}

export function roundRectPath(ctx: Ctx2D, r: Rect, radius: number): void {
  ctx.beginPath();
  const rad = Math.max(0, Math.min(radius, r.w / 2, r.h / 2));
  if (rad > 0) ctx.roundRect(r.x, r.y, r.w, r.h, rad);
  else ctx.rect(r.x, r.y, r.w, r.h);
}

/**
 * Turn a paint (animatable color, or gradient object) into a fillStyle for a box.
 * Gradient geometry follows CSS: linear angle 0 = to top, 90 = to right, 180 = to bottom.
 */
export function makePaint(ctx: Ctx2D, paint: any, local: number, box: Box): string | CanvasGradient {
  if (paint === undefined || paint === null) return 'rgba(0,0,0,0)';
  if (typeof paint === 'string' || isKeyframed(paint)) return evalAnim(paint, local) as string;
  if (paint.type === 'linear') {
    const angle = ((paint.angle === undefined ? 180 : (evalAnim(paint.angle, local) as number)) * Math.PI) / 180;
    const dx = Math.sin(angle);
    const dy = -Math.cos(angle);
    const len = Math.abs(box.w * dx) + Math.abs(box.h * dy);
    const cx = box.w / 2;
    const cy = box.h / 2;
    const g = ctx.createLinearGradient(cx - (dx * len) / 2, cy - (dy * len) / 2, cx + (dx * len) / 2, cy + (dy * len) / 2);
    for (const s of paint.stops) g.addColorStop(s.offset, evalAnim(s.color, local) as string);
    return g;
  }
  if (paint.type === 'radial') {
    const c = paint.center === undefined ? [0.5, 0.5] : (evalAnim(paint.center, local) as [number, number]);
    const cx = c[0] * box.w;
    const cy = c[1] * box.h;
    const far = Math.max(Math.hypot(cx, cy), Math.hypot(box.w - cx, cy), Math.hypot(cx, box.h - cy), Math.hypot(box.w - cx, box.h - cy));
    const rf = paint.radius === undefined ? 1 : (evalAnim(paint.radius, local) as number);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(0.0001, far * rf));
    for (const s of paint.stops) g.addColorStop(s.offset, evalAnim(s.color, local) as string);
    return g;
  }
  return 'rgba(0,0,0,0)';
}

function naturalSize(s: CanvasImageSource, fallbackW: number, fallbackH: number): [number, number] {
  const any = s as any;
  if (typeof any.videoWidth === 'number' && any.videoWidth > 0) return [any.videoWidth, any.videoHeight];
  if (typeof any.naturalWidth === 'number' && any.naturalWidth > 0) return [any.naturalWidth, any.naturalHeight];
  if (typeof any.width === 'number' && any.width > 0) return [any.width, any.height];
  return [fallbackW, fallbackH];
}

/**
 * Draw a media source (image / video frame) into the box with crop, fit and corner radius.
 * srcW/srcH are the media's logical size (used for fit); the source's actual pixel size may differ
 * (e.g. SVGs rasterized larger, or a downscaled preview frame).
 */
export function drawMedia(
  ctx: Ctx2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  props: Record<string, any>,
  local: number,
  box: Box,
): void {
  const crop = props.crop ?? {};
  const l = crop.left === undefined ? 0 : (evalAnim(crop.left, local) as number);
  const t = crop.top === undefined ? 0 : (evalAnim(crop.top, local) as number);
  const r = crop.right === undefined ? 0 : (evalAnim(crop.right, local) as number);
  const b = crop.bottom === undefined ? 0 : (evalAnim(crop.bottom, local) as number);
  const sx = l * srcW;
  const sy = t * srcH;
  const sw = srcW * (1 - l - r);
  const sh = srcH * (1 - t - b);
  if (sw <= 0.5 || sh <= 0.5) return;
  const dest = fitRect(props.fit ?? 'cover', box, sw, sh);
  const region = intersect(dest, { x: 0, y: 0, w: box.w, h: box.h });
  if (region.w <= 0 || region.h <= 0) return;
  const radius = props.radius === undefined ? 0 : (evalAnim(props.radius, local) as number);
  ctx.save();
  roundRectPath(ctx, region, radius);
  ctx.clip();
  const [nw, nh] = naturalSize(source, srcW, srcH);
  const kx = nw / srcW;
  const ky = nh / srcH;
  ctx.drawImage(source, sx * kx, sy * ky, sw * kx, sh * ky, dest.x, dest.y, dest.w, dest.h);
  ctx.restore();
}
