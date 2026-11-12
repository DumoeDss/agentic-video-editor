// CSS color parsing / formatting / interpolation. Pure and isomorphic (no DOM).

export type RGBA = [number, number, number, number]; // r,g,b 0..255, a 0..1

const NAMED: Record<string, string> = {
  transparent: '00000000', black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', lime: '00ff00',
  blue: '0000ff', yellow: 'ffff00', cyan: '00ffff', aqua: '00ffff', magenta: 'ff00ff', fuchsia: 'ff00ff',
  gray: '808080', grey: '808080', silver: 'c0c0c0', maroon: '800000', olive: '808000', purple: '800080',
  teal: '008080', navy: '000080', orange: 'ffa500', pink: 'ffc0cb', gold: 'ffd700', brown: 'a52a2a',
  coral: 'ff7f50', crimson: 'dc143c', indigo: '4b0082', violet: 'ee82ee', orchid: 'da70d6', salmon: 'fa8072',
  tomato: 'ff6347', turquoise: '40e0d0', skyblue: '87ceeb', steelblue: '4682b4', royalblue: '4169e1',
  dodgerblue: '1e90ff', deepskyblue: '00bfff', midnightblue: '191970', slategray: '708090', slategrey: '708090',
  darkgray: 'a9a9a9', darkgrey: 'a9a9a9', lightgray: 'd3d3d3', lightgrey: 'd3d3d3', dimgray: '696969',
  dimgrey: '696969', whitesmoke: 'f5f5f5', gainsboro: 'dcdcdc', ivory: 'fffff0', beige: 'f5f5dc',
  khaki: 'f0e68c', lavender: 'e6e6fa', mintcream: 'f5fffa', honeydew: 'f0fff0', aliceblue: 'f0f8ff',
  chartreuse: '7fff00', limegreen: '32cd32', forestgreen: '228b22', seagreen: '2e8b57', darkgreen: '006400',
  springgreen: '00ff7f', darkred: '8b0000', firebrick: 'b22222', hotpink: 'ff69b4', deeppink: 'ff1493',
  darkorange: 'ff8c00', orangered: 'ff4500', goldenrod: 'daa520', chocolate: 'd2691e', sienna: 'a0522d',
  tan: 'd2b48c', wheat: 'f5deb3', plum: 'dda0dd', darkviolet: '9400d3', darkblue: '00008b', mediumblue: '0000cd',
  darkcyan: '008b8b', lightblue: 'add8e6', lightgreen: '90ee90', lightpink: 'ffb6c1', lightyellow: 'ffffe0',
  rebeccapurple: '663399', slateblue: '6a5acd', darkslategray: '2f4f4f', darkslategrey: '2f4f4f',
};

const cache = new Map<string, RGBA | null>();

function hex(h: string): RGBA | null {
  if (!/^[0-9a-fA-F]+$/.test(h)) return null;
  if (h.length === 3 || h.length === 4) {
    const r = parseInt(h[0] + h[0], 16);
    const g = parseInt(h[1] + h[1], 16);
    const b = parseInt(h[2] + h[2], 16);
    const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
    return [r, g, b, a];
  }
  if (h.length === 6 || h.length === 8) {
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return [r, g, b, a];
  }
  return null;
}

function num(s: string, scale255: boolean): number | null {
  s = s.trim();
  if (s.endsWith('%')) {
    const v = parseFloat(s.slice(0, -1));
    if (!Number.isFinite(v)) return null;
    return scale255 ? (v / 100) * 255 : v / 100;
  }
  const v = parseFloat(s);
  return Number.isFinite(v) && /^[-+]?\d*\.?\d+(e[-+]?\d+)?$/i.test(s) ? v : null;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = (((h % 360) + 360) % 360) / 360;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

function parseUncached(input: string): RGBA | null {
  const s = input.trim().toLowerCase();
  if (s.startsWith('#')) return hex(s.slice(1));
  if (NAMED[s] !== undefined) return hex(NAMED[s]);
  const m = /^(rgba?|hsla?)\((.*)\)$/.exec(s);
  if (!m) return null;
  const fn = m[1];
  // Accept both "r, g, b, a" and "r g b / a".
  let parts = m[2].includes(',') ? m[2].split(',') : m[2].replace('/', ' / ').split(/\s+/).filter(Boolean);
  let alpha = 1;
  const slash = parts.indexOf('/');
  if (slash >= 0) {
    const a = num(parts[slash + 1] ?? '', false);
    if (a === null) return null;
    alpha = a;
    parts = parts.slice(0, slash);
  } else if (parts.length === 4) {
    const a = num(parts[3], false);
    if (a === null) return null;
    alpha = a;
    parts = parts.slice(0, 3);
  }
  if (parts.length !== 3) return null;
  if (fn.startsWith('rgb')) {
    const r = num(parts[0], true);
    const g = num(parts[1], true);
    const b = num(parts[2], true);
    if (r === null || g === null || b === null) return null;
    return [clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255), clamp(alpha, 0, 1)];
  }
  const h = parseFloat(parts[0]);
  const sat = num(parts[1].endsWith('%') ? parts[1] : parts[1] + '%', false);
  const lig = num(parts[2].endsWith('%') ? parts[2] : parts[2] + '%', false);
  if (!Number.isFinite(h) || sat === null || lig === null) return null;
  const [r, g, b] = hslToRgb(h, clamp(sat, 0, 1), clamp(lig, 0, 1));
  return [r, g, b, clamp(alpha, 0, 1)];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function parseColor(input: string): RGBA | null {
  let v = cache.get(input);
  if (v === undefined) {
    v = parseUncached(input);
    if (cache.size > 5000) cache.clear();
    cache.set(input, v);
  }
  return v;
}

export function isColor(input: unknown): input is string {
  return typeof input === 'string' && parseColor(input) !== null;
}

export function formatColor(c: RGBA): string {
  const r = Math.round(c[0]);
  const g = Math.round(c[1]);
  const b = Math.round(c[2]);
  const a = Math.round(c[3] * 1000) / 1000;
  return `rgba(${r},${g},${b},${a})`;
}

/** Interpolate two CSS colors in (non-premultiplied) sRGB space. */
export function lerpColor(a: string, b: string, t: number): string {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return t < 0.5 ? a : b;
  return formatColor([
    ca[0] + (cb[0] - ca[0]) * t,
    ca[1] + (cb[1] - ca[1]) * t,
    ca[2] + (cb[2] - ca[2]) * t,
    clamp(ca[3] + (cb[3] - ca[3]) * t, 0, 1),
  ]);
}

export const COLOR_FORMATS_HINT =
  'CSS color: "#rgb", "#rrggbb", "#rrggbbaa", "rgb(255,0,0)", "rgba(255,0,0,0.5)", "hsl(200,80%,50%)" or a name like "white"';
