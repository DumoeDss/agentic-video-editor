// Fold: A folds up like an accordion toward one side (zig-zag panels in perspective), revealing B.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PLANE3D } from '../../gpu-defs.ts';

export default glTransition({
  name: 'fold',
  description: 'A folds up like an accordion toward one side (zig-zag panels in perspective, lit from the side), revealing B behind it',
  category: 'page',
  ease: 'easeInOutCubic',
  params: {
    folds: P.int('number of panels', 4, 2, 8),
    direction: P.pick('side the sheet folds toward', ['left', 'right'], 'left'),
    shade: P.num('shading of the panels turned from the light', 0.6, 0, 1),
  },
  glsl: `${PLANE3D}
uniform int folds;
uniform int direction;
uniform float shade;
vec4 transition(vec2 uv) {
  vec2 s = screenPt(uv);
  float n = float(folds);
  float pw = ratio / n;
  float a = progress * AVE_PI * 0.48;
  float dirS = direction == 0 ? 1.0 : -1.0;
  vec3 L = normalize(vec3(-0.5 * dirS, 0.2, 1.0));
  vec4 col = getToColor(uv);
  col.rgb *= 1.0 - 0.3 * (1.0 - progress) * step(0.001, progress);
  vec3 p0 = vec3(-dirS * ratio * 0.5, 0.0, 0.0);
  float bestT = 1e9;
  vec4 top = vec4(0.0);
  for (int i = 0; i < 8; i++) {
    if (i >= folds) break;
    float fi = float(i);
    float back = mod(fi, 2.0) < 1.0 ? -1.0 : 1.0;
    vec3 e = vec3(dirS * cos(a), 0.0, back * sin(a));
    vec4 hit = plane(s, p0 + e * pw * 0.5, e, vec3(0.0, 1.0, 0.0), pw * 0.5, 0.5);
    if (hit.x >= 0.0 && hit.w < bestT) {
      bestT = hit.w;
      float u = (fi + hit.x) / n;
      vec4 pc = getFromColor(vec2(dirS > 0.0 ? u : 1.0 - u, hit.y));
      vec3 nrm = vec3(-e.z, 0.0, e.x) * sign(hit.z);
      float lit = mix(1.0 - shade, 1.0, clamp(dot(nrm, L), 0.0, 1.0));
      top = vec4(pc.rgb * lit, pc.a);
    }
    p0 += e * pw;
  }
  return top + col * (1.0 - top.a);
}`,
});
