// Theme "summer-field": a summer day in the country — a tall thundercloud, blue mountains far off, rice fields
// in perspective, a road with its utility poles running to the horizon, a small bus shelter, and someone in a
// straw hat walking away down the road. High key: the lyrics are dark, in the open sky at the right.
//
// Palettes: "day" (noon), "evening" (golden hour, long light), "twilight" (blue hour, the shelter lit).
// Same seed = same drawing.
import { aerial, cloud, f1, glow, haze, mix, ridge, rng, skyGradient, smooth, sun, wobble } from './lib.mjs';
import { walker } from './figures.mjs';

export const palettes = {
  day: {
    sky: [[0, '#1f63c4'], [0.4, '#3f8ae0'], [0.75, '#86bdf0'], [0.92, '#cfe6fa'], [1, '#eef7ff']],
    sunDisc: '#ffffff', sunGlow: '#fff8e0', sunHalo: '#d8ecff', sunStrength: 0.9, sunSize: 1,
    cloudShadow: '#8aa6cf', cloudBody: '#d5e3f4', cloudLit: '#ffffff', cloudRim: '#ffffff',
    haze: '#ffffff', hazeOpacity: 0.35, air: '#bcd8f2',
    mountain: '#4f7fb8', field: ['#9fd36a', '#5aa83e', '#2f7a30'], ridgeLine: '#e8f6c8', road: '#cdbb98', roadEdge: '#9a8a6c',
    tree: '#2e6b34', treeLit: '#5fa24a', pole: '#4a4a52', wire: '#3c3c46', shelter: '#b8564a', shelterRoof: '#5c6670', lamp: '#fff2c0', lampOn: 0,
    grass: '#3f8a34', grassLit: '#8ccc5a', flower: '#ffffff', ink: '#28402a',
    skin: '#f3c9a8', dress: '#ffffff', hair: '#2a2228', hat: '#e8cf8a', ribbon: '#3f6fb8', shadow: '#1f4a2a',
    text: 'dark',
    day: true,
    // daylight: a few warm motes in the open parts, nothing in the calm ones (no stars, no sparkles)
    particles: { open: { kind: 'dust', count: 28, color: '#fff6e0', particleSize: 2 }, calm: null },
  },
  evening: {
    sky: [[0, '#2d4f9a'], [0.4, '#6a7fc0'], [0.7, '#e3a28a'], [0.9, '#ffd29a'], [1, '#fff0c8']],
    sunDisc: '#fff6dc', sunGlow: '#ffcf8a', sunHalo: '#ffb070', sunStrength: 1, sunSize: 1.05,
    cloudShadow: '#7f6c9e', cloudBody: '#d8a0a0', cloudLit: '#ffe0b0', cloudRim: '#fff4dc',
    haze: '#ffe2b8', hazeOpacity: 0.35, air: '#f0c8a8',
    mountain: '#7a6aa0', field: ['#d6c868', '#8aa040', '#4a6a2c'], ridgeLine: '#fff0b8', road: '#e0b888', roadEdge: '#a88060',
    tree: '#3f5a2c', treeLit: '#a8a048', pole: '#4a3c44', wire: '#3e3038', shelter: '#c25a40', shelterRoof: '#5a4a50', lamp: '#fff0c0', lampOn: 0.3,
    grass: '#5a7a2c', grassLit: '#d8c060', flower: '#fff4dc', ink: '#3a3020',
    skin: '#f0b890', dress: '#fff2e0', hair: '#2a2024', hat: '#f0cc80', ribbon: '#c04a3a', shadow: '#4a3a3a',
    text: 'dark',
    day: true,
    // daylight: a few warm motes in the open parts, nothing in the calm ones (no stars, no sparkles)
    particles: { open: { kind: 'dust', count: 28, color: '#fff6e0', particleSize: 2 }, calm: null },
  },
  twilight: {
    sky: [[0, '#0f1c48'], [0.4, '#243a78'], [0.72, '#5a6aa8'], [0.9, '#c89aa8'], [1, '#f2c4a8']],
    sunDisc: '#fff0d8', sunGlow: '#ffc8a0', sunHalo: '#c88aa8', sunStrength: 0.45, sunSize: 0.9,
    cloudShadow: '#2c3260', cloudBody: '#4e5288', cloudLit: '#d89aa0', cloudRim: '#ffd6c0',
    haze: '#c8a8c8', hazeOpacity: 0.22, air: '#7a7cae',
    mountain: '#2e3a6a', field: ['#4a6a6a', '#2c4a4a', '#16302e'], ridgeLine: '#8aa0a8', road: '#6a6880', roadEdge: '#4a4860',
    tree: '#142a28', treeLit: '#2c4a40', pole: '#141824', wire: '#141824', shelter: '#5a2c34', shelterRoof: '#1c2030', lamp: '#ffe2a0', lampOn: 1,
    grass: '#1c3430', grassLit: '#3c5a48', flower: '#c8d0e8', ink: '#0c1418',
    skin: '#9a7a78', dress: '#c8cce0', hair: '#141018', hat: '#8a7a68', ribbon: '#3a4a7a', shadow: '#0c1418',
    text: 'light',
  },
};
export const palette = palettes.day;

