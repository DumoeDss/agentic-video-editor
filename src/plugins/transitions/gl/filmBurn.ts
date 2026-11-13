// Film burn: holes burn through A with a glowing rim and scorched surroundings, revealing B.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'filmBurn',
  description: 'the film burns through: holes with a glowing rim and scorched edges spread across A, revealing B',
  category: 'film',
  ease: 'easeInOutSine',
  params: {
    size: P.num('size of the burn patterns', 300, 20, 4000, { ui: [60, 900], unit: 'px' }),
    rim: P.num('width of the glowing rim (fraction)', 0.07, 0.005, 0.4, { ui: [0.01, 0.2] }),
    color: P.color('glow color', '#ff6418'),
  },
  glsl: `${PX}
uniform float size;
uniform float rim;
uniform vec4 color;
vec4 transition(vec2 uv) {
  vec2 q = toPx(uv);
  vec2 p = q / max(8.0, size * pxScale);
  float n = ave_fbm(p, 5);
  // a slow gradient so the burn starts on one side, plus fine fibres
  n = 0.78 * clamp((n - 0.22) / 0.56, 0.0, 1.0) + 0.22 * (1.0 - uv.x * 0.6 - uv.y * 0.4);
  n += (ave_noise(q / max(1.5, 2.0 * pxScale)) - 0.5) * 0.008;
  float t = mix(-0.08, 1.12 + rim * 3.0, progress);
  float d = t - n;
  vec4 a = getFromColor(uv);
  vec4 b = getToColor(uv);
  float hole = smoothstep(-0.004, 0.004, d);
  // scorch: A darkens and browns as the rim approaches
  float scorch = smoothstep(-rim * 3.5, -rim, d);
  vec3 ac = a.rgb * mix(vec3(1.0), vec3(0.42, 0.28, 0.16), scorch * 0.85);
  // glowing rim right at the edge of the hole
  float r = smoothstep(-rim, 0.0, d) * (1.0 - hole);
  vec3 hot = mix(color.rgb, vec3(1.0, 0.93, 0.75), r * r);
  ac = mix(ac, hot * a.a, r);
  vec4 c = mix(vec4(ac, a.a), b, hole);
  // a little light spill onto B close to the rim
  c.rgb += color.rgb * 0.25 * smoothstep(rim * 0.6, 0.0, d) * hole * b.a;
  return clamp(c, 0.0, 1.0);
}`,
});
