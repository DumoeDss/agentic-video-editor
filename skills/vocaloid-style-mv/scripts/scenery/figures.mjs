// The subject of a still MV: one small figure the eye returns to (a person at a railing, someone sitting at
// the end of a pier, a walker in a straw hat), drawn as shapes from a few proportions. Seen from behind or
// small in the frame — the song's "I", without a face to get wrong.
//
// Silhouettes against the light get a rim: the figure is drawn once in the rim colour and again in its own
// colour moved a little away from the light, so a thin bright edge stays on the lit side.
import { f1, glow, mix, rng, smooth } from './lib.mjs';

/** Points in figure units (x: -0.5..0.5 of the height, y: 0 = feet … 1 = top of the head) → picture. */
const place = (x0, footY, H) => (pts) => pts.map(([x, y]) => [x0 + x * H, footY - y * H]);

/** The shapes of a girl standing at a railing, seen from behind (hair blown toward `wind` = -1 … 1). */
function standingShapes(x0, footY, H, wind, seed) {
  const r = rng(seed);
  const P = place(x0, footY, H);
  const w = wind * 0.05;
  const shapes = [];
  // legs, a little apart; one knee bent (weight on the other leg)
  shapes.push(smooth(P([[-0.052, 0.41], [-0.046, 0.25], [-0.04, 0.1], [-0.046, 0.02], [-0.03, 0], [-0.016, 0.03], [-0.016, 0.12], [-0.02, 0.26], [-0.012, 0.41]]), true));
  shapes.push(smooth(P([[0.012, 0.41], [0.022, 0.26], [0.034, 0.12], [0.03, 0.03], [0.05, 0.005], [0.06, 0.03], [0.054, 0.12], [0.05, 0.26], [0.052, 0.41]]), true));
  // skirt: from the waist, flared, its hem moved by the wind
  shapes.push(smooth(P([[-0.07, 0.6], [-0.1 + w * 0.4, 0.5], [-0.125 + w, 0.4], [-0.06 + w, 0.385], [0.0 + w, 0.392], [0.06 + w, 0.383], [0.13 + w * 1.3, 0.405], [0.105 + w * 0.5, 0.5], [0.07, 0.6]]), true));
  // the back: shoulders to waist
  shapes.push(smooth(P([[-0.07, 0.58], [-0.088, 0.68], [-0.112, 0.78], [-0.08, 0.81], [0, 0.82], [0.08, 0.81], [0.112, 0.78], [0.088, 0.68], [0.07, 0.58]]), true));
  // arms: the upper arms out a little, elbows on the railing in front
  shapes.push(smooth(P([[-0.1, 0.79], [-0.135, 0.7], [-0.145, 0.63], [-0.118, 0.61], [-0.1, 0.67], [-0.08, 0.76]]), true));
  shapes.push(smooth(P([[0.1, 0.79], [0.135, 0.7], [0.145, 0.63], [0.118, 0.61], [0.1, 0.67], [0.08, 0.76]]), true));
  // head and hair: long hair over the back, a few strands blown sideways
  shapes.push(`<ellipse cx="${f1(x0 + w * 0.2 * H)}" cy="${f1(footY - 0.915 * H)}" rx="${f1(0.06 * H)}" ry="${f1(0.07 * H)}"/>`);
  shapes.push(smooth(P([[-0.062, 0.93], [-0.07, 0.86], [-0.085 + w * 0.5, 0.76], [-0.075 + w, 0.66], [-0.02 + w * 1.3, 0.63], [0.05 + w * 1.6, 0.645], [0.085 + w * 1.4, 0.7], [0.08 + w * 0.8, 0.8], [0.064, 0.88], [0.05, 0.965], [0, 0.99], [-0.05, 0.965]]), true));
  for (let i = 0; i < 4; i++) {
    const y = r.range(0.66, 0.84);
    const side = wind >= 0 ? 1 : -1;
    const x = side * r.range(0.05, 0.08);
    const len = r.range(0.06, 0.13) * Math.abs(wind || 0.4);
    shapes.push(smooth(P([[x, y + 0.03], [x + side * len * 0.6, y + r.range(-0.01, 0.03)], [x + side * len, y - r.range(0.0, 0.04)], [x + side * len * 0.5, y - 0.005], [x, y]]), true));
  }
  return shapes;
}

