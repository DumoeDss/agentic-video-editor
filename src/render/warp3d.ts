// 3D tilt of a layer (rotateX / rotateY with perspective) on the CPU. A flat layer turned in 3D and
// seen through a pinhole camera is a projective map of the plane (a homography), so each output pixel
// is mapped back to the layer and sampled bilinearly in premultiplied space, with 2×2 supersampling
// near the layer's edges. Pure JavaScript, so the preview and the export produce the same pixels.
// Cost grows with the tilted area: ~10–60 ms per frame for a layer the size of a 1080p frame.

export interface Tilt {
  /** degrees; > 0 tips the top edge away */
  rx: number;
  /** degrees; > 0 turns the right edge away */
  ry: number;
  /** camera distance in device pixels */
  d: number;
  /** pivot in device pixels */
  cx: number;
  cy: number;
}

type V2 = [number, number];
type Rect = { x: number; y: number; w: number; h: number };

/** Project a point of the flat layer (device pixels): screen position and depth factor (> 0 = in front of the camera). */
function project(t: Tilt, x: number, y: number): { p: V2; w: number } {
  const ax = (t.rx * Math.PI) / 180;
  const ay = (t.ry * Math.PI) / 180;
  const px = x - t.cx;
  const py = y - t.cy;
  // rotate about X (the top goes back for rx > 0), then about Y (the right goes back for ry > 0)
  const y1 = py * Math.cos(ax);
  const z1 = -py * Math.sin(ax);
  const x2 = px * Math.cos(ay) - z1 * Math.sin(ay);
  const z2 = px * Math.sin(ay) + z1 * Math.cos(ay);
  const w = (t.d + z2) / t.d;
  return { p: [t.cx + x2 / w, t.cy + y1 / w], w };
}

