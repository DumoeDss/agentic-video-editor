// Cube: A and B are two faces of a cube that turns in perspective (the camera pulls back a little).
import { P } from '../../../core/param-meta.ts';
import { glTransition, PLANE3D } from '../../gpu-defs.ts';

export default glTransition({
  name: 'cube',
  description: 'A and B are two faces of a cube turning in perspective; the camera pulls back a little and the faces are shaded by their angle',
  category: 'page',
  ease: 'easeInOutCubic',
  params: {
    direction: P.pick('where the cube turns', ['left', 'right', 'up', 'down'], 'left'),
    pullBack: P.num('how far the camera pulls back at the middle', 0.35, 0, 2),
    shade: P.num('darkening of the turned faces', 0.5, 0, 1),
  },
  glsl: `${PLANE3D}
uniform int direction;
uniform float pullBack;
uniform float shade;
vec4 transition(vec2 uv) {
  vec2 s = screenPt(uv);
  float hx = ratio * 0.5, hy = 0.5;
  bool vert = direction >= 2;
  float sgn = (direction == 0 || direction == 3) ? 1.0 : -1.0;
  // the front face turns away (toward -x for "left", +y for "up"); the next face comes from the other side
  float ang = -sgn * progress * AVE_PI * 0.5;
  float h = vert ? hy : hx;
  // the cube's center sits behind the screen; the camera backs off in the middle
  vec3 cc = vec3(0.0, 0.0, -h - pullBack * sin(AVE_PI * progress));
  vec3 bg = vec3(0.0);
  float alpha = max(getFromColor(uv).a, getToColor(uv).a);
  vec4 best = vec4(0.0, 0.0, 0.0, alpha);
  float bestT = 1e9;
  for (int f = 0; f < 2; f++) {
    // face A: the front; face B: the next side in the turning direction
    float base = f == 0 ? 0.0 : sgn * AVE_PI * 0.5;
    float a = ang + base;
    vec3 n = vert ? rotX(vec3(0.0, 0.0, 1.0), -a) : rotY(vec3(0.0, 0.0, 1.0), a);
    vec3 ex = vert ? vec3(1.0, 0.0, 0.0) : rotY(vec3(1.0, 0.0, 0.0), a);
    vec3 ey = vert ? rotX(vec3(0.0, 1.0, 0.0), -a) : vec3(0.0, 1.0, 0.0);
    vec4 hit = plane(s, cc + n * h, ex, ey, hx, hy);
    if (hit.x < 0.0 || hit.z <= 0.0 || hit.w >= bestT) continue;
    bestT = hit.w;
    vec4 c = f == 0 ? getFromColor(hit.xy) : getToColor(hit.xy);
    float lit = mix(1.0 - shade, 1.0, clamp(hit.z, 0.0, 1.0));
    best = vec4(c.rgb * lit, c.a) + vec4(0.0, 0.0, 0.0, alpha) * (1.0 - c.a);
  }
  return best;
}`,
});
