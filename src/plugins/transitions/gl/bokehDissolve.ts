// Bokeh dissolve: both pictures go out of focus and the picture's highlights turn into bokeh balls —
// sharp-edged round (or polygonal, like a stopped-down iris) discs of light — while A dissolves into B,
// which then comes back into focus.
//
// Bokeh balls: a jittered grid of candidate centers; each takes the color of the (mixed) picture at
// its center and shows up only where that color is bright, as a flat disc with a slightly brighter rim
// (screen-blended over the defocused picture). Unlike blurDissolve, the light keeps a visible shape.
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'bokehDissolve',
  description: 'out of focus into bokeh: the highlights become sharp-edged discs of light (round or polygonal) while A dissolves into B, which comes back into focus',
  category: 'blur',
  ease: 'easeInOutSine',
  params: {
    radius: P.num('defocus of the pictures at the cut', 26, 1, 400, { ui: [6, 100], unit: 'px' }),
    size: P.num('size of the bokeh balls (fraction of the frame height)', 0.075, 0.01, 0.4, { ui: [0.03, 0.2] }),
    amount: P.num('how bright the bokeh balls are', 1, 0, 2),
    threshold: P.num('how bright a part of the picture must be to make a ball', 0.55, 0, 1),
    blades: P.int('iris blades: 0 = round balls, 5-8 = polygons', 0, 0, 12),
  },
  glsl: `
uniform float radius;
uniform float size;
uniform float amount;
uniform float threshold;
uniform int blades;
const int TAPS = 48;
vec4 mixed(vec2 uv, float m) { return mix(getFromColor(uv), getToColor(uv), m); }
// distance of d from the center in units of the disc radius (polygon: distance to its edge)
float discDist(vec2 d, float R) {
  float r = length(d);
  if (blades < 3) return r / R;
  float n = float(blades);
  float th = atan(d.y, d.x) + 0.35;
  float seg = 2.0 * AVE_PI / n;
  float k = cos(AVE_PI / n) / cos(mod(th, seg) - seg * 0.5);
  return r / (R * k);
}
vec4 transition(vec2 uv) {
  float b = sin(AVE_PI * progress);
  float m = smoothstep(0.35, 0.65, progress);
  // defocused picture (disc kernel)
  vec4 base = mixed(uv, m);
  float r = radius * pxScale * b;
  if (r >= 0.75) {
    vec4 acc = vec4(0.0);
    for (int i = 0; i < TAPS; i++) {
      float fi = float(i) + 0.5;
      float rr = sqrt(fi / float(TAPS));
      float th = fi * 2.39996323;
      acc += mixed(uv + vec2(cos(th), sin(th)) * rr * r / resolution, m);
    }
    base = acc / float(TAPS);
  }
  if (b < 0.02 || amount <= 0.0) return base;
  // bokeh balls on a jittered grid (aspect-correct units: frame height = 1)
  vec2 q = uv * vec2(ratio, 1.0);
  float cell = size * 1.7;
  vec2 g = floor(q / cell);
  vec3 light = vec3(0.0);
  float alpha = 0.0;
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 c = g + vec2(float(i), float(j));
      vec2 h = ave_hash2(c + seed);
      vec2 center = (c + 0.15 + 0.7 * h) * cell;
      float R = size * (0.55 + 0.6 * ave_hash(c + seed + 17.0)) * (0.35 + 0.65 * b);
      float dd = discDist(q - center, R);
      if (dd > 1.05) continue;
      // the brightest of five samples around the center: balls light up near bright parts too
      vec2 cu = center / vec2(ratio, 1.0);
      vec2 sp = vec2(R * 0.8 / ratio, R * 0.8);
      vec4 src = mixed(cu, m);
      float l = ave_luma(src.rgb / max(src.a, 1e-4));
      for (int k = 0; k < 4; k++) {
        vec2 o = vec2(k == 0 ? 1.0 : k == 1 ? -1.0 : 0.0, k == 2 ? 1.0 : k == 3 ? -1.0 : 0.0) * sp;
        vec4 s2 = mixed(cu + o, m);
        float l2 = ave_luma(s2.rgb / max(s2.a, 1e-4));
        if (l2 > l) { l = l2; src = s2; }
      }
      vec3 col = src.rgb / max(src.a, 1e-4);
      float on = smoothstep(threshold, threshold + 0.2, l) * (0.6 + 0.4 * ave_hash(c + seed + 3.0));
      if (on <= 0.0) continue;
      float edge = 1.0 - smoothstep(0.94, 1.0, dd);
      float rim = smoothstep(0.75, 0.97, dd) * edge * 0.25;
      float cov = edge * (0.75 + rim) * on * b * amount;
      light = ave_screen(light, clamp(col * cov, 0.0, 1.0));
      alpha = max(alpha, cov * src.a);
    }
  vec3 rgb = ave_screen(base.rgb, light);
  return vec4(min(rgb, vec3(max(base.a, alpha))), max(base.a, alpha));
}`,
});
