// Digital looks: continuous glitch, VHS tape, mosaic.
import { P } from '../../../core/param-meta.ts';
import { glEffect, PX } from '../../gpu-defs.ts';

/** Ongoing digital glitch: occasional slice tears, block jumps and RGB split. */
export const glitch = glEffect({
  name: 'glitch',
  description: 'ongoing digital glitch: occasional bursts of slice tearing, jumping blocks and RGB split (frequency and strength adjustable; different every frame)',
  category: 'stylize',
  params: {
    intensity: P.num('strength of the bursts', 0.4, 0, 1),
    frequency: P.num('how often bursts happen (0 = never, 1 = constantly)', 0.25, 0, 1),
    rgbShift: P.num('red/blue split during a burst', 8, 0, 200, { ui: [0, 40], unit: 'px' }),
  },
  glsl: `${PX}
uniform float intensity;
uniform float frequency;
uniform float rgbShift;
vec4 effect(vec2 uv) {
  vec2 q = toPx(uv);
  float fr = floor(frame);
  // a burst on this frame?
  float on = step(1.0 - frequency, ave_hash(vec2(fr, 71.0)));
  float g = intensity * on * (0.5 + 0.5 * ave_hash(vec2(fr, 73.0)));
  if (g <= 0.0) return getColor(uv);
  float bs = max(4.0, 40.0 * pxScale);
  float band = floor(q.y / (bs * (0.3 + ave_hash(vec2(fr, 5.0)))));
  float tear = step(1.0 - g * 0.6, ave_hash(vec3(band, fr, 1.0))) * (ave_hash(vec3(band, fr, 2.0)) - 0.5) * 0.12 * resolution.x * g;
  vec2 cell = floor(q / vec2(bs * 3.0, bs));
  float jump = step(1.0 - g * 0.12, ave_hash(vec3(cell, fr)));
  vec2 off = vec2(tear, 0.0) + (ave_hash2(cell + fr) - 0.5) * vec2(bs * 3.0, bs) * jump;
  float rs = rgbShift * pxScale * g;
  vec4 cg = getColor(toUv(q + off));
  vec4 cr = getColor(toUv(q + off + vec2(rs, 0.0)));
  vec4 cb = getColor(toUv(q + off - vec2(rs, 0.0)));
  return vec4(cr.r, cg.g, cb.b, max(cg.a, max(cr.a, cb.a)));
}`,
});

/** VHS tape: soft picture, chroma bleed, tape noise lines, slight wobble. */
export const vhs = glEffect({
  name: 'vhs',
  description: 'VHS tape look: softened picture, color bleeding to the side, faint noise lines, a slight horizontal wobble and lifted blacks',
  category: 'stylize',
  params: {
    amount: P.num('strength of the look', 0.6, 0, 1),
    bleed: P.num('color bleed', 6, 0, 60, { ui: [0, 20], unit: 'px' }),
    noise: P.num('tape noise', 0.3, 0, 1),
  },
  glsl: `${PX}
uniform float amount;
uniform float bleed;
uniform float noise;
vec4 effect(vec2 uv) {
  vec2 q = toPx(uv);
  float fr = floor(frame);
  float wob = (ave_noise(vec2(q.y / (60.0 * pxScale), time * 2.0)) - 0.5) * 2.5 * pxScale * amount;
  vec2 u = toUv(q + vec2(wob, 0.0));
  vec2 t = vec2(1.6 * pxScale, 0.0) / resolution;
  // luma stays fairly sharp, chroma is smeared sideways
  vec4 c = (getColor(u - t) + 2.0 * getColor(u) + getColor(u + t)) * 0.25;
  vec4 cc = vec4(0.0);
  for (int i = 0; i < 6; i++) cc += getColor(u - vec2(float(i) * bleed * pxScale / 6.0, 0.0) / resolution);
  cc /= 6.0;
  float l = ave_luma(c.rgb);
  vec3 chroma = cc.rgb - ave_luma(cc.rgb);
  vec3 o = l + chroma * 1.05;
  o = mix(o, 0.06 + o * 0.9, amount * 0.6);
  float line = step(1.0 - noise * 0.03, ave_hash(vec2(floor(q.y / max(1.0, pxScale)), fr)));
  o += line * 0.25 * amount * (ave_hash(vec3(floor(q / max(1.0, 2.0 * pxScale)), fr)));
  vec3 res = mix(getColor(uv).rgb, o * c.a, amount);
  return vec4(clamp(res, 0.0, 1.0), c.a);
}`,
});

/** Mosaic: pixelation into squares or hexagons, optional grout lines. */
export const mosaic = glEffect({
  name: 'mosaic',
  description: 'mosaic: the picture in square or hexagonal tiles (each tile one color), with optional grout lines between tiles',
  category: 'stylize',
  params: {
    size: P.num('tile size', 16, 2, 400, { ui: [4, 80], unit: 'px' }),
    shape: P.pick('tile shape', ['square', 'hexagon'], 'square'),
    grout: P.num('dark lines between tiles', 0, 0, 1),
  },
  glsl: `${PX}
uniform float size;
uniform int shape;
uniform float grout;
vec4 effect(vec2 uv) {
  vec2 q = toPx(uv);
  float s = max(2.0, size * pxScale);
  vec2 center;
  float edge;
  if (shape == 0) {
    vec2 c = floor(q / s);
    center = (c + 0.5) * s;
    vec2 f = abs(fract(q / s) - 0.5);
    edge = max(f.x, f.y) * 2.0;
  } else {
    vec2 r = vec2(1.0, 1.7320508);
    vec2 h = r * 0.5;
    vec2 p = q / s;
    vec2 a = mod(p, r) - h;
    vec2 b = mod(p - h, r) - h;
    vec2 g = dot(a, a) < dot(b, b) ? a : b;
    center = (p - g) * s;
    vec2 ag = abs(g);
    edge = max(dot(ag, normalize(vec2(1.0, 1.7320508))), ag.x) * 2.0;
  }
  vec4 c = getColor(toUv(center));
  c.rgb *= 1.0 - grout * 0.6 * smoothstep(0.82, 0.98, edge);
  return c;
}`,
});
