// Film flash: a flash frame like the end of a film roll — overexposed warm light with grain, the
// cut hides in the flash, the light fades out over B.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'filmFlash',
  legacy: 'glowFlash',
  description: 'a film flash frame: warm overexposure with grain and a slight flicker swallows A; B fades out of the light',
  category: 'film',
  ease: 'linear',
  params: {
    color: P.color('color of the flash', '#ffe6c2'),
    intensity: P.num('how bright the flash gets', 0.8, 0, 1),
    grain: P.num('grain in the flash', 0.4, 0, 1),
  },
  glsl: `${PX}
uniform vec4 color;
uniform float intensity;
uniform float grain;
vec4 transition(vec2 uv) {
  float p = progress;
  // fast attack, slower release, a flicker on the way
  float f = p < 0.45 ? pow(p / 0.45, 2.0) : pow(1.0 - (p - 0.45) / 0.55, 1.5);
  float fr = floor(frame);
  f *= 0.9 + 0.1 * ave_hash(vec2(fr, 17.0));
  f *= intensity;
  float m = step(0.45, p);
  vec4 c = mix(getFromColor(uv), getToColor(uv), m);
  // overexposure: highlights burn first, then everything
  float l = ave_luma(c.rgb / max(c.a, 1e-4));
  float burn = clamp(f * (1.4 + l), 0.0, 1.0);
  vec3 lit = mix(c.rgb, color.rgb * c.a, burn);
  // edge burn: the frame's edges glow a little warmer
  vec2 e = abs(uv - 0.5) * 2.0;
  lit = ave_screen(lit, color.rgb * c.a * f * 0.35 * smoothstep(0.6, 1.0, max(e.x, e.y)));
  float gr = (ave_hash(vec3(floor(toPx(uv) / max(1.0, 1.5 * pxScale)), fr)) - 0.5) * grain * 0.25 * f;
  return vec4(clamp(lit + gr * c.a, 0.0, 1.0), c.a);
}`,
});
