// Slide: the incoming clip slides in (push / cover / reveal).
import { z } from 'zod';
import type { TransitionDef } from '../../core/plugin-types.ts';

const DIRS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] } as const;

const slide: TransitionDef = {
  name: 'slide',
  legacy: 'push',
  description:
    'slide in the direction of motion. mode "push": both move; "cover": B slides over A; "reveal": A slides away uncovering B',
  params: {
    direction: z.enum(['left', 'right', 'up', 'down']).default('left'),
    mode: z.enum(['push', 'cover', 'reveal']).default('push'),
  },
  defaultEase: 'easeInOut',
  category: 'push',
  render({ ctx, from, to, progress, params, width, height }) {
    const [dx, dy] = DIRS[params.direction as keyof typeof DIRS];
    const W = dx * width;
    const H = dy * height;
    const mode = params.mode as 'push' | 'cover' | 'reveal';
    const p = progress;
    if (mode === 'reveal') {
      ctx.drawImage(to, 0, 0);
      ctx.drawImage(from, W * p, H * p);
      return;
    }
    if (mode === 'push') ctx.drawImage(from, W * p, H * p);
    else ctx.drawImage(from, 0, 0);
    ctx.drawImage(to, -W * (1 - p), -H * (1 - p));
  },
};

export default slide;
