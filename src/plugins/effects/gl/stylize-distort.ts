// Stylize and distort: toon, neon edges, water ripple, lens distortion, sharpen.
import { P } from '../../../core/param-meta.ts';
import { glEffect, PX } from '../../gpu-defs.ts';

const SOBEL = `
float lumaAt(vec2 uv) { vec4 c = getColor(uv); return ave_luma(c.rgb); }
float edgeAt(vec2 uv, vec2 t) {
  float tl = lumaAt(uv + vec2(-t.x, t.y)), tc = lumaAt(uv + vec2(0.0, t.y)), tr = lumaAt(uv + t);
  float ml = lumaAt(uv - vec2(t.x, 0.0)), mr = lumaAt(uv + vec2(t.x, 0.0));
  float bl = lumaAt(uv - t), bc = lumaAt(uv - vec2(0.0, t.y)), br = lumaAt(uv + vec2(t.x, -t.y));
  float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
  float gy = (tl + 2.0 * tc + tr) - (bl + 2.0 * bc + br);
  return length(vec2(gx, gy));
}`;

/** Toon / cel shading: flattened colors and ink outlines. */
export const toon = glEffect({
  name: 'toon',
  description: 'toon / cel look: colors flattened into a few bands and dark ink outlines on the edges',
  category: 'stylize',
  params: {
    levels: P.int('color bands per channel', 5, 2, 16),
    outline: P.num('strength of the ink outlines', 0.8, 0, 1),
    width: P.num('outline width', 1.5, 0.5, 10, { unit: 'px' }),
  },
  glsl: `${SOBEL}
uniform int levels;
uniform float outline;
uniform float width;
// a staircase that keeps 0 at 0 and 1 at 1 (black stays black, gray stays gray: no false color in
// the shadows) with slightly softened steps (no jaggies on smooth gradients)
float stair(float v, float n) { float x = v * n; return (floor(x) + smoothstep(0.42, 0.58, fract(x))) / n; }
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  float n = float(levels);
  vec3 hsv = ave_rgb2hsv(c.rgb);
  hsv.z = stair(hsv.z, n);
  hsv.y = min(1.0, stair(hsv.y, n) * 1.1);
  vec3 flat3 = ave_hsv2rgb(hsv);
  float e = edgeAt(uv, width * pxScale / imageSize);
  float ink = smoothstep(0.25, 0.6, e) * outline;
  c.rgb = flat3 * (1.0 - ink);
  return ave_premul(c);
}`,
});

/** Neon edges: the picture's edges glow in a color over a darkened picture. */
export const neonEdges = glEffect({
  name: 'neonEdges',
  description: 'neon edges: the outlines of the picture glow in a color while the rest darkens (a tron / sci-fi look)',
  category: 'stylize',
  params: {
    color: P.color('glow color (white = the picture\'s own colors)', '#38e1ff'),
    darken: P.num('how dark the rest gets', 0.75, 0, 1),
    width: P.num('edge width', 1.5, 0.5, 10, { unit: 'px' }),
    glow: P.num('glow around the edges', 0.6, 0, 2),
  },
  glsl: `${SOBEL}
uniform vec4 color;
uniform float darken;
uniform float width;
uniform float glow;
vec4 effect(vec2 uv) {
  vec4 c = getColor(uv);
  vec2 t = width * pxScale / imageSize;
  float e = smoothstep(0.08, 0.5, edgeAt(uv, t));
  // a cheap halo: edges a few pixels away
  float h = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    h += smoothstep(0.08, 0.5, edgeAt(uv + vec2(cos(a), sin(a)) * t * 4.0, t));
  }
  h /= 8.0;
  vec3 tint = color.rgb * mix(vec3(1.0), c.rgb / max(c.a, 1e-4), step(0.99, min(color.r, min(color.g, color.b))));
  vec3 o = c.rgb * (1.0 - darken) + tint * c.a * (e + h * glow * 0.6);
  return vec4(clamp(o, 0.0, 1.0), c.a);
}`,
});

