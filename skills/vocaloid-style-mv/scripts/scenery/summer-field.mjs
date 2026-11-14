// Theme "summer-field": high-key daylight — a deep blue sky paling toward the horizon, towering cumulus
// with cool shadows, the sun's glare in a corner, far blue hills with a wind turbine, a green hill with a
// country road and utility poles going into the distance, tall grass and flowers framing the bottom
// corners. Bright: lyrics in DARK text on the sky (upper middle) read best.
import { f1, glow, mix, ramp, ridge, rng, smooth, wobble } from './lib.mjs';

export const palette = {
  sky: ['#1f6fc4', '#3b8fd8', '#6db2e6', '#a9d6f2', '#dff1fb'],
  sun: '#fffbe8',
  cloud: '#ffffff',
  cloudShade: '#c4d6ee',
  cloudInk: '#7d97bd',
  far: '#8fb2d6',
  far2: '#6f97c4',
  hill: '#62b05a',
  hillShade: '#3f8a45',
  road: '#e9dcc0',
  near: '#2f7a3d',
  grass: '#4f9e48',
  flower: ['#ffd23f', '#ff7a5c', '#ffffff'],
  ink: '#1d3b2a',
};

export const info = {
  title: 'summer field — high-key daylight, towering clouds, a road over a green hill',
  lyricZone: 'upper middle sky in DARK text (navy / ink), or a light band; avoid white text here',
  key: 'high',
};

/** a towering cumulus: stacked puffs, outline first then fill, a flat shaded base */
function cumulus(cx, base, width, height, pal, seed) {
  const r = rng(seed);
  const puffs = [];
  const rows = 4;
  for (let j = 0; j < rows; j++) {
    const t = j / (rows - 1);
    const rowW = width * (1 - t * 0.55);
    const n = Math.max(2, Math.round(5 - t * 3));
    for (let i = 0; i < n; i++) {
      const x = cx - rowW / 2 + (rowW * (i + 0.5)) / n + r.range(-0.06, 0.06) * width;
      const y = base - t * height * 0.78 - r.range(0, 0.05) * height;
      puffs.push([x, y, (rowW / n) * r.range(0.7, 0.9)]);
    }
  }
  const circles = puffs.map(([x, y, rr]) => `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(rr)}"/>`).join('');
  const baseRect = `<rect x="${f1(cx - width / 2)}" y="${f1(base - height * 0.12)}" width="${f1(width)}" height="${f1(height * 0.14)}" rx="${f1(height * 0.07)}"/>`;
  let s = `<g fill="${pal.cloudInk}" stroke="${pal.cloudInk}" stroke-width="5">${baseRect}${circles}</g>`;
  s += `<g fill="${pal.cloud}">${baseRect}${circles}</g>`;
  // cool shadow in the lower half, clipped to the cloud
  const id = `cu${seed}`;
  s += `<clipPath id="${id}">${baseRect}${circles}</clipPath>`;
  // the shadowed side and base: one soft gradient over the lower right of the whole cloud
  s += `<defs><linearGradient id="${id}g" x1="0.2" y1="0" x2="0.55" y2="1"><stop offset="0.45" stop-color="${pal.cloudShade}" stop-opacity="0"/><stop offset="0.75" stop-color="${pal.cloudShade}" stop-opacity="0.75"/><stop offset="1" stop-color="${pal.cloudShade}" stop-opacity="1"/></linearGradient></defs>`;
  s += `<g clip-path="url(#${id})"><rect x="${f1(cx - width / 2 - 10)}" y="${f1(base - height)}" width="${f1(width + 20)}" height="${f1(height * 1.05)}" fill="url(#${id}g)"/></g>`;
  return s;
}

