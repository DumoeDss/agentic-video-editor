// Light and film: anamorphic flare, light leak overlay, diffusion (soft glow), film gate weave.
import { P } from '../../../core/param-meta.ts';
import { glEffect, PX } from '../../gpu-defs.ts';

const STREAK = `
uniform float streak;
const int K = 24;
vec4 effect(vec2 uv) {
  // long horizontal streak: exponential falloff, sampled wide at quarter resolution
  float reach = max(streak * pxScale, 1.0) / imageSize.x;
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int i = -K; i <= K; i++) {
    float x = float(i) / float(K);
    float w = exp(-abs(x) * 4.0);
    acc += getPrev(uv + vec2(x * reach, 0.0)) * w;
    wsum += w;
  }
  return acc / wsum;
}`;

/** Anamorphic lens flare: bright points throw long horizontal streaks. */
export const anamorphicFlare = glEffect({
  name: 'anamorphicFlare',
  description: 'anamorphic lens flare: the brightest points throw long, thin horizontal streaks (cool blue by default)',
  category: 'light',
  params: {
    threshold: P.num('brightness (luma) above which points flare', 0.88, 0, 1),
    streak: P.num('length of the streaks', 500, 10, 4000, { ui: [100, 1500], unit: 'px' }),
    intensity: P.num('strength', 0.45, 0, 4, { ui: [0, 2] }),
    color: P.color('color of the streaks', '#6fb6ff'),
  },
  spread: (p, env) => p.streak * env.scale + 2,
  passes: [
    {
      scale: 0.5,
      glsl: `
uniform float threshold;
vec4 effect(vec2 uv) {
  vec4 c = getColor(uv);
  float br = ave_luma(c.rgb);
  float k = smoothstep(threshold, min(1.0, threshold + 0.06), br);
  float v = br * k;
  return vec4(vec3(v), v);
}`,
    },
    // two passes of the same wide falloff: a long, smooth streak
    { scale: 0.25, glsl: STREAK },
    { scale: 0.25, glsl: STREAK },
    {
      glsl: `
uniform float intensity;
uniform vec4 color;
vec4 effect(vec2 uv) {
  vec4 c = getColor(uv);
  vec4 s = getPrev(uv) * intensity * 2.2;
  vec3 light = clamp(s.rgb * color.rgb, 0.0, 1.0);
  c.rgb = c.rgb + light * (vec3(c.a) - c.rgb) + light * (1.0 - c.a);
  c.a = c.a + clamp(s.a, 0.0, 1.0) * (1.0 - c.a);
  return clamp(c, 0.0, 1.0);
}`,
    },
  ],
});

/** Diffusion (Orton / pro-mist): a soft glow of the whole picture, highlights bloom gently. */
export const diffusion = glEffect({
  name: 'diffusion',
  description: 'diffusion filter (pro-mist / Orton look): a soft glow of the whole picture blended back in, highlights bloom gently, contrast softens',
  category: 'light',
  params: {
    radius: P.num('size of the glow', 30, 1, 400, { ui: [5, 120], unit: 'px' }),
    amount: P.num('strength of the glow', 0.35, 0, 1),
  },
  spread: (p, env) => p.radius * env.scale * 1.6 + 2,
  passes: [
    {
      scale: 0.5,
      glsl: `
uniform float radius;
const int K = 12;
vec4 effect(vec2 uv) {
  float sig = max(radius * pxScale * 0.5, 0.5) / imageSize.x;
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int i = -K; i <= K; i++) { float x = float(i) / float(K) * 3.0; float w = exp(-0.5 * x * x); acc += getColor(uv + vec2(x * sig, 0.0)) * w; ws += w; }
  return acc / ws;
}`,
    },
    {
      scale: 0.5,
      glsl: `
uniform float radius;
const int K = 12;
vec4 effect(vec2 uv) {
  float sig = max(radius * pxScale * 0.5, 0.5) / imageSize.y;
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int i = -K; i <= K; i++) { float x = float(i) / float(K) * 3.0; float w = exp(-0.5 * x * x); acc += getPrev(uv + vec2(0.0, x * sig)) * w; ws += w; }
  return acc / ws;
}`,
    },
    {
      glsl: `
uniform float amount;
vec4 effect(vec2 uv) {
  vec4 c = getColor(uv);
  vec4 g = getPrev(uv);
  // screen the glow over the picture, weighted toward its bright parts
  vec3 s = c.rgb + g.rgb * (vec3(c.a) - c.rgb);
  float l = ave_luma(g.rgb / max(g.a, 1e-4));
  c.rgb = mix(c.rgb, s, amount * (0.4 + 0.6 * l));
  c.a = max(c.a, g.a * amount);
  return clamp(c, 0.0, 1.0);
}`,
    },
  ],
});

