// Typewriter: characters appear instantly one at a time (out: deleted from the end).
import { z } from 'zod';
import type { TextAnimationDef } from '../../core/plugin-types.ts';

const typewriter: TextAnimationDef = {
  name: 'typewriter',
  description:
    'characters pop in one at a time without fading; set `cps` (chars per second) instead of duration to type at a fixed speed',
  unit: 'char',
  params: { cps: z.number().positive().optional() },
  defaultDuration: 1,
  defaultEase: 'linear',
  durationFor: (p, count) => (p.cps ? count / p.cps : undefined),
  apply: ({ progress, index, count, ease }) => {
    const shown = Math.floor(ease(progress) * count + 1e-6);
    return { visible: index < shown };
  },
};

export default typewriter;
