// Shake cut: a short burst of handheld camera shake with motion blur hides a hard cut.
import { P } from '../../../core/param-meta.ts';
import { glTransition, MIRROR } from '../../gpu-defs.ts';

export default glTransition({
  name: 'shakeCut',
  description: 'a burst of camera shake with motion blur around a hard cut (an impact, a drop, a beat) — keep it short',
  category: 'camera',
  ease: 'linear',
  params: {
    amount: P.num('largest shake offset', 40, 0, 400, { ui: [5, 120], unit: 'px' }),
    rotation: P.num('largest roll', 2, 0, 30, { unit: 'deg' }),
    blur: P.num('motion blur of the shake', 0.7, 0, 2),
  },
  glsl: `${MIRROR}
uniform float amount;
uniform float rotation;
uniform float blur;
const int N = 12;
vec2 shakeAt(float t) {
  // smooth random motion (several sines, phases from the seed)
  float s1 = ave_hash(vec2(1.0, 0.0)) * 6.28, s2 = ave_hash(vec2(2.0, 0.0)) * 6.28;
  return vec2(sin(t * 41.0 + s1) + 0.5 * sin(t * 97.0 + s2), cos(t * 37.0 + s2) + 0.5 * sin(t * 83.0 + s1)) / 1.5;
}
vec4 transition(vec2 uv) {
  float p = progress;
  float env = exp(-pow((p - 0.5) / 0.22, 2.0));
  float m = step(0.5, p);
  vec4 acc = vec4(0.0);
  for (int i = 0; i < N; i++) {
    float t = p + (float(i) / float(N - 1) - 0.5) * 0.04 * blur;
    vec2 o = shakeAt(t) * amount * pxScale * env / resolution;
    float r = radians(rotation) * env * sin(t * 53.0);
    vec2 d = (uv - 0.5) * vec2(ratio, 1.0);
    d = vec2(cos(r) * d.x - sin(r) * d.y, sin(r) * d.x + cos(r) * d.y) / vec2(ratio, 1.0);
    // a little zoom so the shake never shows the edge
    vec2 u = mirrorUv(0.5 + d / (1.0 + 0.06 * env) + o);
    acc += mix(getFromColor(u), getToColor(u), m);
  }
  return acc / float(N);
}`,
});
