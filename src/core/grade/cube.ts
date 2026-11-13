// .cube LUT files (the Adobe / Resolve text format): read with line numbers in the errors, write, and
// evaluate on the CPU exactly like the GPU does (docs/color.md, "LUT").
//
//   TITLE "name"                 optional
//   LUT_1D_SIZE n / LUT_3D_SIZE n   a 1D LUT, a 3D LUT, or both (a 1D shaper, then the 3D LUT)
//   DOMAIN_MIN r g b / DOMAIN_MAX r g b   input range (default 0 0 0 / 1 1 1)
//   LUT_1D_INPUT_RANGE lo hi / LUT_3D_INPUT_RANGE lo hi   (Resolve) the same for one part
//   then the data lines "r g b": 1D first, then 3D with red changing fastest, then green, then blue.
import type { V3 } from './matrix.ts';

export const MAX_3D = 128;
export const MAX_1D = 65536;

export interface CubeLut {
  title?: string;
  /** 1D part (or shaper): size and data (size × RGB) */
  size1?: number;
  data1?: Float32Array;
  min1: V3;
  max1: V3;
  /** 3D part: size and data (size³ × RGB, red fastest) */
  size3?: number;
  data3?: Float32Array;
  min3: V3;
  max3: V3;
}

export class CubeError extends Error {
  line: number;
  constructor(message: string, line: number) {
    super(`line ${line}: ${message}`);
    this.line = line;
  }
}

const num = (s: string, line: number): number => {
  const v = Number(s);
  if (!Number.isFinite(v)) throw new CubeError(`"${s}" is not a number`, line);
  return v;
};

/** Parse the text of a .cube file. Throws CubeError (with the line number) on anything it cannot read. */
export function parseCube(text: string): CubeLut {
  const lut: CubeLut = { min1: [0, 0, 0], max1: [1, 1, 1], min3: [0, 0, 0], max3: [1, 1, 1] };
  let domMin: V3 | null = null;
  let domMax: V3 | null = null;
  const rows: Array<{ v: V3; line: number }> = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const ln = i + 1;
    const raw = lines[i].replace(/#.*$/, '').trim();
    if (!raw) continue;
    const parts = raw.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (/^[A-Z]/.test(key)) {
      if (rows.length) throw new CubeError(`"${parts[0]}" after the data lines (keywords come first)`, ln);
      const nums = (k: number) => {
        if (parts.length !== k + 1) throw new CubeError(`${parts[0]} needs ${k} number(s), got ${parts.length - 1}`, ln);
        return parts.slice(1).map((p) => num(p, ln));
      };
      if (key === 'TITLE') lut.title = raw.slice(5).trim().replace(/^"(.*)"$/, '$1');
      else if (key === 'LUT_1D_SIZE') {
        const n = nums(1)[0];
        if (!Number.isInteger(n) || n < 2 || n > MAX_1D) throw new CubeError(`LUT_1D_SIZE must be a whole number 2..${MAX_1D}, got ${parts[1]}`, ln);
        lut.size1 = n;
      } else if (key === 'LUT_3D_SIZE') {
        const n = nums(1)[0];
        if (!Number.isInteger(n) || n < 2 || n > MAX_3D) throw new CubeError(`LUT_3D_SIZE must be a whole number 2..${MAX_3D}, got ${parts[1]}`, ln);
        lut.size3 = n;
      } else if (key === 'DOMAIN_MIN') domMin = nums(3) as V3;
      else if (key === 'DOMAIN_MAX') domMax = nums(3) as V3;
      else if (key === 'LUT_1D_INPUT_RANGE') {
        const [a, b] = nums(2);
        lut.min1 = [a, a, a];
        lut.max1 = [b, b, b];
      } else if (key === 'LUT_3D_INPUT_RANGE') {
        const [a, b] = nums(2);
        lut.min3 = [a, a, a];
        lut.max3 = [b, b, b];
      } else throw new CubeError(`unknown keyword "${parts[0]}" (TITLE, LUT_1D_SIZE, LUT_3D_SIZE, DOMAIN_MIN, DOMAIN_MAX, LUT_1D_INPUT_RANGE, LUT_3D_INPUT_RANGE)`, ln);
      continue;
    }
    if (parts.length !== 3) throw new CubeError(`a data line has three numbers (r g b), got ${parts.length}: "${raw.slice(0, 40)}"`, ln);
    rows.push({ v: [num(parts[0], ln), num(parts[1], ln), num(parts[2], ln)], line: ln });
  }
  if (!lut.size1 && !lut.size3) throw new CubeError('no LUT_1D_SIZE or LUT_3D_SIZE line', Math.max(1, lines.length));
  if (domMin) {
    if (lut.size3 && !lut.size1) lut.min3 = domMin;
    else lut.min1 = domMin;
  }
  if (domMax) {
    if (lut.size3 && !lut.size1) lut.max3 = domMax;
    else lut.max1 = domMax;
  }
  for (const [lo, hi, what] of [
    [lut.min1, lut.max1, '1D'],
    [lut.min3, lut.max3, '3D'],
  ] as const)
    for (let c = 0; c < 3; c++) if (!(hi[c] > lo[c])) throw new CubeError(`the ${what} input range is empty (min ${lo[c]}, max ${hi[c]})`, 1);
  const n1 = lut.size1 ?? 0;
  const n3 = lut.size3 ? lut.size3 ** 3 : 0;
  if (rows.length !== n1 + n3) {
    const at = rows[Math.min(rows.length, n1 + n3) - 1]?.line ?? lines.length;
    throw new CubeError(`expected ${n1 + n3} data lines (${[n1 && `${n1} for LUT_1D_SIZE ${lut.size1}`, n3 && `${n3} for LUT_3D_SIZE ${lut.size3}`].filter(Boolean).join(' + ')}), found ${rows.length}`, at);
  }
  if (n1) {
    lut.data1 = new Float32Array(n1 * 3);
    for (let i = 0; i < n1; i++) lut.data1.set(rows[i].v, i * 3);
  }
  if (n3) {
    lut.data3 = new Float32Array(n3 * 3);
    for (let i = 0; i < n3; i++) lut.data3.set(rows[n1 + i].v, i * 3);
  }
  return lut;
}

