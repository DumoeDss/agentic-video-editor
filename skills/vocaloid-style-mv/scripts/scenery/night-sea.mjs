// Theme "night-sea": a calm sea at night — a deep starry sky, a big moon with its halo and thin clouds lit
// at the edges, a far coast with a lighthouse, the sea in painted bands with the moon's glittering path,
// and a wooden pier with a lamp coming in from the right. The left half is calm dark water and sky:
// light lyrics read there.
import { bandedSky, cloudBar, f1, glow, mix, ridge, rng, smooth, stars, wobble } from './lib.mjs';

export const palette = {
  sky: ['#04081c', '#08113a', '#10215a', '#1c3570', '#2d4c86', '#4b6e9e'],
  moon: '#f4f1df',
  glow: '#9cc3ff',
  cloud: '#16234f',
  cloudLit: '#3d5a92',
  cloudRim: '#c9dcff',
  coast: '#0d1838',
  sea: ['#1b3463', '#14284f', '#0e1e3d', '#09142b'],
  glitter: '#e9f0ff',
  near: '#050914',
  lamp: '#ffcf7a',
  ink: '#03060f',
  star: '#e8efff',
};

export const info = {
  title: 'night sea — a moon over calm water, a lighthouse far away, a pier with a lamp',
  lyricZone: 'left half (dark sky and water: light text) — keep the moon path on the right clear',
  key: 'low',
};

