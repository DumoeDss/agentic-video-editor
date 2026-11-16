// Theme "dusk-city": a town seen from a rooftop, someone at the railing looking at the light. A smooth sky with
// haze and lit clouds, the sun low behind the subject (a rim of light on them), a pale far skyline, the town
// with its windows (fewer lit by day, many at night), power poles and wires against the sky. The open sky at
// the upper left is where the lyrics go.
//
// Palettes: "dusk" (sunset), "night" (the same place under the moon, windows lit), "blue" (the blue hour before
// sunrise: cobalt, lighter than the night), "dawn" (朝焼け: a warm peach-and-gold sky, much brighter). Same seed =
// same drawing: a film can move from night to dawn, each step another light at a glance (storyboard check
// measures it: "time moves on").
import { aerial, cloud, f1, glow, haze, mix, ridge, rng, skyGradient, smooth, stars, sun, windows, wobble } from './lib.mjs';
import { cat, silhouette } from './figures.mjs';

export const palettes = {
  dusk: {
    sky: [[0, '#1b1d4a'], [0.28, '#3a2b6b'], [0.5, '#7b3d7a'], [0.68, '#d0606d'], [0.82, '#f59a63'], [0.93, '#ffd08a'], [1, '#ffe1a8']],
    sunDisc: '#fff4dc', sunGlow: '#ffb36b', sunHalo: '#ff8a5c', sunStrength: 1, sunSize: 1,
    cloudShadow: '#4a2c5e', cloudBody: '#8a4470', cloudLit: '#f0906c', cloudRim: '#ffd6a2',
    haze: '#ffb08a', hazeOpacity: 0.3, air: '#e98f7c',
    far: '#7a5084', mid: '#2c1f44', near: '#130c1e', ink: '#0d0816',
    windowWarm: '#ffcf7a', windowCool: '#b0d4ff', windowDark: '#241838', windowsLit: 0.32,
    star: '#fff2e0', starOpacity: 0.45, subject: '#0e0915', rim: '#ffc890',
    text: 'light',
  },
  night: {
    // the darkest light: a navy sky, the town lit window by window
    sky: [[0, '#03060f'], [0.3, '#080f27'], [0.55, '#0f1d3e'], [0.75, '#1a2f57'], [0.9, '#2b4572'], [1, '#3b5782']],
    sunDisc: '#f3f5ff', sunGlow: '#a9bfff', sunHalo: '#4f6dc0', sunStrength: 0.55, sunSize: 0.62,
    cloudShadow: '#0e172e', cloudBody: '#1b2a4b', cloudLit: '#4f6896', cloudRim: '#c3d3ff',
    haze: '#6f8fc4', hazeOpacity: 0.16, air: '#30496f',
    far: '#203255', mid: '#111c34', near: '#060a14', ink: '#03060d',
    windowWarm: '#ffd88a', windowCool: '#9cc8ff', windowDark: '#0c1426', windowsLit: 0.62,
    star: '#e8eeff', starOpacity: 1, subject: '#03060d', rim: '#a8c0ff',
    text: 'light',
  },
  blue: {
    // the blue hour before sunrise: a saturated cobalt sky (clearly lighter and bluer than the night), a violet-pink
    // band at the horizon, the last lights in the windows
    sky: [[0, '#0d2161'], [0.3, '#1a3d8e'], [0.55, '#2f60b6'], [0.75, '#5a83ca'], [0.9, '#9d9fd2'], [1, '#d9b0c6']],
    sunDisc: '#ffe9dc', sunGlow: '#e6b4c4', sunHalo: '#8f86c8', sunStrength: 0.45, sunSize: 0.75,
    cloudShadow: '#22306a', cloudBody: '#3c56a2', cloudLit: '#b996c6', cloudRim: '#f1c9dd',
    haze: '#a99bd2', hazeOpacity: 0.24, air: '#5f7cc2',
    far: '#4a65a9', mid: '#1d2e64', near: '#0b1534', ink: '#070d24',
    windowWarm: '#ffd690', windowCool: '#a8ccff', windowDark: '#16255b', windowsLit: 0.4,
    star: '#f0f4ff', starOpacity: 0.35, subject: '#070d24', rim: '#f2c4d4',
    text: 'light',
    // the last stars before sunrise: fewer sparkles than the night
    particles: { open: { kind: 'sparkles', count: 50, color: '#f2f0ff', particleSize: 3 } },
  },
  dawn: {
    // 朝焼け: another light, not a paler blue — a warm sky (peach and gold from the horizon up to a soft blue at the
    // top), lit clouds, the town in lavender with its windows out; much brighter than the blue hour
    sky: [[0, '#5d87cf'], [0.3, '#94aadc'], [0.52, '#d4b4cf'], [0.7, '#f7bfa3'], [0.85, '#ffd699'], [1, '#fff1cc']],
    sunDisc: '#fffdf4', sunGlow: '#ffe0a0', sunHalo: '#ffb27a', sunStrength: 1, sunSize: 1,
    cloudShadow: '#a986a9', cloudBody: '#eab6be', cloudLit: '#ffd9b0', cloudRim: '#fff4de',
    haze: '#ffd8b4', hazeOpacity: 0.34, air: '#e9bfb2',
    far: '#c09fb9', mid: '#5f5079', near: '#2f2946', ink: '#1f1a31',
    windowWarm: '#ffe6b0', windowCool: '#e6f0ff', windowDark: '#3e3760', windowsLit: 0.06,
    star: '#ffffff', starOpacity: 0, subject: '#2a2441', rim: '#fff0d8',
    text: 'dark',
    day: true,
    // daylight: a few warm motes of dust in the open parts, nothing in the calm ones (no stars, no sparkles)
    particles: { open: { kind: 'dust', count: 28, color: '#fff3e2', particleSize: 2 }, calm: null },
  },
};
export const palette = palettes.dusk;

