// Text animations with more control:
//  - scramble: characters show random glyphs and "decode" one after another (deterministic)
//  - custom:   your own start values (opacity, offset, scale, rotation, blur), unit, order and stagger
import { z } from 'zod';
import type { TextAnimationDef, UnitStyle } from '../../core/plugin-types.ts';
import { clamp01, stagger } from '../../core/text-anim-util.ts';
import { obj } from '../../core/schema-parts.ts';
import { rand01 } from '../../core/random.ts';

const scramble: TextAnimationDef = {
  name: 'scramble',
  description: 'decode: each character cycles through random `charset` glyphs (`rate` per second) until it resolves; spread = stagger',
  unit: 'char',
  params: {
    charset: z.string().min(1).default('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+=?'),
    rate: z.number().positive().default(24),
    spread: z.number().min(0).max(0.98).default(0.75),
    seed: z.number().default(0),
    /** hide characters until they start scrambling */
    reveal: z.boolean().default(false),
  },
  defaultDuration: 1.2,
  defaultEase: 'linear',
  apply: ({ progress, index, count, params: p, time }) => {
    const u = stagger(progress, index, count, p.spread);
    if (u >= 1) return {};
    const started = clamp01(progress * count - index) > 0 || !p.reveal;
    if (!started) return { visible: false };
    const k = Math.floor(rand01('scramble', p.seed, index, Math.floor(time * p.rate)) * p.charset.length);
    return { char: [...p.charset][k] ?? p.charset[0] };
  },
};

const from = obj({
  opacity: z.number().min(0).max(1).optional(),
  dx: z.number().optional(),
  dy: z.number().optional(),
  scale: z.number().min(0).optional(),
  rotate: z.number().optional(),
  blur: z.number().min(0).optional(),
});

/** Index order of units: forward, reverse, from the center out, from the edges in, or shuffled. */
function ordered(index: number, count: number, order: string, seed: number): number {
  if (order === 'reverse') return count - 1 - index;
  if (order === 'center' || order === 'edges') {
    const mid = (count - 1) / 2;
    const d = Math.abs(index - mid);
    const rank = Math.round(d * 2) / 2; // 0 for the middle
    const max = Math.ceil(mid);
    return order === 'center' ? Math.min(count - 1, rank) : Math.max(0, max - rank);
  }
  if (order === 'random') {
    // deterministic shuffle: rank of this unit's hash among all units
    const h = rand01('order', seed, index);
    let rank = 0;
    for (let i = 0; i < count; i++) if (rand01('order', seed, i) < h) rank++;
    return rank;
  }
  return index;
}

const custom: TextAnimationDef = {
  name: 'custom',
  description:
    'per unit (`unit`: char / word / line) from your `from` values {opacity, dx, dy, scale, rotate, blur} to rest; `order`: forward / reverse / center / edges / random; `spread` = stagger',
  unit: 'char',
  unitFrom: (p) => p.unit,
  params: {
    unit: z.enum(['char', 'word', 'line']).default('char'),
    from: from.default({ opacity: 0, dy: 30 }),
    order: z.enum(['forward', 'reverse', 'center', 'edges', 'random']).default('forward'),
    spread: z.number().min(0).max(0.98).default(0.6),
    seed: z.number().default(0),
  },
  defaultDuration: 0.8,
  defaultEase: 'easeOutCubic',
  apply: ({ progress, index, count, params: p, ease }): UnitStyle => {
    const i = ordered(index, count, p.order, p.seed);
    const e = ease(stagger(progress, i, count, p.spread));
    const f = p.from;
    return {
      opacity: f.opacity === undefined ? 1 : f.opacity + (1 - f.opacity) * clamp01(e),
      dx: (1 - e) * (f.dx ?? 0),
      dy: (1 - e) * (f.dy ?? 0),
      scale: f.scale === undefined ? 1 : f.scale + (1 - f.scale) * e,
      rotate: (1 - e) * (f.rotate ?? 0),
      blur: (1 - e) * (f.blur ?? 0),
    };
  },
};

export default [scramble, custom];
