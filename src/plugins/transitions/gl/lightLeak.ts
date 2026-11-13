// Light leak: a warm flare of light washes across the frame; the cut hides under its brightest moment.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'lightLeak',
  description: 'a warm film light leak washes across the frame (screen blend) and the cut hides under its brightest moment',
  category: 'film',
  ease: 'easeInOutSine',
  params: {
    color: P.color('main leak color', '#ff7a2e'),
    color2: P.color('hot core color', '#ffd98a'),
    intensity: P.num('brightness of the leak', 0.85, 0, 3, { ui: [0.2, 2] }),
    angle: P.num('direction the leak travels', 20, -360, 360, { ui: [-180, 180], unit: 'deg' }),
  },
  glsl: `${PX}
uniform vec4 color;
uniform vec4 color2;
uniform float intensity;
uniform float angle;
vec4 transition(vec2 uv) {
  float p = progress;
  vec2 q = toPx(uv) / resolution.y;
  vec2 mid = vec2(0.5 * ratio, 0.5);
  float a = radians(angle);
  vec2 d = vec2(cos(a), sin(a));
  vec2 nd = vec2(-d.y, d.x);
  float extent = 0.5 * (abs(d.x) * ratio + abs(d.y));
  float s = dot(q - mid, d);
  float w = dot(q - mid, nd);
  float travel = mix(-extent - 0.7, extent + 0.7, p);
  float n = ave_fbm(q * 2.4 + d * p * 1.2, 4);
  float n2 = ave_fbm(q * 0.9 - d * p * 0.6 + 7.3, 3);
  // a broad soft band with organic edges, brighter streaks along it
  float band = exp(-pow((s - travel + (n2 - 0.5) * 0.5) / 0.42, 2.0));
  float streak = 0.6 + 0.8 * smoothstep(0.35, 0.75, ave_fbm(vec2(w * 3.0, p * 0.8), 3));
  float peak = sin(AVE_PI * p);
  float leak = band * streak * (0.55 + 0.9 * n) * intensity;
  vec3 lc = mix(color.rgb, color2.rgb, smoothstep(0.45, 1.1, leak));
  float m = smoothstep(0.38, 0.62, p);
  vec4 c = mix(getFromColor(uv), getToColor(uv), m);
  vec3 add = clamp(lc * leak, 0.0, 1.0);
  c.rgb = ave_screen(c.rgb, add * c.a);
  // overall glow lift at the brightest moment
  c.rgb = ave_screen(c.rgb, color.rgb * 0.22 * intensity * peak * peak * c.a);
  return clamp(c, 0.0, 1.0);
}`,
});
