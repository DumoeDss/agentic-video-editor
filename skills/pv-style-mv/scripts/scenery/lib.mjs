// Shared drawing helpers for the scenery generators — all written as SVG text, no dependencies.
//
// The look these helpers aim at: an anime background painting cut into depth layers. Skies are smooth
// gradients with soft haze, clouds have volume (a shadowed body, a lit side toward the light, a bright rim),
// lights glow softly (no drawn rings), distance is told by colour (far things take the sky's colour and lose
// contrast), and outlines wobble a little, so that ave's lineBoil can make them breathe.
//
// Determinism: every shape comes from the seed alone; colours come from the palette. Drawing the same seed
// with another palette (dusk, night, dawn …) gives the same picture in another light — a film can cross-fade
// between them to show time passing.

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
export const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------- colour

const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const hex = (p) => '#' + p.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');

/** Linear interpolation of "#rrggbb" colours. */
export function mix(a, b, t) {
  const pa = rgb(a);
  const pb = rgb(b);
  return hex(pa.map((v, i) => v + (pb[i] - v) * t));
}

/** A colour from a ramp of stops (evenly spaced) at t in 0..1. */
export function ramp(stops, t) {
  const x = clamp(t) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return mix(stops[i], stops[i + 1], x - i);
}

/** Relative brightness 0..1 of a colour (Rec. 709 luma of the sRGB values). */
export function luma(c) {
  const [r, g, b] = rgb(c);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * Aerial perspective: an object `depth` far (0 = at the horizon, 1 = in front of you) takes on the colour of
 * the air (`air`, usually the sky near the horizon) — far things are paler and closer to the sky.
 */
export function aerial(color, air, depth, strength = 0.85) {
  return mix(color, air, clamp((1 - depth) * strength));
}

// ---------------------------------------------------------------- paths

/**
 * A hand-drawn outline: the polyline (or polygon) is cut into ~`step` px pieces whose points move sideways
 * by smooth noise of `amp` px. Returns SVG path data.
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

// ---------------------------------------------------------------- light and air

let gid = 0;
/** A unique id for gradients and clip paths (per document: reset with resetIds before each layer). */
export const uid = (p) => `${p}${++gid}`;
export const resetIds = () => (gid = 0);

/**
 * A smooth vertical sky: `stops` = [[offset 0..1 of `height`, colour], …] from the top down. One gradient,
 * no bands (bands read as a broken, compressed picture when the frame is small).
 */
export function skyGradient(w, height, stops) {
  const id = uid('sky');
  const s = stops.map(([o, c]) => `<stop offset="${f1(o * 1000) / 1000}" stop-color="${c}"/>`).join('');
  return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="${f1(height)}" gradientUnits="userSpaceOnUse">${s}</linearGradient></defs><rect x="-10" y="-10" width="${w + 20}" height="${f1(height + 20)}" fill="url(#${id})"/>`;
}

/**
 * A soft glow: an ellipse whose colour fades to nothing at its edge (radial gradient). `falloff` shapes the
 * fade: [[offset, opacity], …].
 */
export function glow(cx, cy, rx, ry, color, falloff = [[0, 1], [0.25, 0.45], [0.6, 0.12], [1, 0]], extra = '') {
  const id = uid('g');
  const s = falloff.map(([o, a]) => `<stop offset="${o}" stop-color="${color}" stop-opacity="${f1(a * 1000) / 1000}"/>`).join('');
  return `<defs><radialGradient id="${id}">${s}</radialGradient></defs><ellipse cx="${f1(cx)}" cy="${f1(cy)}" rx="${f1(rx)}" ry="${f1(ry)}" fill="url(#${id})"${extra}/>`;
}

/**
 * A sun or moon: a disc with a soft core and two wide glows (no outlines), and a faint horizontal flare —
 * the light of the picture. `r` = the disc radius.
 */
export function sun(cx, cy, r, { disc, glow: g, halo, flare = true, strength = 1 } = {}) {
  let s = glow(cx, cy, r * 26, r * 20, halo ?? g, [[0, 0.5 * strength], [0.2, 0.24 * strength], [0.5, 0.07 * strength], [1, 0]]);
  s += glow(cx, cy, r * 9, r * 9, g, [[0, 0.85 * strength], [0.18, 0.55 * strength], [0.5, 0.16 * strength], [1, 0]]);
  if (flare) s += glow(cx, cy, r * 22, r * 1.1, disc, [[0, 0.55 * strength], [0.4, 0.14 * strength], [1, 0]]);
  s += glow(cx, cy, r * 2.4, r * 2.4, disc, [[0, 1], [0.4, 0.95], [0.48, 0.5], [1, 0]]);
  s += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r)}" fill="${disc}"/>`;
  return s;
}

/**
 * Haze: long, soft, horizontal veils (thin stratus, mist over a town, a band of light at the horizon) —
 * stretched ellipses that fade at their edges. `n` veils around height `y` (± spread).
 */
export function haze(w, y, spread, color, { n = 6, seed = 1, opacity = 0.35, width = [0.3, 0.7], thick = [0.012, 0.03], h = 1000 } = {}) {
  const r = rng(seed);
  let s = '';
  for (let i = 0; i < n; i++) {
    const cx = r() * w;
    const cy = y + r.range(-spread, spread);
    const rx = w * r.range(width[0], width[1]) * 0.5;
    const ry = h * r.range(thick[0], thick[1]);
    s += glow(cx, cy, rx, ry, color, [[0, opacity * r.range(0.6, 1)], [0.5, opacity * 0.45], [1, 0]]);
  }
  return s;
}

/**
 * A cloud with volume, lit from `light` (a point in the picture):
 *   - its outline is a heap of puffs of very different sizes — a few big ones make the body, smaller ones
 *     crowd its top edge (cauliflower), the tallest part is off-centre (never symmetric); its base is a gently
 *     wavy line and fades into the sky;
 *   - inside it, from the side facing the light: a thin bright rim, a lit band, the body, a shadowed core on the
 *     far side (the same puffs drawn again, each moved away from the light — clipped to the cloud's shape);
 *   - a faint glow of its lit colour around it, so its edge does not cut the sky.
 * `kind`: "cumulus" (a heap), "bank" (long and low), "wisp" (thin, flat).
 */
export function cloud(cx, baseY, width, height, light, colors, { seed = 1, kind = 'cumulus', base = true } = {}) {
  const r = rng(seed);
  const { shadow, body, lit, rim } = colors;
  const flat = kind === 'cumulus' ? 1 : kind === 'bank' ? 1.7 : 2.8; // puffs as ellipses this many times wider than tall
  const puffs = [];
  // the body: big puffs along the base, biggest near the "tower"
  const tower = r.range(-0.3, 0.3);
  const leanDir = r.range(-1, 1);
  const lean2 = (k) => leanDir * k * k;
  const nBody = kind === 'wisp' ? r.int(4, 6) : r.int(4, 7);
  for (let i = 0; i < nBody; i++) {
    const u = (i + r.range(0.1, 0.9)) / nBody;
    const d = Math.abs(u - 0.5 - tower * 0.5);
    const env = Math.max(0.25, 1 - d * 1.6);
    // neighbours overlap: a puff is at least as wide as the gap to the next one
    const ry = (kind === 'tower' ? (width / nBody) * 0.55 : Math.max(height * (kind === 'cumulus' ? 0.32 : 0.42) * env, (width / nBody) * 0.62 / flat)) * r.range(0.6, 1.35);
    puffs.push([cx + (u - 0.5) * width + r.range(-0.2, 0.2) * (width / nBody), baseY - ry * r.range(0.4, 0.75), ry]);
  }
  // a tower (a thundercloud): tiers of puffs climbing to the full height, each narrower, leaning a little
  if (kind === 'tower') {
    const tiers = 6;
    for (let t = 1; t <= tiers; t++) {
      const k = t / tiers;
      const tw = width * (0.62 - 0.42 * k) * r.range(0.85, 1.1);
      const tcx = cx + tower * width * 0.5 + lean2(k) * width * 0.12;
      const tyc = baseY - height * (0.18 + 0.72 * k);
      const n = Math.max(2, Math.round(tw / (height * 0.12)));
      for (let i = 0; i < n; i++) {
        const u = n === 1 ? 0.5 : i / (n - 1);
        const rr = height * r.range(0.08, 0.14) * (1.1 - 0.4 * k) * (0.75 + 0.25 * Math.sin(Math.PI * u));
        puffs.push([tcx - tw / 2 + u * tw + r.range(-0.3, 0.3) * rr, tyc + r.range(-0.4, 0.4) * rr, rr]);
      }
    }
  }
  // the top: smaller puffs on the upper edge, climbing toward the tower
  const nTop = kind === 'wisp' ? r.int(3, 5) : kind === 'bank' ? r.int(9, 14) : kind === 'tower' ? r.int(18, 26) : r.int(10, 16);
  for (let i = 0; i < nTop; i++) {
    const [bx, by, br] = r.pick(kind === 'tower' ? puffs : puffs.slice(0, nBody));
    const ang = r.range(-Math.PI * 0.95, -Math.PI * 0.05);
    const rr = br * r.range(0.3, kind === 'tower' ? 0.6 : 0.75);
    const lift = kind === 'cumulus' ? 1 + Math.max(0, 1 - Math.abs(bx - (cx + tower * width * 0.5)) / (width * 0.35)) * 0.9 : 1;
    puffs.push([bx + Math.cos(ang) * br * 0.75 * flat, by + Math.sin(ang) * br * 0.75 * lift, rr]);
  }
  const left = Math.min(...puffs.map(([x, , rr]) => x - rr * flat)) - 4;
  const right = Math.max(...puffs.map(([x, , rr]) => x + rr * flat)) + 4;
  const top = Math.min(...puffs.map(([, y, rr]) => y - rr)) - 4;
  // the base: a wavy line a little above the lowest puffs
  const baseN = noise1(seed + 77);
  const basePts = [];
  for (let x = left - 20; x <= right + 20; x += Math.max(12, (right - left) / 24)) basePts.push([x, baseY + baseN(x / 90) * height * 0.04]);
  const back = smooth(basePts.slice().reverse()).replace(/^M/, 'L');
  const baseClip = !base ? `M${f1(left - 400)} ${f1(top - 400)} H${f1(right + 400)} V${f1(baseY + 2000)} H${f1(left - 400)} Z` : `M${f1(left - 400)} ${f1(top - 400)} L${f1(right + 400)} ${f1(top - 400)} L${f1(right + 400)} ${f1(basePts[basePts.length - 1][1])} ${back} L${f1(left - 400)} ${f1(basePts[0][1])} Z`;
  // shading moves every puff by the same distance (a fraction of a typical puff), so a big puff does not get a
  // giant crescent
  const radii = puffs.map(([, , rr]) => rr).sort((p, q) => p - q);
  const unit = radii[Math.floor(radii.length / 2)];
  const shape = (dx, dy, k = 1) =>
    puffs.map(([x, y, rr]) => `<ellipse cx="${f1(x + dx * unit * flat)}" cy="${f1(y + dy * unit)}" rx="${f1((rr - unit * (1 - k)) * flat)}" ry="${f1(rr - unit * (1 - k))}"/>`).join('');
  // away from the light (unit vector from the light to the cloud)
  let ax = cx - light[0];
  let ay = (baseY + top) / 2 - light[1];
  const al = Math.hypot(ax, ay) || 1;
  ax /= al;
  ay /= al;
  const clipId = uid('cc');
  const shapeId = uid('cs');
  let s = `<defs><clipPath id="${clipId}"><path d="${baseClip}"/></clipPath></defs>`;
  s += glow((left + right) / 2, (top + baseY) / 2, (right - left) * 0.6, (baseY - top) * 0.8, lit, [[0, 0.14], [0.6, 0.06], [1, 0]]);
  // a wisp is thin: the sky shows through it
  s += `<g clip-path="url(#${clipId})"${kind === 'wisp' ? ' opacity="0.6"' : ''}><defs><clipPath id="${shapeId}">${shape(0, 0)}</clipPath></defs><g clip-path="url(#${shapeId})">`;
  s += `<rect x="${f1(left)}" y="${f1(top)}" width="${f1(right - left)}" height="${f1(baseY - top + 40)}" fill="${rim ?? lit}"/>`;
  s += `<g fill="${lit}">${shape(ax * 0.08, ay * 0.08)}</g>`;
  s += `<g fill="${body}">${shape(ax * 0.3, ay * 0.3)}</g>`;
  s += `<g fill="${shadow}" opacity="0.85">${shape(ax * 0.62, ay * 0.62, 0.9)}</g>`;
  // the base: darker, unless the light is below it (a sunset cloud's lit underside)
  const bid = uid('cb');
  const under = light[1] > baseY;
  s += `<defs><linearGradient id="${bid}" x1="0" y1="${f1(top)}" x2="0" y2="${f1(baseY)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${shadow}" stop-opacity="0"/><stop offset="0.7" stop-color="${shadow}" stop-opacity="0"/><stop offset="1" stop-color="${under ? lit : shadow}" stop-opacity="${under ? 0.5 : 0.6}"/></linearGradient></defs>`;
  s += `<rect x="${f1(left)}" y="${f1(top)}" width="${f1(right - left)}" height="${f1(baseY - top + 40)}" fill="url(#${bid})"/>`;
  s += `</g></g>`;
  return { svg: s, box: [left, top, right, baseY] };
}

/** Stars: small dots (most tiny, a few brighter with a soft glow), above `maxY`, thinning toward it. */
export function stars(w, maxY, n, { seed = 1, color = '#ffffff', opacity = 1, avoid } = {}) {
  const r = rng(seed);
  let s = '';
  for (let i = 0; i < n; i++) {
    const x = r() * w;
    const y = Math.pow(r(), 1.5) * maxY;
    const big = Math.pow(r(), 6);
    const tw = r();
    if (avoid && avoid(x, y)) continue;
    const rad = 0.8 + big * 2.6;
    const op = (0.3 + 0.7 * tw) * (1 - (y / maxY) * 0.75) * opacity;
    if (op < 0.02) continue;
    if (big > 0.35) s += glow(x, y, rad * 7, rad * 7, color, [[0, op * 0.5], [0.3, op * 0.15], [1, 0]]);
    s += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(rad)}" fill="${color}" opacity="${f1(op * 100) / 100}"/>`;
  }
  return s;
}

