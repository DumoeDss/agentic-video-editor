// Theme "night-sea": the sea under the moon, a long pier reaching out with its lamps, someone sitting at its
// end with a lantern beside them; a headland with a lighthouse, the far shore's lights, the moon's path on the
// water. The open sky at the upper left is where the lyrics go.
//
// Palettes: "night" (the moon), "dusk" (the sun going down over the sea), "dawn" (a pale morning). Same seed
// = same drawing.
import { aerial, cloud, f1, glow, haze, mix, ridge, rng, skyGradient, smooth, stars, sun, wobble } from './lib.mjs';
import { silhouette } from './figures.mjs';

export const palettes = {
  night: {
    sky: [[0, '#030716'], [0.35, '#0a1430'], [0.65, '#142a55'], [0.85, '#24426f'], [1, '#33567f']],
    sea: ['#1c3358', '#0d1a33', '#050b18'],
    sunDisc: '#f4f6ff', sunGlow: '#b6c8ff', sunHalo: '#5574c4', sunStrength: 0.7, sunSize: 0.8,
    glint: '#dfe8ff',
    cloudShadow: '#0d1630', cloudBody: '#1b2b50', cloudLit: '#5a75a8', cloudRim: '#d0dcff',
    haze: '#6d8cc6', hazeOpacity: 0.18, air: '#2b4570',
    land: '#0f1a30', pier: '#070c18', ink: '#03060d', lamp: '#ffd38a',
    star: '#eef2ff', starOpacity: 1, subject: '#03060d', rim: '#b8ccff',
    text: 'light',
  },
  dusk: {
    sky: [[0, '#1d1840'], [0.35, '#4a2a62'], [0.6, '#a04a6c'], [0.8, '#f08a62'], [1, '#ffcf8a']],
    sea: ['#d98a6a', '#5a3058', '#1a1028'],
    sunDisc: '#fff2d8', sunGlow: '#ffb06a', sunHalo: '#ff8a60', sunStrength: 1, sunSize: 1.1,
    glint: '#ffe0b0',
    cloudShadow: '#45285a', cloudBody: '#7c3e6c', cloudLit: '#f39068', cloudRim: '#ffd8a8',
    haze: '#ffb08a', hazeOpacity: 0.3, air: '#d98478',
    land: '#3a2148', pier: '#160c1e', ink: '#0c0612', lamp: '#ffd890',
    star: '#fff0e0', starOpacity: 0.35, subject: '#0c0612', rim: '#ffd0a0',
    text: 'light',
  },
  dawn: {
    sky: [[0, '#2a4f8e'], [0.35, '#5f86c0'], [0.65, '#a9c1e0'], [0.85, '#f1dccb'], [1, '#ffeedd']],
    sea: ['#c9d4e6', '#6f8fbb', '#2c4670'],
    sunDisc: '#fffcf4', sunGlow: '#ffe8c4', sunHalo: '#ffd8b8', sunStrength: 0.8, sunSize: 1,
    glint: '#ffffff',
    cloudShadow: '#6c7fae', cloudBody: '#a2b4d8', cloudLit: '#ffe2cc', cloudRim: '#ffffff',
    haze: '#fff0e2', hazeOpacity: 0.32, air: '#c8d6ea',
    land: '#6d82ab', pier: '#26334f', ink: '#121a2c', lamp: '#fff0c8',
    star: '#ffffff', starOpacity: 0, subject: '#1a2236', rim: '#fff4e6',
    text: 'dark',
    day: true,
    // daylight: a few warm motes of dust in the open parts, nothing in the calm ones (no stars, no sparkles)
    particles: { open: { kind: 'dust', count: 28, color: '#fff3e2', particleSize: 2 }, calm: null },
  },
};
export const palette = palettes.night;

export const info = {
  title: 'night sea — a pier under the moon, someone sitting at its end with a lantern, a lighthouse',
  subject: 'a figure sitting at the end of the pier, a lantern beside them',
  key: 'low',
};

