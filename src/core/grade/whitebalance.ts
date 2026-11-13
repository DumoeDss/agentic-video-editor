// White balance (temperature / tint) as a chromatic adaptation in linear AP1.
//
// temperature: shift in mired (+ = warmer picture). The picture is treated as lit by a daylight
// white `temperature` mired bluer than D65 and adapted (Bradford) back to D65, so neutrals warm up.
// tint: + = magenta, − = green; 1 unit = 0.0005 Δv in the CIE 1960 uv plane (20 ≈ a typical
// fluorescent correction). Both ends of the adaptation come from the same daylight formula, so
// temperature 0 / tint 0 is exactly the identity.
import { apply, bradford, mul, type M3 } from './matrix.ts';
import { AP1_TO_XYZ, XYZ_TO_AP1 } from './spaces.ts';

const T_D65 = 6504;

/** CIE daylight locus chromaticity at a correlated color temperature (4000–25000 K). */
export function daylightXY(T: number): [number, number] {
  const t = Math.max(4000, Math.min(25000, T));
  const x =
    t <= 7000
      ? -4.607e9 / t ** 3 + 2.9678e6 / t ** 2 + 0.09911e3 / t + 0.244063
      : -2.0064e9 / t ** 3 + 1.9018e6 / t ** 2 + 0.24748e3 / t + 0.23704;
  return [x, -3 * x * x + 2.87 * x - 0.275];
}

function xyToUv([x, y]: [number, number]): [number, number] {
  const d = -2 * x + 12 * y + 3;
  return [(4 * x) / d, (6 * y) / d];
}
function uvToXy([u, v]: [number, number]): [number, number] {
  const d = 2 * u - 8 * v + 4;
  return [(3 * u) / d, (2 * v) / d];
}

/** Linear AP1 → linear AP1 matrix of a white-balance correction. */
export function whiteBalanceMatrix(temperature: number, tint: number): M3 {
  const mired0 = 1e6 / T_D65;
  const src = xyToUv(daylightXY(1e6 / Math.max(1, mired0 - temperature)));
  src[1] += tint * 0.0005;
  const dst = daylightXY(T_D65);
  return mul(XYZ_TO_AP1, mul(bradford(uvToXy(src), dst), AP1_TO_XYZ));
}

export { apply };
