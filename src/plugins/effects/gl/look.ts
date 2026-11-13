// Film looks: stylized grades in the spirit of LUTs (computed, no LUT files).
import { P } from '../../../core/param-meta.ts';
import { glEffect } from '../../gpu-defs.ts';

export const LOOKS = ['tealOrange', 'bleachBypass', 'warmFilm', 'coolMatte', 'noir', 'vintage', 'neon'] as const;

export default glEffect({
  name: 'look',
  description:
    'stylized film look: tealOrange (blockbuster), bleachBypass (silvery, contrasty), warmFilm (golden print), coolMatte (lifted cool blacks), noir (rich black & white), vintage (faded print), neon (magenta/cyan night)',
  category: 'color',
  params: {
    look: P.pick('which look', LOOKS, 'tealOrange'),
    amount: P.num('strength (0 = original)', 1, 0, 1),
  },
  glsl: `
uniform int look;
uniform float amount;
vec3 sCurve(vec3 c, float k) { return mix(c, c * c * (3.0 - 2.0 * c), k); }
vec3 tone(vec3 c, vec3 shadowCol, vec3 highCol, float ks, float kh) {
  float l = ave_luma(c);
  float ws = (1.0 - l) * (1.0 - l);
  float wh = l * l;
  return c + (shadowCol - 0.5) * ks * ws + (highCol - 0.5) * kh * wh;
}
vec3 grade(vec3 c) {
  float l = ave_luma(c);
  if (look == 0) { // teal & orange: warm skin/highlights, teal shadows
    c = tone(c, vec3(0.22, 0.52, 0.58), vec3(0.78, 0.55, 0.36), 0.55, 0.45);
    c = sCurve(c, 0.35);
    c = mix(vec3(ave_luma(c)), c, 1.1);
  } else if (look == 1) { // bleach bypass: silver retained
    float g = ave_luma(c);
    vec3 over = mix(2.0 * c * g, 1.0 - 2.0 * (1.0 - c) * (1.0 - g), step(0.5, g));
    c = mix(c, over, 0.75);
    c = mix(vec3(ave_luma(c)), c, 0.45);
    c = sCurve(c, 0.4);
  } else if (look == 2) { // warm film print
    c = tone(c, vec3(0.46, 0.42, 0.38), vec3(0.66, 0.56, 0.38), 0.25, 0.5);
    c = c * 0.94 + 0.035 * vec3(1.0, 0.85, 0.7);
    c = sCurve(c, 0.25);
    c = mix(vec3(ave_luma(c)), c, 0.92);
  } else if (look == 3) { // cool matte
    c = tone(c, vec3(0.35, 0.47, 0.6), vec3(0.52, 0.53, 0.55), 0.5, 0.15);
    c = 0.075 + c * 0.86;
    c = mix(vec3(ave_luma(c)), c, 0.82);
  } else if (look == 4) { // noir
    float g = ave_luma(c);
    g = clamp((g - 0.04) * 1.12, 0.0, 1.0);
    g = g * g * (3.0 - 2.0 * g);
    c = vec3(g) * vec3(0.98, 0.99, 1.02);
  } else if (look == 5) { // vintage fade
    c = tone(c, vec3(0.56, 0.4, 0.52), vec3(0.64, 0.58, 0.4), 0.35, 0.4);
    c = 0.06 + c * 0.84;
    c = mix(vec3(ave_luma(c)), c, 0.7);
  } else { // neon night
    c = tone(c, vec3(0.62, 0.3, 0.7), vec3(0.32, 0.72, 0.78), 0.6, 0.55);
    c = sCurve(c, 0.45);
    c = mix(vec3(ave_luma(c)), c, 1.25);
  }
  return clamp(c, 0.0, 1.0);
}
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  c.rgb = mix(c.rgb, grade(c.rgb), amount);
  return ave_premul(c);
}`,
});
