// Ink bleed: B spreads like ink dropped in water, from a few points, with feathery edges.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'inkBleed',
  description: 'B spreads like ink dropped in water: from a few points, with feathery, flowing edges',
  category: 'dissolve',
  ease: 'easeInOutSine',
  params: {
    drops: P.int('number of ink drops', 3, 1, 8),
    turbulence: P.num('how much the edges flow and curl', 0.6, 0, 2),
    softness: P.num('softness of the ink edge', 0.08, 0.005, 0.5),
  },
  glsl: `${PX}
uniform int drops;
uniform float turbulence;
uniform float softness;
vec4 transition(vec2 uv) {
  vec2 q = toPx(uv) / resolution.y;
  // domain warp: the ink follows a slow flow field
  vec2 w = vec2(ave_gfbm(q * 2.2 + 3.1, 4), ave_gfbm(q * 2.2 + 7.7, 4)) - 0.5;
  vec2 p = q + w * 0.35 * turbulence;
  float d = 10.0;
  for (int i = 0; i < 8; i++) {
    if (i >= drops) break;
    vec2 c = ave_hash2(vec2(float(i), 3.0)) * vec2(ratio, 1.0) * 0.8 + vec2(ratio, 1.0) * 0.1;
    d = min(d, length(p - c) * (0.8 + 0.4 * ave_hash(vec2(float(i), 9.0))));
  }
  // how far the ink has spread from its drops: everything is covered right at the end
  float reach = pow(progress, 1.15) * (length(vec2(ratio, 1.0)) * 0.85 / sqrt(float(drops)) + 0.35 * turbulence + softness + 0.1);
  float edge = d + (ave_gfbm(p * 9.0, 3) - 0.5) * 0.06;
  float m = 1.0 - smoothstep(reach - softness, reach, edge);
  m = progress >= 0.999 ? 1.0 : m;
  return mix(getFromColor(uv), getToColor(uv), m);
}`,
});
