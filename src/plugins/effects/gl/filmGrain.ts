// Film grain with optional dust and scratches; different on every frame, identical on every render.
import { P } from '../../../core/param-meta.ts';
import { glEffect, PX } from '../../gpu-defs.ts';

export default glEffect({
  name: 'filmGrain',
  description: 'organic film grain (strongest in the midtones, optional color grain) with optional dust specks and scratches; changes every frame',
  category: 'film',
  params: {
    amount: P.num('grain strength', 0.35, 0, 2, { ui: [0, 1] }),
    size: P.num('grain size', 1.6, 0.5, 20, { ui: [0.8, 5], unit: 'px' }),
    color: P.num('color grain (0 = monochrome)', 0.2, 0, 1),
    dust: P.num('dust specks', 0, 0, 1),
    scratches: P.num('scratches', 0, 0, 1),
  },
  glsl: `${PX}
uniform float amount;
uniform float size;
uniform float color;
uniform float dust;
uniform float scratches;
vec4 effect(vec2 uv) {
  vec4 c = ave_unpremul(getColor(uv));
  vec2 px = toPx(uv);
  vec2 q = px / max(size * pxScale, 0.5);
  float fr = floor(frame);
  float g = (ave_noise(vec3(q, fr * 1.7)) + 0.5 * ave_noise(vec3(q * 2.13 + 7.1, fr * 1.7 + 3.0))) / 1.5 - 0.5;
  vec3 gc = vec3(g);
  if (color > 0.0) gc += color * (vec3(ave_noise(vec3(q * 1.31, fr + 11.0)), ave_noise(vec3(q * 1.31, fr + 23.0)), ave_noise(vec3(q * 1.31, fr + 37.0))) - 0.5);
  float l = ave_luma(c.rgb);
  float resp = 0.25 + 0.75 * 4.0 * l * (1.0 - l);
  c.rgb += gc * amount * 0.32 * resp;
  if (dust > 0.0) {
    float cs = 90.0 * pxScale;
    vec2 cell = floor(px / cs);
    float rnd = ave_hash(vec3(cell, fr));
    if (rnd < dust * 0.12) {
      vec2 ctr = (cell + ave_hash2(cell + fr * 7.0)) * cs;
      float rad = (0.8 + 2.2 * ave_hash(vec3(cell + vec2(4001.0, 0.0), fr))) * pxScale;
      float speck = 1.0 - smoothstep(rad * 0.4, rad, length(px - ctr));
      float bright = step(0.7, ave_hash(vec3(cell + vec2(9001.0, 0.0), fr)));
      c.rgb = mix(c.rgb, mix(vec3(0.04), vec3(0.92), bright), speck * 0.85);
    }
  }
  if (scratches > 0.0) {
    float slot = floor(fr / 3.0);
    for (int k = 0; k < 3; k++) {
      float fk = float(k);
      if (ave_hash(vec3(fk, slot, 1.0)) > scratches * 0.7) continue;
      float x = ave_hash(vec3(fk, slot, 2.0)) * resolution.x + sin(px.y * 0.004 + fk) * 6.0 * pxScale;
      float w = (0.6 + ave_hash(vec3(fk, slot, 3.0))) * pxScale;
      float line = (1.0 - smoothstep(0.0, w, abs(px.x - x))) * (0.55 + 0.45 * ave_noise(vec2(px.y / (40.0 * pxScale), fk * 9.0 + slot)));
      c.rgb = mix(c.rgb, vec3(0.9), line * 0.55);
    }
  }
  return ave_premul(vec4(clamp(c.rgb, 0.0, 1.0), c.a));
}`,
});
