// Dip to black (or any color): A fades to the color, then B fades in from it.
import { z } from 'zod';
import type { TransitionDef } from '../../core/plugin-types.ts';
import { colorSchema } from '../../core/schema-parts.ts';

const fadeBlack: TransitionDef = {
  name: 'fadeBlack',
  description: 'dip to a color (default black): A fades out to the color during the first half, B fades in during the second half',
  params: {
    color: colorSchema.default('#000000'),
    /** fraction of the window that stays fully on the color, 0..0.9 */
    hold: z.number().min(0).max(0.9).default(0),
  },
  defaultEase: 'linear',
  category: 'basic',
  render({ ctx, from, to, progress, params, width, height }) {
    ctx.fillStyle = params.color;
    ctx.fillRect(0, 0, width, height);
    const h = params.hold as number;
    const a = (1 - h) / 2; // length of each fade half
    if (progress < a) {
      ctx.globalAlpha = 1 - progress / a;
      ctx.drawImage(from, 0, 0);
    } else if (progress > 1 - a) {
      ctx.globalAlpha = (progress - (1 - a)) / a;
      ctx.drawImage(to, 0, 0);
    }
  },
};

export default fadeBlack;
