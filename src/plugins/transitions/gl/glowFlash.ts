// Glow flash: the picture overexposes into a bright bloom and comes back as B.
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'glowFlash',
  description: 'A overexposes into a soft blooming flash (highlights first, like film) and B comes out of it',
  category: 'blur',
  ease: 'easeInOutSine',
  params: {
    color: P.color('color of the flash', '#fff6ea'),
    intensity: P.num('how bright the flash gets', 0.8, 0, 3, { ui: [0.2, 2] }),
    bloom: P.num('size of the bloom', 36, 0, 400, { ui: [0, 120], unit: 'px' }),
  },
  glsl: `
uniform vec4 color;
uniform float intensity;
uniform float bloom;
const int TAPS = 32;
vec4 transition(vec2 uv) {
  float p = progress;
  float f = pow(sin(AVE_PI * p), 2.0);
  float m = smoothstep(0.42, 0.58, p);
  vec4 base = mix(getFromColor(uv), getToColor(uv), m);
  // bloom of the bright parts
  float r = bloom * pxScale * (0.25 + 0.75 * f);
  vec3 glow = vec3(0.0);
  if (r > 0.75) {
    float rot = ave_hash(gl_FragCoord.xy) * 6.2831853;
    for (int i = 0; i < TAPS; i++) {
      float fi = float(i) + 0.5;
      float th = fi * 2.39996323 + rot;
      vec2 o = vec2(cos(th), sin(th)) * sqrt(fi / float(TAPS)) * r / resolution;
      vec4 s = mix(getFromColor(uv + o), getToColor(uv + o), m);
      glow += max(s.rgb - 0.45 * s.a, 0.0);
    }
    glow /= float(TAPS);
  }
  vec3 c = base.rgb + glow * 1.6 * f * intensity;
  // film-like exposure: highlights reach the flash color first
  float k = intensity * f * 3.2;
  c = mix(c, color.rgb * base.a, 1.0 - exp(-k * (0.35 + ave_luma(c))));
  return vec4(clamp(c, 0.0, base.a), base.a);
}`,
});
