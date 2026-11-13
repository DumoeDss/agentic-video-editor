// VHS tracking: the picture loses tracking around the cut — rolling noise bars, wobbling lines and
// color bleed — and locks back onto B.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'vhsTracking',
  description: 'VHS tape losing tracking around the cut: a rolling noise bar, wobbling scanlines and color bleed, then it locks onto B',
  category: 'glitch',
  ease: 'linear',
  params: {
    intensity: P.num('how badly tracking is lost', 0.6, 0, 1),
    noise: P.num('snow in the noise bar', 0.5, 0, 1),
  },
  glsl: `${PX}
uniform float intensity;
uniform float noise;
vec4 transition(vec2 uv) {
  float p = progress;
  float g = intensity * exp(-pow((p - 0.5) / 0.2, 2.0));
  vec2 q = toPx(uv);
  float fr = floor(frame);
  float y = q.y / resolution.y;
  // a band that rolls down the frame while tracking is lost
  float barY = fract(p * 1.7 + 0.15);
  float bar = exp(-pow((y - barY) / 0.06, 2.0)) * g;
  float wob = (ave_noise(vec2(y * 40.0, fr * 0.7)) - 0.5) * 2.0 * g * 0.03 + bar * 0.08 * (ave_hash(vec2(floor(q.y / 2.0), fr)) - 0.5);
  vec2 u = uv + vec2(wob, 0.0);
  float m = step(0.5, p);
  vec4 c = mix(getFromColor(u), getToColor(u), m);
  // chroma bleed to the right
  vec4 c2 = mix(getFromColor(u - vec2(6.0 * pxScale * g / resolution.x, 0.0)), getToColor(u - vec2(6.0 * pxScale * g / resolution.x, 0.0)), m);
  c.r = mix(c.r, c2.r, 0.6 * g / max(intensity, 0.001));
  float snow = ave_hash(vec3(floor(q / max(1.0, pxScale * 1.5)), fr));
  c.rgb = mix(c.rgb, vec3(snow) * c.a, clamp(bar * 1.5 * noise, 0.0, 0.85));
  c.rgb *= 1.0 - 0.15 * g * mod(floor(q.y / max(1.0, pxScale * 2.0)), 2.0);
  return clamp(c, 0.0, 1.0);
}`,
});
