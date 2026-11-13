// Film looks: stylized grades in the spirit of LUTs (computed, no LUT files). Built to be safe on any
// picture: toning moves color, not brightness (luma-preserving, gamut-compressed instead of
// clipped), contrast curves keep a gentle toe (no crushed blacks), and the default strength is a
// restrained 0.6 — push `amount` for a stronger look.
import { P } from '../../../core/param-meta.ts';
import { glEffect } from '../../gpu-defs.ts';

export const LOOKS = ['tealOrange', 'bleachBypass', 'warmFilm', 'coolMatte', 'noir', 'vintage', 'neon'] as const;

export default glEffect({
  name: 'look',
  description:
    'stylized film look (restrained by default; raise amount for more): tealOrange (blockbuster), bleachBypass (silvery, contrasty), warmFilm (golden print), coolMatte (lifted cool blacks), noir (black & white; amount = contrast), vintage (faded print), neon (magenta/cyan night)',
  category: 'color',
  params: {
    look: P.pick('which look', LOOKS, 'tealOrange'),
    amount: P.num('strength (0 = original, 1 = full look)', 0.6, 0, 1),
  },
  glsl: `
uniform int look;
uniform float amount;
// bring a color back into 0..1 by moving it toward its own luma (no hue-shifting clip)
vec3 gamut(vec3 o, float l) {
  float m = min(o.r, min(o.g, o.b));
  float M = max(o.r, max(o.g, o.b));
  if (m < 0.0) o = l + (o - l) * (l / max(l - m, 1e-5));
  if (M > 1.0) o = l + (o - l) * ((1.0 - l) / max(M - l, 1e-5));
  return o;
}
// split toning that moves chroma only: shadows toward sh, highlights toward hi
vec3 tone(vec3 c, vec3 sh, vec3 hi, float ks, float kh) {
  float l = ave_luma(c);
  float ws = 1.0 - smoothstep(0.0, 0.55, l);
  float wh = smoothstep(0.45, 1.0, l);
  vec3 o = c + (sh - ave_luma(sh)) * ks * ws + (hi - ave_luma(hi)) * kh * wh;
  return gamut(o, l);
}
// contrast with a soft toe and shoulder (never crushes to black / clips to white)
vec3 curve(vec3 c, float k) {
  vec3 s = c * c * (3.0 - 2.0 * c);
  vec3 toe = c * (1.0 - k * 0.5);
  return mix(c, max(s, toe), k);
}
vec3 sat(vec3 c, float s) { float l = ave_luma(c); return gamut(l + (c - l) * s, l); }
vec3 grade(vec3 c) {
  if (look == 0) { // teal & orange: teal shadows, warm skin and highlights
    c = tone(c, vec3(0.1, 0.5, 0.55), vec3(1.0, 0.62, 0.32), 0.45, 0.32);
    c = curve(c, 0.22);
    c = sat(c, 1.06);
  } else if (look == 1) { // bleach bypass: silver retained, lower saturation, more contrast
    float g = ave_luma(c);
    c = sat(c, 0.45);
    vec3 over = mix(2.0 * c * g, 1.0 - 2.0 * (1.0 - c) * (1.0 - g), step(0.5, g));
    c = mix(c, over, 0.45);
    c = curve(c, 0.2);
  } else if (look == 2) { // warm print: golden highlights, brown shadows, a hint of lifted black
    c = tone(c, vec3(0.5, 0.38, 0.3), vec3(1.0, 0.8, 0.52), 0.3, 0.38);
    c = 0.02 + c * 0.97;
    c = curve(c, 0.15);
    c = sat(c, 0.95);
  } else if (look == 3) { // cool matte: lifted, slightly cool blacks, soft contrast
    c = 0.055 + c * 0.92;
    c = tone(c, vec3(0.3, 0.45, 0.65), vec3(0.95, 0.95, 0.9), 0.45, 0.1);
    c = sat(c, 0.85);
  } else if (look == 4) { // noir: rich black and white
    float g = ave_luma(c);
    vec3 m = vec3(g) * vec3(0.99, 1.0, 1.02);
    c = curve(m, 0.3);
  } else if (look == 5) { // vintage: faded, warm highlights, plum shadows
    c = 0.05 + c * 0.88;
    c = tone(c, vec3(0.55, 0.38, 0.55), vec3(1.0, 0.85, 0.6), 0.35, 0.35);
    c = sat(c, 0.75);
  } else { // neon night: magenta shadows, cyan highlights
    c = tone(c, vec3(0.7, 0.25, 0.75), vec3(0.3, 0.85, 0.9), 0.55, 0.4);
    c = curve(c, 0.2);
    c = sat(c, 1.15);
  }
  return clamp(c, 0.0, 1.0);
}
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  if (look == 4) {
    // noir is always black and white (half-way would just look muddy): amount sets the contrast
    vec3 m = vec3(ave_luma(c.rgb)) * vec3(0.99, 1.0, 1.02);
    c.rgb = mix(m, curve(m, 0.3), amount);
  } else c.rgb = mix(c.rgb, grade(c.rgb), amount);
  return ave_premul(c);
}`,
});
