// Wave warp: the picture bends in a traveling sine wave that peaks at the cut.
import { P } from '../../../core/param-meta.ts';
import { glTransition, MIRROR } from '../../gpu-defs.ts';

export default glTransition({
  name: 'waveWarp',
  description: 'the picture bends in a traveling wave (like a flag or a heat shimmer) that peaks at the cut, where A crossfades to B',
  category: 'distort',
  ease: 'easeInOutSine',
  params: {
    amplitude: P.num('largest bend', 40, 0, 600, { ui: [5, 150], unit: 'px' }),
    waves: P.num('waves across the frame', 3, 0.5, 30, { ui: [1, 10] }),
    orientation: P.pick('waves run across the width or the height', ['horizontal', 'vertical'], 'horizontal'),
  },
  glsl: `${MIRROR}
uniform float amplitude;
uniform float waves;
uniform int orientation;
vec4 transition(vec2 uv) {
  float b = sin(AVE_PI * progress);
  float t = progress * 2.0 * AVE_PI;
  float along = orientation == 0 ? uv.y : uv.x;
  float off = sin(along * waves * 2.0 * AVE_PI + t) * amplitude * pxScale * b;
  vec2 o = orientation == 0 ? vec2(off / resolution.x, 0.0) : vec2(0.0, off / resolution.y);
  vec2 u = mirrorUv(uv + o);
  return mix(getFromColor(u), getToColor(u), smoothstep(0.35, 0.65, progress));
}`,
});
