// Page curl: A is a sheet of paper that rolls up around a cylinder and folds back over itself,
// revealing B underneath (cylinder projection; shaded front, papery back side, cast shadow).
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'pageCurl',
  description: 'A curls up like a sheet of paper (rolling around a cylinder, papery back side, soft shadow) and folds away, revealing B',
  category: 'page',
  ease: 'easeInOutSine',
  params: {
    angle: P.num('side the page lifts from (0 = right edge, 90 = bottom edge, 30 = bottom-right corner)', 30, -360, 360, { ui: [-180, 180], unit: 'deg' }),
    radius: P.num('radius of the curl', 110, 10, 2000, { ui: [30, 400], unit: 'px' }),
    shadow: P.num('strength of the shadow on B', 0.6, 0, 1, { ui: [0, 1] }),
    paper: P.color('color of the back of the page', '#f2efe8'),
  },
  glsl: `${PX}
uniform float angle;
uniform float radius;
uniform float shadow;
uniform vec4 paper;
float coverage(vec2 px) {
  vec2 R = resolution;
  return clamp(min(min(px.x, R.x - px.x), min(px.y, R.y - px.y)) + 0.5, 0.0, 1.0);
}
vec4 backside(vec2 px, float light) {
  vec4 c = getFromColor(toUv(px));
  vec3 b = mix(c.rgb, paper.rgb * c.a, 0.86);
  return vec4(b * light, c.a);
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
  // 1. B, shadowed near the curl
  vec4 col = getToColor(uv);
  float sd = s - f;
  col.rgb *= 1.0 - shadow * 0.75 * exp(-max(sd - Rr * 0.85, 0.0) / (Rr * 0.9)) * step(f, s);
  // 2. the flat, not yet lifted part of A
  if (s < f) col = getFromColor(uv);
  // 3./4. the rolled part: front (lower) and back (upper) of the cylinder
  if (s >= f && s <= f + Rr + 1.0) {
    float edgeAA = clamp(f + Rr - s + 0.5, 0.0, 1.0);
    float th1 = asin(clamp((s - f) / Rr, 0.0, 1.0));
    vec2 p1 = base + (f + Rr * th1) * d;
    vec4 front = getFromColor(toUv(p1));
    front.rgb *= mix(1.0, 0.62, th1 / (0.5 * AVE_PI));
    col = mix(col, front, coverage(p1) * edgeAA);
    float th2 = AVE_PI - th1;
    vec2 p2 = base + (f + Rr * th2) * d;
    float light = mix(0.62, 1.0, (th2 - 0.5 * AVE_PI) / (0.5 * AVE_PI));
    col = mix(col, backside(p2, light), coverage(p2) * edgeAA);
  }
  // 5. the part that went over the top lies flat, back side up
  if (s < f) {
    vec2 pt = base + (2.0 * f + AVE_PI * Rr - s) * d;
    float cov = coverage(pt);
    // a soft crease shadow on A just outside the folded sheet
    col = mix(col, backside(pt, 1.0), cov);
  }
  return clamp(col, 0.0, 1.0);
}`,
});
