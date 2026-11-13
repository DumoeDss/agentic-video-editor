// Pixelate: A breaks into ever larger pixels, cuts at the coarsest point, and B resolves back.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'pixelateCut',
  description: 'A breaks into ever larger pixels, cuts at the coarsest moment, and B resolves back to sharp',
  category: 'glitch',
  ease: 'linear',
  params: {
    size: P.num('largest pixel size', 64, 2, 1000, { ui: [8, 200], unit: 'px' }),
  },
  glsl: `${PX}
uniform float size;
vec4 transition(vec2 uv) {
  float p = progress;
  float b = 1.0 - abs(2.0 * p - 1.0);
  float s = max(1.0, floor(pow(b, 2.0) * size * pxScale));
  vec2 px = toPx(uv);
  vec2 c = (floor(px / s) + 0.5) * s;
  vec2 cu = toUv(c);
  float m = smoothstep(0.45, 0.55, p);
  return mix(getFromColor(cu), getToColor(cu), m);
}`,
});
