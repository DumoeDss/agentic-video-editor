// Glow / bloom: a blurred copy of the clip added on top ("lighter"), optionally tinted.
import type { EffectDef } from '../../core/plugin-types.ts';
import { animNum, colorSchema } from '../../core/schema-parts.ts';

const glow: EffectDef = {
  name: 'glow',
  legacy: 'bloom',
  category: 'light',
  description: 'bloom: adds a blurred copy of the clip; radius px, intensity 0..4 (1 = one copy), optional tint color',
  params: {
    radius: animNum('glow radius in pixels', 0).default(18),
    intensity: animNum('0..4', 0, 4).default(1),
    color: colorSchema.optional(),
  },
  spread: (p, env) => p.radius * env.scale * 2.5 + 2,
  layer(ctx, rect, p, env) {
    if (p.intensity <= 0 || p.radius <= 0) return;
    const T = env.scratch();
    try {
      T.ctx.save();
      T.ctx.filter = `blur(${p.radius * env.scale}px)`;
      T.ctx.drawImage(ctx.canvas, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
      T.ctx.restore();
      if (p.color) {
        T.ctx.save();
        T.ctx.globalCompositeOperation = 'source-in';
        T.ctx.fillStyle = p.color;
        T.ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
        T.ctx.restore();
      }
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let k = p.intensity; k > 0; k -= 1) {
        ctx.globalAlpha = Math.min(1, k);
        ctx.drawImage(T.canvas, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
      }
      ctx.restore();
    } finally {
      T.release();
    }
  },
};

export default glow;
