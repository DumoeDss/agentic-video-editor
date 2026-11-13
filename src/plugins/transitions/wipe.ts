// Wipe: a moving edge reveals the incoming clip, optionally with a soft edge.
import { z } from 'zod';
import type { TransitionDef } from '../../core/plugin-types.ts';

const wipe: TransitionDef = {
  name: 'wipe',
  legacy: 'softWipe',
  description: 'a straight edge travels across the frame revealing B; direction = where the edge moves; softness in px',
  params: {
    direction: z.enum(['left', 'right', 'up', 'down']).default('right'),
    softness: z.number().min(0).default(0),
  },
  defaultEase: 'easeInOut',
  category: 'wipe',
  render({ ctx, from, to, progress, params, width, height, scale }) {
    const dir = params.direction as 'left' | 'right' | 'up' | 'down';
    const horizontal = dir === 'left' || dir === 'right';
    const len = horizontal ? width : height;
    const soft = params.softness * scale;
    // position of the edge along the travel axis, measured from where the wipe starts
    const e = -soft / 2 + progress * (len + soft);
    // draw B, keep only the revealed part, then put A behind it
    ctx.drawImage(to, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    if (soft <= 0) {
      ctx.beginPath();
      if (dir === 'right') ctx.rect(0, 0, e, height);
      else if (dir === 'left') ctx.rect(width - e, 0, e, height);
      else if (dir === 'down') ctx.rect(0, 0, width, e);
      else ctx.rect(0, height - e, width, e);
      ctx.fillStyle = '#000';
      ctx.fill();
      // destination-in with a path only affects covered pixels: clear the rest explicitly
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      if (dir === 'right') ctx.rect(e, 0, width - e, height);
      else if (dir === 'left') ctx.rect(0, 0, width - e, height);
      else if (dir === 'down') ctx.rect(0, e, width, height - e);
      else ctx.rect(0, 0, width, height - e);
      ctx.fill();
    } else {
      let g: CanvasGradient;
      if (dir === 'right') g = ctx.createLinearGradient(e - soft / 2, 0, e + soft / 2, 0);
      else if (dir === 'left') g = ctx.createLinearGradient(width - e + soft / 2, 0, width - e - soft / 2, 0);
      else if (dir === 'down') g = ctx.createLinearGradient(0, e - soft / 2, 0, e + soft / 2);
      else g = ctx.createLinearGradient(0, height - e + soft / 2, 0, height - e - soft / 2);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.globalCompositeOperation = 'destination-over';
    ctx.drawImage(from, 0, 0);
  },
};

export default wipe;
