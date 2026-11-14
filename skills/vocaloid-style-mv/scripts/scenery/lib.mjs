// Shared drawing helpers for the scenery generators: seeded randomness, hand-drawn (wobbly) outlines,
// posterized skies, cloud and ridge shapes — all written as SVG text. No dependencies.

/** mulberry32: a seeded random stream in [0, 1) */
export function rng(seed) {
  let a = (seed * 2654435761) >>> 0 || 1;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.range = (lo, hi) => lo + (hi - lo) * r();
  r.int = (lo, hi) => Math.floor(lo + (hi - lo + 1) * r());
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  return r;
}

/** smooth 1-D value noise in [-1, 1] (seeded) */
export function noise1(seed) {
  const r = rng(seed);
  const t = Array.from({ length: 256 }, () => r() * 2 - 1);
  return (x) => {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    return t[i & 255] + (t[(i + 1) & 255] - t[i & 255]) * u;
  };
}

export const f1 = (v) => (Math.round(v * 10) / 10).toString();

/**
 * A hand-drawn outline: the polyline (or polygon) is cut into ~`step` px pieces whose points move
 * sideways by smooth noise of `amp` px. Returns SVG path data.
 */
export function wobble(points, { amp = 1.6, step = 14, closed = false, seed = 1 } = {}) {
  const n = noise1(seed);
  const pts = closed ? [...points, points[0]] : points;
  const out = [];
  let s = seed * 7.3;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    const k = Math.max(1, Math.round(len / step));
    const nx = -(y1 - y0) / (len || 1);
    const ny = (x1 - x0) / (len || 1);
    for (let j = 0; j < k; j++) {
      const t = j / k;
      const o = amp * n(s);
      s += 0.35;
      out.push([x0 + (x1 - x0) * t + nx * o, y0 + (y1 - y0) * t + ny * o]);
    }
  }
  if (!closed) out.push(pts[pts.length - 1]);
  return 'M' + out.map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' L') + (closed ? ' Z' : '');
}

/** A smooth curve through points (Catmull-Rom as cubic Béziers): SVG path data. */
export function smooth(points, closed = false) {
  const p = points;
  const n = p.length;
  const at = (i) => (closed ? p[(i + n) % n] : p[Math.max(0, Math.min(n - 1, i))]);
  let d = `M${f1(p[0][0])} ${f1(p[0][1])}`;
  const m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${f1(c1[0])} ${f1(c1[1])} ${f1(c2[0])} ${f1(c2[1])} ${f1(p2[0])} ${f1(p2[1])}`;
  }
  return d + (closed ? ' Z' : '');
}

/** A ridge line across the width (fractal midpoint noise), as points from x = -40 to w + 40. */
export function ridge(w, baseY, { amp = 80, rough = 0.55, seed = 1, step = 24 } = {}) {
  const r = rng(seed);
  let pts = [[-40, baseY + r.range(-amp, amp) * 0.5], [w + 40, baseY + r.range(-amp, amp) * 0.5]];
  let a = amp;
  while (pts[1][0] - pts[0][0] > step) {
    const next = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      next.push(pts[i], [(x0 + x1) / 2, (y0 + y1) / 2 + r.range(-a, a)]);
    }
    next.push(pts[pts.length - 1]);
    pts = next;
    a *= rough;
  }
  return pts;
}

/** Linear interpolation of "#rrggbb" colors. */
export function mix(a, b, t) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return '#' + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

/** A color from a ramp of stops (positions 0..1, evenly spaced) at t. */
export function ramp(stops, t) {
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return mix(stops[i], stops[i + 1], x - i);
}

/**
 * A posterized sky: `bands` horizontal bands from the top (stop 0) to `horizon`, each a flat color from
 * the ramp, with softly wavy edges (painted bands, not a smooth airbrush gradient).
 */
export function bandedSky(w, h, horizon, stops, { bands = 7, seed = 1, wave = 10 } = {}) {
  const r = rng(seed);
  let out = `<rect x="0" y="0" width="${w}" height="${h}" fill="${stops[stops.length - 1]}"/>`;
  // bands are drawn from the bottom up: each one a shape from the top of the picture to its lower edge
  for (let i = bands - 1; i >= 0; i--) {
    const y = (horizon * (i + 1)) / bands + r.range(-0.15, 0.15) * (horizon / bands);
    const color = ramp(stops, i / (bands - 1));
    const edge = [];
    const n = noise1(seed * 31 + i);
    for (let x = -40; x <= w + 40; x += 40) edge.push([x, y + wave * n(x / 260 + i * 3)]);
    out += `<path d="M-40 -10 L${w + 40} -10 L${smooth(edge.slice().reverse()).slice(1).replace(/^[\d. -]+/, (m) => m)} Z" fill="${color}"/>`;
  }
  return out;
}

/**
 * A cloud as the union of puffs: the outline drawn first as thick strokes of the ink color, then the
 * fills on top (the inner seams disappear) — the classic cel-cloud. Returns SVG.
 */
export function cloud(cx, cy, width, height, { fill, ink, rim, shade, seed = 1, line = 3 } = {}) {
  const r = rng(seed);
  const puffs = [];
  const n = Math.max(4, Math.round(width / (height * 0.7)));
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const x = cx - width / 2 + t * width + r.range(-0.08, 0.08) * width;
    const hh = height * (0.55 + 0.45 * Math.sin(Math.PI * t)) * r.range(0.8, 1.15);
    puffs.push([x, cy - hh * 0.35, hh * r.range(0.5, 0.72)]);
  }
  // a flat base
  const base = `<rect x="${f1(cx - width / 2)}" y="${f1(cy - height * 0.15)}" width="${f1(width)}" height="${f1(height * 0.3)}" rx="${f1(height * 0.15)}"/>`;
  const circles = puffs.map(([x, y, rr]) => `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(rr)}"/>`).join('');
  let s = `<g fill="${ink}" stroke="${ink}" stroke-width="${line * 2}">${base}${circles}</g>`;
  s += `<g fill="${fill}">${base}${circles}</g>`;
  if (shade) {
    // the shadowed underside: the same puffs, shifted up and clipped to the lower part
    s += `<g fill="${shade}" opacity="0.85">${puffs.map(([x, y, rr]) => `<ellipse cx="${f1(x)}" cy="${f1(cy + height * 0.05)}" rx="${f1(rr * 1.05)}" ry="${f1(height * 0.18)}"/>`).join('')}</g>`;
  }
  if (rim) s += `<path d="M${f1(cx - width * 0.42)} ${f1(cy + height * 0.14)} Q${f1(cx)} ${f1(cy + height * 0.22)} ${f1(cx + width * 0.42)} ${f1(cy + height * 0.14)}" fill="none" stroke="${rim}" stroke-width="${line * 1.6}" stroke-linecap="round" opacity="0.9"/>`;
  return s;
}

