// Bokeh dissolve: both pictures go out of focus into soft bokeh discs (highlights bloom into round
// out-of-focus blobs) and B comes back into focus.
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'bokehDissolve',
  description: 'the picture goes out of focus into bokeh — bright points become soft round discs — and B comes back into focus',
  category: 'blur',
  ease: 'easeInOutSine',
  params: {
    radius: P.num('largest bokeh disc', 34, 1, 400, { ui: [6, 100], unit: 'px' }),
    highlights: P.num('how much the bright points bloom into discs', 1.2, 0, 4, { ui: [0, 2.5] }),
  },
  glsl: `
uniform float radius;
uniform float highlights;
const int TAPS = 64;
vec4 transition(vec2 uv) {
  float b = sin(AVE_PI * progress);
  float r = radius * pxScale * b;
  float m = smoothstep(0.35, 0.65, progress);
  if (r < 0.75) return mix(getFromColor(uv), getToColor(uv), m);
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  float a = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.5;
    float rr = sqrt(fi / float(TAPS));
    float th = fi * 2.39996323;
    vec2 o = vec2(cos(th), sin(th)) * rr * r / resolution;
    vec4 c = mix(getFromColor(uv + o), getToColor(uv + o), m);
    // bright samples weigh more: they spread into discs like real bokeh
    float l = ave_luma(c.rgb / max(c.a, 1e-4));
    float w = 1.0 + highlights * b * pow(l, 4.0) * 6.0;
    acc += c.rgb * w;
    wsum += w;
    a += c.a;
  }
  vec3 rgb = acc / wsum;
  return vec4(clamp(rgb, 0.0, 1.0), a / float(TAPS));
}`,
});
