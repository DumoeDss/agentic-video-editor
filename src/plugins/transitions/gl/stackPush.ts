// Card stack: A sinks back (scales down, rounds its corners, dims) while B slides up over it like a card.
import { P } from '../../../core/param-meta.ts';
import { DIR4, glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'stackPush',
  description: 'card stack: A sinks back (smaller, rounded, dimmed) while B slides in over it like the next card, with a soft shadow',
  category: 'push',
  ease: 'easeInOutQuart',
  params: {
    direction: P.pick('where B moves', ['up', 'down', 'left', 'right'], 'up'),
    depth: P.num('how far A sinks back (scale loss)', 0.12, 0, 0.5),
    radius: P.num('corner radius of the cards', 28, 0, 400, { ui: [0, 120], unit: 'px' }),
  },
  glsl: `${DIR4}
uniform int direction;
uniform float depth;
uniform float radius;
float roundBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
vec4 transition(vec2 uv) {
  int d = direction == 0 ? 2 : direction == 1 ? 3 : direction == 2 ? 0 : 1;
  vec2 dir = dir4(d);
  float p = progress;
  vec2 px = (uv - 0.5) * resolution;
  float r = radius * pxScale;
  // A: scaled down around the center, rounded, dimmed
  float s = 1.0 - depth * p;
  vec2 ap = px / s;
  float da = roundBox(ap, resolution * 0.5, r * p / max(s, 0.01));
  vec4 a = getFromColor(ap / resolution + 0.5) * clamp(0.5 - da, 0.0, 1.0);
  a.rgb *= 1.0 - 0.45 * p;
  vec4 col = a + vec4(0.0, 0.0, 0.0, 1.0) * (1.0 - a.a) * max(getFromColor(uv).a, getToColor(uv).a);
  // B: slides in from the edge, rounded while moving
  vec2 bp = px + dir * resolution * (1.0 - p);
  float rb = r * (1.0 - p);
  float db = roundBox(bp, resolution * 0.5, rb);
  vec4 b = getToColor(bp / resolution + 0.5);
  float cov = clamp(0.5 - db, 0.0, 1.0);
  // soft shadow of B on A
  float sh = (1.0 - smoothstep(0.0, 60.0 * pxScale, db)) * 0.5 * (1.0 - p) * step(0.001, p);
  col.rgb *= 1.0 - sh;
  return mix(col, b, cov);
}`,
});
