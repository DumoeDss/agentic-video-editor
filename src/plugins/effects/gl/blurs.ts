// GPU blurs: gaussian, lens (bokeh), spin and zoom.
import { P } from '../../../core/param-meta.ts';
import { glEffect } from '../../gpu-defs.ts';

const gauss = (dir: 'x' | 'y') => `
uniform float radius;
const int K = 20;
vec4 effect(vec2 uv) {
  float sig = max(radius * pxScale * 0.5, 0.4) / ${dir === 'x' ? 'imageSize.x' : 'imageSize.y'};
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int i = -K; i <= K; i++) {
    float x = float(i) / float(K) * 3.0;
    float w = exp(-0.5 * x * x);
    acc += getPrev(uv + ${dir === 'x' ? 'vec2(x * sig, 0.0)' : 'vec2(0.0, x * sig)'}) * w;
    wsum += w;
  }
  return acc / wsum;
}`;

/** High-quality gaussian blur (separable, two passes). */
export const softBlur = glEffect({
  name: 'softBlur',
  description: 'smooth gaussian blur on the GPU (two passes, any radius, clean edges with transparency)',
  category: 'blur',
  params: { radius: P.num('blur radius', 12, 0, 500, { ui: [0, 80], unit: 'px' }) },
  spread: (p, env) => p.radius * env.scale * 1.6 + 2,
  passes: [{ glsl: gauss('x') }, { glsl: gauss('y') }],
});

/** Lens blur: a disc-shaped (bokeh) defocus where highlights become round discs. */
export const lensBlur = glEffect({
  name: 'lensBlur',
  description: 'lens (bokeh) blur: a disc-shaped defocus in which bright points become soft round discs, like an out-of-focus lens',
  category: 'blur',
  params: {
    radius: P.num('size of the defocus discs', 14, 0, 200, { ui: [0, 60], unit: 'px' }),
    highlights: P.num('how strongly bright points bloom into discs', 1, 0, 4, { ui: [0, 2.5] }),
  },
  spread: (p, env) => p.radius * env.scale + 2,
  glsl: `
uniform float radius;
uniform float highlights;
const int TAPS = 72;
vec4 effect(vec2 uv) {
  float r = radius * pxScale;
  if (r < 0.75) return getColor(uv);
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.5;
    float rr = sqrt(fi / float(TAPS));
    float th = fi * 2.39996323;
    vec4 c = getColor(uv + vec2(cos(th), sin(th)) * rr * r / imageSize);
    float l = ave_luma(c.rgb / max(c.a, 1e-4));
    float w = 1.0 + highlights * pow(l, 4.0) * 5.0;
    acc += c * w;
    wsum += w;
  }
  return acc / wsum;
}`,
});

/** Spin (rotational) blur around a center. */
export const spinBlur = glEffect({
  name: 'spinBlur',
  description: 'rotational blur around `center` (a spinning wheel, a turning camera); stronger toward the edges',
  category: 'blur',
  params: {
    angle: P.num('blur arc', 6, 0, 180, { ui: [0, 40], unit: 'deg' }),
    center: P.vec2('center of the spin (fractions)', [0.5, 0.5]),
  },
  glsl: `
uniform float angle;
uniform vec2 center;
const int N = 32;
vec4 effect(vec2 uv) {
  vec2 asp = vec2(ratio, 1.0);
  vec2 d = (uv - center) * asp;
  float a = radians(angle);
  vec4 acc = vec4(0.0);
  float j = ave_hash(gl_FragCoord.xy);
  for (int i = 0; i < N; i++) {
    float t = ((float(i) + j) / float(N) - 0.5) * a;
    vec2 r = vec2(cos(t) * d.x - sin(t) * d.y, sin(t) * d.x + cos(t) * d.y);
    acc += getColor(r / asp + center);
  }
  return acc / float(N);
}`,
});

/** Zoom burst: a radial blur that streaks outward from a center. */
export const zoomBurst = glEffect({
  name: 'zoomBurst',
  description: 'zoom burst: radial streaks from `center` (a crash zoom frozen in a frame); the center stays sharp',
  category: 'blur',
  params: {
    amount: P.num('streak length (fraction of the distance to the center)', 0.12, 0, 1, { ui: [0, 0.4] }),
    center: P.vec2('center of the burst (fractions)', [0.5, 0.5]),
  },
  glsl: `
uniform float amount;
uniform vec2 center;
const int N = 36;
vec4 effect(vec2 uv) {
  vec2 d = uv - center;
  vec4 acc = vec4(0.0);
  float j = ave_hash(gl_FragCoord.xy);
  for (int i = 0; i < N; i++) {
    float k = (float(i) + j) / float(N);
    acc += getColor(center + d * (1.0 - amount * k));
  }
  return acc / float(N);
}`,
});