/** Write a 3D LUT (and an optional 1D shaper) as .cube text. Six decimals (well below 1/65535). */
export function writeCube(lut: CubeLut, comments: string[] = []): string {
  const out: string[] = [];
  for (const c of comments) out.push(`# ${c}`);
  if (lut.title) out.push(`TITLE "${lut.title.replace(/"/g, "'")}"`);
  const f = (x: number) => (Math.abs(x) < 5e-7 ? '0.000000' : x.toFixed(6));
  const range = (lo: V3, hi: V3) => lo.some((v) => v !== 0) || hi.some((v) => v !== 1);
  if (lut.size1) {
    out.push(`LUT_1D_SIZE ${lut.size1}`);
    if (range(lut.min1, lut.max1)) out.push(`LUT_1D_INPUT_RANGE ${f(lut.min1[0])} ${f(lut.max1[0])}`);
  }
  if (lut.size3) {
    out.push(`LUT_3D_SIZE ${lut.size3}`);
    if (range(lut.min3, lut.max3)) {
      if (lut.size1) out.push(`LUT_3D_INPUT_RANGE ${f(lut.min3[0])} ${f(lut.max3[0])}`);
      else out.push(`DOMAIN_MIN ${lut.min3.map(f).join(' ')}`, `DOMAIN_MAX ${lut.max3.map(f).join(' ')}`);
    }
  }
  const put = (d: Float32Array) => {
    for (let i = 0; i < d.length; i += 3) out.push(`${f(d[i])} ${f(d[i + 1])} ${f(d[i + 2])}`);
  };
  if (lut.data1) put(lut.data1);
  if (lut.data3) put(lut.data3);
  return out.join('\n') + '\n';
}

/** The identity 3D LUT of a size (for tests and as a starting point). */
export function identity3d(size: number): CubeLut {
  const data3 = new Float32Array(size ** 3 * 3);
  let k = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) data3.set([r / (size - 1), g / (size - 1), b / (size - 1)], 3 * k++);
  return { size3: size, data3, min1: [0, 0, 0], max1: [1, 1, 1], min3: [0, 0, 0], max3: [1, 1, 1] };
}

export type LutInterp = 'tetrahedral' | 'trilinear';

