// Lens vignette: natural darkening toward the corners (or any color), shaped by roundness and feather.
import { P } from '../../../core/param-meta.ts';
import { glEffect } from '../../gpu-defs.ts';

export default glEffect({
  name: 'lensVignette',
  description: 'natural lens vignette toward the corners: amount, size of the clear area, feather, roundness (1 = circle, 0 = follows the frame), color',
  category: 'lens',
  params: {
    amount: P.num('darkening at the corners', 0.35, 0, 1),
    size: P.num('size of the untouched center (0..1.5)', 0.55, 0, 1.5),
    feather: P.num('softness of the falloff', 0.6, 0.02, 2, { ui: [0.05, 1] }),
    roundness: P.num('1 = circle, 0 = the frame\'s shape', 0.75, 0, 1),
    color: P.color('vignette color', '#000000'),
  },
  glsl: `
uniform float amount;
uniform float size;
uniform float feather;
uniform float roundness;
uniform vec4 color;
vec4 effect(vec2 uv) {
  vec4 c = getColor(uv);
  vec2 r0 = contentRect.xy;
  vec2 r1 = contentRect.zw;
  vec2 cu = (uv - r0) / max(r1 - r0, vec2(1e-5));
  float asp = ratio * (r1.x - r0.x) / max(r1.y - r0.y, 1e-5);
  vec2 sh = vec2(mix(1.0, asp, roundness), 1.0);
  float r = length((cu - 0.5) * sh) / length(0.5 * sh);
  float v = smoothstep(size, size + feather, r);
  v = v * v * (3.0 - 2.0 * v);
  vec3 target = color.rgb * c.a;
  c.rgb = mix(c.rgb, target, v * amount * color.a);
  return c;
}`,
});
