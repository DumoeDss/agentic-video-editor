// Shape reveal: B opens in a growing diamond, square, hexagon or star with a soft edge.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'shapeReveal',
  description: 'B opens in a growing shape (diamond, square, hexagon, star) from `center`, with a soft edge and a slight turn',
  category: 'wipe',
  ease: 'easeInOutCubic',
  params: {
    shape: P.pick('the opening shape', ['diamond', 'square', 'hexagon', 'star'], 'diamond'),
    center: P.vec2('center (fractions of the frame)', [0.5, 0.5]),
    softness: P.num('soft edge', 40, 0, 1000, { ui: [0, 200], unit: 'px' }),
    turn: P.num('rotation while it opens', 20, -360, 360, { ui: [-90, 90], unit: 'deg' }),
  },
  glsl: `${PX}
uniform int shape;
uniform vec2 center;
uniform float softness;
uniform float turn;
float sdPoly(vec2 p, float n, float r) {
  float a = atan(p.x, p.y) + AVE_PI;
  float seg = 6.2831853 / n;
  return cos(floor(0.5 + a / seg) * seg - a) * length(p) - r;
}
float sdStar(vec2 p, float r) {
  float a = atan(p.x, p.y);
  float k = 0.62 + 0.38 * cos(5.0 * a);
  return length(p) - r * k;
}
// the radius at which a point becomes inside the shape
float radiusOf(vec2 q) {
  if (shape == 0) return (abs(q.x) + abs(q.y)) * 0.7071;
  if (shape == 1) return max(abs(q.x), abs(q.y));
  if (shape == 2) return sdPoly(q, 6.0, 0.0);
  return length(q) / (0.62 + 0.38 * cos(5.0 * atan(q.x, q.y)));
}
vec4 transition(vec2 uv) {
  vec2 q = toPx(uv) - toPx(center);
  float a = radians(turn) * (progress - 1.0);
  q = vec2(cos(a) * q.x - sin(a) * q.y, sin(a) * q.x + cos(a) * q.y);
  float soft = max(softness * pxScale, 1.0);
  // the opening reaches the farthest corner exactly at the end
  vec2 c0 = -toPx(center);
  vec2 c1 = resolution - toPx(center);
  float big = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 k = vec2(i == 0 || i == 2 ? c0.x : c1.x, i < 2 ? c0.y : c1.y);
    k = vec2(cos(a) * k.x - sin(a) * k.y, sin(a) * k.x + cos(a) * k.y);
    big = max(big, radiusOf(k));
  }
  // the star has deep notches: give it extra room
  big = big * (shape == 3 ? 1.08 : 1.0) + soft;
  float r = progress * big;
  float d = radiusOf(q) - r;
  float m = 1.0 - smoothstep(-soft, 0.0, d);
  return mix(getFromColor(uv), getToColor(uv), m);
}`,
});
