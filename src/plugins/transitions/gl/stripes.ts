// Stripes: diagonal bands sweep across in alternating directions, each revealing B.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'stripes',
  description: 'bands at an angle sweep across in alternating directions, each one revealing B (a graphic, energetic wipe)',
  category: 'wipe',
  ease: 'easeInOutCubic',
  params: {
    bands: P.int('number of bands', 6, 2, 40),
    angle: P.num('angle of the bands', 20, -90, 90, { unit: 'deg' }),
    softness: P.num('soft edge', 2, 0, 200, { ui: [0, 40], unit: 'px' }),
  },
  glsl: `${PX}
uniform int bands;
uniform float angle;
uniform float softness;
vec4 transition(vec2 uv) {
  vec2 q = toPx(uv) - resolution * 0.5;
  float a = radians(angle);
  vec2 along = vec2(cos(a), sin(a));
  vec2 across = vec2(-along.y, along.x);
  float len = abs(dot(resolution, abs(along))) * 0.5 + 2.0;
  float w = (abs(resolution.x * across.x) + abs(resolution.y * across.y)) / float(bands);
  float c = dot(q, across) / w + float(bands) * 0.5;
  float i = floor(c);
  float dir = mod(i, 2.0) < 1.0 ? 1.0 : -1.0;
  float delay = i / float(bands) * 0.35;
  float p = clamp((progress - delay) / 0.65, 0.0, 1.0);
  float s = dot(q, along) * dir;
  float edge = mix(-len, len + softness * pxScale, p);
  float m = 1.0 - smoothstep(edge - max(softness * pxScale, 1.0), edge, s);
  return mix(getFromColor(uv), getToColor(uv), m);
}`,
});
