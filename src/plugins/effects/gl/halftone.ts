// Halftone print: round dots on a rotated screen, one ink or four (CMYK, classic screen angles).
import { P } from '../../../core/param-meta.ts';
import { glEffect, PX } from '../../gpu-defs.ts';

export default glEffect({
  name: 'halftone',
  description: 'printed halftone: anti-aliased round dots on a rotated screen; mono (one ink on paper) or CMYK (four screens)',
  category: 'stylize',
  params: {
    mode: P.pick('one ink or four process inks', ['mono', 'cmyk'], 'cmyk'),
    dotSize: P.num('distance between dots', 7, 2, 200, { ui: [3, 40], unit: 'px' }),
    angle: P.num('screen angle (mono)', 45, -180, 180, { unit: 'deg' }),
    ink: P.color('ink color (mono)', '#141414'),
    paper: P.color('paper color', '#f3efe6'),
    amount: P.num('mix with the original (1 = only dots)', 1, 0, 1),
  },
  glsl: `${PX}
uniform int mode;
uniform float dotSize;
uniform float angle;
uniform vec4 ink;
uniform vec4 paper;
uniform float amount;
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
// coverage (0..1) of a dot screen at angle a for an ink density sampled at each dot's center
float screen(vec2 px, float a, float cell, int ch) {
  vec2 g = rot(a) * px / cell;
  vec2 ctr = (floor(g) + 0.5) * cell;
  vec2 cpx = rot(-a) * ctr;
  vec4 s = ave_unpremul(getColor(toUv(cpx)));
  float dens;
  if (ch == 4) dens = 1.0 - ave_luma(s.rgb);
  else {
    // under-color amounts NOT divided by (1 - K): in the shadows the black dots carry the tone and
    // a slight tint of a near-black stays slight (dividing blew it up into green/cyan dots)
    float K = 1.0 - max(s.r, max(s.g, s.b));
    vec3 cmy = 1.0 - s.rgb - K;
    dens = ch == 0 ? cmy.x : ch == 1 ? cmy.y : ch == 2 ? cmy.z : K;
  }
  dens *= s.a;
  float rad = sqrt(clamp(dens, 0.0, 1.0)) * 0.70710678;
  float dist = length(fract(g) - 0.5);
  float aa = 0.75 / cell;
  return 1.0 - smoothstep(rad - aa, rad + aa, dist);
}
vec4 effect(vec2 uv) {
  vec4 orig = getColor(uv);
  vec2 px = toPx(uv);
  float cell = max(dotSize * pxScale, 2.0);
  vec3 col;
  if (mode == 0) {
    float cov = screen(px, radians(angle), cell, 4);
    col = mix(paper.rgb, ink.rgb, cov);
  } else {
    float c = screen(px, radians(15.0), cell, 0);
    float m = screen(px, radians(75.0), cell, 1);
    float y = screen(px, radians(0.0), cell, 2);
    float k = screen(px, radians(45.0), cell, 3);
    col = paper.rgb * (1.0 - c * vec3(1.0, 0.0, 0.0) * 0.92) * (1.0 - m * vec3(0.0, 1.0, 0.0) * 0.9) * (1.0 - y * vec3(0.0, 0.0, 1.0) * 0.88) * (1.0 - k * 0.92);
  }
  vec4 dots = vec4(col * orig.a, orig.a);
  return mix(orig, dots, amount);
}`,
});
