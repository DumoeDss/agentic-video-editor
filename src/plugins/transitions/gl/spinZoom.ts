// Spin: A spins up and away with rotational blur, B spins in and lands.
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'spinZoom',
  description: 'A spins and zooms away with rotational motion blur; B spins in from the opposite turn and lands',
  category: 'zoom',
  ease: 'easeInOutCubic',
  params: {
    angle: P.num('turn at the cut', 90, -720, 720, { ui: [-360, 360], unit: 'deg' }),
    zoom: P.num('extra scale at the cut', 0.8, 0, 4, { ui: [0, 2] }),
    blur: P.num('rotational motion blur', 0.7, 0, 2, { ui: [0, 1.5] }),
  },
  glsl: `
uniform float angle;
uniform float zoom;
uniform float blur;
const int N = 28;
vec2 rot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
vec2 mirrorUv(vec2 u) { u = mod(u, 2.0); return 1.0 - abs(1.0 - u); }
vec4 transition(vec2 uv) {
  float p = progress;
  float m = smoothstep(0.45, 0.55, p);
  vec2 asp = vec2(ratio, 1.0);
  vec2 q = (uv - 0.5) * asp;
  float ea = p * p;
  float eb = (1.0 - p) * (1.0 - p);
  float A = radians(angle);
  float span = blur * abs(A) * 0.35 * sin(AVE_PI * p);
  float j = ave_hash(gl_FragCoord.xy);
  vec4 acc = vec4(0.0);
  for (int i = 0; i < N; i++) {
    float k = (float(i) + j) / float(N) - 0.5;
    vec2 a = rot(q, -(A * ea + k * span)) / (1.0 + zoom * ea);
    vec2 b = rot(q, -(-A * eb + k * span)) / (1.0 + zoom * eb);
    vec4 ca = m < 0.999 ? getFromColor(mirrorUv(a / asp + 0.5)) : vec4(0.0);
    vec4 cb = m > 0.001 ? getToColor(mirrorUv(b / asp + 0.5)) : vec4(0.0);
    acc += mix(ca, cb, m);
  }
  return acc / float(N);
}`,
});