/** Homography (3×3 row-major, h33 = 1) mapping the 4 points `src` onto `dst`. */
function homography(src: V2[], dst: V2[]): number[] {
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let piv = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    [A[c], A[piv]] = [A[piv], A[c]];
    [b[c], b[piv]] = [b[piv], b[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const k = A[r][c] / A[c][c];
      for (let j = c; j < 8; j++) A[r][j] -= k * A[c][j];
      b[r] -= k * b[c];
    }
  }
  const h = b.map((v, i) => v / A[i][i]);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

/**
 * Tilt the pixels of `ctx` inside `rect` (device pixels) in place and return the region that now
 * holds the result (the near side of a tilted layer grows, so it can reach outside `rect`).
 */
export function tiltLayer(ctx: CanvasRenderingContext2D, rect: Rect, t: Tilt): Rect {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  if (Math.abs(Math.cos((t.rx * Math.PI) / 180) * Math.cos((t.ry * Math.PI) / 180)) < 1e-3) {
    // edge-on: nothing to see
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
    ctx.restore();
    return rect;
  }
  // the map is fixed by any 4 points of the plane; a small square around the pivot is always in front
  // Coordinates relative to the pivot: the pivot is in front of the camera, so the denominator is
  // positive there (h33 = 1) and its sign tells "in front" from "behind the horizon" everywhere.
  const q = t.d / 4;
  const sq: V2[] = [
    [-q, -q],
    [q, -q],
    [q, q],
    [-q, q],
  ];
  const Hr = homography(
    sq.map(([x, y]) => {
      const p = project(t, t.cx + x, t.cy + y).p;
      return [p[0] - t.cx, p[1] - t.cy] as V2;
    }),
    sq,
  ); // screen -> layer, both relative to the pivot
  // the same map in absolute coordinates: H = T(c) · Hr · T(-c), scaled so that the denominator stays positive in front
  const { cx, cy } = t;
  const g = Hr[8] - Hr[6] * cx - Hr[7] * cy;
  const Hm = [
    Hr[0] + cx * Hr[6],
    Hr[1] + cx * Hr[7],
    Hr[2] - cx * Hr[0] - cy * Hr[1] + cx * g,
    Hr[3] + cy * Hr[6],
    Hr[4] + cy * Hr[7],
    Hr[5] - cx * Hr[3] - cy * Hr[4] + cy * g,
    Hr[6],
    Hr[7],
    g,
  ];
  const corners = [
    project(t, rect.x, rect.y),
    project(t, rect.x + rect.w, rect.y),
    project(t, rect.x + rect.w, rect.y + rect.h),
    project(t, rect.x, rect.y + rect.h),
  ];
  let bx0 = 0;
  let by0 = 0;
  let bx1 = W;
  let by1 = H;
  if (corners.every((c) => c.w > 0.02)) {
    bx0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.p[0]))) - 1);
    by0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c.p[1]))) - 1);
    bx1 = Math.min(W, Math.ceil(Math.max(...corners.map((c) => c.p[0]))) + 1);
    by1 = Math.min(H, Math.ceil(Math.max(...corners.map((c) => c.p[1]))) + 1);
  }
  const sx0 = Math.max(0, rect.x);
  const sy0 = Math.max(0, rect.y);
  const sw = Math.min(W, rect.x + rect.w) - sx0;
  const sh = Math.min(H, rect.y + rect.h) - sy0;
  if (sw <= 0 || sh <= 0) return rect;
  const s = ctx.getImageData(sx0, sy0, sw, sh).data;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(sx0, sy0, sw, sh);
  ctx.restore();
  if (bx1 <= bx0 || by1 <= by0) return rect;
  // premultiplied copy for clean bilinear sampling across transparent edges
  const pm = new Float32Array(sw * sh * 4);
  for (let i = 0; i < sw * sh; i++) {
    const a = s[i * 4 + 3] / 255;
    pm[i * 4] = s[i * 4] * a;
    pm[i * 4 + 1] = s[i * 4 + 1] * a;
    pm[i * 4 + 2] = s[i * 4 + 2] * a;
    pm[i * 4 + 3] = s[i * 4 + 3];
  }
  const dw = bx1 - bx0;
  const dh = by1 - by0;
  const out = ctx.createImageData(dw, dh);
  const o = out.data;
  let r0 = 0;
  let g0 = 0;
  let b0 = 0;
  let a0 = 0;
  const sample = (X: number, Y: number) => {
    const den = Hm[6] * X + Hm[7] * Y + Hm[8];
    if (den <= 0) return; // behind the camera
    const u = (Hm[0] * X + Hm[1] * Y + Hm[2]) / den - sx0 - 0.5;
    const v = (Hm[3] * X + Hm[4] * Y + Hm[5]) / den - sy0 - 0.5;
    const x0 = Math.floor(u);
    const y0 = Math.floor(v);
    if (x0 < -1 || y0 < -1 || x0 >= sw || y0 >= sh) return;
    const fx = u - x0;
    const fy = v - y0;
    for (let k = 0; k < 4; k++) {
      const xx = x0 + (k & 1);
      const yy = y0 + (k >> 1);
      if (xx < 0 || yy < 0 || xx >= sw || yy >= sh) continue;
      const wgt = (k & 1 ? fx : 1 - fx) * (k >> 1 ? fy : 1 - fy);
      const i = (yy * sw + xx) * 4;
      r0 += pm[i] * wgt;
      g0 += pm[i + 1] * wgt;
      b0 += pm[i + 2] * wgt;
      a0 += pm[i + 3] * wgt;
    }
  };
  for (let y = 0; y < dh; y++) {
    const Y = by0 + y + 0.5;
    for (let x = 0; x < dw; x++) {
      const X = bx0 + x + 0.5;
      const den = Hm[6] * X + Hm[7] * Y + Hm[8];
      if (den <= 0) continue;
      const u = (Hm[0] * X + Hm[1] * Y + Hm[2]) / den - sx0;
      const v = (Hm[3] * X + Hm[4] * Y + Hm[5]) / den - sy0;
      if (u < -2 || v < -2 || u > sw + 2 || v > sh + 2) continue;
      r0 = g0 = b0 = a0 = 0;
      let n = 1;
      if (u < 2 || v < 2 || u > sw - 2 || v > sh - 2) {
        // near the layer's edge: 2×2 supersampling smooths the tilted outline
        n = 4;
        sample(X - 0.25, Y - 0.25);
        sample(X + 0.25, Y - 0.25);
        sample(X - 0.25, Y + 0.25);
        sample(X + 0.25, Y + 0.25);
      } else sample(X, Y);
      const a = a0 / n;
      if (a < 0.5) continue;
      const i = (y * dw + x) * 4;
      const k = 255 / (a * n);
      o[i] = Math.round(r0 * k);
      o[i + 1] = Math.round(g0 * k);
      o[i + 2] = Math.round(b0 * k);
      o[i + 3] = Math.round(a);
    }
  }
  // putImageData replaces pixels (no blending): the cleared source area outside the result stays clear
  ctx.putImageData(out, bx0, by0);
  const x0 = Math.min(sx0, bx0);
  const y0 = Math.min(sy0, by0);
  return { x: x0, y: y0, w: Math.max(sx0 + sw, bx1) - x0, h: Math.max(sy0 + sh, by1) - y0 };
}
