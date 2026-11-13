// Tilt-shift / depth of field: a sharp band, everything else blurs progressively (a "miniature" look).
import { P } from '../../../core/param-meta.ts';
import { glEffect } from '../../gpu-defs.ts';

const pass = (dir: 'x' | 'y') => `
uniform vec2 focus;
uniform float width;
uniform float falloff;
uniform float blur;
uniform float angle;
const int K = 14;
float amountAt(vec2 uv) {
  vec2 q = (uv - focus) * vec2(ratio, 1.0);
  float a = radians(angle);
  float d = abs(dot(q, vec2(-sin(a), cos(a))));
  return smoothstep(width * 0.5, width * 0.5 + max(falloff, 1e-3), d);
}
vec4 effect(vec2 uv) {
  float sigPx = blur * pxScale * 0.5 * amountAt(uv);
  if (sigPx < 0.3) return getPrev(uv);
  float sig = sigPx / ${dir === 'x' ? 'imageSize.x' : 'imageSize.y'};
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int i = -K; i <= K; i++) {
    float x = float(i) / float(K) * 2.6;
    vec2 o = ${dir === 'x' ? 'vec2(x * sig, 0.0)' : 'vec2(0.0, x * sig)'};
    // keep sharp pixels from bleeding into the blur: weight samples by their own blur amount
    float w = exp(-0.5 * x * x) * mix(0.15, 1.0, amountAt(uv + o));
    acc += getPrev(uv + o) * w;
    wsum += w;
  }
  return acc / wsum;
}`;

export default glEffect({
  name: 'tiltShift',
  description: 'depth of field: a sharp band at `focus`, the rest blurs out progressively (miniature / tilt-shift look)',
  category: 'blur',
  params: {
    focus: P.vec2('a point on the sharp band (fractions of the frame)', [0.5, 0.55]),
    width: P.num('height of the sharp band (fraction of the frame height)', 0.22, 0, 2, { ui: [0, 1] }),
    falloff: P.num('distance over which it goes fully soft (fraction)', 0.3, 0.001, 2, { ui: [0.02, 1] }),
    blur: P.num('blur radius far from the band', 22, 0, 400, { ui: [0, 80], unit: 'px' }),
    angle: P.num('tilt of the band', 0, -180, 180, { ui: [-90, 90], unit: 'deg' }),
  },
  spread: (p, env) => p.blur * env.scale * 1.3 + 2,
  passes: [{ glsl: pass('x') }, { glsl: pass('y') }],
});
