// Theme "dusk-city": a town at sunset seen from a rooftop — painted sky bands with the first stars, a low
// sun with its halo, cloud bars lit from below, a hazy far skyline that opens around the sun, the town with
// lit windows (taller toward the edges: the eye goes to the sun), and in front a rooftop rail and power
// poles with sagging wires against the light. Low-key at the bottom (light lyrics read there), open sky
// upper left.
import { bandedSky, cloudBar, f1, glow, mix, rng, smooth, ridge, stars, wobble } from './lib.mjs';

export const palette = {
  sky: ['#16143d', '#33215c', '#652c6f', '#ad416c', '#e36a5c', '#f6a15f', '#ffd798'],
  sun: '#fff4d6',
  glow: '#ffb46a',
  cloud: '#5b2c62',
  cloudLit: '#e9876b',
  cloudRim: '#ffc58a',
  far: '#7c4b78',
  mid: '#3a2047',
  near: '#150c20',
  window: '#ffd27c',
  ink: '#120918',
  star: '#fff3e0',
};

export const info = {
  title: 'dusk city — a town at sunset from a rooftop, power lines against the sun',
  lyricZone: 'upper left (open sky: light text with a soft dark shadow) or the dark band at the bottom',
  key: 'low',
};

export function draw({ w, h, seed = 1, pal = palette }) {
  const r = rng(seed);
  const horizon = h * 0.7;
  const sun = [w * r.range(0.58, 0.68), horizon - h * r.range(0.11, 0.15)];
  const sunR = h * 0.075;
  const layers = {};

  // ---- sky: painted bands, the first stars, the sun and its halo, cloud bars lit from below
  let sky = bandedSky(w, h, horizon + h * 0.05, pal.sky, { bands: 9, seed, wave: 10 });
  sky += stars(w, h * 0.3, 90, { seed: seed + 5, color: pal.star });
  sky += glow('halo', sun[0], sun[1], h * 0.95, pal.glow, 0.5);
  sky += glow('halo2', sun[0], sun[1], h * 0.34, pal.sun, 0.6);
  for (const [k, a] of [[2.2, 0.2], [3.3, 0.1]]) sky += `<circle cx="${f1(sun[0])}" cy="${f1(sun[1])}" r="${f1(sunR * k)}" fill="none" stroke="${pal.sun}" stroke-opacity="${a}" stroke-width="3"/>`;
  sky += `<circle cx="${f1(sun[0])}" cy="${f1(sun[1])}" r="${f1(sunR)}" fill="${pal.sun}"/>`;
  const bars = [
    [sun[0] + w * r.range(-0.2, -0.05), h * r.range(0.36, 0.42), w * r.range(0.24, 0.34), h * 0.07],
    [sun[0] + w * r.range(0.1, 0.22), h * r.range(0.27, 0.33), w * r.range(0.2, 0.3), h * 0.06],
    [sun[0] + w * r.range(-0.05, 0.08), h * r.range(0.47, 0.52), w * r.range(0.16, 0.24), h * 0.045],
    [w * r.range(0.82, 0.98), h * r.range(0.14, 0.2), w * r.range(0.18, 0.26), h * 0.06],
  ];
  bars.forEach(([cx, cy, cw, ch], i) => {
    const near = 1 - Math.min(1, Math.hypot(cx - sun[0], cy - sun[1]) / (w * 0.55));
    sky += cloudBar(`cb${i}`, cx, cy, cw, ch, { top: pal.cloud, lit: mix(pal.cloud, pal.cloudLit, 0.35 + 0.65 * near), ink: mix(pal.cloud, pal.ink, 0.45), rim: near > 0.35 ? pal.cloudRim : undefined, seed: seed * 10 + i });
  });
  for (let i = 0; i < 6; i++) {
    const bx = sun[0] - w * r.range(0.08, 0.3);
    const by = h * r.range(0.22, 0.36);
    const s = r.range(7, 12);
    sky += `<path d="M${f1(bx - s)} ${f1(by - s * 0.3)} Q${f1(bx - s * 0.4)} ${f1(by - s * 0.6)} ${f1(bx)} ${f1(by)} Q${f1(bx + s * 0.4)} ${f1(by - s * 0.6)} ${f1(bx + s)} ${f1(by - s * 0.3)}" fill="none" stroke="${pal.cloud}" stroke-width="2.6" stroke-linecap="round"/>`;
  }
  layers.sky = sky;

  // ---- far: a hazy skyline that opens around the sun, a radio tower with its red light
  let far = '';
  const farPts = [];
  let x = -30;
  while (x < w + 30) {
    const bw = r.range(50, 130);
    const off = Math.abs(x + bw / 2 - sun[0]) / w;
    const tall = Math.min(1, off * 3.2);
    const by = horizon - h * (0.015 + r.range(0.01, 0.06) * tall) - (r() < 0.1 * tall ? h * r.range(0.05, 0.1) : 0);
    farPts.push([x, by], [x + bw, by]);
    x += bw;
  }
  far += `<path d="M-40 ${f1(h)} L${farPts.map(([px, py]) => `${f1(px)} ${f1(py)}`).join(' L')} L${w + 40} ${f1(h)} Z" fill="${pal.far}" opacity="0.9"/>`;
  const haze = ridge(w, horizon + h * 0.015, { amp: h * 0.012, seed: seed + 3, step: 30 });
  far += `<path d="${smooth([[-40, h], ...haze, [w + 40, h]])}" fill="${mix(pal.far, pal.glow, 0.18)}" opacity="0.55"/>`;
  const tx = w * r.range(0.14, 0.28);
  far += `<path d="M${f1(tx - 20)} ${f1(horizon)} L${f1(tx)} ${f1(horizon - h * 0.2)} L${f1(tx + 20)} ${f1(horizon)} M${f1(tx - 13)} ${f1(horizon - h * 0.07)} L${f1(tx + 13)} ${f1(horizon - h * 0.07)}" fill="none" stroke="${pal.far}" stroke-width="4"/>`;
  far += `<circle cx="${f1(tx)}" cy="${f1(horizon - h * 0.2)}" r="5" fill="#ff5a4a"/>`;
  layers.far = far;

  // ---- mid: the town — lower toward the sun, taller at the edges; outlines, roofs, a few lit windows
  let mid = '';
  x = -20;
  const baseY = h * 1.0;
  let k = 0;
  while (x < w + 20) {
    const bw = r.range(120, 250);
    const off = Math.abs(x + bw / 2 - sun[0]) / w;
    const top = horizon + h * 0.07 - h * (0.03 + 0.26 * Math.pow(Math.min(1, off * 1.5), 1.3)) * r.range(0.7, 1.15);
    let outline;
    const roof = r();
    if (roof < 0.28) outline = [[x, baseY], [x, top], [x + bw / 2, top - r.range(30, 70)], [x + bw, top], [x + bw, baseY]];
    else if (roof < 0.4) outline = [[x, baseY], [x, top], [x + bw * 0.3, top], [x + bw * 0.3, top - 26], [x + bw, top - 26], [x + bw, baseY]];
    else outline = [[x, baseY], [x, top], [x + bw, top], [x + bw, baseY]];
    const body = mix(pal.mid, pal.near, r.range(0, 0.3));
    mid += `<path d="${wobble(outline, { amp: 1.4, seed: seed * 100 + k })}" fill="${body}" stroke="${pal.ink}" stroke-width="3" stroke-linejoin="round"/>`;
    // the edge that faces the sun catches its light
    const rx = x + bw / 2 < sun[0] ? x + bw - 2 : x + 2;
    mid += `<path d="M${f1(rx)} ${f1(top + 6)} L${f1(rx)} ${f1(top + h * 0.1)}" stroke="${pal.cloudRim}" stroke-opacity="0.6" stroke-width="3" stroke-linecap="round"/>`;
    const cols = Math.max(2, Math.floor(bw / 40));
    const rows = Math.max(2, Math.floor((baseY - top) / 52));
    for (let i = 0; i < cols; i++)
      for (let j = 0; j < rows; j++) {
        if (r() < 0.62) continue;
        const wx = x + 16 + i * ((bw - 32) / cols);
        const wy = top + 26 + j * 52;
        if (wy > h * 0.86) continue;
        const lit = r() < 0.7;
        mid += `<rect x="${f1(wx)}" y="${f1(wy)}" width="15" height="21" fill="${lit ? pal.window : mix(pal.mid, pal.near, 0.6)}" opacity="${lit ? f1(r.range(0.65, 1)) : '0.9'}"/>`;
      }
    if (r() < 0.22) {
      const sx = x + r.range(0.2, 0.6) * bw;
      mid += `<path d="${wobble([[sx, top], [sx, top - 34], [sx + 48, top - 34], [sx + 48, top]], { amp: 1, seed: k * 13 })}" fill="${pal.near}" stroke="${pal.ink}" stroke-width="2.5"/>`;
    }
    x += bw + r.range(-10, 6);
    k++;
  }
  layers.mid = mid;

  // ---- near: the rooftop and its rail, two utility poles and their wires against the light
  let near = '';
  const roofY = h * 0.88;
  near += `<path d="${wobble([[-30, h + 20], [-30, roofY], [w + 30, roofY + h * 0.015], [w + 30, h + 20]], { amp: 1.5, seed: seed + 9 })}" fill="${pal.near}" stroke="${pal.ink}" stroke-width="3"/>`;
  near += `<path d="M-30 ${f1(roofY - 46)} L${w + 30} ${f1(roofY - 46 + h * 0.015)}" stroke="${pal.near}" stroke-width="7"/>`;
  for (let px = 24; px < w; px += 100) near += `<path d="M${px} ${f1(roofY - 46 + (px / w) * h * 0.015)} L${px} ${f1(roofY + (px / w) * h * 0.015)}" stroke="${pal.near}" stroke-width="5"/>`;
  const poles = [
    [w * r.range(0.84, 0.9), h * 0.05, 17],
    [w * r.range(0.07, 0.13), h * 0.33, 10],
  ];
  for (const [pxp, ptop, pw] of poles) {
    near += `<path d="${wobble([[pxp - pw / 2, h + 10], [pxp - pw / 2 + 2, ptop], [pxp + pw / 2 - 2, ptop], [pxp + pw / 2, h + 10]], { amp: 1, seed: Math.round(pxp) })}" fill="${pal.near}" stroke="${pal.ink}" stroke-width="2"/>`;
    for (const [dy, half] of [[30, pw * 5.5], [80, pw * 4]]) {
      near += `<rect x="${f1(pxp - half)}" y="${f1(ptop + dy)}" width="${f1(half * 2)}" height="${f1(pw * 0.6)}" fill="${pal.near}"/>`;
      for (const s of [-1, -0.5, 0.5, 1]) near += `<rect x="${f1(pxp + s * half * 0.85 - 4)}" y="${f1(ptop + dy - 12)}" width="8" height="13" rx="3" fill="${pal.near}"/>`;
    }
    near += `<path d="M${f1(pxp + pw)} ${f1(ptop + 130)} l${f1(pw * 2.2)} 0 l0 ${f1(pw * 3)} l${f1(-pw * 2.2)} 0 Z" fill="${pal.near}"/>`;
    if (pxp < sun[0]) near += `<path d="M${f1(pxp + pw / 2)} ${f1(ptop + 6)} L${f1(pxp + pw / 2)} ${f1(h)}" stroke="${pal.cloudRim}" stroke-opacity="0.45" stroke-width="2"/>`;
  }
  const [a, b] = poles;
  for (let i = 0; i < 5; i++) {
    const ya = a[1] + 30 + (i % 3) * 22 + (i > 2 ? 50 : 0);
    const yb = b[1] + 30 + (i % 3) * 14 + (i > 2 ? 32 : 0);
    const sag = h * r.range(0.08, 0.13);
    const wd = i < 3 ? 3.2 : 2.4;
    near += `<path d="M${f1(a[0])} ${f1(ya)} Q${f1((a[0] + b[0]) / 2)} ${f1((ya + yb) / 2 + sag)} ${f1(b[0])} ${f1(yb)}" fill="none" stroke="${pal.near}" stroke-width="${wd}"/>`;
    near += `<path d="M${f1(b[0])} ${f1(yb)} Q${f1(b[0] / 2)} ${f1(yb + sag * 0.5)} -40 ${f1(yb + sag * 0.35)}" fill="none" stroke="${pal.near}" stroke-width="${wd}"/>`;
    near += `<path d="M${f1(a[0])} ${f1(ya)} Q${f1((a[0] + w) / 2 + 40)} ${f1(ya + sag * 0.4)} ${w + 40} ${f1(ya + sag * 0.2)}" fill="none" stroke="${pal.near}" stroke-width="${wd}"/>`;
  }
  layers.near = near;
  return { layers, light: { x: sun[0] / w, y: sun[1] / h, color: pal.glow } };
}
