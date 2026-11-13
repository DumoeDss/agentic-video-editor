// Blinds: slats turn like venetian blinds, each closing on A and opening on B.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'blinds',
  description: 'venetian blinds: slats turn closed on A and open again on B, with a little shading on each slat',
  category: 'wipe',
  ease: 'easeInOutSine',
  params: {
    slats: P.int('number of slats', 10, 2, 60),
    orientation: P.pick('slat direction', ['horizontal', 'vertical'], 'horizontal'),
    stagger: P.num('delay from one slat to the next (fraction)', 0.3, 0, 0.9),
    gap: P.num('brightness of B seen between the turning slats (0 = black)', 0.4, 0, 1),
  },
  glsl: `${PX}
uniform int slats;
uniform int orientation;
uniform float stagger;
uniform float gap;
vec4 transition(vec2 uv) {
  vec2 q = toPx(uv) / resolution;
  float along = orientation == 0 ? q.y : q.x;
  float n = float(slats);
  float i = floor(along * n);
  float f = fract(along * n);
  float delay = (i / max(n - 1.0, 1.0)) * stagger;
  float p = clamp((progress - delay) / max(1.0 - stagger, 0.05), 0.0, 1.0);
  // the slat turns: the first half shrinks A to a line, the second half grows B from it
  float open = abs(cos(AVE_PI * p));
  float hw = 0.5 * open;
  // map the visible part of the slat back to its full height (a foreshortened picture)
  float ff = hw > 1e-3 ? (f - 0.5) / (2.0 * hw) + 0.5 : 0.5;
  float a = (i + ff) / n;
  vec2 src = orientation == 0 ? vec2(q.x, a) : vec2(a, q.y);
  vec2 suv = toUv(src * resolution);
  vec4 c = p < 0.5 ? getFromColor(suv) : getToColor(suv);
  float shade = mix(0.55, 1.0, open);
  // anti-aliased slat edges (a fully open slat meets its neighbour: no seam line); between the
  // slats: B in the shade of the blinds
  float slatPx = resolution.y / n * (orientation == 0 ? 1.0 : ratio);
  float cover = clamp((hw - abs(f - 0.5)) * slatPx + 0.5 + 0.5 * smoothstep(0.97, 1.0, open), 0.0, 1.0);
  c.rgb *= shade;
  vec4 to = getToColor(uv);
  vec4 behind = vec4(to.rgb * gap * 0.8, max(getFromColor(uv).a, to.a));
  return mix(behind, c, cover);
}`,
});
