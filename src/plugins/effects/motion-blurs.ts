// Directional (linear) and zoom (radial) blur of the clip's own layer. For blur that follows the
// actual movement of a clip, use the clip's "motionBlur" field (sub-frame sampling) instead.
import { z } from 'zod';
import type { EffectDef } from '../../core/plugin-types.ts';
import { anim, animNum, vec2 } from '../../core/schema-parts.ts';

const directionalBlur: EffectDef = {
  name: 'directionalBlur',
  category: 'blur',
  description: 'linear motion blur: smears the clip `distance` px along `angle` degrees (`samples` copies)',
  params: {
    angle: animNum('direction in degrees').default(0),
    distance: animNum('length in pixels', 0).default(24),
    samples: z.number().int().min(2).max(64).default(12),
  },
  spread: (p, env) => (p.distance * env.scale) / 2 + 2,
  layer(ctx, rect, p, env) {
    const d = p.distance * env.scale;
    if (d < 0.5) return;
    const T = env.scratch();
    try {
      T.ctx.drawImage(ctx.canvas, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
      const cx = Math.cos((p.angle * Math.PI) / 180);
      const cy = Math.sin((p.angle * Math.PI) / 180);
      ctx.save();
      ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1 / p.samples;
      for (let i = 0; i < p.samples; i++) {
        const o = (i / (p.samples - 1) - 0.5) * d;
        ctx.drawImage(T.canvas, rect.x, rect.y, rect.w, rect.h, rect.x + o * cx, rect.y + o * cy, rect.w, rect.h);
      }
      ctx.restore();
    } finally {
      T.release();
    }
  },
};

const zoomBlur: EffectDef = {
  name: 'zoomBlur',
  legacy: 'zoomBurst',
  category: 'blur',
  description: 'radial (zoom) blur around `center` (fractions of the clip box); `amount` = scale spread, e.g. 0.15',
  params: {
    amount: animNum('scale spread, 0..1', 0, 1).default(0.15),
    center: anim(vec2, '[x, y] as fractions of the clip box').default([0.5, 0.5]),
    samples: z.number().int().min(2).max(64).default(12),
  },
  spread: (p, env) => Math.max(env.scale * 200 * p.amount, 2),
  layer(ctx, rect, p, env) {
    if (p.amount <= 0) return;
    const m = env.matrix;
    const bx = p.center[0] * env.box.w;
    const by = p.center[1] * env.box.h;
    const cx = m[0] * bx + m[2] * by + m[4];
    const cy = m[1] * bx + m[3] * by + m[5];
    const T = env.scratch();
    try {
      T.ctx.drawImage(ctx.canvas, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
      ctx.save();
      ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 1 / p.samples;
      for (let i = 0; i < p.samples; i++) {
        const s = 1 + (i / (p.samples - 1)) * p.amount;
        ctx.setTransform(s, 0, 0, s, cx * (1 - s), cy * (1 - s));
        ctx.drawImage(T.canvas, 0, 0);
      }
      ctx.restore();
    } finally {
      T.release();
    }
  },
};

export default [directionalBlur, zoomBlur];
