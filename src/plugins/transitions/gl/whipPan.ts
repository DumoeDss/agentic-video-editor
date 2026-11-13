// Whip pan: the camera whips sideways; both shots streak with heavy directional motion blur.
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'whipPan',
  description: 'a fast camera whip: A streaks off with heavy motion blur and B streaks in and lands (keep it short, 0.3–0.6 s)',
  category: 'camera',
  ease: 'linear',
  params: {
    direction: P.pick('where the pictures move', ['left', 'right', 'up', 'down'], 'left'),
    blur: P.num('streak length', 1, 0, 3, { ui: [0.2, 2] }),
    shake: P.num('small perpendicular camera jolt', 0.25, 0, 1, { ui: [0, 1] }),
  },
  glsl: `
uniform int direction;
uniform float blur;
uniform float shake;
const int N = 40;
// sharp in-out curve and its speed (the camera accelerates hard, then brakes)
float whip(float p) { return p < 0.5 ? 4.0 * p * p * p : 1.0 - pow(-2.0 * p + 2.0, 3.0) / 2.0; }
float whipSpeed(float p) { return p < 0.5 ? 12.0 * p * p : 3.0 * pow(-2.0 * p + 2.0, 2.0); }
vec2 mirrorUv(vec2 u) { u = mod(u, 2.0); return 1.0 - abs(1.0 - u); }
vec4 transition(vec2 uv) {
  vec2 dir = direction == 0 ? vec2(-1.0, 0.0) : direction == 1 ? vec2(1.0, 0.0) : direction == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
  vec2 side = vec2(-dir.y, dir.x);
  float p = progress;
  float o = whip(p);
  float sp = whipSpeed(p) / 3.0;
  float len = blur * 0.22 * sp;
  float jolt = shake * 0.012 * sin(AVE_PI * p) * sin(p * 23.0);
  vec4 acc = vec4(0.0);
  float j = ave_hash(gl_FragCoord.xy);
  for (int i = 0; i < N; i++) {
    float k = (float(i) + j) / float(N) - 0.5;
    vec2 s = uv - dir * (o + k * len) - side * jolt;
    // A is this frame of the pan, B the next one; streaks reaching past either end mirror the picture
    float inA = ave_inside(s);
    acc += inA * getFromColor(mirrorUv(s)) + (1.0 - inA) * getToColor(mirrorUv(s + dir));
  }
  return acc / float(N);
}`,
});