/** The shapes of someone sitting on an edge (a pier, a wall), seen from behind, hands beside them. */
function sittingShapes(x0, seatY, H, wind, seed) {
  const r = rng(seed);
  // H = the height of the sitting figure (seat to top of head)
  const P = (pts) => pts.map(([x, y]) => [x0 + x * H, seatY - y * H]);
  const w = wind * 0.06;
  const shapes = [];
  shapes.push(smooth(P([[-0.2, 0], [-0.21, 0.08], [-0.17, 0.3], [-0.2, 0.52], [-0.1, 0.6], [0, 0.61], [0.1, 0.6], [0.2, 0.52], [0.17, 0.3], [0.21, 0.08], [0.2, 0]]), true));
  // arms down to the hands on the seat
  shapes.push(smooth(P([[-0.17, 0.55], [-0.24, 0.35], [-0.27, 0.05], [-0.22, 0.02], [-0.19, 0.3], [-0.14, 0.48]]), true));
  shapes.push(smooth(P([[0.17, 0.55], [0.24, 0.35], [0.27, 0.05], [0.22, 0.02], [0.19, 0.3], [0.14, 0.48]]), true));
  shapes.push(`<ellipse cx="${f1(x0)}" cy="${f1(seatY - 0.78 * H)}" rx="${f1(0.105 * H)}" ry="${f1(0.12 * H)}"/>`);
  // short hair, its ends lifted by the wind
  shapes.push(smooth(P([[-0.11, 0.8], [-0.125 + w, 0.66], [-0.06 + w, 0.6], [0.06 + w * 1.5, 0.6], [0.135 + w * 1.5, 0.65], [0.115, 0.8], [0.06, 0.89], [0, 0.905], [-0.07, 0.885]]), true));
  for (let i = 0; i < 3; i++) {
    const side = wind >= 0 ? 1 : -1;
    const y = r.range(0.6, 0.7);
    const len = r.range(0.05, 0.1);
    shapes.push(smooth(P([[side * 0.11, y + 0.02], [side * (0.11 + len), y - 0.01], [side * 0.11, y - 0.02]]), true));
  }
  return shapes;
}

/**
 * A silhouette with a rim of light on the side facing `light` ([x, y] in the picture). Returns SVG.
 * `kind`: "standing" (at a railing; `y` = the feet) or "sitting" (on an edge; `y` = the seat).
 */
export function silhouette(kind, x, y, height, { fill, rim, light, wind = 0.5, seed = 1, rimWidth } = {}) {
  const shapes = kind === 'sitting' ? sittingShapes(x, y, height, wind, seed) : standingShapes(x, y, height, wind, seed);
  const toPath = (d) => (d.startsWith('<') ? d : `<path d="${d}"/>`);
  const body = shapes.map(toPath).join('');
  let s = '';
  if (rim && light) {
    const dx = light[0] - x;
    const dy = light[1] - (y - height * 0.6);
    const l = Math.hypot(dx, dy) || 1;
    const k = rimWidth ?? Math.max(1.5, height * 0.012);
    s += `<g fill="${rim}">${body}</g>`;
    s += `<g fill="${fill}" transform="translate(${f1((-dx / l) * k)} ${f1((-dy / l) * k)})">${body}</g>`;
    // the outer edge toward the light is the rim; inside, the figure's own colour
    s += `<g fill="${fill}" transform="translate(${f1((-dx / l) * k * 0.4)} ${f1((-dy / l) * k * 0.4)})" opacity="0.6">${body}</g>`;
  } else s += `<g fill="${fill}">${body}</g>`;
  return s;
}

/**
 * A small walker in a summer dress and a straw hat, seen from behind (in colour: for a daylight picture).
 * `x`, `footY`: where the feet are; `height`: head to feet. Returns SVG (with a soft shadow on the ground).
 */
