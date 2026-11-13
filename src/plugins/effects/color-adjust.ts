// Basic color adjustments implemented with canvas CSS filters.
// `value` is animatable: a number or keyframes [{t, v, ease}].
import type { EffectDef } from '../../core/plugin-types.ts';
import { animNum } from '../../core/schema-parts.ts';

const simple = (name: string, cssFn: string, description: string, unit = ''): EffectDef => ({
  name,
  category: 'color',
  description,
  params: { value: animNum(`the ${name} amount`, 0) },
  filter: (p) => `${cssFn}(${p.value}${unit})`,
});

const effects: EffectDef[] = [
  simple('brightness', 'brightness', 'brightness multiplier: 1 = unchanged, 0 = black, 1.3 = 30% brighter'),
  simple('contrast', 'contrast', 'contrast multiplier: 1 = unchanged, 0 = flat gray, 1.3 = punchier'),
  simple('saturation', 'saturate', 'saturation multiplier: 1 = unchanged, 0 = grayscale, 1.5 = vivid'),
  simple('grayscale', 'grayscale', 'grayscale amount 0..1'),
  simple('sepia', 'sepia', 'sepia amount 0..1'),
  simple('invert', 'invert', 'invert amount 0..1'),
  {
    name: 'hueRotate',
    category: 'color',
    description: 'rotate hue by `value` degrees',
    params: { value: animNum('degrees') },
    filter: (p) => `hue-rotate(${p.value}deg)`,
  },
];

export default effects;
