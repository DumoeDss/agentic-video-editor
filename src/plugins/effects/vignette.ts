// Vignette: darkens the edges of the clip box. Example of a `postDraw` effect
// (custom drawing over the clip content instead of a CSS filter).
import { z } from 'zod';
import type { EffectDef } from '../../core/plugin-types.ts';
import { animNum, colorSchema } from '../../core/schema-parts.ts';

const vignette: EffectDef = {
  name: 'vignette',
  legacy: 'lensVignette',
  category: 'lens',
  description: 'darken the edges of the clip; amount 0..1 (opacity at the corners), size 0..1 (where darkening starts)',
  params: {
    amount: animNum('0..1', 0, 1).default(0.5),
    size: z.number().min(0).max(1).default(0.55),
    color: colorSchema.default('#000000'),
  },
  postDraw(ctx, p, box) {
    const cx = box.w / 2;
    const cy = box.h / 2;
    const r = Math.hypot(cx, cy);
    const g = ctx.createRadialGradient(cx, cy, r * p.size, cx, cy, r);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, p.color);
    ctx.save();
    ctx.globalAlpha *= p.amount;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, box.w, box.h);
    ctx.restore();
  },
};

export default vignette;
