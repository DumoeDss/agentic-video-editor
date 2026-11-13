// Flip: the picture is a card that flips over in perspective; its back is B.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PLANE3D } from '../../gpu-defs.ts';

export default glTransition({
  name: 'flip',
  description: 'the picture is a card that flips over in perspective; B is on its back (the card lifts toward the camera while it turns)',
  category: 'page',
  ease: 'easeInOutCubic',
  params: {
    axis: P.pick('turn around the vertical or the horizontal axis', ['vertical', 'horizontal'], 'vertical'),
    lift: P.num('how far the card comes off the background while turning', 0.25, 0, 1),
    background: P.color('what is behind the card', '#000000'),
  },
  glsl: `${PLANE3D}
uniform int axis;
uniform float lift;
uniform vec4 background;
vec4 transition(vec2 uv) {
  vec2 s = screenPt(uv);
  float a = progress * AVE_PI;
  float z = -lift * sin(a) * 0.6;
  vec3 ex = axis == 0 ? rotY(vec3(1.0, 0.0, 0.0), a) : vec3(1.0, 0.0, 0.0);
  vec3 ey = axis == 0 ? vec3(0.0, 1.0, 0.0) : rotX(vec3(0.0, 1.0, 0.0), a);
  vec4 hit = plane(s, vec3(0.0, 0.0, z), ex, ey, ratio * 0.5, 0.5);
  vec4 bg = vec4(background.rgb * background.a, background.a);
  if (hit.x < 0.0) return bg;
  bool front = hit.z > 0.0;
  // the back side is seen mirrored: unmirror it so B reads correctly once the card has turned
  vec2 q = hit.xy;
  if (!front) q = axis == 0 ? vec2(1.0 - q.x, q.y) : vec2(q.x, 1.0 - q.y);
  vec4 c = front ? getFromColor(q) : getToColor(q);
  float lit = mix(0.55, 1.0, abs(hit.z));
  return vec4(c.rgb * lit, c.a) + bg * (1.0 - c.a);
}`,
});