/** Water ripple: the picture seen through moving water (or a single ripple from a point). */
export const waterRipple = glEffect({
  name: 'waterRipple',
  description: 'the picture seen through gently moving water: overlapping ripples refract it, with faint caustic highlights',
  category: 'distort',
  params: {
    strength: P.num('refraction', 6, 0, 100, { ui: [0, 24], unit: 'px' }),
    scale: P.num('size of the waves', 120, 10, 2000, { ui: [30, 400], unit: 'px' }),
    speed: P.num('how fast the water moves', 1, 0, 6),
    caustics: P.num('soft light on the wave crests', 0, 0, 1),
  },
  spread: (p, env) => p.strength * env.scale + 2,
  glsl: `${PX}
uniform float strength;
uniform float scale;
uniform float speed;
uniform float caustics;
float h(vec2 p, float t) {
  return ave_gnoise(p + vec2(t * 0.35, t * 0.2)) * 0.6 + ave_gnoise(p * 2.1 - vec2(t * 0.4, -t * 0.3) + 5.0) * 0.4;
}
vec4 effect(vec2 uv) {
  vec2 q = toPx(uv);
  float t = time * speed;
  vec2 p = q / max(scale * pxScale, 4.0);
  float e = 0.05;
  float h0 = h(p, t);
  vec2 grad = vec2(h(p + vec2(e, 0.0), t) - h0, h(p + vec2(0.0, e), t) - h0) / e;
  vec4 c = getColor(toUv(q + grad * strength * pxScale));
  // crests catch the light: a smooth function of the wave height, no contour lines
  float light = smoothstep(0.55, 0.85, h0);
  c.rgb = ave_screen(c.rgb, vec3(light * caustics * 0.35) * c.a);
  return c;
}`,
});

/** Lens distortion: barrel (+) or pincushion (−) distortion with matching color fringes. */
export const lensDistortion = glEffect({
  name: 'lensDistortion',
  description: 'lens distortion: barrel (+, wide-angle bulge) or pincushion (−); optional color fringes at the edges and zoom to hide the corners',
  category: 'lens',
  params: {
    amount: P.num('barrel (+) / pincushion (−)', 0.15, -1, 1, { ui: [-0.5, 0.5] }),
    fringe: P.num('color fringes at the edges', 0.3, 0, 2),
    zoom: P.num('zoom in to hide the stretched corners (0 = automatic)', 0, 0, 1),
  },
  glsl: `
uniform float amount;
uniform float fringe;
uniform float zoom;
vec2 distort(vec2 uv, float k) {
  vec2 d = (uv - 0.5) * vec2(ratio, 1.0);
  float r2 = dot(d, d) / dot(vec2(ratio, 1.0) * 0.5, vec2(ratio, 1.0) * 0.5);
  float z = zoom > 0.0 ? 1.0 + zoom : 1.0 + max(k, 0.0) * 0.55;
  d *= (1.0 - k * 0.5 * r2) / z;
  return d / vec2(ratio, 1.0) + 0.5;
}
vec4 effect(vec2 uv) {
  float f = fringe * 0.02 * abs(amount);
  vec4 g = getColor(distort(uv, amount));
  vec4 r = getColor(distort(uv, amount * (1.0 + f * 4.0)));
  vec4 b = getColor(distort(uv, amount * (1.0 - f * 4.0)));
  vec2 du = distort(uv, amount);
  float inside = step(0.0, du.x) * step(du.x, 1.0) * step(0.0, du.y) * step(du.y, 1.0);
  return vec4(r.r, g.g, b.b, g.a) * inside;
}`,
});

/** Sharpen: unsharp mask with a threshold that leaves noise alone. */
export const sharpen = glEffect({
  name: 'sharpen',
  description: 'sharpen (unsharp mask): crisper detail without halos on flat areas (threshold leaves noise and smooth gradients alone)',
  category: 'stylize',
  params: {
    amount: P.num('strength', 0.5, 0, 3, { ui: [0, 1.5] }),
    radius: P.num('size of the detail to sharpen', 1.2, 0.3, 10, { unit: 'px' }),
    threshold: P.num('ignore differences smaller than this', 0.02, 0, 0.3),
  },
  glsl: `
uniform float amount;
uniform float radius;
uniform float threshold;
vec4 effect(vec2 uv) {
  vec4 c = getColor(uv);
  vec2 t = radius * pxScale / imageSize;
  vec4 blur = (getColor(uv + vec2(t.x, 0.0)) + getColor(uv - vec2(t.x, 0.0)) + getColor(uv + vec2(0.0, t.y)) + getColor(uv - vec2(0.0, t.y))) * 0.15
            + (getColor(uv + t) + getColor(uv - t) + getColor(uv + vec2(t.x, -t.y)) + getColor(uv + vec2(-t.x, t.y))) * 0.1;
  vec3 diff = c.rgb - blur.rgb;
  float k = smoothstep(threshold, threshold * 2.0 + 0.001, abs(ave_luma(diff)));
  return vec4(clamp(c.rgb + diff * amount * k * 1.5, 0.0, c.a), c.a);
}`,
});
