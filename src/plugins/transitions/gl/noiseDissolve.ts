// Organic dissolve: B appears through soft, drifting smoke-like noise; the border is a wide soft
// blend (no hard rim); an optional glow color can light the border.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'noiseDissolve',
  description: 'B appears through soft, smoke-like noise: a wide feathered border (softness), cloud size (size), optional glow on the border',
  category: 'dissolve',
  ease: 'easeInOutSine',
  params: {
    size: P.num('size of the noise clouds', 320, 8, 4000, { ui: [40, 1200], unit: 'px' }),
    softness: P.num('width of the soft border (fraction of the dissolve; 1 = almost a crossfade)', 0.35, 0.01, 1),
    edgeGlow: P.num('glow on the border (0 = none)', 0, 0, 2, { ui: [0, 1] }),
    edgeColor: P.color('color of the glow', '#ffd9a8'),
  },
  glsl: `${PX}
uniform float size;
uniform float softness;
uniform vec4 edgeColor;
uniform float edgeGlow;
vec4 transition(vec2 uv) {
  vec2 p = toPx(uv) / max(4.0, size * pxScale);
  // two layers of gradient noise drifting apart: smooth, no grid artifacts
  float n = 0.65 * ave_gfbm(p + vec2(0.0, progress * 0.4), 5) + 0.35 * ave_gfbm(p * 0.45 - vec2(progress * 0.25, 0.0) + 3.7, 3);
  n = clamp((n - 0.28) / 0.44, 0.0, 1.0);
  float s = max(softness, 0.01);
  float e = mix(-s, 1.0 + s, progress);
  float m = smoothstep(n - s, n + s, e);
  m = m * m * (3.0 - 2.0 * m);
  vec4 a = getFromColor(uv);
  vec4 b = getToColor(uv);
  vec4 c = mix(a, b, m);
  if (edgeGlow > 0.0) {
    float seam = 4.0 * m * (1.0 - m);
    c.rgb = ave_screen(c.rgb, edgeColor.rgb * edgeColor.a * edgeGlow * seam * seam * c.a);
  }
  return clamp(c, 0.0, 1.0);
}`,
});
