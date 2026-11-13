// Zoom: A scales and fades out while B scales into place and fades in.
import { z } from 'zod';
import type { TransitionDef } from '../../core/plugin-types.ts';

const zoom: TransitionDef = {
  name: 'zoom',
  description: 'zoom through: "in" = push into the frame (A grows, B grows from smaller); "out" = the reverse; amount = scale delta',
  params: {
    mode: z.enum(['in', 'out']).default('in'),
    amount: z.number().min(0).max(4).default(0.3),
  },
  defaultEase: 'easeInOut',
  category: 'zoom',
  render({ ctx, from, to, progress, params, width, height }) {
    const k = params.amount as number;
    const dirIn = params.mode === 'in';
    const sA = dirIn ? 1 + k * progress : 1 - (k / (1 + k)) * progress;
    const sB = dirIn ? 1 / (1 + k) + (1 - 1 / (1 + k)) * progress : 1 + k * (1 - progress);
    const draw = (img: HTMLCanvasElement, s: number) => {
      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.scale(s, s);
      ctx.translate(-width / 2, -height / 2);
      ctx.drawImage(img, 0, 0);
      ctx.restore();
    };
    ctx.globalAlpha = 1 - progress;
    draw(from, sA);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = progress;
    draw(to, sB);
  },
};

export default zoom;
