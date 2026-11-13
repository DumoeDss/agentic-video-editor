// The window of the source a video / image / comp clip shows ("crop"), written one of three ways:
//   fractions cut away    { "left": 0.1, "right": 0.1, "top": 0, "bottom": 0 }
//   a source rectangle    { "rect": [x, y, width, height] }                 source pixels
//   an aspect and center  { "aspect": "box" | "9:16" | 0.5625, "center": [cx, cy], "zoom": 1 }
//                         the largest window of that aspect inside the source ("box" = the clip box's, the
//                         default), at that center (fractions of the source, kept inside), zoom ≥ 1 smaller
// Every part is animatable (a pan: keyframe "center" or "rect"). Then "fit" places the window in the box.
// Pure: drawn by src/render/draw-utils.ts, checked by src/core/resolve.ts.
import { evalAnim } from './anim.ts';

/** Fractions of the source cut away on each side. */
export interface CropCut {
  l: number;
  t: number;
  r: number;
  b: number;
}

const NONE: CropCut = { l: 0, t: 0, r: 0, b: 0 };
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** "9:16" → 0.5625, 0.8 → 0.8, "box" / undefined → the box's aspect. */
export function cropAspect(a: unknown, boxW: number, boxH: number): number {
  if (typeof a === 'number' && a > 0) return a;
  if (typeof a === 'string' && a !== 'box') {
    const m = /^(\d*\.?\d+):(\d*\.?\d+)$/.exec(a.trim());
    if (m && +m[1] > 0 && +m[2] > 0) return +m[1] / +m[2];
  }
  return boxW / boxH;
}

/** Does this crop use the aspect + center form? */
export const isAspectCrop = (crop: any) => !!crop && (crop.aspect !== undefined || crop.center !== undefined || crop.zoom !== undefined);

/** The cut at clip time `local` of a source srcW × srcH shown in a box boxW × boxH. */
export function cropAt(crop: any, local: number, srcW: number, srcH: number, boxW: number, boxH: number): CropCut {
  if (!crop) return NONE;
  if (crop.rect !== undefined) {
    const [x, y, w, h] = evalAnim(crop.rect, local) as number[];
    return { l: clamp01(x / srcW), t: clamp01(y / srcH), r: clamp01(1 - (x + w) / srcW), b: clamp01(1 - (y + h) / srcH) };
  }
  if (isAspectCrop(crop)) {
    const A = cropAspect(crop.aspect, boxW, boxH);
    const S = srcW / srcH;
    const z = crop.zoom === undefined ? 1 : Math.max(1, evalAnim(crop.zoom, local) as number);
    const ww = (A < S ? A / S : 1) / z;
    const wh = (A < S ? 1 : S / A) / z;
    const [cx, cy] = (crop.center === undefined ? [0.5, 0.5] : evalAnim(crop.center, local)) as [number, number];
    const x0 = Math.min(1 - ww, Math.max(0, cx - ww / 2));
    const y0 = Math.min(1 - wh, Math.max(0, cy - wh / 2));
    return { l: x0, t: y0, r: Math.max(0, 1 - x0 - ww), b: Math.max(0, 1 - y0 - wh) };
  }
  const v = (x: unknown) => (x === undefined ? 0 : (evalAnim(x as any, local) as number));
  return { l: v(crop.left), t: v(crop.top), r: v(crop.right), b: v(crop.bottom) };
}

/** Does the window move or change size between two instants (a pan, a zoom)? Motion blur counts it as movement. */
export function cropMoves(crop: any, a: number, b: number, srcW: number, srcH: number, boxW: number, boxH: number): boolean {
  if (!crop) return false;
  const p = cropAt(crop, a, srcW, srcH, boxW, boxH);
  const q = cropAt(crop, b, srcW, srcH, boxW, boxH);
  return Math.abs(p.l - q.l) + Math.abs(p.t - q.t) + Math.abs(p.r - q.r) + Math.abs(p.b - q.b) > 1e-6;
}

/** Times worth checking: 0, every keyframe time of the crop, the end. */
function sampleTimes(crop: any, duration: number): number[] {
  const ts = new Set<number>([0, duration]);
  const walk = (v: any) => {
    if (v && typeof v === 'object' && Array.isArray(v.kf)) for (const k of v.kf) if (typeof k.t === 'number' && k.t >= 0 && k.t <= duration) ts.add(k.t);
  };
  for (const k of ['left', 'top', 'right', 'bottom', 'rect', 'center', 'zoom']) walk(crop[k]);
  return [...ts].sort((x, y) => x - y);
}