export const info = {
  title: 'summer field — a thundercloud over rice fields, a country road with poles, a bus shelter, a walker in a straw hat',
  subject: 'someone in a straw hat walking away down the road (small, in colour)',
  key: 'high',
};

export function draw({ w, h, seed = 1, pal = palette }) {
  const r = rng(seed);
  const layers = {};
  const S = Math.min(w / 2400, h / 1350);
  const horizon = h * 0.6;
  const sunP = [w * r.range(0.86, 0.92), h * r.range(0.07, 0.11)];
  const vp = [w * r.range(0.5, 0.56), horizon + h * 0.005]; // where the road meets the horizon
  const walk = { x: 0, foot: h * 0.885, height: h * 0.17 };

  // ---- sky: a deep blue top to a pale horizon, the sun's glare, the thundercloud, small fair-weather clouds
  let sky = skyGradient(w, horizon + 10, pal.sky);
  sky += sun(sunP[0], sunP[1], h * 0.04 * pal.sunSize, { disc: pal.sunDisc, glow: pal.sunGlow, halo: pal.sunHalo, strength: pal.sunStrength, flare: true });
  const cl = { shadow: pal.cloudShadow, body: pal.cloudBody, lit: pal.cloudLit, rim: pal.cloudRim };
  const tower = [w * r.range(0.24, 0.32), horizon - h * 0.01];
  sky += cloud(tower[0], tower[1], w * 0.34, h * 0.56, sunP, cl, { seed: seed * 10, kind: 'tower' }).svg;
  sky += cloud(tower[0] + w * 0.16, horizon - h * 0.005, w * 0.2, h * 0.16, sunP, cl, { seed: seed * 10 + 1, kind: 'cumulus' }).svg;
  for (let i = 0; i < 4; i++) {
    const cx = w * r.range(0.52, 0.98);
    const cy = h * r.range(0.4, 0.55);
    sky += cloud(cx, cy, w * r.range(0.05, 0.09), h * r.range(0.04, 0.07), sunP, cl, { seed: seed * 10 + 5 + i, kind: i % 2 ? 'bank' : 'cumulus' }).svg;
  }
  sky += haze(w, horizon - h * 0.02, h * 0.02, pal.haze, { n: 6, seed: seed + 11, opacity: pal.hazeOpacity, width: [0.4, 0.9], thick: [0.01, 0.025], h });
  layers.sky = sky;

  // ---- far: two ridges of blue mountains (the farther paler), a windbreak of trees at the field's far edge
  let far = '';
  const m1 = ridge(w, horizon - h * 0.06, { amp: h * 0.05, seed: seed + 3, step: 30 });
  const m2 = ridge(w, horizon - h * 0.025, { amp: h * 0.03, seed: seed + 4, step: 30 });
  far += `<path d="M-40 ${f1(horizon + 10)} L${m1.map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' L')} L${w + 40} ${f1(horizon + 10)} Z" fill="${aerial(pal.mountain, pal.air, 0.15, 0.85)}"/>`;
  far += `<path d="M-40 ${f1(horizon + 10)} L${m2.map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' L')} L${w + 40} ${f1(horizon + 10)} Z" fill="${aerial(pal.mountain, pal.air, 0.35, 0.7)}"/>`;
  let x = -20;
  while (x < w + 20) {
    const tw = r.range(30, 90) * S;
    const th = r.range(14, 34) * S;
    far += `<ellipse cx="${f1(x)}" cy="${f1(horizon - th * 0.3)}" rx="${f1(tw / 2)}" ry="${f1(th)}" fill="${aerial(pal.tree, pal.air, 0.4, 0.7)}"/>`;
    x += tw * r.range(0.5, 1.2);
  }
  far += haze(w, horizon, h * 0.006, pal.air, { n: 5, seed: seed + 31, opacity: 0.45, width: [0.4, 0.9], thick: [0.006, 0.014], h });
  layers.far = far;

  // ---- mid: the fields in perspective, the road to the horizon, poles along it, a tree, the bus shelter
  let mid = '';
  const fid = `field${seed}`;
  mid += `<defs><linearGradient id="${fid}" x1="0" y1="${f1(horizon)}" x2="0" y2="${f1(h)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${aerial(pal.field[0], pal.air, 0.3, 0.5)}"/><stop offset="0.4" stop-color="${pal.field[1]}"/><stop offset="1" stop-color="${pal.field[2]}"/></linearGradient></defs>`;
  mid += `<rect x="-10" y="${f1(horizon)}" width="${w + 20}" height="${f1(h - horizon + 10)}" fill="url(#${fid})"/>`;
  // paddies: patches of slightly different greens between ridges that run toward the vanishing point
  // (perspective), irregular widths; the ridges themselves faint
  const xs = [-0.9];
  while (xs[xs.length - 1] < 1.9) xs.push(xs[xs.length - 1] + r.range(0.12, 0.3));
  const ys = [0];
  while (ys[ys.length - 1] < 1) ys.push(Math.min(1, ys[ys.length - 1] + r.range(0.06, 0.16)));
  const at = (u, v) => {
    const t = Math.pow(v, 1.9);
    const y = horizon + t * (h - horizon);
    const xb = u * w; // where this ridge meets the bottom edge
    return [vp[0] + (xb - vp[0]) * t, y];
  };
  let patches = '';
  for (let i = 0; i < xs.length - 1; i++)
    for (let j = 0; j < ys.length - 1; j++) {
      const tone = r();
      if (tone < 0.45) continue;
      const q = [at(xs[i], ys[j]), at(xs[i + 1], ys[j]), at(xs[i + 1], ys[j + 1]), at(xs[i], ys[j + 1])];
      const c = mix(pal.field[1], tone < 0.75 ? pal.field[0] : pal.field[2], 0.35);
      patches += `<path d="M${q.map(([px, py]) => `${f1(px)} ${f1(py)}`).join(' L')} Z" fill="${c}" opacity="0.55"/>`;
    }
  mid += patches;
  let lines = '';
  for (const u of xs) {
    const [x0, y0] = at(u, 0.004);
    const [x1, y1] = at(u, 1);
    lines += `M${f1(x0)} ${f1(y0)} L${f1(x1)} ${f1(y1)} `;
  }
  mid += `<path d="${lines}" fill="none" stroke="${pal.ridgeLine}" stroke-opacity="0.18" stroke-width="${f1(2 * S)}"/>`;
  // the road: wide at the bottom, a point at the horizon, a gentle bend
  const road = [[vp[0] - 3 * S, vp[1]], [vp[0] + 3 * S, vp[1]], [w * 0.62, h * 0.8], [w * 0.7, h + 20], [w * 0.36, h + 20], [w * 0.5, h * 0.8]];
  mid += `<path d="${smooth(road, true)}" fill="${pal.road}"/>`;
  mid += `<path d="${smooth([road[1], road[2], road[3]])}" fill="none" stroke="${pal.roadEdge}" stroke-width="${f1(3 * S)}"/>`;
  mid += `<path d="${smooth([road[0], road[5], road[4]])}" fill="none" stroke="${pal.roadEdge}" stroke-width="${f1(3 * S)}"/>`;
  // poles along the right of the road, smaller toward the horizon, wires between them
  const poles = [];
  for (let i = 0; i < 7; i++) {
    const t = Math.pow(i / 6, 1.8);
    const px = w * 0.78 + (vp[0] + w * 0.03 - w * 0.78) * (1 - Math.pow(1 - t, 1)) ;
    const base = h * 1.02 + (vp[1] - h * 1.02) * t;
    const ph = h * 0.62 * (1 - t * 0.93);
    poles.push([px, base, ph]);
    mid += `<rect x="${f1(px - ph * 0.012)}" y="${f1(base - ph)}" width="${f1(ph * 0.024)}" height="${f1(ph)}" fill="${pal.pole}"/>`;
    mid += `<rect x="${f1(px - ph * 0.09)}" y="${f1(base - ph * 0.95)}" width="${f1(ph * 0.18)}" height="${f1(ph * 0.012)}" fill="${pal.pole}"/>`;
  }
  for (let k = 0; k < 3; k++) {
    let d = '';
    for (let i = 0; i < poles.length - 1; i++) {
      const [ax, ab, ah] = poles[i];
      const [bx, bb, bh] = poles[i + 1];
      const ay = ab - ah * 0.95 + k * ah * 0.012;
      const by = bb - bh * 0.95 + k * bh * 0.012;
      const ox = (k - 1) * ah * 0.07;
      d += `M${f1(ax + ox)} ${f1(ay)} Q${f1((ax + bx) / 2)} ${f1((ay + by) / 2 + ah * 0.03)} ${f1(bx + (k - 1) * bh * 0.07)} ${f1(by)} `;
    }
    mid += `<path d="${d}" fill="none" stroke="${pal.wire}" stroke-width="${f1(1.6 * S)}"/>`;
  }
  // a big tree at the left of the road
  const tr = [w * r.range(0.12, 0.2), h * 0.78];
  mid += `<path d="M${f1(tr[0] - 12 * S)} ${f1(tr[1])} L${f1(tr[0] - 6 * S)} ${f1(tr[1] - h * 0.12)} L${f1(tr[0] + 6 * S)} ${f1(tr[1] - h * 0.12)} L${f1(tr[0] + 12 * S)} ${f1(tr[1])} Z" fill="${pal.ink}"/>`;
  mid += glow(tr[0] + 20 * S, tr[1], w * 0.05, h * 0.012, pal.shadow, [[0, 0.5], [1, 0]]);
  const crown = cloud(tr[0], tr[1] - h * 0.09, w * 0.11, h * 0.2, sunP, { shadow: mix(pal.tree, pal.ink, 0.4), body: pal.tree, lit: pal.treeLit, rim: mix(pal.treeLit, '#ffffff', 0.25) }, { seed: seed + 91, kind: 'cumulus', base: false });
  mid += crown.svg.replace(/<ellipse [^>]*fill="url\(#g\d+\)"\/>/, '');
  // the bus shelter beside the road
  const sh = [w * r.range(0.62, 0.66), h * 0.76];
  const sw = w * 0.07;
  const shh = h * 0.1;
  mid += `<path d="${wobble([[sh[0] - sw / 2, sh[1]], [sh[0] - sw / 2, sh[1] - shh], [sh[0] + sw / 2, sh[1] - shh], [sh[0] + sw / 2, sh[1]]], { amp: 1, seed: seed + 71 })}" fill="${pal.shelter}" stroke="${pal.ink}" stroke-width="${f1(2 * S)}"/>`;
  mid += `<rect x="${f1(sh[0] - sw * 0.38)}" y="${f1(sh[1] - shh * 0.78)}" width="${f1(sw * 0.76)}" height="${f1(shh * 0.6)}" fill="${mix(pal.shelter, pal.ink, 0.55)}"/>`;
  mid += `<rect x="${f1(sh[0] - sw * 0.3)}" y="${f1(sh[1] - shh * 0.32)}" width="${f1(sw * 0.6)}" height="${f1(shh * 0.08)}" fill="${pal.roadEdge}"/>`;
  mid += `<path d="M${f1(sh[0] - sw * 0.62)} ${f1(sh[1] - shh)} L${f1(sh[0])} ${f1(sh[1] - shh * 1.35)} L${f1(sh[0] + sw * 0.62)} ${f1(sh[1] - shh)} Z" fill="${pal.shelterRoof}" stroke="${pal.ink}" stroke-width="${f1(2 * S)}"/>`;
  if (pal.lampOn > 0) mid += glow(sh[0], sh[1] - shh * 0.6, sw * 0.9, shh * 0.9, pal.lamp, [[0, 0.7 * pal.lampOn], [0.4, 0.25 * pal.lampOn], [1, 0]]);
  const sign = [sh[0] + sw * 0.75, sh[1]];
  mid += `<rect x="${f1(sign[0] - 2 * S)}" y="${f1(sign[1] - shh * 1.1)}" width="${f1(4 * S)}" height="${f1(shh * 1.1)}" fill="${pal.pole}"/>`;
  mid += `<circle cx="${f1(sign[0])}" cy="${f1(sign[1] - shh * 1.1)}" r="${f1(14 * S)}" fill="#f2f2f2" stroke="${pal.ribbon}" stroke-width="${f1(4 * S)}"/>`;
  layers.mid = mid;

  // ---- near: tall grass and flowers at the corners (frames the picture)
  let near = '';
  for (const [x0, x1] of [[-20, w * 0.3], [w * 0.74, w + 20]]) {
    for (let i = 0; i < 70; i++) {
      const gx = r.range(x0, x1);
      const gy = h + 10;
      const edge = Math.min(Math.abs(gx - x0), Math.abs(x1 - gx)) / (x1 - x0);
      const len = h * r.range(0.06, 0.2) * (x0 < 0 ? 1 - (gx / x1) * 0.6 : 0.4 + ((gx - x0) / (x1 - x0)) * 0.6) * (0.6 + edge);
      const bend = r.range(-1, 1) * 30 * S;
      const lit = r() < 0.35;
      near += `<path d="M${f1(gx - 4 * S)} ${f1(gy)} Q${f1(gx + bend * 0.4)} ${f1(gy - len * 0.6)} ${f1(gx + bend)} ${f1(gy - len)} Q${f1(gx + bend * 0.3 + 3 * S)} ${f1(gy - len * 0.5)} ${f1(gx + 5 * S)} ${f1(gy)} Z" fill="${lit ? pal.grassLit : pal.grass}"/>`;
      if (r() < 0.12) near += `<circle cx="${f1(gx + bend)}" cy="${f1(gy - len)}" r="${f1(r.range(5, 9) * S)}" fill="${pal.flower}"/>`;
    }
  }
  layers.near = near;

  // ---- subject: walking away down the road, the sun behind and to the right
  walk.x = w * 0.52 + (walk.foot - h * 0.8) * 0.0; // on the road
  layers.subject = walker(walk.x, walk.foot, walk.height, { skin: pal.skin, dress: pal.dress, hair: pal.hair, hat: pal.hat, ribbon: pal.ribbon, shadow: pal.shadow, light: [0.7, -0.7], seed: seed + 7 });

  const fx = (v) => v / w;
  const fy = (v) => v / h;
  return {
    layers,
    light: { x: fx(sunP[0]), y: fy(sunP[1]), color: pal.sunGlow },
    subject: { x: fx(walk.x), y: fy(walk.foot - walk.height * 0.6), top: fy(walk.foot - walk.height), bottom: fy(walk.foot), width: (walk.height * 0.3) / w },
    lyricZones: [
      { name: 'sky-right', rect: [0.5, 0.14, 0.38, 0.26], text: pal.text },
      { name: 'sky-top', rect: [0.42, 0.04, 0.44, 0.12], text: pal.text },
    ],
    framings: {
      full: [0.03, 0.03, 0.94, 0.94],
      wide: [0.1, 0.1, 0.8, 0.8],
      sky: [0.36, 0.02, 0.56, 0.56],
      light: [0.06, 0.04, 0.5, 0.5],
      subject: [fx(walk.x) - 0.18, fy(walk.foot) - 0.34, 0.36, 0.36],
      close: [fx(walk.x) - 0.1, fy(walk.foot - walk.height) - 0.03, 0.2, 0.2],
      road: [fx(vp[0]) - 0.22, fy(vp[1]) - 0.2, 0.44, 0.44],
    },
  };
}
