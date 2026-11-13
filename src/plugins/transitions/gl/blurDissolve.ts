// Defocus dissolve: A goes out of focus, B comes back into focus; highlights bloom softly.
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'blurDissolve',
  description: 'A drifts out of focus while B pulls back into focus (lens-like disc blur, soft highlight bloom)',
  category: 'blur',
  ease: 'easeInOutSine',
  params: {
    radius: P.num('largest blur radius (in the middle)', 42, 0, 400, { ui: [4, 120], unit: 'px' }),
    bloom: P.num('glow of bright areas while defocused', 0.5, 0, 2, { ui: [0, 1.5] }),
  },
  glsl: `
uniform float radius;
uniform float bloom;
const int TAPS = 56;
vec4 transition(vec2 uv) {
  float b = sin(AVE_PI * progress);
  float r = radius * pxScale * b;
  float m = smoothstep(0.2, 0.8, progress);
  if (r < 0.75) return mix(getFromColor(uv), getToColor(uv), m);
  vec4 sa = vec4(0.0);
  vec4 sb = vec4(0.0);
  float rot = ave_hash(gl_FragCoord.xy) * 6.2831853;
  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.5;
    float rr = sqrt(fi / float(TAPS));
    float th = fi * 2.39996323 + rot;
    vec2 o = vec2(cos(th), sin(th)) * rr * r / resolution;
    if (m < 0.999) sa += getFromColor(uv + o);
    if (m > 0.001) sb += getToColor(uv + o);
  }
  vec4 c = mix(sa, sb, m) / float(TAPS);
  float l = ave_luma(c.rgb / max(c.a, 1e-4));
  c.rgb += c.rgb * bloom * b * smoothstep(0.5, 1.0, l) * 0.7;
  return clamp(c, 0.0, 1.0);
}`,
});
