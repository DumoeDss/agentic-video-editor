// Camera shake / jitter: smooth deterministic noise on position and rotation (no randomness at
// render time: the same clip time and seed always give the same offset). Put it on a group to shake a scene.
import { z } from 'zod';
import type { EffectDef } from '../../core/plugin-types.ts';
import { animNum } from '../../core/schema-parts.ts';
import { rand01 } from '../../core/random.ts';

/** Smooth value noise in [-1, 1]. */
function noise(t: number, seed: number, channel: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const a = rand01('shake', seed, channel, i) * 2 - 1;
  const b = rand01('shake', seed, channel, i + 1) * 2 - 1;
  const s = f * f * (3 - 2 * f);
  return a + (b - a) * s;
}

const shake: EffectDef = {
  name: 'shake',
  category: 'motion',
  description: 'deterministic shake: offsets the clip by up to `amount` px and `rotation` degrees, `frequency` changes per second, `seed`',
  params: {
    amount: animNum('maximum offset in pixels').default(8),
    rotation: animNum('maximum rotation in degrees').default(0),
    frequency: z.number().positive().default(12),
    seed: z.number().default(1),
  },
  offset(p, env) {
    const t = env.local * p.frequency;
    return { dx: p.amount * noise(t, p.seed, 0), dy: p.amount * noise(t, p.seed, 1), rotate: p.rotation * noise(t, p.seed, 2) };
  },
};

export default shake;
