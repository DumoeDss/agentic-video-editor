// Dolly push: the camera pushes into A (the edges blur with depth), and B is revealed as the camera
// settles back out of it — a cinematic push-in cut.
import { P } from '../../../core/param-meta.ts';
import { glTransition, MIRROR } from '../../gpu-defs.ts';

export default glTransition({
  name: 'dollyZoom',
  description: 'a camera push: the camera dollies into A with depth blur growing at the edges, and B is revealed as it settles back',
  category: 'camera',
  ease: 'easeInOutQuart',
  params: {
    push: P.num('how far the camera pushes in', 0.35, 0, 2),
    blur: P.num('edge blur at the strongest moment', 22, 0, 300, { ui: [0, 80], unit: 'px' }),
    center: P.vec2('where the camera aims (fractions of the frame)', [0.5, 0.5]),
  },
  glsl: `${MIRROR}
uniform float push;
uniform float blur;
uniform vec2 center;
const int N = 24;
vec4 transition(vec2 uv) {
  float p = progress;
  float za = 1.0 + push * p;
  float zb = 1.0 + push * 0.5 * (1.0 - p);
  float m = smoothstep(0.42, 0.58, p);
  float b = sin(AVE_PI * p);
  vec2 d = uv - center;
  float edge = smoothstep(0.15, 0.75, length(d * vec2(ratio, 1.0)));
  float r = blur * pxScale * b * edge;
  vec4 acc = vec4(0.0);
  float j = ave_hash(gl_FragCoord.xy);
  for (int i = 0; i < N; i++) {
    float fi = float(i) + j;
    float rr = sqrt(fi / float(N));
    float th = fi * 2.39996323;
    vec2 o = vec2(cos(th), sin(th)) * rr * r / resolution;
    vec2 ua = mirrorUv(center + (d + o) / za);
    vec2 ub = mirrorUv(center + (d + o) / zb);
    acc += mix(getFromColor(ua), getToColor(ub), m);
  }
  return acc / float(N);
}`,
});