export function draw({ w, h, seed = 1, pal = palette }) {
  const r = rng(seed);
  const horizon = h * r.range(0.56, 0.6);
  const moon = [w * r.range(0.62, 0.72), h * r.range(0.2, 0.26)];
  const moonR = h * 0.07;
  const layers = {};

  // ---- sky: deep bands, many stars (fewer near the moon), the moon with its halo, thin lit clouds
  let sky = bandedSky(w, h, horizon, pal.sky, { bands: 7, seed, wave: 7 });
  sky += stars(w, horizon * 0.95, 320, { seed: seed + 1, color: pal.star, avoid: (x, y) => Math.hypot(x - moon[0], y - moon[1]) < moonR * 3.2 });
  sky += glow('mhalo', moon[0], moon[1], h * 0.6, pal.glow, 0.35);
  sky += glow('mhalo2', moon[0], moon[1], moonR * 2.6, pal.moon, 0.45);
  sky += `<circle cx="${f1(moon[0])}" cy="${f1(moon[1])}" r="${f1(moonR)}" fill="${pal.moon}"/>`;
  // a few soft "seas" on the moon
  for (let i = 0; i < 4; i++) sky += `<circle cx="${f1(moon[0] + r.range(-0.5, 0.5) * moonR)}" cy="${f1(moon[1] + r.range(-0.5, 0.5) * moonR)}" r="${f1(moonR * r.range(0.12, 0.28))}" fill="${mix(pal.moon, pal.glow, 0.3)}" opacity="0.22"/>`;
  const bars = [
    [moon[0] - w * r.range(0.12, 0.2), moon[1] + h * r.range(0.07, 0.11), w * r.range(0.22, 0.3), h * 0.04],
    [moon[0] + w * r.range(0.1, 0.18), moon[1] + h * r.range(0.14, 0.19), w * r.range(0.18, 0.26), h * 0.035],
    [w * r.range(0.2, 0.32), h * r.range(0.12, 0.17), w * r.range(0.22, 0.3), h * 0.03],
  ];
  bars.forEach(([cx, cy, cw, ch], i) => {
    const near = 1 - Math.min(1, Math.hypot(cx - moon[0], cy - moon[1]) / (w * 0.5));
    sky += cloudBar(`nb${i}`, cx, cy, cw, ch, { top: pal.cloud, lit: mix(pal.cloud, pal.cloudLit, 0.3 + 0.7 * near), ink: pal.ink, rim: near > 0.45 ? pal.cloudRim : undefined, seed: seed * 7 + i, line: 2 });
  });
  layers.sky = sky;

  // ---- far: the far coast — low hills, a lighthouse with its beam
  let far = '';
  const coast = ridge(w * 0.55, horizon - h * 0.012, { amp: h * 0.03, seed: seed + 4, step: 20 }).map(([x, y]) => [x, Math.min(horizon + 2, y)]);
  far += `<path d="${smooth([[-40, horizon + 6], ...coast.filter(([x]) => x < w * 0.5), [w * 0.5, horizon + 2]])} L-40 ${f1(horizon + 6)} Z" fill="${pal.coast}"/>`;
  const hill2 = ridge(w * 0.4, horizon - h * 0.006, { amp: h * 0.015, seed: seed + 6, step: 20 }).map(([x, y]) => [x + w * 0.62, Math.min(horizon + 2, y)]);
  far += `<path d="${smooth([[w * 0.62, horizon + 4], ...hill2.filter(([x]) => x > w * 0.62), [w + 40, horizon + 4]])} Z" fill="${mix(pal.coast, pal.sky[3], 0.35)}"/>`;
  const lx = w * r.range(0.12, 0.2);
  const ly = horizon - h * 0.045;
  far += `<path d="M${f1(lx - 11)} ${f1(horizon)} L${f1(lx - 6)} ${f1(ly)} L${f1(lx + 6)} ${f1(ly)} L${f1(lx + 11)} ${f1(horizon)} Z" fill="${mix(pal.coast, pal.moon, 0.12)}"/>`;
  far += glow('lh', lx, ly - 6, h * 0.05, pal.lamp, 0.9);
  far += `<defs><linearGradient id="beam" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${pal.lamp}" stop-opacity="0.35"/><stop offset="1" stop-color="${pal.lamp}" stop-opacity="0"/></linearGradient></defs>`;
  far += `<path d="M${f1(lx)} ${f1(ly - 6)} L${f1(lx + w * 0.26)} ${f1(ly - h * 0.05)} L${f1(lx + w * 0.26)} ${f1(ly + h * 0.025)} Z" fill="url(#beam)"/>`;
  layers.far = far;

  // ---- mid: the sea — painted bands toward the viewer, the moon's glittering path, a few swells
  let mid = '';
  const bands = 6;
  for (let i = 0; i < bands; i++) {
    const y0 = horizon + Math.pow(i / bands, 1.6) * (h - horizon);
    const col = pal.sea[Math.min(pal.sea.length - 1, Math.floor((i / bands) * pal.sea.length))];
    mid += `<rect x="-20" y="${f1(y0)}" width="${w + 40}" height="${f1(h - y0 + 10)}" fill="${col}"/>`;
  }
  mid += `<rect x="-20" y="${f1(horizon)}" width="${w + 40}" height="3" fill="${mix(pal.sky[5], pal.moon, 0.3)}" opacity="0.6"/>`;
  // swell lines, longer and wider apart toward the viewer
  for (let i = 0; i < 70; i++) {
    const t = Math.pow(r(), 1.7);
    const y = horizon + 8 + t * (h - horizon);
    const len = 30 + t * 260;
    const x = r() * w;
    mid += `<path d="M${f1(x)} ${f1(y)} q${f1(len / 2)} ${f1(-2 - t * 5)} ${f1(len)} 0" fill="none" stroke="${mix(pal.sea[0], pal.cloudLit, 0.5)}" stroke-width="${f1(1.2 + t * 2.5)}" stroke-linecap="round" opacity="${f1(0.35 + 0.3 * t)}"/>`;
  }
  // the moon's path: short bright strokes in a column under the moon, wider toward the viewer
  for (let i = 0; i < 160; i++) {
    const t = Math.pow(r(), 1.3);
    const y = horizon + 4 + t * (h - horizon) * 0.95;
    const spread = moonR * (0.5 + t * 4.5);
    const x = moon[0] + (r() + r() - 1) * spread;
    const len = 6 + t * 70 * r();
    mid += `<rect x="${f1(x - len / 2)}" y="${f1(y)}" width="${f1(len)}" height="${f1(1.5 + t * 3.5)}" rx="1.5" fill="${pal.glitter}" opacity="${f1(0.45 + 0.5 * r())}"/>`;
  }
  layers.mid = mid;

  // ---- near: a pier from the right with posts, a rail and a lamp; a dark rock on the left edge
  let near = '';
  const deckY = h * 0.8;
  const px0 = w * r.range(0.6, 0.68);
  near += `<path d="${wobble([[px0, deckY], [w + 40, deckY - h * 0.03], [w + 40, deckY + h * 0.03], [px0, deckY + h * 0.018]], { amp: 1.2, seed: seed + 2 })}" fill="${pal.near}" stroke="${pal.ink}" stroke-width="2.5"/>`;
  for (let x = px0 + 30; x < w + 20; x += 120) {
    const t = (x - px0) / (w - px0);
    const top = deckY - t * h * 0.03;
    near += `<rect x="${f1(x - 9)}" y="${f1(top)}" width="18" height="${f1(h - top + 10)}" fill="${pal.near}"/>`;
    near += `<rect x="${f1(x - 5)}" y="${f1(top - 70)}" width="10" height="72" fill="${pal.near}"/>`;
  }
  near += `<path d="M${f1(px0 + 30)} ${f1(deckY - 66)} L${w + 40} ${f1(deckY - h * 0.03 - 66)}" stroke="${pal.near}" stroke-width="7"/>`;
  // the lamp at the end of the pier: a post, a warm light, its reflection
  const lampX = px0 + 60;
  near += `<rect x="${f1(lampX - 6)}" y="${f1(deckY - h * 0.25)}" width="12" height="${f1(h * 0.25)}" fill="${pal.near}"/>`;
  near += `<path d="M${f1(lampX - 26)} ${f1(deckY - h * 0.25)} L${f1(lampX + 26)} ${f1(deckY - h * 0.25)} L${f1(lampX + 14)} ${f1(deckY - h * 0.25 - 34)} L${f1(lampX - 14)} ${f1(deckY - h * 0.25 - 34)} Z" fill="${pal.near}"/>`;
  near += glow('lamp', lampX, deckY - h * 0.25 + 10, h * 0.12, pal.lamp, 0.85);
  near += `<circle cx="${f1(lampX)}" cy="${f1(deckY - h * 0.25 + 12)}" r="9" fill="#fff4d8"/>`;
  for (let i = 0; i < 12; i++) near += `<rect x="${f1(lampX - 20 + r.range(-15, 15))}" y="${f1(deckY + h * 0.03 + i * 14)}" width="${f1(r.range(14, 40))}" height="3" fill="${pal.lamp}" opacity="${f1(0.5 - i * 0.035)}"/>`;
  const rock = [[-40, h + 20], [-40, h * 0.82], [w * 0.06, h * 0.84], [w * 0.11, h * 0.9], [w * 0.15, h + 20]];
  near += `<path d="${wobble(rock, { amp: 2, seed: seed + 8 })}" fill="${pal.near}" stroke="${pal.ink}" stroke-width="2.5"/>`;
  layers.near = near;
  return { layers, light: { x: moon[0] / w, y: moon[1] / h, color: pal.glow } };
}
