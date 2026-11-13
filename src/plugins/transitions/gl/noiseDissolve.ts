// Organic dissolve: B appears through cloudy noise, with a soft (optionally glowing) border.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'noiseDissolve',
  description: 'B appears through drifting cloud-like noise with a soft border (optionally a glowing seam)',
  category: 'dissolve',
  ease: 'easeInOutSine',
  params: {
    size: P.num('size of the noise clouds', 180, 8, 4000, { ui: [20, 800], unit: 'px' }),
    softness: P.num('width of the soft border (fraction of the dissolve)', 0.14, 0.002, 1, { ui: [0.01, 0.5] }),
    edgeColor: P.color('color of the glowing seam', '#ffffff'),
    edgeGlow: P.num('brightness of the seam (0 = none)', 0, 0, 4, { ui: [0, 2] }),
  },
  glsl: `${PX}
uniform float size;
uniform float softness;
uniform vec4 edgeColor;
uniform float edgeGlow;
vec4 transition(vec2 uv) {
  vec2 p = toPx(uv) / max(4.0, size * pxScale);
  float n = ave_fbm(p + vec2(0.0, progress * 0.35), 5);
  n = clamp((n - 0.24) / 0.52, 0.0, 1.0);
  float s = max(softness, 0.002);
  float e = mix(-s, 1.0 + s, progress);
  float m = smoothstep(n - s, n + s, e);
  vec4 a = getFromColor(uv);
  vec4 b = getToColor(uv);
  vec4 c = mix(a, b, m);
  float seam = 4.0 * m * (1.0 - m);
  c.rgb += edgeColor.rgb * edgeColor.a * edgeGlow * seam * seam * max(a.a, b.a);
  return clamp(c, 0.0, 1.0);
}`,
});
