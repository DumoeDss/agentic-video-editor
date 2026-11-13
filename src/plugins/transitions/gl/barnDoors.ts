// Barn doors: A splits down the middle and both halves slide away (or B closes in from both sides).
import { P } from '../../../core/param-meta.ts';
import { glTransition } from '../../gpu-defs.ts';

export default glTransition({
  name: 'barnDoors',
  description: 'A splits in the middle and both halves slide away to reveal B (or "close": B slides in from both sides), with a soft shadow at the seam',
  category: 'push',
  ease: 'easeInOutCubic',
  params: {
    orientation: P.pick('direction of the split', ['vertical', 'horizontal'], 'vertical'),
    mode: P.pick('open: A slides away; close: B slides in', ['open', 'close'], 'open'),
    shadow: P.num('shadow cast by the doors', 0.35, 0, 1),
  },
  glsl: `
uniform int orientation;
uniform int mode;
uniform float shadow;
vec4 transition(vec2 uv) {
  float x = orientation == 0 ? uv.x : uv.y;
  float side = x < 0.5 ? -1.0 : 1.0;
  float p = mode == 0 ? progress : 1.0 - progress;
  // each door moves half a frame outwards
  float shift = 0.5 * p;
  float xs = x - side * shift;
  bool onDoor = side < 0.0 ? xs < 0.5 && xs >= 0.0 : xs >= 0.5 && xs <= 1.0;
  vec2 duv = orientation == 0 ? vec2(xs, uv.y) : vec2(uv.x, xs);
  vec4 doorTex = mode == 0 ? getFromColor(duv) : getToColor(duv);
  vec4 under = mode == 0 ? getToColor(uv) : getFromColor(uv);
  // shadow on the picture behind, close to the door edges
  float fromDoor = shift - abs(x - 0.5);
  under.rgb *= 1.0 - shadow * 0.6 * exp(-max(fromDoor, 0.0) * 30.0) * step(0.0001, p);
  return onDoor ? doorTex : under;
}`,
});