/**
 * Windows of a building — not a grid of identical lights: each building its own rhythm (flats: single or
 * paired windows, sometimes a balcony line under each floor; offices: long strips lit in pieces), some
 * floors dark, lit windows in runs (someone at home), mostly warm with a few cool ones, a curtain half across
 * some. Unlit windows barely show. `lit` 0..1 = how many are on (night 0.6, dusk 0.3, day 0.1). Shapes and
 * the random stream come from the seed only; `lit` only decides which glow.
 */
export function windows(x, top, bw, bottom, r, { warm, cool, dark, lit = 0.4, kind = 'flats', S = 1 } = {}) {
  let s = '';
  const office = kind === 'office';
  const floorH = (office ? r.range(26, 34) : r.range(42, 60)) * S;
  const cols = office ? 3 : Math.max(1, Math.floor(bw / (r.range(44, 72) * S)));
  const span = (bw - 20 * S) / cols;
  const ww = office ? span - 3 * S : r.range(12, 20) * S;
  const wh = office ? floorH * r.range(0.32, 0.45) : r.range(16, 26) * S;
  const pair = !office && r() < 0.5;
  const balcony = !office && r() < 0.45;
  const unlit = (xx, wdt, yy) => `<rect x="${f1(xx)}" y="${f1(yy)}" width="${f1(wdt)}" height="${f1(wh)}" fill="${dark}" opacity="0.26"/>`;
  const litRect = (xx, wdt, yy, tone, curtain) => {
    const c = tone < 0.8 ? warm : cool;
    let t = `<rect x="${f1(xx)}" y="${f1(yy)}" width="${f1(wdt)}" height="${f1(wh)}" fill="${c}" opacity="${f1(0.72 + tone * 0.28)}"/>`;
    if (curtain < 0.3) t += `<rect x="${f1(xx)}" y="${f1(yy)}" width="${f1(wdt * (0.3 + curtain))}" height="${f1(wh)}" fill="${mix(c, dark, 0.5)}"/>`;
    return t;
  };
  for (let fy = top + r.range(14, 30) * S; fy + wh < bottom; fy += floorH) {
    const floorOn = r();
    if (balcony) s += `<rect x="${f1(x + 6 * S)}" y="${f1(fy + wh + 4 * S)}" width="${f1(bw - 12 * S)}" height="${f1(2.2 * S)}" fill="${dark}" opacity="0.45"/>`;
    let run = 0;
    for (let i = 0; i < cols; i++) {
      const pick = r();
      const tone = r();
      const curtain = r();
      run = pick < 0.5 ? run + 1 : 0;
      const on = floorOn < Math.min(1, lit * 1.6) && (pick < lit || (run > 1 && pick < lit * 1.8));
      const wx = x + 10 * S + i * span + (span - ww) / 2;
      if (pair) {
        const cw = ww * 0.48;
        s += on ? litRect(wx, cw, fy, tone, curtain) + litRect(wx + cw + ww * 0.04, cw, fy, tone, 1) : unlit(wx, cw, fy) + unlit(wx + cw + ww * 0.04, cw, fy);
      } else s += on ? litRect(wx, ww, fy, tone, curtain) : unlit(wx, ww, fy);
    }
  }
  return s;
}

/** An SVG document of size w × h. */
export function svgDoc(w, h, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n${body}\n</svg>\n`;
}
