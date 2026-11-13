// Motion trail (echo): fading copies of the clip at earlier moments follow it as it moves. Drawn by
// the renderer from the clip's own timeline (local − k × interval), so it needs no history: any
// frame renders the same whether the render starts there or the preview jumps to it.
import type { EffectDef } from '../../core/plugin-types.ts';
import { P } from '../../core/param-meta.ts';

const motionTrail: EffectDef = {
  name: 'motionTrail',
  category: 'motion',
  description: 'motion trail: fading copies of the clip at earlier moments trail behind it while it moves (count, time between copies, fade per copy); works on clips and groups',
  params: {
    count: P.int('number of trailing copies', 5, 1, 24),
    interval: P.num('time between copies', 0.04, 0.005, 1, { ui: [0.01, 0.2], unit: 's' }),
    decay: P.num('opacity kept from one copy to the next', 0.55, 0.05, 0.98),
  },
  echo: (p) => ({ count: p.count, interval: p.interval, decay: p.decay }),
};

export default motionTrail;