/** A soft round glow (radial gradient), its gradient defined inline with a unique id. */
export function glow(id, cx, cy, radius, color, opacity = 1) {
  return (
    `<defs><radialGradient id="${id}"><stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/>` +
    `<stop offset="0.35" stop-color="${color}" stop-opacity="${opacity * 0.35}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>` +
    `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(radius)}" fill="url(#${id})"/>`
  );
}

/** An SVG document of size w × h. */
export function svgDoc(w, h, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n${body}\n</svg>\n`;
}

/**
 * A long cloud bar (sunset strata): a bumpy top, a flat-ish bottom lit from below — one shape with an
 * outline, a vertical gradient from `top` to `lit`, and a bright line along the lit underside.
 */
export function cloudBar(id, cx, cy, width, height, { top, lit, ink, rim, seed = 1, line = 2.4 } = {}) {
  const r = rng(seed);
  const n = Math.max(5, Math.round(width / (height * 1.15)));
  const pts = [];
  const left = cx - width / 2;
  // bottom edge, right to left (gently curved), then bumps along the top, left to right
  pts.push([left + width, cy + height * 0.12]);
  for (let i = 1; i < 6; i++) pts.push([left + width * (1 - i / 6), cy + height * (0.18 + 0.06 * Math.sin(i * 1.7 + seed))]);
  pts.push([left, cy + height * 0.1]);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const env = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, t * 1.05 - 0.02))), 0.7);
    const bump = (i % 2 === 0 ? 1 : 0.45) * r.range(0.55, 1.3);
    pts.push([left + t * width + r.range(-0.2, 0.2) * (width / n), cy - height * (0.15 + 0.85 * env * bump)]);
  }
  const d = smooth(pts, true);
  let s = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="0.62" stop-color="${top}"/><stop offset="1" stop-color="${lit}"/></linearGradient></defs>`;
  s += `<path d="${d}" fill="url(#${id})" stroke="${ink}" stroke-width="${line}" stroke-linejoin="round"/>`;
  if (rim) s += `<path d="M${f1(left + width * 0.08)} ${f1(cy + height * 0.16)} Q${f1(cx)} ${f1(cy + height * 0.3)} ${f1(left + width * 0.9)} ${f1(cy + height * 0.14)}" fill="none" stroke="${rim}" stroke-width="${f1(line * 1.4)}" stroke-linecap="round" opacity="0.85"/>`;
  return s;
}

/** Stars: small dots (most tiny, a few bright with a soft cross), only above `maxY`, thinning toward it. */
export function stars(w, maxY, n, { seed = 1, color = '#ffffff', avoid } = {}) {
  const r = rng(seed);
  let s = '';
  for (let i = 0; i < n; i++) {
    const x = r() * w;
    const y = Math.pow(r(), 1.6) * maxY;
    if (avoid && avoid(x, y)) continue;
    const big = Math.pow(r(), 5);
    const rad = 0.9 + big * 3.2;
    const op = (0.35 + 0.65 * r()) * (1 - (y / maxY) * 0.7);
    s += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(rad)}" fill="${color}" opacity="${f1(op)}"/>`;
    if (big > 0.45) s += `<path d="M${f1(x - rad * 5)} ${f1(y)} L${f1(x + rad * 5)} ${f1(y)} M${f1(x)} ${f1(y - rad * 5)} L${f1(x)} ${f1(y + rad * 5)}" stroke="${color}" stroke-width="1.2" opacity="${f1(op * 0.6)}"/>`;
  }
  return s;
}
