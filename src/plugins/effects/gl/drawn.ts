// Hand-drawn finish: line boil (the drawing re-traced a few times a second) and a palette gradient map
// (brightness → a ramp of colors, interpolated in OKLab so it stays even and does not go muddy).
import { z } from 'zod';
import { P } from '../../../core/param-meta.ts';
import { colorSchema } from '../../../core/schema-parts.ts';
import { parseColor } from '../../../core/color.ts';
import { glEffect, PX } from '../../gpu-defs.ts';

/**
 * Line boil: every drawing (drawRate a second; 12 = "on twos" at 24 fps) the picture is displaced by a
 * new low-frequency noise field — outlines wobble like a re-traced animation drawing, still between drawings.
 */
export const lineBoil = glEffect({
  name: 'lineBoil',
  description:
    'hand-drawn line boil: the picture wobbles slightly and changes only `drawRate` times a second (12 = on twos), like an animation drawing re-traced; on an illustration it reads as "drawn", keep it off titles you want clean',
  category: 'stylize',
  params: {
    amount: P.num('how far lines move (px)', 1.4, 0, 20, { ui: [0, 4], unit: 'px' }),
    scale: P.num('size of the wobbles (px): small = jittery outlines, large = whole shapes breathing', 34, 4, 600, { ui: [10, 160], unit: 'px' }),
    drawRate: P.num('drawings per second (12 = on twos, 8 = on threes, 24 = every frame at 24 fps)', 12, 1, 60, { ui: [4, 24] }),
  },
  spread: (p, env) => p.amount * env.scale + 2,
  glsl: `${PX}
uniform float amount;
uniform float scale;
uniform float drawRate;
vec4 effect(vec2 uv) {
  vec2 q = toPx(uv);
  // one field per drawing (clip-local time, so the same clip boils the same way wherever it is)
  float k = floor(time * drawRate + 1e-4);
  vec2 p = q / max(scale * pxScale, 2.0);
  vec2 n = vec2(ave_noise(vec3(p, k * 1.618 + 0.5)), ave_noise(vec3(p + vec2(41.3, 17.9), k * 1.618 + 7.5))) - 0.5;
  return getColor(toUv(q + n * 2.0 * amount * pxScale));
}`,
});