/** Light leak overlay: a slowly drifting warm leak over the picture (screen blend). */
export const leakOverlay = glEffect({
  name: 'leakOverlay',
  description: 'animated light leak over the picture: warm light drifts in from an edge and breathes over time (screen blend; seed changes the pattern)',
  category: 'light',
  params: {
    color: P.color('main color', '#ff7b3a'),
    color2: P.color('second color', '#ffd27d'),
    intensity: P.num('strength', 0.45, 0, 2, { ui: [0, 1.2] }),
    speed: P.num('how fast it drifts', 0.4, 0, 4),
    side: P.pick('where the light comes from', ['left', 'right', 'top', 'bottom'], 'left'),
  },
  glsl: `${PX}
uniform vec4 color;
uniform vec4 color2;
uniform float intensity;
uniform float speed;
uniform int side;
vec4 effect(vec2 uv) {
  vec4 c = getColor(uv);
  vec2 q = toPx(uv) / resolution.y;
  float t = time * speed;
  float edge = side == 0 ? uv.x : side == 1 ? 1.0 - uv.x : side == 2 ? 1.0 - uv.y : uv.y;
  float n = ave_gfbm(q * 1.6 + vec2(t * 0.7, -t * 0.4) + seed * 0.01, 4);
  float n2 = ave_gfbm(q * 3.1 - vec2(t * 0.3, t * 0.5) + 9.0, 3);
  float leak = exp(-edge * (2.2 + 2.0 * n2)) * (0.45 + 0.9 * n) * (0.75 + 0.25 * sin(t * 1.7 + n * 3.0));
  vec3 lc = mix(color.rgb, color2.rgb, smoothstep(0.3, 0.9, n2));
  c.rgb = ave_screen(c.rgb, clamp(lc * leak * intensity, 0.0, 1.0) * c.a);
  return c;
}`,
});

/** Film gate weave: the picture jitters slightly like film in a projector gate, with flicker. */
export const gateWeave = glEffect({
  name: 'gateWeave',
  description: 'film gate weave: the frame drifts and jitters slightly like film running through a projector, with gentle brightness flicker',
  category: 'film',
  params: {
    weave: P.num('drift of the frame', 2.5, 0, 40, { ui: [0, 10], unit: 'px' }),
    jitter: P.num('frame-to-frame jitter', 0.8, 0, 20, { ui: [0, 5], unit: 'px' }),
    flicker: P.num('brightness flicker', 0.05, 0, 0.5, { ui: [0, 0.2] }),
  },
  spread: (p, env) => (p.weave + p.jitter) * env.scale + 2,
  glsl: `
uniform float weave;
uniform float jitter;
uniform float flicker;
vec4 effect(vec2 uv) {
  float fr = floor(frame);
  vec2 drift = vec2(ave_noise(vec2(time * 0.9, 1.0)), ave_noise(vec2(time * 1.3, 7.0))) - 0.5;
  vec2 jit = ave_hash2(vec2(fr, 3.0)) - 0.5;
  vec2 o = (drift * 2.0 * weave + jit * 2.0 * jitter) * pxScale / resolution;
  vec4 c = getColor(uv - o);
  c.rgb *= 1.0 + (ave_hash(vec2(fr, 11.0)) - 0.5) * 2.0 * flicker;
  return clamp(c, 0.0, 1.0);
}`,
});
