// Chromatic aberration: colors split radially toward the edges with smooth spectral fringes.
import { P } from '../../../core/param-meta.ts';
import { glEffect } from '../../gpu-defs.ts';

export default glEffect({
  name: 'chromaticAberration',
  description: 'lens color fringing: red and blue separate radially toward the edges, with smooth spectral fringes',
  category: 'lens',
  params: {
    amount: P.num('separation at the corners', 5, 0, 200, { ui: [0, 40], unit: 'px' }),
    center: P.vec2('optical center (fractions of the frame)', [0.5, 0.5]),
    falloff: P.num('how quickly it grows toward the edges (1 = linear)', 1.6, 0.5, 4),
    samples: P.int('spectral samples (more = smoother fringes)', 9, 3, 24),
  },
  spread: (p, env) => p.amount * env.scale + 2,
  glsl: `
uniform float amount;
uniform vec2 center;
uniform float falloff;
uniform int samples;
vec4 effect(vec2 uv) {
  vec2 d = (uv - center) * vec2(ratio, 1.0);
  float r = length(d) / length(vec2(0.5 * ratio, 0.5));
  float sh = amount * pxScale * pow(r, falloff);
  if (sh < 0.05) return getColor(uv);
  vec2 off = normalize(d + 1e-6) / vec2(ratio, 1.0) * sh / resolution.y;
  vec3 acc = vec3(0.0);
  vec3 wsum = vec3(0.0);
  float a = 0.0;
  int n = max(samples, 3);
  for (int i = 0; i < 24; i++) {
    if (i >= n) break;
    float t = float(i) / float(n - 1);
    vec4 s = getColor(uv + off * (1.0 - 2.0 * t));
    vec3 w = vec3(clamp(1.0 - t * 1.7, 0.0, 1.0), clamp(1.0 - abs(t - 0.5) * 2.4, 0.0, 1.0), clamp((t - 0.41) * 1.7, 0.0, 1.0));
    acc += s.rgb * w;
    wsum += w;
    a += s.a;
  }
  return vec4(acc / wsum, a / float(n));
}`,
});
