// Bloom: bright areas glow (threshold with a soft knee → wide gaussian at quarter resolution → add).
import { P } from '../../../core/param-meta.ts';
import { glEffect } from '../../gpu-defs.ts';

const blur = (dir: 'x' | 'y') => `
uniform float radius;
const int K = 16;
vec4 effect(vec2 uv) {
  float sig = max(radius * pxScale * 0.5, 0.75) / ${dir === 'x' ? 'imageSize.x' : 'imageSize.y'};
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int i = -K; i <= K; i++) {
    float x = float(i) / float(K) * 3.0;
    float w = exp(-0.5 * x * x);
    acc += getPrev(uv + ${dir === 'x' ? 'vec2(x * sig, 0.0)' : 'vec2(0.0, x * sig)'}) * w;
    wsum += w;
  }
  return acc / wsum;
}`;

export default glEffect({
  name: 'bloom',
  description: 'bright areas glow and bleed into their surroundings (threshold with a soft knee, wide soft gaussian, optional tint)',
  category: 'light',
  params: {
    threshold: P.num('brightness above which things glow (0..1)', 0.68, 0, 1),
    radius: P.num('size of the glow', 48, 1, 1000, { ui: [6, 200], unit: 'px' }),
    intensity: P.num('strength of the glow', 0.9, 0, 5, { ui: [0, 3] }),
    tint: P.color('color of the glow (white = keep the colors)', '#ffffff'),
  },
  spread: (p, env) => p.radius * env.scale * 1.6 + 2,
  passes: [
    {
      scale: 0.5,
      glsl: `
uniform float threshold;
vec4 effect(vec2 uv) {
  vec2 t = 0.5 / imageSize;
  vec4 c = 0.25 * (getColor(uv + vec2(-t.x, -t.y)) + getColor(uv + vec2(t.x, -t.y)) + getColor(uv + vec2(-t.x, t.y)) + getColor(uv + vec2(t.x, t.y)));
  float br = max(c.r, max(c.g, c.b));
  float knee = 0.18;
  float soft = clamp(br - threshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-5);
  float k = max(soft, br - threshold) / max(br, 1e-4);
  vec3 col = c.rgb * k;
  return vec4(col, max(col.r, max(col.g, col.b)));
}`,
    },
    { scale: 0.25, glsl: blur('x') },
    { scale: 0.25, glsl: blur('y') },
    {
      glsl: `
uniform float intensity;
uniform vec4 tint;
vec4 effect(vec2 uv) {
  vec4 c = getColor(uv);
  vec4 g = getPrev(uv) * intensity;
  vec3 light = g.rgb * tint.rgb;
  c.rgb += light;
  c.a = c.a + clamp(g.a, 0.0, 1.0) * (1.0 - c.a);
  return clamp(c, 0.0, 1.0);
}`,
    },
  ],
});