// ---------------------------------------------------------------- gradient map
const stopSchema = z.union([colorSchema, z.tuple([z.number().min(0).max(1), colorSchema])]);
const stopsSchema = z
  .array(stopSchema)
  .min(2)
  .max(8)
  .superRefine((stops, ctx) => {
    const pos = stops.map((s) => (Array.isArray(s) ? s[0] : undefined));
    if (pos.some((p) => p !== undefined) && pos.some((p) => p === undefined))
      ctx.addIssue({ code: 'custom', message: 'give every stop a position ([0.3, "#2a6f8f"]) or none (plain colors, evenly spaced)' });
    for (let i = 1; i < pos.length; i++)
      if (pos[i] !== undefined && pos[i - 1] !== undefined && pos[i]! < pos[i - 1]!) ctx.addIssue({ code: 'custom', path: [i, 0], message: `stop positions must rise: ${pos[i]} comes after ${pos[i - 1]}` });
  })
  .default(['#140b1e', '#3a1745', '#c8373a', '#ffa552', '#ffe3b0']);

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/** CSS color → OKLab [L, a, b] */
export function oklab(color: string): [number, number, number] {
  const p = parseColor(color) ?? [0, 0, 0, 1];
  const [r, g, b] = [p[0], p[1], p[2]].map((v) => srgbToLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** Stops as positions + OKLab colors (evenly spaced when plain colors are given). */
export function rampStops(stops: Array<string | [number, string]>): Array<{ p: number; lab: [number, number, number] }> {
  return stops.map((s, i) => (Array.isArray(s) ? { p: s[0], lab: oklab(s[1]) } : { p: stops.length > 1 ? i / (stops.length - 1) : 0, lab: oklab(s) }));
}

export const gradientMap = glEffect({
  name: 'gradientMap',
  description:
    'palette gradient map: the brightness of the picture picks a color on a ramp of 2–8 `stops` (shadows → highlights), blended in OKLab (even steps, no muddy middle); `amount` mixes it with the original — pulls illustrations, photos and 3D into one palette',
  category: 'color',
  params: {
    stops: P.colors('2–8 colors from the shadows to the highlights (evenly spaced), or [position 0..1, color] pairs', stopsSchema, ['#140b1e', '#3a1745', '#c8373a', '#ffa552', '#ffe3b0']),
    amount: P.num('mix with the original (0 = original, 1 = only the ramp)', 1, 0, 1),
    low: P.num('brightness that maps to the first stop (raise it to push shadows into the ramp)', 0, 0, 1),
    high: P.num('brightness that maps to the last stop', 1, 0, 1),
    space: P.pick('where colors between stops are blended: oklab (perceptually even) or rgb', ['oklab', 'rgb'], 'oklab'),
  },
  uniforms: (params) => {
    const st = rampStops(params.stops);
    const out: Record<string, number | number[]> = { stopCount: st.length };
    for (let i = 0; i < 8; i++) {
      const s = st[Math.min(i, st.length - 1)];
      out[`stopLab${i}`] = s.lab;
      out[`stopPos${i}`] = s.p;
    }
    return out;
  },
  glsl: `
uniform float amount;
uniform float low;
uniform float high;
uniform int space;
uniform int stopCount;
uniform vec3 stopLab0; uniform vec3 stopLab1; uniform vec3 stopLab2; uniform vec3 stopLab3;
uniform vec3 stopLab4; uniform vec3 stopLab5; uniform vec3 stopLab6; uniform vec3 stopLab7;
uniform float stopPos0; uniform float stopPos1; uniform float stopPos2; uniform float stopPos3;
uniform float stopPos4; uniform float stopPos5; uniform float stopPos6; uniform float stopPos7;
vec3 labAt(int i) {
  return i == 0 ? stopLab0 : i == 1 ? stopLab1 : i == 2 ? stopLab2 : i == 3 ? stopLab3 : i == 4 ? stopLab4 : i == 5 ? stopLab5 : i == 6 ? stopLab6 : stopLab7;
}
float posAt(int i) {
  return i == 0 ? stopPos0 : i == 1 ? stopPos1 : i == 2 ? stopPos2 : i == 3 ? stopPos3 : i == 4 ? stopPos4 : i == 5 ? stopPos5 : i == 6 ? stopPos6 : stopPos7;
}
vec3 labToLinear(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  return vec3(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
              -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
              -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}
vec3 rampColor(float x) {
  int n = max(stopCount, 2);
  vec3 a = labAt(0); vec3 b = labAt(0); float t = 0.0;
  if (x <= posAt(0)) { a = labAt(0); b = a; }
  else if (x >= posAt(n - 1)) { a = labAt(n - 1); b = a; }
  else {
    for (int i = 0; i < 7; i++) {
      if (i + 1 >= n) break;
      float p0 = posAt(i), p1 = posAt(i + 1);
      if (x >= p0 && x <= p1) { a = labAt(i); b = labAt(i + 1); t = (x - p0) / max(p1 - p0, 1e-5); break; }
    }
  }
  if (space == 1) {
    // rgb: blend the two stop colors in sRGB
    vec3 ca = ave_toSrgb(clamp(labToLinear(a), 0.0, 1.0)), cb = ave_toSrgb(clamp(labToLinear(b), 0.0, 1.0));
    return mix(ca, cb, t);
  }
  return ave_toSrgb(clamp(labToLinear(mix(a, b, t)), 0.0, 1.0));
}
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  float y = clamp((ave_luma(c.rgb) - low) / max(high - low, 1e-4), 0.0, 1.0);
  c.rgb = mix(c.rgb, rampColor(y), amount);
  return ave_premul(c);
}`,
});
