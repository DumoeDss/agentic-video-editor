// Digital glitch cut: around the cut horizontal slices slip and tear with an RGB split, a few blocks
// jump, and the picture switches to B slice by slice within a few frames. Different on every frame
// (deterministic per frame).
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'glitchCut',
  description: 'digital glitch cut: slices slip and tear with an RGB split around the cut, a few blocks jump, and B takes over slice by slice',
  category: 'glitch',
  ease: 'linear',
  params: {
    intensity: P.num('how strong the glitch gets', 0.5, 0, 1, { ui: [0.05, 1] }),
    sliceSize: P.num('typical height of the slipping slices', 36, 4, 1000, { ui: [8, 160], unit: 'px' }),
    rgbShift: P.num('largest red/blue offset', 16, 0, 400, { ui: [0, 60], unit: 'px' }),
  },
  glsl: `${PX}
uniform float intensity;
uniform float sliceSize;
uniform float rgbShift;
vec4 transition(vec2 uv) {
  float p = progress;
  vec2 q = toPx(uv);
  float fr = floor(frame);
  // bursty: strongest right at the cut, with a few flickers on the way in and out
  float burst = exp(-pow((p - 0.5) / 0.16, 2.0));
  float flick = step(0.72, ave_hash(vec2(fr, 41.0))) * 0.55;
  float g = intensity * clamp(burst + flick * sin(AVE_PI * p), 0.0, 1.0);
  float bs = max(4.0, sliceSize * pxScale);
  // slices of varying height (two scales of bands)
  float b1 = floor(q.y / bs);
  float b2 = floor(q.y / (bs * 0.37));
  float pick = step(0.5, ave_hash(vec3(b1, fr, 2.0)));
  float band = mix(b1, b2 + 1000.0, pick);
  float rb = ave_hash(vec3(band, fr, 3.0));
  float slipping = step(1.0 - g * 0.55, ave_hash(vec3(band, fr, 7.0)));
  float slip = (rb - 0.5) * 2.0 * slipping * g * 0.14 * resolution.x;
  // a few jumping blocks at the peak
  vec2 cell = floor(q / vec2(bs * 3.0, bs * 1.2));
  float jump = step(1.0 - g * 0.1, ave_hash(vec3(cell, fr)));
  vec2 boff = (ave_hash2(cell + fr * 13.0) - 0.5) * vec2(bs * 4.0, bs) * jump;
  vec2 qq = q + vec2(slip, 0.0) + boff;
  // the switch to B: per slice, close to the middle of the transition
  float m = step(0.5 + (ave_hash(vec2(b1, 77.0)) - 0.5) * 0.22 * intensity, p);
  float rs = rgbShift * pxScale * g * (0.35 + 0.65 * rb) * (0.4 + 0.6 * slipping);
  vec2 ug = toUv(qq);
  vec2 ur = toUv(qq + vec2(rs, 0.0));
  vec2 ub = toUv(qq - vec2(rs, 0.0));
  vec4 cg = mix(getFromColor(ug), getToColor(ug), m);
  vec4 cr = mix(getFromColor(ur), getToColor(ur), m);
  vec4 cb = mix(getFromColor(ub), getToColor(ub), m);
  vec4 c = vec4(cr.r, cg.g, cb.b, max(cg.a, max(cr.a, cb.a)));
  // fine scanlines and a rare inverted block while it is strong
  c.rgb *= 1.0 - 0.12 * g * mod(floor(q.y / max(1.0, pxScale * 2.0)), 2.0);
  float inv = jump * step(0.8, ave_hash(vec3(cell + vec2(5001.0, 0.0), fr)));
  c.rgb = mix(c.rgb, c.a - c.rgb, inv);
  return clamp(c, 0.0, 1.0);
}`,
});