/** Evaluate a LUT on one color (float64; the same formulas as the shader). */
export function evalCube(lut: CubeLut, v: V3, interp: LutInterp = 'tetrahedral'): V3 {
  let x: V3 = [v[0], v[1], v[2]];
  if (lut.data1 && lut.size1) {
    const n = lut.size1;
    x = [0, 1, 2].map((c) => {
      const t = Math.min(1, Math.max(0, (x[c] - lut.min1[c]) / (lut.max1[c] - lut.min1[c]))) * (n - 1);
      const i = Math.min(n - 2, Math.floor(t));
      const f = t - i;
      return lut.data1![i * 3 + c] * (1 - f) + lut.data1![(i + 1) * 3 + c] * f;
    }) as V3;
  }
  if (!lut.data3 || !lut.size3) return x;
  const n = lut.size3;
  const d = lut.data3;
  const p = [0, 1, 2].map((c) => Math.min(1, Math.max(0, (x[c] - lut.min3[c]) / (lut.max3[c] - lut.min3[c]))) * (n - 1));
  const i = p.map((q) => Math.min(n - 2, Math.floor(q)));
  const f = p.map((q, c) => q - i[c]);
  const at = (dr: number, dg: number, db: number): V3 => {
    const k = 3 * (i[0] + dr + n * (i[1] + dg + n * (i[2] + db)));
    return [d[k], d[k + 1], d[k + 2]];
  };
  const c000 = at(0, 0, 0);
  const c111 = at(1, 1, 1);
  const out: V3 = [0, 0, 0];
  if (interp === 'trilinear') {
    const c100 = at(1, 0, 0), c010 = at(0, 1, 0), c001 = at(0, 0, 1), c110 = at(1, 1, 0), c101 = at(1, 0, 1), c011 = at(0, 1, 1);
    for (let c = 0; c < 3; c++) {
      const x00 = c000[c] + (c100[c] - c000[c]) * f[0];
      const x10 = c010[c] + (c110[c] - c010[c]) * f[0];
      const x01 = c001[c] + (c101[c] - c001[c]) * f[0];
      const x11 = c011[c] + (c111[c] - c011[c]) * f[0];
      const y0 = x00 + (x10 - x00) * f[1];
      const y1 = x01 + (x11 - x01) * f[1];
      out[c] = y0 + (y1 - y0) * f[2];
    }
    return out;
  }
  // tetrahedral: the tetrahedron of the cell that contains the point (6 cases by the order of f)
  const [fr, fg, fb] = f;
  let a: V3, b: V3, wa: number, wb: number, wc: number, w0: number;
  if (fr >= fg) {
    if (fg >= fb) [a, b, w0, wa, wb, wc] = [at(1, 0, 0), at(1, 1, 0), 1 - fr, fr - fg, fg - fb, fb];
    else if (fr >= fb) [a, b, w0, wa, wb, wc] = [at(1, 0, 0), at(1, 0, 1), 1 - fr, fr - fb, fb - fg, fg];
    else [a, b, w0, wa, wb, wc] = [at(0, 0, 1), at(1, 0, 1), 1 - fb, fb - fr, fr - fg, fg];
  } else {
    if (fb >= fg) [a, b, w0, wa, wb, wc] = [at(0, 0, 1), at(0, 1, 1), 1 - fb, fb - fg, fg - fr, fr];
    else if (fb >= fr) [a, b, w0, wa, wb, wc] = [at(0, 1, 0), at(0, 1, 1), 1 - fg, fg - fb, fb - fr, fr];
    else [a, b, w0, wa, wb, wc] = [at(0, 1, 0), at(1, 1, 0), 1 - fg, fg - fr, fr - fb, fb];
  }
  for (let c = 0; c < 3; c++) out[c] = w0 * c000[c] + wa * a[c] + wb * b[c] + wc * c111[c];
  return out;
}

/** A one-line description (ave lut info, the color page). */
export function describeCube(l: CubeLut): string {
  const parts: string[] = [];
  if (l.size1) parts.push(`1D ${l.size1}${l.size3 ? ' (shaper)' : ''}`);
  if (l.size3) parts.push(`3D ${l.size3}³`);
  return `${parts.join(' + ')}${l.title ? ` "${l.title}"` : ''}`;
}

/** A fixed sequence of `n` random colors in 0..1, the same on every run (LUT accuracy checks). */
export function sampleColors(n: number): V3[] {
  let s = 0x9e3779b9;
  const rnd = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: n }, () => [rnd(), rnd(), rnd()] as V3);
}

export interface LutError {
  colors: number;
  interpolation: LutInterp;
  /** codes of 255: how far each color is off (its worst channel), over all colors */
  mean: number;
  p99: number;
  max: number;
  /** share of the colors more than one code off */
  over1: number;
}

/** How far a LUT is from the wanted outputs (0..1) at the given inputs, in codes of 255 (per color: its worst channel). */
export function lutError(lut: CubeLut, inputs: readonly V3[], want: readonly V3[], interp: LutInterp = 'tetrahedral'): LutError {
  const e = new Float64Array(inputs.length);
  inputs.forEach((v, i) => {
    const got = evalCube(lut, v, interp);
    e[i] = Math.max(Math.abs(got[0] - want[i][0]), Math.abs(got[1] - want[i][1]), Math.abs(got[2] - want[i][2])) * 255;
  });
  e.sort();
  let sum = 0;
  let over = 0;
  for (const x of e) {
    sum += x;
    if (x > 1) over++;
  }
  return { colors: inputs.length, interpolation: interp, mean: sum / e.length, p99: e[Math.min(e.length - 1, Math.floor(e.length * 0.99))], max: e[e.length - 1], over1: over / e.length };
}
