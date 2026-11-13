// Smear: A smears away along a direction (directional blur that peaks at the cut) and B smears in.
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'smearDissolve',
  description: 'A smears away along `angle` (a directional blur that peaks at the cut) while B smears in — a soft motion dissolve',
  category: 'blur',
  ease: 'easeInOutSine',
  params: {
    angle: P.num('direction of the smear', 0, -360, 360, { ui: [-180, 180], unit: 'deg' }),
    amount: P.num('longest smear (in the middle)', 140, 0, 2000, { ui: [20, 400], unit: 'px' }),
  },
  glsl: `
uniform float angle;
uniform float amount;
const int N = 32;
vec4 transition(vec2 uv) {
  float b = sin(AVE_PI * progress);
  float m = smoothstep(0.3, 0.7, progress);
  vec2 d = vec2(cos(radians(angle)), -sin(radians(angle))) * amount * pxScale * b / resolution;
  if (b * amount < 0.5) return mix(getFromColor(uv), getToColor(uv), m);
  vec4 acc = vec4(0.0);
  float j = ave_hash(gl_FragCoord.xy);
  for (int i = 0; i < N; i++) {
    float k = (float(i) + j) / float(N) - 0.5;
    // A trails behind, B leads in: the smear has a direction
    acc += mix(getFromColor(uv + d * (k - 0.5 * progress)), getToColor(uv + d * (k + 0.5 * (1.0 - progress))), m);
  }
  return acc / float(N);
}`,
});
