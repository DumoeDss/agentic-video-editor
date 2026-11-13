// Luminance dissolve: B appears in the order of A's brightness (highlights first, or shadows first).
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'lumaDissolve',
  description: 'B appears following the brightness of A: highlights first (or shadows first), with a soft edge — the cut seems to grow out of the light',
  category: 'dissolve',
  ease: 'easeInOutSine',
  params: {
    order: P.pick('which areas change first', ['highlights', 'shadows'], 'highlights'),
    softness: P.num('softness of the edge', 0.25, 0.01, 1),
  },
  glsl: `
uniform int order;
uniform float softness;
vec4 transition(vec2 uv) {
  vec4 a = getFromColor(uv);
  vec4 b = getToColor(uv);
  // a slightly blurred luminance, so the order follows shapes rather than noise
  vec2 px = 3.0 * pxScale / resolution;
  float l = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) l += ave_luma(ave_unpremul(getFromColor(uv + vec2(float(i), float(j)) * px)).rgb);
  l /= 9.0;
  float key = order == 0 ? 1.0 - l : l;
  float s = max(softness, 0.01);
  float m = smoothstep(key - s, key + s, mix(-s, 1.0 + s, progress));
  return mix(a, b, m);
}`,
});
