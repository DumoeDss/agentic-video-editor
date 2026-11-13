// Liquid melt: A melts and drips down the frame in uneven streams, revealing B behind it.
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'liquidMelt',
  description: 'A melts and runs down the frame in uneven drips (stretched, with a glossy leading edge), revealing B behind it',
  category: 'distort',
  ease: 'easeInOutSine',
  params: {
    drips: P.num('number of drips across the frame', 14, 2, 80, { ui: [4, 40] }),
    unevenness: P.num('how uneven the drips are', 0.6, 0, 1),
    gloss: P.num('glossy highlight on the leading edge', 0.35, 0, 1),
  },
  glsl: `
uniform float drips;
uniform float unevenness;
uniform float gloss;
vec4 transition(vec2 uv) {
  float x = uv.x * drips;
  // smooth per-column delay (interpolated hash = rounded drip shapes)
  float i = floor(x);
  float f = fract(x);
  float h0 = ave_hash(vec2(i, 5.0));
  float h1 = ave_hash(vec2(i + 1.0, 5.0));
  float delay = mix(h0, h1, f * f * (3.0 - 2.0 * f)) * unevenness;
  float p = clamp(progress * (1.0 + unevenness) - delay, 0.0, 1.0);
  // how far this column has run down (y up: the picture slides toward y = 0) and how much it stretched;
  // it starts slowly and speeds up, but the window's middle already shows the melt well under way
  float fall = p * (0.35 + 0.9 * p);
  float yy = uv.y + fall;
  float stretch = 1.0 + fall * 0.6;
  vec2 src = vec2(uv.x, 1.0 - (1.0 - yy) / stretch);
  if (yy > 1.0 || src.y > 1.0 || src.y < 0.0) {
    // the melted part has left: B
    vec4 b = getToColor(uv);
    return b;
  }
  vec4 a = getFromColor(src);
  // glossy rim at the top of the melting part
  float edge = 1.0 - smoothstep(0.0, 0.03, 1.0 - yy);
  a.rgb += gloss * edge * step(0.001, fall) * 0.6 * a.a;
  return clamp(a, 0.0, 1.0);
}`,
});
