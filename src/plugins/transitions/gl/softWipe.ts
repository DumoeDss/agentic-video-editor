// Soft wipe at any angle, with an optional light seam on the edge.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'softWipe',
  description: 'a feathered edge sweeps across at any angle revealing B (angle = direction of travel, 0 = to the right, 90 = down)',
  category: 'wipe',
  ease: 'easeInOutCubic',
  params: {
    angle: P.num('direction the edge travels', 0, -360, 360, { ui: [-180, 180], unit: 'deg' }),
    softness: P.num('width of the feathered edge', 160, 0, 4000, { ui: [0, 600], unit: 'px' }),
    edge: P.num('brightness of a light seam on the edge (0 = none)', 0, 0, 2, { ui: [0, 1] }),
  },
  glsl: `${PX}
uniform float angle;
uniform float softness;
uniform float edge;
vec4 transition(vec2 uv) {
  vec2 q = toPx(uv);
  float a = radians(angle);
  vec2 d = vec2(cos(a), sin(a));
  vec2 R = resolution;
  float c0 = dot(vec2(0.0), d), c1 = dot(vec2(R.x, 0.0), d), c2 = dot(vec2(0.0, R.y), d), c3 = dot(R, d);
  float s0 = min(min(c0, c1), min(c2, c3));
  float s1 = max(max(c0, c1), max(c2, c3));
  float soft = max(softness * pxScale, 1.0);
  float t = mix(s0, s1 + soft, progress);
  float m = 1.0 - smoothstep(t - soft, t, dot(q, d));
  vec4 c = mix(getFromColor(uv), getToColor(uv), m);
  float seam = 4.0 * m * (1.0 - m);
  c.rgb += edge * seam * seam * c.a * 0.6;
  return clamp(c, 0.0, 1.0);
}`,
});
