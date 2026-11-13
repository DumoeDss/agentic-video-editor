// Vortex: the picture twists into a vortex around the center and untwists into B.
import { P } from '../../../core/param-meta.ts';
import { glTransition, MIRROR } from '../../gpu-defs.ts';

export default glTransition({
  name: 'vortex',
  description: 'the picture twists into a vortex around `center` and untwists into B',
  category: 'distort',
  ease: 'easeInOutSine',
  params: {
    center: P.vec2('vortex center (fractions of the frame)', [0.5, 0.5]),
    twist: P.num('how far it twists at the cut', 200, -1440, 1440, { ui: [-720, 720], unit: 'deg' }),
    radius: P.num('reach of the vortex (fraction of the frame height)', 0.9, 0.05, 3),
  },
  glsl: `${MIRROR}
uniform vec2 center;
uniform float twist;
uniform float radius;
vec4 transition(vec2 uv) {
  vec2 asp = vec2(ratio, 1.0);
  vec2 d = (uv - center) * asp;
  float dist = length(d);
  float b = sin(AVE_PI * progress);
  b *= b; // calm at both ends, the twist builds toward the cut
  float k = max(0.0, 1.0 - dist / radius);
  float a = radians(twist) * b * k * k;
  float c = cos(a), s = sin(a);
  vec2 r = vec2(c * d.x - s * d.y, s * d.x + c * d.y) / asp + center;
  float m = smoothstep(0.4, 0.6, progress);
  return mix(getFromColor(mirrorUv(r)), getToColor(mirrorUv(r)), m);
}`,
});