export function draw({ w, h, seed = 1, pal = palette }) {
  const r = rng(seed);
  const layers = {};
  const S = Math.min(w / 2400, h / 1350);
  const horizon = h * 0.58;
  const moon = [w * r.range(0.68, 0.74), h * r.range(0.24, 0.3)];
  const moonR = h * 0.034 * pal.sunSize;
  const pierEnd = [w * r.range(0.58, 0.62), h * 0.72];
  const subj = { x: pierEnd[0] - 30 * S, seat: pierEnd[1] - 4 * S, height: h * 0.075 };

  // ---- sky: gradient, stars, the moon, clouds lit by it, haze over the horizon
  let sky = skyGradient(w, horizon + 4, pal.sky);
  sky += stars(w, horizon * 0.95, 420, { seed: seed + 5, color: pal.star, opacity: pal.starOpacity });
  sky += haze(w, horizon - h * 0.015, h * 0.02, pal.haze, { n: 7, seed: seed + 11, opacity: pal.hazeOpacity, width: [0.4, 0.9], thick: [0.008, 0.02], h });
  sky += sun(moon[0], moon[1], moonR, { disc: pal.sunDisc, glow: pal.sunGlow, halo: pal.sunHalo, strength: pal.sunStrength });
  const cl = { shadow: pal.cloudShadow, body: pal.cloudBody, lit: pal.cloudLit, rim: pal.cloudRim };
  const clouds = [
    ['bank', moon[0] - w * r.range(0.04, 0.1), moon[1] + h * r.range(0.08, 0.11), w * r.range(0.22, 0.3), h * 0.06],
    ['wisp', moon[0] + w * r.range(0.08, 0.14), moon[1] - h * r.range(0.02, 0.06), w * r.range(0.14, 0.2), h * 0.03],
    ['bank', w * r.range(0.84, 0.94), horizon - h * 0.012, w * r.range(0.24, 0.3), h * r.range(0.06, 0.08)],
  ];
  clouds.forEach(([kind, cx, by, cw, ch], i) => {
    const near = 1 - Math.min(1, Math.hypot(cx - moon[0], by - moon[1]) / (w * 0.5));
    sky += cloud(cx, by, cw, ch, moon, { ...cl, lit: mix(cl.body, cl.lit, 0.35 + 0.65 * near), rim: near > 0.35 ? cl.rim : undefined }, { seed: seed * 10 + i, kind }).svg;
  });
  // ---- the sea (part of the sky layer: it does not move against the sky), the moon's path, waves
  const seaId = `sea${seed}`;
  sky += `<defs><linearGradient id="${seaId}" x1="0" y1="${f1(horizon)}" x2="0" y2="${f1(h)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${pal.sea[0]}"/><stop offset="0.35" stop-color="${pal.sea[1]}"/><stop offset="1" stop-color="${pal.sea[2]}"/></linearGradient></defs>`;
  sky += `<rect x="-10" y="${f1(horizon)}" width="${w + 20}" height="${f1(h - horizon + 10)}" fill="url(#${seaId})"/>`;
  sky += glow(moon[0], horizon + (h - horizon) * 0.45, w * 0.07, (h - horizon) * 0.6, pal.glint, [[0, 0.35 * pal.sunStrength], [0.5, 0.12], [1, 0]]);
  for (let i = 0; i < 150; i++) {
    const t = Math.pow(r(), 0.8);
    const y = horizon + 3 + t * (h - horizon);
    const spread = (0.012 + t * 0.09) * w;
    const x = moon[0] + r.range(-1, 1) * spread * (0.4 + 0.6 * r());
    const len = (6 + t * 70) * S * r.range(0.5, 1.4);
    const op = (0.25 + 0.75 * r()) * (1 - Math.abs(x - moon[0]) / (spread * 1.6)) * pal.sunStrength;
    if (op > 0.03) sky += `<rect x="${f1(x - len / 2)}" y="${f1(y)}" width="${f1(len)}" height="${f1(Math.max(1.2, t * 4) * S)}" rx="1" fill="${pal.glint}" opacity="${f1(Math.min(1, op) * 100) / 100}"/>`;
  }
  for (let i = 0; i < 70; i++) {
    const t = r();
    const y = horizon + 6 + Math.pow(t, 1.4) * (h - horizon);
    const x = r() * w;
    const len = (30 + t * 220) * S;
    sky += `<path d="M${f1(x - len / 2)} ${f1(y)} Q${f1(x)} ${f1(y - (2 + t * 4) * S)} ${f1(x + len / 2)} ${f1(y)}" fill="none" stroke="${mix(pal.sea[0], pal.glint, 0.3)}" stroke-opacity="${f1(0.1 + t * 0.18)}" stroke-width="${f1((1 + t * 2) * S)}"/>`;
  }
  layers.sky = sky;

  // ---- far: a headland at the left with its lighthouse (a beam), the far shore's lights
  let far = '';
  const head = ridge(w * 0.42, horizon - h * 0.04, { amp: h * 0.03, seed: seed + 3, step: 30 }).map(([x, y]) => [x, Math.min(horizon, y + (x / (w * 0.42)) * h * 0.05)]);
  far += `<path d="M-40 ${f1(horizon + 6)} L${head.map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' L')} L${f1(w * 0.42 + 40)} ${f1(horizon + 6)} Z" fill="${aerial(pal.land, pal.air, 0.35, 0.6)}"/>`;
  const lh = [w * r.range(0.2, 0.28), 0];
  lh[1] = head.reduce((best, [x, y]) => (Math.abs(x - lh[0]) < Math.abs(best[0] - lh[0]) ? [x, y] : best), head[0])[1];
  const lhH = h * 0.09;
  far += `<path d="M${f1(lh[0] - 10 * S)} ${f1(lh[1] + 4)} L${f1(lh[0] - 6 * S)} ${f1(lh[1] - lhH)} L${f1(lh[0] + 6 * S)} ${f1(lh[1] - lhH)} L${f1(lh[0] + 10 * S)} ${f1(lh[1] + 4)} Z" fill="${aerial(pal.land, pal.air, 0.45, 0.4)}"/>`;
  far += `<path d="M${f1(lh[0] - 9 * S)} ${f1(lh[1] - lhH - 16 * S)} L${f1(lh[0] + 9 * S)} ${f1(lh[1] - lhH - 16 * S)} L${f1(lh[0] + 7 * S)} ${f1(lh[1] - lhH)} L${f1(lh[0] - 7 * S)} ${f1(lh[1] - lhH)} Z" fill="${pal.lamp}"/>`;
  far += glow(lh[0], lh[1] - lhH - 8 * S, 40 * S, 40 * S, pal.lamp, [[0, 0.9], [0.3, 0.35], [1, 0]]);
  // the beam: a soft wedge that fades away from the lamp
  const beamId = `beam${seed}`;
  far += `<defs><linearGradient id="${beamId}" x1="${f1(lh[0])}" y1="0" x2="${f1(lh[0] + w * 0.3)}" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${pal.lamp}" stop-opacity="0.32"/><stop offset="1" stop-color="${pal.lamp}" stop-opacity="0"/></linearGradient></defs>`;
  far += `<path d="M${f1(lh[0])} ${f1(lh[1] - lhH - 8 * S)} L${f1(lh[0] + w * 0.3)} ${f1(lh[1] - lhH - h * 0.05)} Q${f1(lh[0] + w * 0.31)} ${f1(lh[1] - lhH - h * 0.015)} ${f1(lh[0] + w * 0.3)} ${f1(lh[1] - lhH + h * 0.02)} Z" fill="url(#${beamId})"/>`;
  for (let i = 0; i < 40; i++) {
    const x = w * r.range(0.45, 1);
    const y = horizon - r.range(0, 3) * S;
    far += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r.range(1, 2.2) * S)}" fill="${pal.lamp}" opacity="${f1(r.range(0.3, 0.9) * (pal.starOpacity > 0.5 ? 1 : 0.4))}"/>`;
  }
  far += haze(w, horizon + h * 0.01, h * 0.008, pal.air, { n: 5, seed: seed + 31, opacity: 0.35, width: [0.4, 0.9], thick: [0.008, 0.016], h });
  layers.far = far;

  // ---- mid: the pier in perspective — deck, posts in the water, lamps with their glow and reflections
  let mid = '';
  const near0 = [[-w * 0.02, h * 1.04], [w * 0.3, h * 1.04]];
  const far0 = [[pierEnd[0] - w * 0.045, pierEnd[1]], [pierEnd[0] + w * 0.012, pierEnd[1]]];
  const deck = [near0[0], far0[0], far0[1], near0[1]];
  const along = (t, side) => [near0[side][0] + (far0[side][0] - near0[side][0]) * t, near0[side][1] + (far0[side][1] - near0[side][1]) * t];
  // posts: from the deck's edges down into the water, thinner and shorter far away
  for (let i = 0; i <= 14; i++) {
    const t = Math.pow(i / 14, 0.75);
    for (const side of [0, 1]) {
      const [px, py] = along(t, side);
      const thick = (1 - t * 0.85) * 18 * S;
      const len = (1 - t * 0.8) * h * 0.09;
      mid += `<rect x="${f1(px - thick / 2)}" y="${f1(py)}" width="${f1(thick)}" height="${f1(len)}" fill="${pal.pier}"/>`;
      mid += `<rect x="${f1(px - thick / 2)}" y="${f1(py + len)}" width="${f1(thick)}" height="${f1(len * 0.8)}" fill="${pal.pier}" opacity="0.3"/>`;
    }
  }
  mid += `<path d="${wobble(deck, { amp: 1.2, closed: true, seed: seed + 51 })}" fill="${pal.pier}" stroke="${pal.ink}" stroke-width="${f1(2 * S)}"/>`;
  mid += `<path d="${wobble([near0[1], far0[1]], { amp: 1, seed: seed + 52 })}" fill="none" stroke="${pal.rim}" stroke-opacity="0.35" stroke-width="${f1(3 * S)}"/>`;
  // a railing along the right edge
  const railH = (t) => (1 - t * 0.85) * h * 0.05;
  let rail = '';
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const [px, py] = along(t, 1);
    rail += `M${f1(px)} ${f1(py)} L${f1(px)} ${f1(py - railH(t))} `;
  }
  rail += `M${f1(near0[1][0])} ${f1(near0[1][1] - railH(0))} L${f1(far0[1][0])} ${f1(far0[1][1] - railH(1))}`;
  mid += `<path d="${rail}" fill="none" stroke="${pal.pier}" stroke-width="${f1(4 * S)}"/>`;
  // lamps along the left edge
  for (const t of [0.35, 0.62, 0.84]) {
    const [px, py] = along(t, 0);
    const lh2 = (1 - t * 0.8) * h * 0.14;
    mid += `<rect x="${f1(px - 3 * S * (1 - t * 0.7))}" y="${f1(py - lh2)}" width="${f1(6 * S * (1 - t * 0.7))}" height="${f1(lh2)}" fill="${pal.pier}"/>`;
    mid += glow(px, py - lh2, 80 * S * (1 - t * 0.6), 80 * S * (1 - t * 0.6), pal.lamp, [[0, 0.9], [0.15, 0.55], [0.5, 0.12], [1, 0]]);
    mid += `<circle cx="${f1(px)}" cy="${f1(py - lh2)}" r="${f1(6 * S * (1 - t * 0.6))}" fill="#fff6e0"/>`;
    mid += glow(px, py + h * 0.12 * (1 - t * 0.6), 12 * S, h * 0.08 * (1 - t * 0.6), pal.lamp, [[0, 0.35], [1, 0]]);
  }
  layers.mid = mid;

  // ---- near: reeds and rocks at the right corner (frames the picture), a few fireflies of spray
  let near = '';
  const rocks = ridge(w * 0.3, h * 0.94, { amp: h * 0.04, seed: seed + 61, step: 40 }).map(([x, y]) => [w * 0.72 + x, y]);
  near += `<path d="M${f1(w * 0.72 - 40)} ${f1(h + 20)} L${rocks.map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' L')} L${w + 40} ${f1(h + 20)} Z" fill="${pal.ink}"/>`;
  for (let i = 0; i < 26; i++) {
    const x = w * r.range(0.78, 1.0);
    const y = h * r.range(0.9, 0.97);
    const len = h * r.range(0.08, 0.2);
    const bend = r.range(-1, 1) * 40 * S;
    near += `<path d="M${f1(x)} ${f1(y)} Q${f1(x + bend * 0.3)} ${f1(y - len * 0.6)} ${f1(x + bend)} ${f1(y - len)}" fill="none" stroke="${pal.ink}" stroke-width="${f1(r.range(3, 6) * S)}" stroke-linecap="round"/>`;
  }
  layers.near = near;

  // ---- subject: sitting at the end of the pier, a lantern beside them
  let subject = glow(subj.x + 46 * S, subj.seat - 20 * S, 110 * S, 90 * S, pal.lamp, [[0, 0.7], [0.2, 0.35], [0.6, 0.08], [1, 0]]);
  subject += silhouette('sitting', subj.x, subj.seat, subj.height, { fill: pal.subject, rim: pal.rim, light: moon, wind: 0.4, seed: seed + 7 });
  subject += `<rect x="${f1(subj.x + 38 * S)}" y="${f1(subj.seat - 26 * S)}" width="${f1(16 * S)}" height="${f1(22 * S)}" rx="${f1(3 * S)}" fill="#fff0c8"/>`;
  subject += `<rect x="${f1(subj.x + 36 * S)}" y="${f1(subj.seat - 29 * S)}" width="${f1(20 * S)}" height="${f1(4 * S)}" fill="${pal.pier}"/>`;
  layers.subject = subject;

  const fx = (v) => v / w;
  const fy = (v) => v / h;
  return {
    layers,
    light: { x: fx(moon[0]), y: fy(moon[1]), color: pal.sunGlow },
    subject: { x: fx(subj.x), y: fy(subj.seat - subj.height * 0.5), top: fy(subj.seat - subj.height), bottom: fy(subj.seat), width: (subj.height * 0.6) / w },
    lyricZones: [
      { name: 'sky-left', rect: [0.04, 0.06, 0.48, 0.3], text: pal.text },
      { name: 'sea-left', rect: [0.04, 0.78, 0.3, 0.16], text: pal.text },
    ],
    framings: {
      full: [0.03, 0.03, 0.94, 0.94],
      wide: [0.1, 0.1, 0.8, 0.8],
      sky: [0.02, 0.02, 0.56, 0.56],
      light: [fx(moon[0]) - 0.25, fy(moon[1]) - 0.2, 0.5, 0.5],
      subject: [fx(subj.x) - 0.17, fy(subj.seat) - 0.2, 0.34, 0.34],
      close: [fx(subj.x) - 0.08, fy(subj.seat) - 0.11, 0.17, 0.17],
      shore: [0.02, 0.32, 0.46, 0.46],
    },
  };
}