export const info = {
  title: 'dusk city — a rooftop over a town, someone at the railing, the low sun behind them, power lines',
  subject: 'a figure at the rooftop railing, seen from behind, rim-lit by the sun',
  key: 'low',
};

export function draw({ w, h, seed = 1, pal = palette }) {
  const r = rng(seed);
  const layers = {};
  const horizon = h * 0.66;
  const S = Math.min(w / 2400, h / 1350);
  const sunP = [w * r.range(0.66, 0.7), horizon - h * r.range(0.08, 0.12)];
  const sunR = h * 0.032 * pal.sunSize;
  const subj = { x: w * r.range(0.57, 0.6), feet: h * 0.93, height: h * 0.3 };

  // ---- sky: one smooth gradient, stars (night), the light, clouds lit from it, veils of haze
  let sky = skyGradient(w, horizon + h * 0.12, pal.sky);
  sky += stars(w, horizon * 0.85, 260, { seed: seed + 5, color: pal.star, opacity: pal.starOpacity });
  sky += haze(w, horizon - h * 0.02, h * 0.03, pal.haze, { n: 7, seed: seed + 11, opacity: pal.hazeOpacity * 1.2, width: [0.4, 0.9], thick: [0.01, 0.025], h });
  sky += sun(sunP[0], sunP[1], sunR, { disc: pal.sunDisc, glow: pal.sunGlow, halo: pal.sunHalo, strength: pal.sunStrength });
  const cl = { shadow: pal.cloudShadow, body: pal.cloudBody, lit: pal.cloudLit, rim: pal.cloudRim };
  // a heap of cloud to the right of the light, a long bank over the horizon, small ones drifting, a few wisps
  // up at the left (the lyrics' sky stays calm)
  const clouds = [
    ['cumulus', sunP[0] + w * r.range(0.12, 0.18), horizon - h * r.range(0.16, 0.2), w * r.range(0.2, 0.26), h * r.range(0.2, 0.26)],
    ['bank', sunP[0] - w * r.range(0.3, 0.38), horizon - h * r.range(0.05, 0.08), w * r.range(0.34, 0.42), h * 0.07],
    ['bank', sunP[0] + w * r.range(-0.06, 0.04), horizon - h * r.range(0.26, 0.31), w * r.range(0.2, 0.26), h * 0.06],
    ['cumulus', w * r.range(0.9, 0.98), horizon - h * r.range(0.32, 0.38), w * r.range(0.12, 0.16), h * r.range(0.12, 0.16)],
    ['wisp', w * r.range(0.18, 0.3), h * r.range(0.3, 0.36), w * r.range(0.16, 0.22), h * 0.035],
    ['wisp', w * r.range(0.4, 0.5), h * r.range(0.18, 0.24), w * r.range(0.14, 0.2), h * 0.03],
  ];
  clouds.forEach(([kind, cx, by, cw, ch], i) => {
    const near = 1 - Math.min(1, Math.hypot(cx - sunP[0], by - sunP[1]) / (w * 0.6));
    const c = { ...cl, lit: mix(cl.body, cl.lit, 0.45 + 0.55 * near), rim: near > 0.3 ? cl.rim : undefined };
    sky += cloud(cx, by, cw, ch, sunP, c, { seed: seed * 10 + i, kind }).svg;
  });
  sky += haze(w, h * 0.3, h * 0.12, pal.haze, { n: 5, seed: seed + 23, opacity: pal.hazeOpacity * 0.45, width: [0.3, 0.6], thick: [0.008, 0.016], h });
  layers.sky = sky;

  // ---- far: a pale skyline (the air's colour), lower around the light; a radio tower; mist at its foot
  const air = pal.air;
  let far = '';
  const farPts = [];
  let x = -30;
  while (x < w + 30) {
    const bw = r.range(40, 120) * S;
    const off = Math.abs(x + bw / 2 - sunP[0]) / w;
    const tall = Math.min(1, 0.25 + off * 2.6);
    const by = horizon - h * (0.012 + r.range(0.008, 0.05) * tall) - (r() < 0.08 * tall ? h * r.range(0.04, 0.08) : 0);
    farPts.push([x, by], [x + bw, by]);
    x += bw;
  }
  far += `<path d="M-40 ${f1(h)} L${farPts.map(([px, py]) => `${f1(px)} ${f1(py)}`).join(' L')} L${w + 40} ${f1(h)} Z" fill="${aerial(pal.far, air, 0.25, 0.55)}"/>`;
  const tx = w * r.range(0.16, 0.26);
  const tTop = horizon - h * 0.19;
  far += `<path d="M${f1(tx - 16 * S)} ${f1(horizon)} L${f1(tx)} ${f1(tTop)} L${f1(tx + 16 * S)} ${f1(horizon)} M${f1(tx - 11 * S)} ${f1(horizon - h * 0.07)} L${f1(tx + 11 * S)} ${f1(horizon - h * 0.07)} M${f1(tx - 7 * S)} ${f1(horizon - h * 0.13)} L${f1(tx + 7 * S)} ${f1(horizon - h * 0.13)}" fill="none" stroke="${aerial(pal.far, air, 0.3, 0.5)}" stroke-width="${f1(3.5 * S)}"/>`;
  far += glow(tx, tTop, 14 * S, 14 * S, '#ff6a50', [[0, 0.9], [0.3, 0.4], [1, 0]]) + `<circle cx="${f1(tx)}" cy="${f1(tTop)}" r="${f1(3.5 * S)}" fill="#ff7a60"/>`;
  // a second, nearer row of far buildings, a little darker
  const far2 = ridge(w, horizon + h * 0.02, { amp: h * 0.02, seed: seed + 3, step: 60 });
  let row = '';
  for (let i = 0; i < far2.length - 1; i++) {
    const [ax] = far2[i];
    const [bx] = far2[i + 1];
    const top = horizon + h * 0.01 - h * Math.abs(r.range(0.0, 0.05));
    row += `<rect x="${f1(ax)}" y="${f1(top)}" width="${f1(bx - ax + 1)}" height="${f1(h * 0.2)}"/>`;
  }
  far += `<g fill="${aerial(pal.far, air, 0.45, 0.5)}">${row}</g>`;
  far += haze(w, horizon + h * 0.04, h * 0.015, air, { n: 6, seed: seed + 31, opacity: 0.4, width: [0.4, 0.9], thick: [0.015, 0.03], h });
  layers.far = far;

  // ---- mid: the town — lower toward the light, taller at the sides; each building its own windows
  let mid = '';
  x = -20;
  let k = 0;
  const midBase = h * 1.0;
  while (x < w + 20) {
    const bw = r.range(110, 260) * S;
    const off = Math.abs(x + bw / 2 - sunP[0]) / w;
    const depth = r.range(0.45, 0.75);
    const top = horizon + h * 0.06 - h * (0.02 + 0.24 * Math.pow(Math.min(1, off * 1.6), 1.25)) * r.range(0.7, 1.15);
    const roof = r();
    let outline;
    if (roof < 0.22) outline = [[x, midBase], [x, top], [x + bw / 2, top - r.range(24, 60) * S], [x + bw, top], [x + bw, midBase]];
    else if (roof < 0.36) outline = [[x, midBase], [x, top], [x + bw * 0.3, top], [x + bw * 0.3, top - 24 * S], [x + bw, top - 24 * S], [x + bw, midBase]];
    else outline = [[x, midBase], [x, top], [x + bw, top], [x + bw, midBase]];
    const body = aerial(mix(pal.mid, pal.near, r.range(0, 0.35)), air, depth, 0.35);
    mid += `<path d="${wobble(outline, { amp: 1.3, seed: seed * 100 + k })}" fill="${body}" stroke="${pal.ink}" stroke-width="${f1(2.4 * S)}" stroke-linejoin="round"/>`;
    // the side facing the light catches it
    const rx = x + bw / 2 < sunP[0] ? x + bw - 2 : x + 2;
    mid += `<path d="M${f1(rx)} ${f1(top + 4)} L${f1(rx)} ${f1(top + h * 0.12)}" stroke="${pal.cloudRim}" stroke-opacity="${f1(0.35 + 0.3 * (1 - off))}" stroke-width="${f1(2.5 * S)}" stroke-linecap="round"/>`;
    mid += windows(x, top, bw, h * 0.9, r, { warm: pal.windowWarm, cool: pal.windowCool, dark: mix(body, pal.windowDark, 0.5), lit: pal.windowsLit, kind: roof < 0.36 ? 'flats' : r() < 0.5 ? 'office' : 'flats', S });
    if (r() < 0.2) {
      const sx = x + r.range(0.2, 0.6) * bw;
      mid += `<path d="${wobble([[sx, top], [sx, top - 30 * S], [sx + 44 * S, top - 30 * S], [sx + 44 * S, top]], { amp: 1, seed: k * 13 })}" fill="${body}" stroke="${pal.ink}" stroke-width="${f1(2 * S)}"/>`;
    }
    x += bw + r.range(-8, 4) * S;
    k++;
  }
  layers.mid = mid;

  // ---- near: the rooftop, its railing, a water tank, two poles and their wires across the sky
  let near = '';
  const roofY = subj.feet - h * 0.01;
  const railTop = subj.feet - subj.height * 0.62;
  near += `<path d="${wobble([[-30, h + 20], [-30, roofY], [w + 30, roofY + h * 0.01], [w + 30, h + 20]], { amp: 1.5, seed: seed + 9 })}" fill="${pal.near}" stroke="${pal.ink}" stroke-width="${f1(3 * S)}"/>`;
  near += `<path d="M-30 ${f1(railTop)} L${w + 30} ${f1(railTop + h * 0.006)}" stroke="${pal.near}" stroke-width="${f1(8 * S)}" stroke-linecap="round"/>`;
  near += `<path d="M-30 ${f1(railTop + (roofY - railTop) * 0.5)} L${w + 30} ${f1(railTop + (roofY - railTop) * 0.5 + h * 0.006)}" stroke="${pal.near}" stroke-width="${f1(5 * S)}"/>`;
  for (let px = 30 * S; px < w; px += 120 * S) near += `<path d="M${f1(px)} ${f1(railTop)} L${f1(px)} ${f1(roofY + 4)}" stroke="${pal.near}" stroke-width="${f1(6 * S)}"/>`;
  near += `<path d="M-30 ${f1(railTop - 2 * S)} L${w + 30} ${f1(railTop - 2 * S + h * 0.006)}" stroke="${pal.rim}" stroke-opacity="0.35" stroke-width="${f1(2 * S)}"/>`;
  const poles = [
    [w * r.range(0.86, 0.9), h * 0.04, 17 * S],
    [w * r.range(0.32, 0.38), h * 0.3, 9 * S],
  ];
  for (const [pxp, ptop, pw] of poles) {
    near += `<path d="${wobble([[pxp - pw / 2, h + 10], [pxp - pw / 2 + 2, ptop], [pxp + pw / 2 - 2, ptop], [pxp + pw / 2, h + 10]], { amp: 1, seed: Math.round(pxp) })}" fill="${pal.near}" stroke="${pal.ink}" stroke-width="${f1(2 * S)}"/>`;
    for (const [dy, half] of [[30 * S, pw * 5.5], [80 * S, pw * 4]]) {
      near += `<rect x="${f1(pxp - half)}" y="${f1(ptop + dy)}" width="${f1(half * 2)}" height="${f1(pw * 0.6)}" fill="${pal.near}"/>`;
      for (const s of [-1, -0.5, 0.5, 1]) near += `<rect x="${f1(pxp + s * half * 0.85 - 4 * S)}" y="${f1(ptop + dy - 12 * S)}" width="${f1(8 * S)}" height="${f1(13 * S)}" rx="${f1(3 * S)}" fill="${pal.near}"/>`;
    }
    near += `<path d="M${f1(pxp + pw)} ${f1(ptop + 130 * S)} l${f1(pw * 2.2)} 0 l0 ${f1(pw * 3)} l${f1(-pw * 2.2)} 0 Z" fill="${pal.near}"/>`;
    if (pxp < sunP[0]) near += `<path d="M${f1(pxp + pw / 2)} ${f1(ptop + 6)} L${f1(pxp + pw / 2)} ${f1(h)}" stroke="${pal.rim}" stroke-opacity="0.4" stroke-width="${f1(2 * S)}"/>`;
  }
  const [a, b] = poles;
  for (let i = 0; i < 5; i++) {
    const ya = a[1] + 30 * S + (i % 3) * 22 * S + (i > 2 ? 50 * S : 0);
    const yb = b[1] + 30 * S + (i % 3) * 12 * S + (i > 2 ? 30 * S : 0);
    const sag = h * r.range(0.06, 0.1);
    const wd = f1((i < 3 ? 3 : 2.2) * S);
    near += `<path d="M${f1(a[0])} ${f1(ya)} Q${f1((a[0] + b[0]) / 2)} ${f1((ya + yb) / 2 + sag)} ${f1(b[0])} ${f1(yb)}" fill="none" stroke="${pal.near}" stroke-width="${wd}"/>`;
    near += `<path d="M${f1(b[0])} ${f1(yb)} Q${f1(b[0] / 2)} ${f1(yb + sag * 0.6)} -40 ${f1(yb + sag * 0.45)}" fill="none" stroke="${pal.near}" stroke-width="${wd}"/>`;
    near += `<path d="M${f1(a[0])} ${f1(ya)} Q${f1((a[0] + w) / 2 + 40)} ${f1(ya + sag * 0.4)} ${w + 40} ${f1(ya + sag * 0.2)}" fill="none" stroke="${pal.near}" stroke-width="${wd}"/>`;
  }
  // a cat on the railing, keeping the subject company
  near += cat(w * 0.76, railTop - 4 * S, 46 * S, { fill: pal.near, rim: pal.rim, facing: -1 });
  layers.near = near;

  // ---- subject: the figure at the railing, the light behind them
  layers.subject = silhouette('standing', subj.x, subj.feet, subj.height, { fill: pal.subject, rim: pal.rim, light: sunP, wind: 0.6, seed: seed + 7 });

  const fx = (v) => v / w;
  const fy = (v) => v / h;
  return {
    layers,
    light: { x: fx(sunP[0]), y: fy(sunP[1]), color: pal.sunGlow },
    subject: { x: fx(subj.x), y: fy(subj.feet - subj.height * 0.6), top: fy(subj.feet - subj.height), bottom: fy(subj.feet), width: (subj.height * 0.3) / w },
    // where lyrics read best, as [x, y, w, h] fractions of the picture: open sky, away from the light
    lyricZones: [
      { name: 'sky-left', rect: [0.05, 0.08, 0.42, 0.34], text: pal.text },
      { name: 'sky-top', rect: [0.08, 0.04, 0.62, 0.16], text: pal.text },
    ],
    // compositions inside the picture ([x, y, w, h] fractions, 16:9): the storyboard picks among them
    framings: {
      full: [0.03, 0.03, 0.94, 0.94],
      wide: [0.1, 0.1, 0.8, 0.8],
      sky: [0.04, 0.02, 0.56, 0.56],
      light: [fx(sunP[0]) - 0.26, fy(sunP[1]) - 0.32, 0.5, 0.5],
      // the subject low in the frame, the sky above them (headroom for the words: the town behind is busy)
      subject: [fx(subj.x) - 0.24, fy(subj.feet - subj.height) - 0.3, 0.48, 0.48],
      close: [fx(subj.x) - 0.16, fy(subj.feet - subj.height) - 0.2, 0.32, 0.32],
      town: [0.02, 0.5, 0.42, 0.42],
    },
  };
}
