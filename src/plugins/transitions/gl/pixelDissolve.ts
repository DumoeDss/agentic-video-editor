// Pixel dissolve: square cells switch to B in a random order that grows in clusters, each with a quick fade.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'pixelDissolve',
  description: 'square cells switch to B in random order, spreading in clusters, each with a short fade (a digital dissolve)',
  category: 'dissolve',
  ease: 'linear',
  params: {
    cell: P.num('size of the cells', 16, 1, 400, { ui: [2, 60], unit: 'px' }),
    fade: P.num('how long each cell takes to change (fraction)', 0.15, 0, 1),
    clustering: P.num('0 = every cell on its own (static-like), 1 = cells change in growing patches', 0.6, 0, 1),
  },
  glsl: `${PX}
uniform float cell;
uniform float fade;
uniform float clustering;
vec4 transition(vec2 uv) {
  float cs = max(1.0, cell * pxScale);
  vec2 c = floor(toPx(uv) / cs);
  // order: per-cell random, pulled toward a smooth field (stretched to cover 0..1) for patches
  float patches = clamp((ave_gfbm((c + 0.5) * cs / resolution.y * 3.0, 3) - 0.5) * 2.4 + 0.5, 0.0, 1.0);
  float r = mix(ave_hash(c), patches, clustering);
  float f = max(fade, 0.001);
  float m = smoothstep(r * (1.0 - f), r * (1.0 - f) + f, progress);
  return mix(getFromColor(uv), getToColor(uv), m);
}`,
});
