// Ripple: a water ripple spreads from a point; B is revealed behind the wavefront.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'ripple',
  description: 'a water ripple spreads from `center`, refracting the picture; B is revealed behind the wavefront',
  category: 'distort',
  ease: 'easeInOutSine',
  params: {
    center: P.vec2('where the ripple starts (fractions of the frame)', [0.5, 0.5]),
    amplitude: P.num('refraction strength', 18, 0, 400, { ui: [0, 60], unit: 'px' }),
    waves: P.num('ring density (rings per frame height)', 7, 1, 60, { ui: [2, 20] }),
    softness: P.num('width of the reveal edge (fraction of the frame)', 0.25, 0.01, 2, { ui: [0.05, 1] }),
  },
  glsl: `${PX}
uniform vec2 center;
uniform float amplitude;
uniform float waves;
uniform float softness;
vec4 transition(vec2 uv) {
  vec2 q = toPx(uv);
  vec2 c = toPx(center);
  vec2 R = resolution;
  float dmax = max(max(length(c), length(c - vec2(R.x, 0.0))), max(length(c - vec2(0.0, R.y)), length(c - R))) / R.y;
  vec2 v = q - c;
  float dist = length(v) / R.y;
  float env = sin(AVE_PI * progress);
  float front = progress * (dmax + softness);
  // a wave packet riding on the front (trailing rings die out behind it); calm water elsewhere
  float x = dist - (front - softness * 0.5);
  float packet = exp(-pow(x / 0.16, 2.0)) * smoothstep(0.0, 0.08, dist);
  float phase = x * waves * 2.0 * AVE_PI;
  float amp = amplitude * pxScale * env * packet;
  vec2 dir = v / max(length(v), 1e-3);
  vec2 uvo = toUv(q + dir * sin(phase) * amp);
  float m = 1.0 - smoothstep(front - softness, front, dist);
  vec4 col = mix(getFromColor(uvo), getToColor(uvo), m);
  // light on the crests
  col.rgb += col.a * 0.06 * env * packet * cos(phase);
  return clamp(col, 0.0, 1.0);
}`,
});
