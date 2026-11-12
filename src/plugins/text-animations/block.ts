// Whole-block text animations (the text moves as one piece).
// For "animOut" the same function runs with progress going 1 -> 0.
import { z } from 'zod';
import type { TextAnimationDef } from '../../core/plugin-types.ts';
import { clamp01 } from '../../core/text-anim-util.ts';

const DIR = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] } as const;

const anims: TextAnimationDef[] = [
  {
    name: 'fade',
    description: 'fade the whole text in/out',
    unit: 'block',
    params: {},
    defaultDuration: 0.5,
    defaultEase: 'easeInOut',
    apply: ({ progress, ease }) => ({ opacity: clamp01(ease(progress)) }),
  },
  {
    name: 'slideUp',
    description: 'fade in while rising by `distance` px (out: sinks while fading)',
    unit: 'block',
    params: { distance: z.number().default(40) },
    defaultDuration: 0.6,
    defaultEase: 'easeOutCubic',
    apply: ({ progress, ease, params }) => {
      const e = ease(progress);
      return { opacity: clamp01(progress * 1.6), dy: (1 - e) * params.distance };
    },
  },
  {
    name: 'slide',
    description: 'fade in while moving `distance` px in `direction` (the direction of motion)',
    unit: 'block',
    params: {
      direction: z.enum(['up', 'down', 'left', 'right']).default('up'),
      distance: z.number().default(80),
    },
    defaultDuration: 0.6,
    defaultEase: 'easeOutCubic',
    apply: ({ progress, ease, params }) => {
      const e = ease(progress);
      const [dx, dy] = DIR[params.direction as keyof typeof DIR];
      return { opacity: clamp01(progress * 1.6), dx: dx * (1 - e) * params.distance, dy: dy * (1 - e) * params.distance };
    },
  },
  {
    name: 'pop',
    description: 'scale up from `from` with a slight overshoot while fading in',
    unit: 'block',
    params: { from: z.number().min(0).default(0.6) },
    defaultDuration: 0.5,
    defaultEase: 'easeOutBack',
    apply: ({ progress, ease, params }) => ({
      opacity: clamp01(progress * 2),
      scale: params.from + (1 - params.from) * ease(progress),
    }),
  },
  {
    name: 'blurIn',
    description: 'go from blurred+transparent to sharp',
    unit: 'block',
    params: { radius: z.number().min(0).default(20) },
    defaultDuration: 0.6,
    defaultEase: 'easeOutCubic',
    apply: ({ progress, ease, params }) => {
      const e = ease(progress);
      return { opacity: clamp01(e), blur: (1 - e) * params.radius };
    },
  },
];

export default anims;
