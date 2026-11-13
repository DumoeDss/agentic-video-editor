// Pixelate: the clip in square blocks of `size` px.
import type { EffectDef } from '../../core/plugin-types.ts';
import { animNum } from '../../core/schema-parts.ts';

let small: HTMLCanvasElement | null = null;

const pixelate: EffectDef = {
  name: 'pixelate',
  legacy: 'mosaic',
  category: 'stylize',
  description: 'mosaic of square blocks `size` px wide (animate size down to 1 to resolve the picture)',
  params: { size: animNum('block size in pixels', 1).default(12) },
  layer(ctx, rect, p, env) {
    const s = Math.max(1, p.size * env.scale);
    if (s <= 1.01) return;
    const w = Math.max(1, Math.ceil(rect.w / s));
    const h = Math.max(1, Math.ceil(rect.h / s));
    small ??= document.createElement('canvas');
    small.width = w;
    small.height = h;
    const sctx = small.getContext('2d', { willReadFrequently: true })!;
    sctx.clearRect(0, 0, w, h);
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(ctx.canvas, rect.x, rect.y, rect.w, rect.h, 0, 0, w, h);
    ctx.save();
    ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, w, h, rect.x, rect.y, w * s, h * s);
    ctx.restore();
  },
};

export default pixelate;
