// 3×3 matrices for color space conversions (row-major, applied to column vectors). Pure, isomorphic.

export type M3 = [number, number, number, number, number, number, number, number, number];
export type V3 = [number, number, number];

export const I3: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function mul(a: M3, b: M3): M3 {
  const o = new Array(9).fill(0) as M3;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}

export function apply(m: M3, v: readonly number[]): V3 {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}

export function inv(m: M3): M3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-300) throw new Error('singular matrix');
  const k = 1 / det;
  return [A * k, -(b * i - c * h) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, -(a * f - c * d) * k, C * k, -(a * h - b * g) * k, (a * e - b * d) * k];
}

export function diag(v: readonly number[]): M3 {
  return [v[0], 0, 0, 0, v[1], 0, 0, 0, v[2]];
}

/** XYZ (Y = 1) of a chromaticity. */
export function xyToXYZ(xy: readonly [number, number]): V3 {
  return [xy[0] / xy[1], 1, (1 - xy[0] - xy[1]) / xy[1]];
}

/** RGB → XYZ matrix of a set of primaries and a white point (white maps to Y = 1). */
export function rgbToXyz(r: readonly [number, number], g: readonly [number, number], b: readonly [number, number], w: readonly [number, number]): M3 {
  const P: M3 = [r[0] / r[1], g[0] / g[1], b[0] / b[1], 1, 1, 1, (1 - r[0] - r[1]) / r[1], (1 - g[0] - g[1]) / g[1], (1 - b[0] - b[1]) / b[1]];
  const S = apply(inv(P), xyToXYZ(w));
  return mul(P, diag(S));
}

/** Bradford chromatic adaptation (XYZ → XYZ) from one white to another. */
const BRADFORD: M3 = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
export function bradford(from: readonly [number, number], to: readonly [number, number]): M3 {
  const s = apply(BRADFORD, xyToXYZ(from));
  const d = apply(BRADFORD, xyToXYZ(to));
  return mul(inv(BRADFORD), mul(diag([d[0] / s[0], d[1] / s[1], d[2] / s[2]]), BRADFORD));
}

/** GLSL mat3 literal (GLSL is column-major). */
export function glslMat3(m: M3): string {
  const f = (x: number) => {
    const s = x.toPrecision(10);
    return s.includes('.') || s.includes('e') ? s : `${s}.0`;
  };
  return `mat3(${f(m[0])}, ${f(m[3])}, ${f(m[6])}, ${f(m[1])}, ${f(m[4])}, ${f(m[7])}, ${f(m[2])}, ${f(m[5])}, ${f(m[8])})`;
}

/** A GLSL float literal. */
export function glslFloat(x: number): string {
  const s = x.toPrecision(12);
  return s.includes('.') || s.includes('e') ? s : `${s}.0`;
}
