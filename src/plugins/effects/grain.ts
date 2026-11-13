// Film grain: noise that changes every frame but is the same for the same frame number and seed.
import { z } from 'zod';
import type { EffectDef } from '../../core/plugin-types.ts';
import { animNum } from '../../core/schema-parts.ts';
import { hash32, rng } from '../../core/random.ts';

const tiles = new Map<string, HTMLCanvasElement>();

/** A 256×256 noise tile for (seed, frame): deterministic. */
function tile(seed: number, frame: number, mono: boolean): HTMLCanvasElement {
  const key = `${seed}|${frame}|${mono}`;
  let c = tiles.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const img = ctx.createImageData(256, 256);
  const r = rng(hash32('grain', seed, frame));
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.floor(r() * 256);
    img.data[i] = v;
    img.data[i + 1] = mono ? v : Math.floor(r() * 256);
    img.data[i + 2] = mono ? v : Math.floor(r() * 256);
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  if (tiles.size > 16) tiles.clear();
  tiles.set(key, c);
  return c;
}

const grain: EffectDef = {
  name: 'grain',
  legacy: 'filmGrain',
  category: 'film',
  description: 'film grain / noise, deterministic per frame number and seed; amount 0..1, size (grain size px), mono',
  params: {
    amount: animNum('0..1', 0, 1).default(0.15),
    size: z.number().min(0.5).max(8).default(1),
    seed: z.number().default(0),
    mono: z.boolean().default(true),
  },
  layer(ctx, rect, p, env) {
    if (p.amount <= 0) return;
    const T = env.scratch();
    try {
      const pat = T.ctx.createPattern(tile(p.seed, env.frame, p.mono), 'repeat')!;
      const s = p.size * env.scale;
      pat.setTransform(new DOMMatrix().scaleSelf(s, s));
      T.ctx.save();
      T.ctx.imageSmoothingEnabled = false;
      T.ctx.fillStyle = pat;
      T.ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      // grain only where the clip has pixels
      T.ctx.globalCompositeOperation = 'destination-in';
      T.ctx.drawImage(ctx.canvas, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
      T.ctx.restore();
      ctx.save();
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = p.amount;
      ctx.drawImage(T.canvas, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
      ctx.restore();
    } finally {
      T.release();
    }
  },
};

export default grain;
