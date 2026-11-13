// Iris: B is revealed inside a growing circle (or A shrinks away with mode "close").
// Added as the worked example of "a new transition = one new file + one line in index.ts".
import { z } from 'zod';
import type { TransitionDef } from '../../core/plugin-types.ts';
import { vec2 } from '../../core/schema-parts.ts';

const iris: TransitionDef = {
  name: 'iris',
  legacy: 'circleReveal',
  description: 'circular reveal: "open" grows a circle showing B; "close" shrinks a circle of A; center = [x, y] fractions of the frame; softness in px',
  params: {
    mode: z.enum(['open', 'close']).default('open'),
    center: vec2.default([0.5, 0.5]),
    softness: z.number().min(0).default(0),
  },
  defaultEase: 'easeInOut',
  category: 'wipe',
  render({ ctx, from, to, progress, params, width, height, scale }) {
    const [fx, fy] = params.center as [number, number];
    const cx = fx * width;
    const cy = fy * height;
    // radius that covers the whole frame from the chosen center
    const maxR = Math.max(Math.hypot(cx, cy), Math.hypot(width - cx, cy), Math.hypot(cx, height - cy), Math.hypot(width - cx, height - cy));
    const soft = (params.softness as number) * scale;
    const open = params.mode === 'open';
    const inner = open ? to : from;
    const outer = open ? from : to;
    const p = open ? progress : 1 - progress;
    const r = p * (maxR + soft);
    // draw the inner clip, keep it only inside the circle, then put the outer clip behind it
    ctx.drawImage(inner, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    if (soft > 0) {
      const g = ctx.createRadialGradient(cx, cy, Math.max(0, r - soft), cx, cy, Math.max(0.001, r));
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
    } else {
      ctx.beginPath();
      ctx.rect(0, 0, width, height);
      ctx.arc(cx, cy, Math.max(0, r), 0, Math.PI * 2, true);
      ctx.fillStyle = '#000';
      // even-odd: clears everything outside the circle
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fill('evenodd');
    }
    ctx.globalCompositeOperation = 'destination-over';
    ctx.drawImage(outer, 0, 0);
  },
};

export default iris;
