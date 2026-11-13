// Heat haze: rising shimmer that bends the picture (strongest near the bottom by default).
import { P } from '../../../core/param-meta.ts';
import { glEffect, PX } from '../../gpu-defs.ts';

export default glEffect({
  name: 'heatHaze',
  description: 'rising heat shimmer that gently bends the picture; `height` limits it to the lower part of the frame',
  category: 'distort',
  params: {
    strength: P.num('how far pixels are bent', 5, 0, 200, { ui: [0, 24], unit: 'px' }),
    scale: P.num('size of the shimmer cells', 70, 4, 2000, { ui: [16, 300], unit: 'px' }),
    speed: P.num('how fast it rises', 1, 0, 10, { ui: [0, 4] }),
    height: P.num('part of the frame affected, from the bottom (1 = all)', 1, 0, 1),
  },
  spread: (p, env) => p.strength * env.scale * 1.5 + 2,
  glsl: `${PX}
uniform float strength;
uniform float scale;
uniform float speed;
uniform float height;
vec4 effect(vec2 uv) {
  vec2 q = toPx(uv);
  float t = time * speed;
  vec2 p = q / max(scale * pxScale, 4.0);
  float n1 = ave_noise(vec3(p.x, p.y + t * 1.3, t * 0.4));
  float n2 = ave_noise(vec3(p.x * 1.7 + 5.0, p.y * 1.7 + t * 1.9, t * 0.6 + 9.0));
  vec2 off = (vec2(n1 + 0.5 * n2, n2) / vec2(1.5, 1.0) - 0.5) * 2.0 * strength * pxScale;
  off.y *= 0.6;
  float mask = height >= 1.0 ? 1.0 : 1.0 - smoothstep(height * 0.55, height, uv.y);
  return getColor(toUv(q + off * mask));
}`,
});
