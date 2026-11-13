// Page curl: A is a sheet that rolls up around a cylinder and folds back over itself, revealing B.
// The back of the sheet is the picture seen from behind (mirrored, dimmed) or paper with the picture
// faintly showing through; the roll has soft shading and a highlight, and casts a shadow onto B.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'pageCurl',
  description: 'A curls up like a sheet (rolling around a cylinder) and folds away, revealing B; the back shows the picture mirrored and dimmed, or paper; soft highlight on the roll and a shadow on B',
  category: 'page',
  ease: 'easeInOutSine',
  params: {
    angle: P.num('side the page lifts from (0 = right edge, 90 = bottom edge, 30 = bottom-right corner)', 30, -360, 360, { ui: [-180, 180], unit: 'deg' }),
    radius: P.num('radius of the curl', 140, 10, 2000, { ui: [40, 400], unit: 'px' }),
    backside: P.pick('back of the sheet: the picture seen from behind, or paper', ['image', 'paper'], 'image'),
    backDim: P.num('how much darker the back is', 0.45, 0, 1),
    paper: P.color('paper color (backside "paper")', '#d9d4ca'),
    showThrough: P.num('how much of the picture shows through the paper', 0.2, 0, 1),
    highlight: P.num('soft highlight along the roll', 0.3, 0, 1),
    shadow: P.num('strength of the shadow on B', 0.55, 0, 1),
  },
  glsl: `${PX}
uniform float angle;
uniform float radius;
uniform int backside;
uniform float backDim;
uniform vec4 paper;
uniform float showThrough;
uniform float highlight;
uniform float shadow;
float coverage(vec2 px) {
  vec2 R = resolution;
  return clamp(min(min(px.x, R.x - px.x), min(px.y, R.y - px.y)) + 0.5, 0.0, 1.0);
}
// the back of the sheet at canvas pixel px, lit by 'light'
vec4 back(vec2 px, float light) {
  vec4 c = getFromColor(toUv(px));
  vec3 rgb;
  if (backside == 0) {
    vec3 s = c.rgb;
    s = mix(s, vec3(ave_luma(s)), 0.25);
    rgb = s * (1.0 - backDim);
  } else {
    vec3 through = vec3(ave_luma(c.rgb / max(c.a, 1e-4)));
    rgb = paper.rgb * mix(vec3(1.0), 0.55 + 0.45 * through, showThrough) * c.a;
  }
  return vec4(rgb * light, c.a);
}
vec4 transition(vec2 uv) {
  vec2 q = toPx(uv);
  vec2 R = resolution;
  float a = radians(angle);
  vec2 d = vec2(cos(a), sin(a));
  float c0 = 0.0, c1 = R.x * d.x, c2 = R.y * d.y, c3 = dot(R, d);
  float uMin = min(min(c0, c1), min(c2, c3));
  float uMax = max(max(c0, c1), max(c2, c3));
  float Rr = max(radius * pxScale, 2.0);
  float f = mix(uMax, uMin - 2.4 * Rr, progress);
  float s = dot(q, d);
  vec2 base = q - s * d;
  // 1. B, with the roll's soft shadow falling onto it
  vec4 col = getToColor(uv);
  float sd = s - (f + Rr);
  float sh = s > f ? shadow * exp(-max(sd, 0.0) / (Rr * 0.8)) : 0.0;
  col.rgb *= 1.0 - 0.7 * sh;
  // 2. the flat, not yet lifted part of A
  if (s < f) col = getFromColor(uv);
  // 3./4. the rolled part: front (lower) and back (upper) of the cylinder
  if (s >= f && s <= f + Rr + 1.0) {
    float edgeAA = clamp(f + Rr - s + 0.5, 0.0, 1.0);
    float th1 = asin(clamp((s - f) / Rr, 0.0, 1.0));
    vec2 p1 = base + (f + Rr * th1) * d;
    vec4 front = getFromColor(toUv(p1));
    front.rgb *= mix(1.0, 0.6, pow(th1 / (0.5 * AVE_PI), 1.4));
    col = mix(col, front, coverage(p1) * edgeAA);
    float th2 = AVE_PI - th1;
    vec2 p2 = base + (f + Rr * th2) * d;
    float k = (th2 - 0.5 * AVE_PI) / (0.5 * AVE_PI);
    float light = mix(0.55, 1.0, k);
    vec4 b2 = back(p2, light);
    // a soft highlight where the roll faces the light
    b2.rgb += highlight * 0.35 * exp(-pow((k - 0.62) / 0.16, 2.0)) * b2.a;
    col = mix(col, b2, coverage(p2) * edgeAA);
  }
  // 5. the part that went over the top lies flat, back side up (a little shade near the fold)
  if (s < f) {
    vec2 pt = base + (2.0 * f + AVE_PI * Rr - s) * d;
    float nearFold = exp(-(f - s) / (Rr * 0.6));
    col = mix(col, back(pt, 1.0 - 0.15 * nearFold), coverage(pt));
  }
  return clamp(col, 0.0, 1.0);
}`,
});
