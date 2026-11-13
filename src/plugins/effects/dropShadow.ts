// Drop shadow behind the clip's opaque pixels (works for any clip type, including PNGs with alpha).
import type { EffectDef } from '../../core/plugin-types.ts';
import { animColor, animNum } from '../../core/schema-parts.ts';

const dropShadow: EffectDef = {
  name: 'dropShadow',
  category: 'stylize',
  description: 'drop shadow; offsetX/offsetY/blur in canvas pixels',
  params: {
    color: animColor().default('rgba(0,0,0,0.5)'),
    blur: animNum('blur radius in pixels', 0).default(16),
    offsetX: animNum('pixels').default(0),
    offsetY: animNum('pixels').default(8),
  },
  // canvas shadow (fast path); CSS drop-shadow filter only if a clip has several shadows
  shadow: (p, env) => ({ color: p.color, blur: p.blur * env.scale, offsetX: p.offsetX * env.scale, offsetY: p.offsetY * env.scale }),
  filter: (p, env) => `drop-shadow(${p.offsetX * env.scale}px ${p.offsetY * env.scale}px ${p.blur * env.scale}px ${p.color})`,
  spread: (p, env) => (Math.abs(p.offsetX) + Math.abs(p.offsetY) + p.blur * 3) * env.scale,
};

export default dropShadow;
