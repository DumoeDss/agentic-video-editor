// Cross zoom: rush into A with a radial blur, flash at the cut, settle out of B.
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'crossZoom',
  description: 'rushes into A with a radial zoom blur, cuts on a soft flash, and settles out of B',
  category: 'zoom',
  ease: 'easeInOutSine',
  params: {
    strength: P.num('zoom and blur strength', 0.45, 0, 1.5, { ui: [0.05, 1] }),
    center: P.vec2('zoom center (fractions of the frame)', [0.5, 0.5]),
    flash: P.num('brightness of the flash at the cut', 0.35, 0, 1, { ui: [0, 1] }),
  },
  glsl: `
uniform float strength;
uniform vec2 center;
uniform float flash;
const int N = 36;
vec4 transition(vec2 uv) {
  float p = progress;
  float b = sin(AVE_PI * p);
  float m = smoothstep(0.4, 0.6, p);
  vec2 dir = uv - center;
  float s = strength * b * 0.5;
  float za = 1.0 + strength * 0.8 * p * p;
  float zb = 1.0 + strength * 0.8 * (1.0 - p) * (1.0 - p);
  vec4 acc = vec4(0.0);
  float j = ave_hash(gl_FragCoord.xy);
  for (int i = 0; i < N; i++) {
    float k = (float(i) + j) / float(N);
    float sc = 1.0 - s * k;
    vec2 pa = center + dir * sc / za;
    vec2 pb = center + dir * sc / zb;
    acc += mix(getFromColor(pa), getToColor(pb), m);
  }
  vec4 c = acc / float(N);
  float f = flash * pow(b, 6.0);
  c.rgb += (c.a - c.rgb) * f;
  return clamp(c, 0.0, 1.0);
}`,
});
