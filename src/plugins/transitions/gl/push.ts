// Push: B pushes A out of the frame, with motion blur that follows the speed.
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'push',
  description: 'B pushes A out of the frame (direction = where the pictures move) with speed-matched motion blur',
  category: 'push',
  ease: 'easeInOutCubic',
  params: {
    direction: P.pick('where the pictures move', ['left', 'right', 'up', 'down'], 'left'),
    blur: P.num('motion blur (0 = none)', 0.6, 0, 2, { ui: [0, 1.5] }),
  },
  glsl: `
uniform int direction;
uniform float blur;
const int N = 28;
vec4 transition(vec2 uv) {
  vec2 dir = direction == 0 ? vec2(-1.0, 0.0) : direction == 1 ? vec2(1.0, 0.0) : direction == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
  float p = progress;
  float len = blur * 0.09 * sin(AVE_PI * p);
  int n = len > 0.0005 ? N : 1;
  vec4 acc = vec4(0.0);
  float j = ave_hash(gl_FragCoord.xy);
  for (int i = 0; i < N; i++) {
    if (i >= n) break;
    float k = n == 1 ? 0.0 : (float(i) + j) / float(n) - 0.5;
    vec2 s = uv - dir * (p + k * len);
    float inA = ave_inside(s);
    acc += inA * getFromColor(clamp(s, 0.0, 1.0)) + (1.0 - inA) * getToColor(s + dir);
  }
  return acc / float(n);
}`,
});
