// Per-character / per-word / per-line staggered reveals (逐字 / 逐词 / 逐行出现).
import { z } from 'zod';
import type { TextAnimationDef, TextAnimArgs, UnitStyle } from '../../core/plugin-types.ts';
import { clamp01, stagger } from '../../core/text-anim-util.ts';

const params = {
  /** 0 = all units together, ~0.9 = strictly one after another */
  spread: z.number().min(0).max(0.98).default(0.7),
  /** rise distance in px (negative = drop down) */
  distance: z.number().default(24),
  /** start scale of each unit */
  fromScale: z.number().min(0).default(1),
};

function unitStyle({ progress, index, count, params: p, ease }: TextAnimArgs): UnitStyle {
  const u = stagger(progress, index, count, p.spread);
  const e = ease(u);
  return {
    opacity: clamp01(u * 1.5),
    dy: (1 - e) * p.distance,
    scale: p.fromScale + (1 - p.fromScale) * e,
  };
}

const anims: TextAnimationDef[] = [
  {
    name: 'chars',
    description: 'characters appear one after another (fade + rise); spread/distance/fromScale tune it',
    unit: 'char',
    params,
    defaultDuration: 0.8,
    defaultEase: 'easeOutCubic',
    apply: unitStyle,
  },
  {
    name: 'words',
    description: 'words appear one after another (fade + rise)',
    unit: 'word',
    params,
    defaultDuration: 0.8,
    defaultEase: 'easeOutCubic',
    apply: unitStyle,
  },
  {
    name: 'lines',
    description: 'lines appear one after another (fade + rise)',
    unit: 'line',
    params: { ...params, distance: z.number().default(40), spread: z.number().min(0).max(0.98).default(0.5) },
    defaultDuration: 0.8,
    defaultEase: 'easeOutCubic',
    apply: unitStyle,
  },
];

export default anims;
