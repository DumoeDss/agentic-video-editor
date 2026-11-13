// Slide over: B slides in over A (with a soft shadow), A drifts back a little and dims (parallax).
import { P } from '../../../core/param-meta.ts';
import { DIR4, glTransition, MIRROR } from '../../gpu-defs.ts';

export default glTransition({
  name: 'slideOver',
  description: 'B slides in over A with a soft shadow on its edge; A drifts a little the same way and dims (parallax depth)',
  category: 'push',
  ease: 'easeInOutQuart',
  params: {
    direction: P.pick('where B moves', ['left', 'right', 'up', 'down'], 'left'),
    parallax: P.num('how far A drifts (fraction of the frame)', 0.25, 0, 1),
    shadow: P.num('shadow under B', 0.45, 0, 1),
  },
  glsl: `${DIR4}
${MIRROR}
uniform int direction;
uniform float parallax;
uniform float shadow;
vec4 transition(vec2 uv) {
  vec2 dir = dir4(direction);
  float p = progress;
  vec2 bPos = uv + dir * (1.0 - p);
  vec2 aPos = uv - dir * p * parallax;
  bool onB = bPos.x >= 0.0 && bPos.x <= 1.0 && bPos.y >= 0.0 && bPos.y <= 1.0;
  vec4 a = getFromColor(mirrorUv(aPos));
  a.rgb *= 1.0 - 0.35 * p;
  // shadow along B's leading edge, on A
  float edgeDist = length(bPos - clamp(bPos, 0.0, 1.0));
  a.rgb *= 1.0 - shadow * 0.6 * exp(-max(edgeDist, 0.0) * 25.0) * step(0.001, p) * step(p, 0.999);
  return onB ? getToColor(bPos) : a;
}`,
});
