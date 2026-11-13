// Gaussian blur. `radius` is in canvas pixels (scaled with the render scale) and animatable.
import type { EffectDef } from '../../core/plugin-types.ts';
import { animNum } from '../../core/schema-parts.ts';

const blur: EffectDef = {
  name: 'blur',
  legacy: 'softBlur',
  category: 'blur',
  description: 'gaussian blur; radius in canvas pixels (animatable)',
  params: { radius: animNum('blur radius in pixels', 0) },
  filter: (p, env) => (p.radius > 0 ? `blur(${p.radius * env.scale}px)` : ''),
  spread: (p, env) => p.radius * env.scale * 3,
};

export default blur;
