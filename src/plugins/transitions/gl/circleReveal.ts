// Iris: B grows in a soft circle (or A closes down to a point), with a slight camera push.
import { P } from '../../../core/param-meta.ts';
import { glTransition, PX } from '../../gpu-defs.ts';

export default glTransition({
  name: 'circleReveal',
  description: 'B opens in a soft-edged circle from `center` (mode "close": A shrinks into it); both pictures get a gentle push-in',
  category: 'wipe',
  ease: 'easeInOutCubic',
  params: {
    center: P.vec2('center of the circle (fractions of the frame, [0.5, 0.5] = middle)', [0.5, 0.5]),
    softness: P.num('width of the soft edge', 60, 0, 2000, { ui: [0, 300], unit: 'px' }),
    zoom: P.num('push-in of the pictures during the reveal', 0.06, 0, 0.5, { ui: [0, 0.25] }),
    mode: P.pick('open: B grows from the center; close: A shrinks to the center', ['open', 'close'], 'open'),
  },
  glsl: `${PX}
uniform vec2 center;
uniform float softness;
uniform float zoom;
uniform int mode;
vec4 transition(vec2 uv) {
  vec2 q = toPx(uv);
  vec2 c = toPx(center);
  vec2 R = resolution;
  float rmax = max(max(length(c), length(c - vec2(R.x, 0.0))), max(length(c - vec2(0.0, R.y)), length(c - R)));
  float soft = max(softness * pxScale, 1.0);
  float p = mode == 0 ? progress : 1.0 - progress;
  float r = p * (rmax + soft);
  float inside = 1.0 - smoothstep(r - soft, r, length(q - c));
  float m = mode == 0 ? inside : 1.0 - inside;
  vec2 za = center + (uv - center) / (1.0 + zoom * progress);
  vec2 zb = center + (uv - center) / (1.0 + zoom * (1.0 - progress));
  return mix(getFromColor(za), getToColor(zb), m);
}`,
});
