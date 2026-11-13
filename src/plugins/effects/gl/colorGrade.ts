// Primary color grade: exposure and white balance in linear light, then lift/gamma/gain, contrast,
// saturation and vibrance. All neutral by default.
import { P } from '../../../core/param-meta.ts';
import { glEffect } from '../../gpu-defs.ts';

export default glEffect({
  name: 'colorGrade',
  description: 'primary grade: exposure, white balance (temperature/tint), lift/gamma/gain, contrast, saturation, vibrance (neutral defaults)',
  category: 'color',
  params: {
    exposure: P.num('exposure in stops', 0, -6, 6, { ui: [-3, 3] }),
    temperature: P.num('white balance: warm (+) / cool (−)', 0, -1, 1),
    tint: P.num('white balance: magenta (+) / green (−)', 0, -1, 1),
    contrast: P.num('contrast around mid grey (1 = unchanged)', 1, 0, 3, { ui: [0.5, 1.6] }),
    saturation: P.num('saturation (1 = unchanged, 0 = gray)', 1, 0, 3, { ui: [0, 2] }),
    vibrance: P.num('saturation of muted colors only', 0, -1, 1),
    lift: P.num('shadows up (+) / down (−)', 0, -0.5, 0.5, { ui: [-0.2, 0.2] }),
    gamma: P.num('midtones (1 = unchanged, > 1 brighter)', 1, 0.2, 5, { ui: [0.5, 2] }),
    gain: P.num('highlights (1 = unchanged)', 1, 0, 3, { ui: [0.5, 1.5] }),
  },
  glsl: `
uniform float exposure;
uniform float temperature;
uniform float tint;
uniform float contrast;
uniform float saturation;
uniform float vibrance;
uniform float lift;
uniform float gamma;
uniform float gain;
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  vec3 lin = ave_toLinear(c.rgb) * exp2(exposure);
  lin *= vec3(1.0 + 0.22 * temperature + 0.06 * tint, 1.0 - 0.14 * tint, 1.0 - 0.24 * temperature + 0.06 * tint);
  vec3 s = ave_toSrgb(lin);
  s = s * gain + lift * (1.0 - s);
  s = pow(max(s, 0.0), vec3(1.0 / gamma));
  // contrast: a smooth curve through mid grey that never clips abruptly
  vec3 x = s - 0.5;
  s = 0.5 + x * contrast / (1.0 + max(contrast - 1.0, 0.0) * 1.6 * abs(x));
  float l = ave_luma(s);
  float chroma = max(s.r, max(s.g, s.b)) - min(s.r, min(s.g, s.b));
  float sat = saturation * (1.0 + vibrance * (1.0 - clamp(chroma * 1.6, 0.0, 1.0)));
  s = mix(vec3(l), s, sat);
  return ave_premul(vec4(clamp(s, 0.0, 1.0), c.a));
}`,
});
