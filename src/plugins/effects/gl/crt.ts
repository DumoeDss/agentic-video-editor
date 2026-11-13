// CRT monitor: screen curvature, scanlines, RGB aperture mask, phosphor glow, vignette and flicker.
import { P } from '../../../core/param-meta.ts';
import { glEffect, PX } from '../../gpu-defs.ts';

export default glEffect({
  name: 'crt',
  description: 'old CRT monitor: curved glass, scanlines, RGB aperture mask, phosphor glow, dark corners and a slight flicker',
  category: 'stylize',
  params: {
    curvature: P.num('bulge of the screen', 0.08, 0, 0.5, { ui: [0, 0.25] }),
    scanlines: P.num('scanline strength', 0.5, 0, 1),
    lineSize: P.num('scanline spacing', 4, 1, 40, { ui: [2, 12], unit: 'px' }),
    mask: P.num('RGB aperture mask strength', 0.3, 0, 1),
    glow: P.num('phosphor glow', 0.35, 0, 2, { ui: [0, 1] }),
    vignette: P.num('dark corners', 0.4, 0, 1),
    flicker: P.num('brightness flicker', 0.04, 0, 0.5, { ui: [0, 0.2] }),
  },
  glsl: `${PX}
uniform float curvature;
uniform float scanlines;
uniform float lineSize;
uniform float mask;
uniform float glow;
uniform float vignette;
uniform float flicker;
vec4 effect(vec2 uv) {
  vec2 d = uv * 2.0 - 1.0;
  vec2 k = d * vec2(ratio, 1.0) / max(ratio, 1.0);
  d *= 1.0 + curvature * dot(k, k);
  vec2 cuv = d * 0.5 + 0.5;
  // the screen's edge (soft, a few pixels)
  vec2 e = min(cuv, 1.0 - cuv) * resolution;
  float edge = clamp(min(e.x, e.y) / (2.0 * pxScale), 0.0, 1.0);
  vec4 c = getColor(clamp(cuv, 0.0, 1.0));
  // phosphor glow: a small blur added back
  if (glow > 0.0) {
    vec4 b = vec4(0.0);
    float r = 2.5 * pxScale;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      b += getColor(clamp(cuv + vec2(cos(a), sin(a)) * r / resolution, 0.0, 1.0));
    }
    c.rgb += (b.rgb / 8.0) * glow * 0.45;
  }
  vec2 px = toPx(cuv);
  float ls = max(lineSize * pxScale, 1.0);
  float s = 0.5 + 0.5 * cos(6.2831853 * px.y / ls);
  // lines finer than ~2.5 output pixels would alias (moiré in small previews): fade them to their average
  float aa = smoothstep(1.6, 3.0, ls);
  c.rgb *= mix(1.0, mix(0.725, 0.45 + 0.55 * s, aa), scanlines);
  float mx = mod(floor(px.x / max(pxScale, 1.0)), 3.0);
  vec3 m = mx < 1.0 ? vec3(1.0, 0.7, 0.7) : mx < 2.0 ? vec3(0.7, 1.0, 0.7) : vec3(0.7, 0.7, 1.0);
  c.rgb *= mix(vec3(1.0), mix(vec3(0.8), m, smoothstep(0.6, 1.0, pxScale)) * 1.18, mask);
  float vg = smoothstep(1.6, 0.6, length(d * vec2(1.0, 1.15)));
  c.rgb *= mix(1.0, vg, vignette);
  c.rgb *= 1.0 - flicker * ave_hash(vec2(floor(frame), 3.0));
  c *= edge;
  return clamp(c, 0.0, 1.0);
}`,
});
