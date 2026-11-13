// Displacement morph: each picture is pushed along the other's brightness, so shapes seem to flow
// from A into B (a liquid morph without any setup).
import { P } from '../../../core/param-meta.ts';
import { glTransition, MIRROR } from '../../gpu-defs.ts';

export default glTransition({
  name: 'displaceMorph',
  description: 'shapes flow from A into B: each picture is displaced by the other one\'s brightness (a liquid morph that needs no setup)',
  category: 'distort',
  ease: 'easeInOutSine',
  params: {
    strength: P.num('how far the pictures are pushed', 0.12, 0, 1, { ui: [0, 0.4] }),
    angle: P.num('direction of the push', 45, -360, 360, { ui: [-180, 180], unit: 'deg' }),
  },
  glsl: `${MIRROR}
uniform float strength;
uniform float angle;
vec4 transition(vec2 uv) {
  float p = progress;
  vec2 dir = vec2(cos(radians(angle)), sin(radians(angle))) * strength;
  float la = ave_luma(ave_unpremul(getFromColor(uv)).rgb) - 0.5;
  float lb = ave_luma(ave_unpremul(getToColor(uv)).rgb) - 0.5;
  vec4 a = getFromColor(mirrorUv(uv + dir * lb * p));
  vec4 b = getToColor(mirrorUv(uv - dir * la * (1.0 - p)));
  return mix(a, b, smoothstep(0.2, 0.8, p));
}`,
});
