// Color tools: curves, duotone, selective color, split toning.
import { P } from '../../../core/param-meta.ts';
import { glEffect } from '../../gpu-defs.ts';

/** Shadows / midtones / highlights curve per channel (smooth, monotonic). */
export const curves = glEffect({
  name: 'curves',
  description: 'tone curves: lift or lower shadows, midtones and highlights — for all channels together and for red, green, blue separately (smooth and monotonic, no banding)',
  category: 'color',
  params: {
    shadows: P.num('all channels: shadows up (+) / down (−)', 0, -0.5, 0.5, { ui: [-0.25, 0.25] }),
    midtones: P.num('all channels: midtones', 0, -0.5, 0.5, { ui: [-0.25, 0.25] }),
    highlights: P.num('all channels: highlights', 0, -0.5, 0.5, { ui: [-0.25, 0.25] }),
    red: P.num('red: midtones (+ warmer, − cooler-cyan)', 0, -0.5, 0.5, { ui: [-0.2, 0.2] }),
    green: P.num('green: midtones (+ green, − magenta)', 0, -0.5, 0.5, { ui: [-0.2, 0.2] }),
    blue: P.num('blue: midtones (+ blue, − yellow)', 0, -0.5, 0.5, { ui: [-0.2, 0.2] }),
  },
  glsl: `
uniform float shadows;
uniform float midtones;
uniform float highlights;
uniform float red;
uniform float green;
uniform float blue;
// a curve through (0,0) and (1,1) bent at three zones; kept monotonic by limiting each bump
float bend(float x, float s, float m, float h) {
  float ws = x * (1.0 - x) * (1.0 - x) * 6.75;   // peaks at 1/3
  float wm = x * (1.0 - x) * 4.0;                // peaks at 1/2
  float wh = x * x * (1.0 - x) * 6.75;           // peaks at 2/3
  return clamp(x + 0.5 * (s * ws + m * wm + h * wh), 0.0, 1.0);
}
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  vec3 o;
  o.r = bend(bend(c.r, shadows, midtones, highlights), 0.0, red, 0.0);
  o.g = bend(bend(c.g, shadows, midtones, highlights), 0.0, green, 0.0);
  o.b = bend(bend(c.b, shadows, midtones, highlights), 0.0, blue, 0.0);
  return ave_premul(vec4(o, c.a));
}`,
});

/** Map brightness to a gradient between two colors (classic two-color print look). */
export const duotone = glEffect({
  name: 'duotone',
  description: 'duotone: brightness mapped onto two colors (shadows → highlights), with contrast and a mix amount',
  category: 'color',
  params: {
    dark: P.color('color of the shadows', '#1b1f5c'),
    light: P.color('color of the highlights', '#ffb38a'),
    contrast: P.num('contrast of the mapping', 1.1, 0.2, 3, { ui: [0.5, 2] }),
    amount: P.num('mix with the original', 1, 0, 1),
  },
  glsl: `
uniform vec4 dark;
uniform vec4 light;
uniform float contrast;
uniform float amount;
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  float l = clamp((ave_luma(c.rgb) - 0.5) * contrast + 0.5, 0.0, 1.0);
  l = l * l * (3.0 - 2.0 * l) * 0.35 + l * 0.65;
  vec3 d = mix(dark.rgb, light.rgb, l);
  c.rgb = mix(c.rgb, d, amount);
  return ave_premul(c);
}`,
});

/** Keep one hue in color, the rest goes (nearly) gray. */
export const selectiveColor = glEffect({
  name: 'selectiveColor',
  description: 'keeps one hue in color (e.g. the red of a coat) and turns the rest gray; hue, range, softness, how gray the rest gets',
  category: 'color',
  params: {
    hue: P.num('hue to keep (0 red, 60 yellow, 120 green, 180 cyan, 240 blue, 300 magenta)', 0, 0, 360, { unit: 'deg' }),
    range: P.num('width of the kept hue range', 40, 1, 180, { unit: 'deg' }),
    softness: P.num('soft fall-off around the range', 25, 0, 180, { unit: 'deg' }),
    rest: P.num('saturation left in everything else (0 = gray)', 0, 0, 1),
  },
  glsl: `
uniform float hue;
uniform float range;
uniform float softness;
uniform float rest;
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  vec3 hsv = ave_rgb2hsv(c.rgb);
  float d = abs(mod(hsv.x * 360.0 - hue + 180.0, 360.0) - 180.0);
  float keep = 1.0 - smoothstep(range * 0.5, range * 0.5 + max(softness, 0.01), d);
  // nearly gray pixels have no reliable hue: they follow the rest
  keep *= smoothstep(0.05, 0.2, hsv.y);
  float l = ave_luma(c.rgb);
  c.rgb = mix(mix(vec3(l), c.rgb, rest), c.rgb, keep);
  return ave_premul(c);
}`,
});

/** Shadows toward one color, highlights toward another; brightness kept. */
export const splitTone = glEffect({
  name: 'splitTone',
  description: 'split toning: shadows toward one color, highlights toward another, brightness kept (balance moves the split point)',
  category: 'color',
  params: {
    shadowColor: P.color('color for the shadows', '#2a6f8f'),
    highlightColor: P.color('color for the highlights', '#ffb066'),
    amount: P.num('strength', 0.35, 0, 1),
    balance: P.num('more shadows (−) or more highlights (+)', 0, -1, 1),
  },
  glsl: `
uniform vec4 shadowColor;
uniform vec4 highlightColor;
uniform float amount;
uniform float balance;
vec3 gamutL(vec3 o, float l) {
  float m = min(o.r, min(o.g, o.b));
  float M = max(o.r, max(o.g, o.b));
  if (m < 0.0) o = l + (o - l) * (l / max(l - m, 1e-5));
  if (M > 1.0) o = l + (o - l) * ((1.0 - l) / max(M - l, 1e-5));
  return o;
}
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  float l = ave_luma(c.rgb);
  float w = smoothstep(0.0, 1.0, clamp(l + balance * 0.35, 0.0, 1.0));
  vec3 sh = shadowColor.rgb - ave_luma(shadowColor.rgb);
  vec3 hi = highlightColor.rgb - ave_luma(highlightColor.rgb);
  vec3 o = c.rgb + (sh * (1.0 - w) + hi * w) * amount;
  c.rgb = clamp(gamutL(o, l), 0.0, 1.0);
  return ave_premul(c);
}`,
});
