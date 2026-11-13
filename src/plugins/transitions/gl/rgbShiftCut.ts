// RGB shift cut: the color channels pull apart around the cut, with a quick horizontal jolt.
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'rgbShiftCut',
  description: 'the color channels pull apart around the cut with a quick horizontal jolt (a clean, light digital cut)',
  category: 'glitch',
  ease: 'linear',
  params: {
    amount: P.num('largest channel offset', 30, 0, 600, { ui: [4, 120], unit: 'px' }),
    jolt: P.num('horizontal jolt of the picture', 0.03, 0, 0.3),
  },
  glsl: `
uniform float amount;
uniform float jolt;
vec4 pick(vec2 u, float m) { return mix(getFromColor(u), getToColor(u), m); }
vec4 transition(vec2 uv) {
  float p = progress;
  float g = exp(-pow((p - 0.5) / 0.14, 2.0));
  float m = step(0.5, p);
  float o = amount * pxScale * g / resolution.x;
  float j = jolt * g * (p < 0.5 ? 1.0 : -1.0);
  vec2 u = uv + vec2(j, 0.0);
  vec4 r = pick(u + vec2(o, 0.0), m);
  vec4 c = pick(u, m);
  vec4 b = pick(u - vec2(o, o * 0.3), m);
  return vec4(r.r, c.g, b.b, max(c.a, max(r.a, b.a)));
}`,
});