export function walker(x, footY, height, { skin, dress, hair, hat, ribbon, shadow, light = [1, -1], seed = 1 } = {}) {
  const H = height;
  const P = place(x, footY, H);
  const r = rng(seed);
  const step = r.range(0.02, 0.04);
  let s = glow(x - light[0] * H * 0.2, footY + H * 0.01, H * 0.32, H * 0.04, shadow, [[0, 0.55], [0.6, 0.25], [1, 0]]);
  // legs (one a step behind)
  s += `<path d="${smooth(P([[-0.05, 0.42], [-0.05 - step, 0.2], [-0.045 - step, 0.03], [-0.02 - step, 0.0], [-0.012 - step, 0.04], [-0.018, 0.2], [-0.015, 0.42]]), true)}" fill="${skin}"/>`;
  s += `<path d="${smooth(P([[0.015, 0.42], [0.02, 0.2], [0.028 + step, 0.04], [0.048 + step, 0.01], [0.055 + step, 0.04], [0.05, 0.2], [0.05, 0.42]]), true)}" fill="${mix(skin, shadow, 0.25)}"/>`;
  // arms
  s += `<path d="${smooth(P([[-0.09, 0.78], [-0.125, 0.62], [-0.13, 0.5], [-0.105, 0.49], [-0.1, 0.62], [-0.07, 0.74]]), true)}" fill="${skin}"/>`;
  s += `<path d="${smooth(P([[0.09, 0.78], [0.125, 0.62], [0.13, 0.5], [0.105, 0.49], [0.1, 0.62], [0.07, 0.74]]), true)}" fill="${mix(skin, shadow, 0.2)}"/>`;
  // the dress: a slip from the shoulders, flared, its shaded side away from the light
  const dressPts = P([[-0.075, 0.8], [-0.085, 0.65], [-0.13, 0.4], [-0.06, 0.38], [0, 0.385], [0.07, 0.378], [0.14, 0.4], [0.088, 0.65], [0.075, 0.8], [0, 0.81]]);
  s += `<path d="${smooth(dressPts, true)}" fill="${dress}"/>`;
  s += `<path d="${smooth(P([[0.02, 0.8], [0.05, 0.62], [0.06, 0.39], [0.14, 0.4], [0.088, 0.65], [0.075, 0.8]]), true)}" fill="${mix(dress, shadow, 0.28)}"/>`;
  // hair (a bob under the hat) and the hat: brim, crown, a ribbon
  s += `<path d="${smooth(P([[-0.07, 0.94], [-0.08, 0.83], [-0.05, 0.79], [0.05, 0.79], [0.08, 0.83], [0.07, 0.94]]), true)}" fill="${hair}"/>`;
  s += `<ellipse cx="${f1(x)}" cy="${f1(footY - 0.95 * H)}" rx="${f1(0.155 * H)}" ry="${f1(0.034 * H)}" fill="${hat}"/>`;
  s += `<ellipse cx="${f1(x)}" cy="${f1(footY - 0.95 * H + 0.008 * H)}" rx="${f1(0.15 * H)}" ry="${f1(0.024 * H)}" fill="${mix(hat, shadow, 0.3)}"/>`;
  s += `<path d="${smooth(P([[-0.07, 0.955], [-0.065, 1.02], [0, 1.04], [0.065, 1.02], [0.07, 0.955]]), true)}" fill="${hat}"/>`;
  s += `<rect x="${f1(x - 0.07 * H)}" y="${f1(footY - 0.985 * H)}" width="${f1(0.14 * H)}" height="${f1(0.026 * H)}" fill="${ribbon}"/>`;
  s += `<path d="${smooth(P([[0.06, 0.975], [0.11, 0.93], [0.13, 0.9], [0.1, 0.935], [0.07, 0.96]]), true)}" fill="${ribbon}"/>`;
  return s;
}

/** A cat sitting on a wall or a railing, seen from the side (a silhouette; `y` = what it sits on). */
export function cat(x, y, size, { fill, rim, facing = 1 } = {}) {
  const S = size;
  const f = facing;
  const P = (pts) => pts.map(([px, py]) => [x + px * S * f, y - py * S]);
  let body = `<path d="${smooth(P([[-0.35, 0], [-0.4, 0.25], [-0.25, 0.55], [0.05, 0.62], [0.18, 0.75], [0.16, 0.95], [0.22, 1.08], [0.26, 0.98], [0.33, 1.0], [0.37, 1.1], [0.4, 0.95], [0.42, 0.78], [0.3, 0.55], [0.25, 0.2], [0.3, 0]]), true)}"/>`;
  body += `<path d="${smooth(P([[-0.33, 0.04], [-0.6, 0.02], [-0.78, 0.1], [-0.82, 0.3], [-0.76, 0.32], [-0.72, 0.16], [-0.55, 0.09], [-0.33, 0.1]]), true)}"/>`;
  let s = '';
  if (rim) s += `<g fill="${rim}" transform="translate(${f1(f * 1.5)} -1.5)">${body}</g>`;
  s += `<g fill="${fill}">${body}</g>`;
  return s;
}