export interface CropIssue {
  severity: 'error' | 'warning';
  /** field under "crop" ('' = the crop object) */
  field: string;
  message: string;
}

const r0 = (v: number) => String(Math.round(v));
const ratio = (v: number) => `${v >= 10 ? v.toFixed(0) : v.toFixed(2)}:1`;

/**
 * Mistakes in a clip's crop: mixed forms, a rectangle past the source, nothing left, and a window whose
 * aspect differs from the box so that "fit" changes it again (cover cuts it a second time, fill stretches it).
 */
export function checkCrop(crop: any, duration: number, srcW: number, srcH: number, boxW: number, boxH: number, fit: string | undefined): CropIssue[] {
  if (!crop || !(srcW > 0 && srcH > 0 && boxW > 0 && boxH > 0)) return [];
  const out: CropIssue[] = [];
  const sides = ['left', 'top', 'right', 'bottom'].filter((k) => crop[k] !== undefined);
  if (crop.rect !== undefined && (sides.length || isAspectCrop(crop))) {
    out.push({ severity: 'error', field: 'rect', message: `"rect" is the whole window: leave out ${[...sides, ...['aspect', 'center', 'zoom'].filter((k) => crop[k] !== undefined)].map((k) => `"${k}"`).join(', ')} (use one way to crop)` });
    return out;
  }
  if (isAspectCrop(crop) && sides.length) {
    out.push({ severity: 'error', field: sides[0], message: `"aspect"/"center"/"zoom" place the window themselves: leave out ${sides.map((k) => `"${k}"`).join(', ')} (use one way to crop)` });
    return out;
  }
  const times = sampleTimes(crop, duration);
  if (crop.rect !== undefined) {
    for (const t of times) {
      const [x, y, w, h] = evalAnim(crop.rect, t) as number[];
      if (x < -0.5 || y < -0.5 || x + w > srcW + 0.5 || y + h > srcH + 0.5) {
        out.push({ severity: 'warning', field: 'rect', message: `[${[x, y, w, h].map(r0).join(', ')}] at ${+t.toFixed(3)}s runs past the source (${srcW}×${srcH}): the window is cut to the picture` });
        break;
      }
    }
  }
  let worst: { t: number; ww: number; wh: number; rel: number } | null = null;
  for (const t of times) {
    const c = cropAt(crop, t, srcW, srcH, boxW, boxH);
    const ww = srcW * (1 - c.l - c.r);
    const wh = srcH * (1 - c.t - c.b);
    if (ww <= 0.5 || wh <= 0.5) {
      out.push({ severity: 'warning', field: '', message: `at ${+t.toFixed(3)}s the crop leaves nothing of the source (window ${r0(Math.max(0, ww))}×${r0(Math.max(0, wh))} px): the clip is empty` });
      return out;
    }
    // nothing cut (e.g. "left": 0): the whole picture, placed by "fit" as without a crop
    if (c.l + c.t + c.r + c.b < 1e-6) continue;
    const rel = ww / wh / (boxW / boxH);
    if (!worst ||Math.abs(Math.log(rel)) > Math.abs(Math.log(worst.rel))) worst = { t, ww, wh, rel };
  }
  const mode = fit ?? 'cover';
  if (!worst || mode === 'none' || mode === 'contain') return out;
  const lost = 1 - Math.min(worst.rel, 1 / worst.rel);
  const what = `the crop window is ${r0(worst.ww)}×${r0(worst.wh)} source px (${ratio(worst.ww / worst.wh)})${times.length > 2 ? ` at ${+worst.t.toFixed(3)}s` : ''} but the box is ${r0(boxW)}×${r0(boxH)} (${ratio(boxW / boxH)})`;
  const fix = `give the window the box's aspect: "crop": { "aspect": "box", "center": [x, y] } (center = fractions of the source, keyframe it for a pan), or a "rect" of that aspect, or a "size" of the window's`;
  if (mode === 'cover' && lost > 0.1)
    out.push({ severity: 'warning', field: '', message: `${what}: "fit": "cover" crops it again and cuts ${Math.round(lost * 100)}% of its ${worst.rel > 1 ? 'width' : 'height'} — the picture is not the window you set; ${fix}` });
  if (mode === 'fill' && lost > 0.03) out.push({ severity: 'warning', field: '', message: `${what}: "fit": "fill" stretches it by ${Math.round((Math.max(worst.rel, 1 / worst.rel) - 1) * 100)}%; ${fix}` });
  return out;
}
