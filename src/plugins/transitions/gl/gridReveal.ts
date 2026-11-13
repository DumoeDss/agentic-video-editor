// Grid reveal: B arrives tile by tile, each tile scaling up with a soft fade (random, diagonal or from the center).
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'gridReveal',
  description: 'B arrives tile by tile: each tile scales up from its center with a fade, in random, diagonal or center-out order',
  category: 'wipe',
  ease: 'linear',
  params: {
    columns: P.int('tiles across', 8, 2, 64),
    order: P.pick('in which order the tiles arrive', ['random', 'diagonal', 'center'], 'diagonal'),
    spread: P.num('how spread out the arrivals are (0 = all at once)', 0.6, 0, 0.95),
  },
  glsl: `${PX}
uniform int columns;
uniform int order;
uniform float spread;
vec4 transition(vec2 uv) {
  vec2 px = toPx(uv);
  float cw = resolution.x / float(columns);
  vec2 cell = floor(px / cw);
  vec2 rows = vec2(float(columns), ceil(resolution.y / cw));
  float k;
  if (order == 0) k = ave_hash(cell);
  else if (order == 1) k = (cell.x + cell.y) / max(rows.x + rows.y - 2.0, 1.0);
  else k = length(cell + 0.5 - rows * 0.5) / length(rows * 0.5);
  float t = clamp((progress - k * spread) / max(1.0 - spread, 0.05), 0.0, 1.0);
  t = t * t * (3.0 - 2.0 * t);
  vec2 local = (px - cell * cw) / cw - 0.5;
  float inside = step(max(abs(local.x), abs(local.y)), 0.5 * t);
  float m = inside * smoothstep(0.0, 0.6, t);
  return mix(getFromColor(uv), getToColor(uv), m);
}`,
});
