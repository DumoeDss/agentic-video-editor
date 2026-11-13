// Clock wipe: a hand sweeps around a center revealing B (several blades = a fan).
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'radialWipe',
  description: 'a clock hand sweeps around `center` revealing B; `blades` > 1 sweeps like a fan',
  category: 'wipe',
  ease: 'easeInOutSine',
  params: {
    center: P.vec2('pivot (fractions of the frame)', [0.5, 0.5]),
    startAngle: P.num('where the hand starts (0 = 12 o\'clock, 90 = 3 o\'clock)', 0, -360, 360, { ui: [-180, 180], unit: 'deg' }),
    softness: P.num('soft edge of the hand, in degrees', 4, 0, 90, { ui: [0, 30], unit: 'deg' }),
    blades: P.int('number of hands (fan blades)', 1, 1, 12),
    clockwise: P.bool('sweep clockwise', true),
  },
  glsl: `${PX}
uniform vec2 center;
uniform float startAngle;
uniform float softness;
uniform int blades;
uniform bool clockwise;
vec4 transition(vec2 uv) {
  vec2 q = toPx(uv) - toPx(center);
  float len = length(q);
  float ang = degrees(atan(q.x, -q.y)) - startAngle;
  if (!clockwise) ang = -ang;
  float sector = 360.0 / float(max(blades, 1));
  float a = mod(ang, sector) / sector;
  float aaw = max(degrees(1.25 / max(len, 1.0)) / sector, 1e-4);
  float soft = max(softness / sector, aaw);
  float t = progress * (1.0 + soft);
  float mb = 1.0 - smoothstep(t - soft, t, a);
  // anti-aliased start line (B just after it, A just before it)
  float m = mb * clamp(a / aaw + 0.5, 0.0, 1.0) + clamp((a - 1.0) / aaw + 0.5, 0.0, 1.0) * step(1e-4, progress);
  return mix(getFromColor(uv), getToColor(uv), clamp(m, 0.0, 1.0));
}`,
});
