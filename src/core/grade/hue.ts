// The hue convention of the grading tools: the Rec.709 Y'CbCr chroma angle of the display picture —
// the angle on the vectorscope (0° = +Cb, counter-clockwise; red ≈ 103°, skin tones ≈ 123°).
// Qualifiers, hue curves, `ave scope` and `ave color sample` all use it, so a number read on the
// vectorscope can be written into the project as it is.

export const KR = 0.2126;
export const KB = 0.0722;
export const KG = 1 - KR - KB;

/** the skin tone line (the "I" line of the vectorscope) */
export const SKIN_LINE = 123;

export interface Chroma {
  /** luma Y' 0..1 */
  y: number;
  cb: number;
  cr: number;
  /** chroma angle in degrees 0..360 (vectorscope) */
  hue: number;
  /** chroma magnitude; 1 = the radius of a 100 % saturated primary on average (≈ 0.535) */
  sat: number;
}

/** Chroma of 100 % red/green/blue/cyan/magenta/yellow averages ~0.535 in Cb/Cr: the 100 % circle. */
export const CHROMA_100 = 0.535;

export function chroma(r: number, g: number, b: number): Chroma {
  const y = KR * r + KG * g + KB * b;
  const cb = (b - y) / (2 * (1 - KB));
  const cr = (r - y) / (2 * (1 - KR));
  let hue = (Math.atan2(cr, cb) * 180) / Math.PI;
  if (hue < 0) hue += 360;
  return { y, cb, cr, hue, sat: Math.hypot(cb, cr) / CHROMA_100 };
}

const SAMPLES: Array<[string, string]> = [
  ['red', '#ff0000'],
  ['orange', '#ff8000'],
  ['skin (typical)', '#e0ac90'],
  ['yellow', '#ffff00'],
  ['green', '#00ff00'],
  ['cyan', '#00ffff'],
  ['sky blue', '#5aa0e6'],
  ['blue', '#0000ff'],
  ['purple', '#8000ff'],
  ['magenta', '#ff00ff'],
];

/** Angles of common colors in this convention (for docs, `ave list grade` and the color page). */
export function hueTable(): Array<{ name: string; color: string; hue: number }> {
  return SAMPLES.map(([name, color]) => {
    const n = parseInt(color.slice(1), 16);
    const c = chroma(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
    return { name, color, hue: Math.round(c.hue) };
  }).sort((a, b) => a.hue - b.hue);
}