export function draw({ w, h, seed = 1, pal = palette }) {
  const r = rng(seed);
  const horizon = h * 0.62;
  const layers = {};

  // ---- sky: a smooth daylight gradient (no bands: daylight is even), glare top right, cumulus
  let sky = `<defs><linearGradient id="dsky" x1="0" y1="0" x2="0" y2="1">${pal.sky.map((c, i) => `<stop offset="${f1(i / (pal.sky.length - 1))}" stop-color="${c}"/>`).join('')}</linearGradient></defs>`;
  sky += `<rect x="0" y="0" width="${w}" height="${f1(horizon + h * 0.05)}" fill="url(#dsky)"/>`;
  sky += `<rect x="0" y="${f1(horizon + h * 0.05)}" width="${w}" height="${f1(h)}" fill="${pal.sky[pal.sky.length - 1]}"/>`;
  sky += glow('glare', w * 0.94, h * 0.02, h * 0.7, pal.sun, 0.75);
  sky += glow('glare2', w * 0.94, h * 0.02, h * 0.18, pal.sun, 1);
  // two big cumulus at the sides, small ones low near the horizon; the middle of the sky stays open
  sky += cumulus(w * r.range(0.12, 0.2), horizon - h * 0.02, w * 0.3, h * 0.5, pal, seed * 3 + 1);
  sky += cumulus(w * r.range(0.8, 0.88), horizon - h * 0.04, w * 0.26, h * 0.42, pal, seed * 3 + 2);
  for (let i = 0; i < 4; i++) sky += cumulus(w * r.range(0.35, 0.7), horizon - h * r.range(0.0, 0.04), w * r.range(0.07, 0.12), h * r.range(0.06, 0.1), pal, seed * 3 + 10 + i);
  layers.sky = sky;

  // ---- far: two ranges of blue hills, a wind turbine
  let far = '';
  const r1 = ridge(w, horizon - h * 0.05, { amp: h * 0.05, seed: seed + 4, step: 24 });
  far += `<path d="${smooth([[-40, h], ...r1, [w + 40, h]])}" fill="${pal.far}"/>`;
  const r2 = ridge(w, horizon - h * 0.01, { amp: h * 0.03, seed: seed + 5, step: 24 });
  far += `<path d="${smooth([[-40, h], ...r2, [w + 40, h]])}" fill="${pal.far2}"/>`;
  const tx = w * r.range(0.62, 0.74);
  const tyBase = horizon - h * 0.01;
  far += `<path d="M${f1(tx)} ${f1(tyBase)} L${f1(tx)} ${f1(tyBase - h * 0.13)}" stroke="#f4f8ff" stroke-width="5"/>`;
  for (const a of [0, 120, 240]) {
    const rad = ((a + 15) * Math.PI) / 180;
    far += `<path d="M${f1(tx)} ${f1(tyBase - h * 0.13)} l${f1(Math.cos(rad) * h * 0.07)} ${f1(Math.sin(rad) * h * 0.07)}" stroke="#f4f8ff" stroke-width="4" stroke-linecap="round"/>`;
  }
  layers.far = far;

  // ---- mid: the green hill with a road curving into the distance and poles along it
  let mid = '';
  const hillTop = ridge(w, horizon + h * 0.05, { amp: h * 0.035, seed: seed + 6, step: 30 });
  mid += `<path d="${smooth([[-40, h + 20], ...hillTop, [w + 40, h + 20]])}" fill="${pal.hill}" stroke="${pal.ink}" stroke-width="3"/>`;
  // light and shade bands on the hill
  const shade = hillTop.map(([x, y]) => [x, y + h * 0.09 + Math.sin(x / 300) * h * 0.02]);
  mid += `<path d="${smooth([[-40, h + 20], ...shade, [w + 40, h + 20]])}" fill="${pal.hillShade}" opacity="0.35"/>`;
  // the road: wide at the bottom center, curving to a point on the horizon
  const vx = w * r.range(0.4, 0.5);
  const vy = horizon + h * 0.07;
  const left = [[w * 0.33, h + 20], [w * 0.42, h * 0.86], [vx - 30, h * 0.76], [vx - 4, vy]];
  const right = [[vx + 4, vy], [vx + 40, h * 0.76], [w * 0.56, h * 0.86], [w * 0.62, h + 20]];
  mid += `<path d="${smooth([...left, ...right])} Z" fill="${pal.road}" stroke="${pal.ink}" stroke-width="2.5"/>`;
  // utility poles along the road, smaller with distance
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const s = Math.pow(1 - t, 1.6);
    const px = vx + 60 + (w * 0.36) * s;
    const base = vy + (h * 1.0 - vy) * s;
    const ph = h * 0.04 + h * 0.5 * s;
    mid += `<path d="M${f1(px)} ${f1(base)} L${f1(px)} ${f1(base - ph)} M${f1(px - ph * 0.12)} ${f1(base - ph * 0.92)} L${f1(px + ph * 0.12)} ${f1(base - ph * 0.92)}" stroke="#4a4136" stroke-width="${f1(2 + 9 * s)}" stroke-linecap="round"/>`;
  }
  layers.mid = mid;

  // ---- near: tall grass and flowers framing the two bottom corners
  let near = '';
  const tuft = (x0, x1, yBase, hMax, n, sd) => {
    const rr = rng(sd);
    let s = '';
    for (let i = 0; i < n; i++) {
      const x = rr.range(x0, x1);
      const edge = Math.min(1, Math.min(x - x0, x1 - x) / ((x1 - x0) * 0.5) + 0.2);
      const hh = hMax * rr.range(0.4, 1) * (1.25 - edge * 0.5);
      const bend = rr.range(-0.25, 0.25) * hh;
      const col = mix(pal.near, pal.grass, rr());
      s += `<path d="M${f1(x - 7)} ${f1(yBase)} Q${f1(x + bend * 0.4)} ${f1(yBase - hh * 0.6)} ${f1(x + bend)} ${f1(yBase - hh)} Q${f1(x + bend * 0.4 + 4)} ${f1(yBase - hh * 0.6)} ${f1(x + 7)} ${f1(yBase)} Z" fill="${col}" stroke="${pal.ink}" stroke-width="1.6" stroke-linejoin="round"/>`;
    }
    for (let i = 0; i < n / 5; i++) {
      const x = rr.range(x0, x1);
      const y = yBase - hMax * rr.range(0.25, 0.85);
      const c = rr.pick(pal.flower);
      const fr = rr.range(9, 17);
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * Math.PI * 2;
        s += `<ellipse cx="${f1(x + Math.cos(a) * fr * 0.6)}" cy="${f1(y + Math.sin(a) * fr * 0.6)}" rx="${f1(fr * 0.5)}" ry="${f1(fr * 0.32)}" transform="rotate(${f1((a * 180) / Math.PI)} ${f1(x + Math.cos(a) * fr * 0.6)} ${f1(y + Math.sin(a) * fr * 0.6)})" fill="${c}" stroke="${pal.ink}" stroke-width="1.2"/>`;
      }
      s += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(fr * 0.32)}" fill="#e8a33a" stroke="${pal.ink}" stroke-width="1.2"/>`;
    }
    return s;
  };
  near += `<path d="${wobble([[-40, h + 20], [-40, h * 0.9], [w * 0.3, h * 0.97], [w * 0.36, h + 20]], { amp: 2, seed: seed + 11 })}" fill="${pal.near}"/>`;
  near += `<path d="${wobble([[w * 0.66, h + 20], [w * 0.72, h * 0.95], [w + 40, h * 0.86], [w + 40, h + 20]], { amp: 2, seed: seed + 12 })}" fill="${pal.near}"/>`;
  near += tuft(-30, w * 0.3, h + 10, h * 0.34, 150, seed + 20);
  near += tuft(w * 0.7, w + 30, h + 10, h * 0.4, 150, seed + 21);
  layers.near = near;
  return { layers, light: { x: 0.94, y: 0.02, color: pal.sun } };
}

export { ramp };
