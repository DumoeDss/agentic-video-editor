// RGBA -> planar YUV 4:2:0 (I420), BT.709 limited range — what H.264 players expect for HD.
// Done in the page so each frame crosses the browser->server boundary as 1.5 bytes/pixel
// instead of 4 (the upload, not drawing, is the bottleneck of headless rendering).
// Pure function: unit-tested in test/yuv.test.ts.

// fixed-point (x 2^16) coefficients for 8-bit limited range BT.709
const S = 65536;
const KR = 0.2126;
const KB = 0.0722;
const KG = 1 - KR - KB;
const YR = Math.round(((219 / 255) * KR) * S);
const YG = Math.round(((219 / 255) * KG) * S);
const YB = Math.round(((219 / 255) * KB) * S);
// Cb = (B - Y) / (2 (1 - KB)),  Cr = (R - Y) / (2 (1 - KR)),  scaled to 224/255
const CB_R = Math.round(((224 / 255) * (-KR / (2 * (1 - KB)))) * S);
const CB_G = Math.round(((224 / 255) * (-KG / (2 * (1 - KB)))) * S);
const CB_B = Math.round(((224 / 255) * 0.5) * S);
const CR_R = Math.round(((224 / 255) * 0.5) * S);
const CR_G = Math.round(((224 / 255) * (-KG / (2 * (1 - KR)))) * S);
const CR_B = Math.round(((224 / 255) * (-KB / (2 * (1 - KR)))) * S);
const HALF = S / 2;

/** Convert opaque RGBA (width, height even) to I420. Alpha is ignored. */
export function rgbaToI420(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, out?: Uint8Array): Uint8Array {
  const ySize = width * height;
  const cw = width >> 1;
  const ch = height >> 1;
  const buf = out ?? new Uint8Array(ySize + 2 * cw * ch);
  const uOff = ySize;
  const vOff = ySize + cw * ch;
  for (let y = 0; y < height; y++) {
    let i = y * width * 4;
    let o = y * width;
    for (let x = 0; x < width; x++, i += 4, o++) {
      buf[o] = ((YR * rgba[i] + YG * rgba[i + 1] + YB * rgba[i + 2] + HALF) >> 16) + 16;
    }
  }
  for (let cy = 0; cy < ch; cy++) {
    const r0 = cy * 2 * width * 4;
    const r1 = r0 + width * 4;
    let o = cy * cw;
    for (let cx = 0; cx < cw; cx++, o++) {
      const a = r0 + cx * 8;
      const b = r1 + cx * 8;
      const R = rgba[a] + rgba[a + 4] + rgba[b] + rgba[b + 4];
      const G = rgba[a + 1] + rgba[a + 5] + rgba[b + 1] + rgba[b + 5];
      const B = rgba[a + 2] + rgba[a + 6] + rgba[b + 2] + rgba[b + 6];
      // sums are 4x the average: shift by 18 instead of 16
      buf[uOff + o] = ((CB_R * R + CB_G * G + CB_B * B + 2 * S) >> 18) + 128;
      buf[vOff + o] = ((CR_R * R + CR_G * G + CR_B * B + 2 * S) >> 18) + 128;
    }
  }
  return buf;
}
