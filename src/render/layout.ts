// Layout inspection: the transformed box of every visible clip at a frame (text measured with the
// real fonts), for `ave layout` and the `frame --boxes` debug overlay. Runs in the render page.
import { reg } from '../core/hub.ts';
import { IDENTITY, apply, type Mat } from '../core/affine.ts';
import { groupContentFrame, itemsAt, type DrawItem } from '../core/timeline.ts';
import type { DrawEnv } from '../core/plugin-types.ts';
import type { RClip } from '../core/types.ts';
import { clipGeometry, ctx2d, newCanvas, type FrameRenderer } from './renderer.ts';
import { textAnimState } from '../plugins/clip-types/text.ts';
import type { LayoutItem, Rect } from '../core/layout-check.ts';

function bounds(pts: Array<[number, number]>): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const corners = (m: Mat, x: number, y: number, w: number, h: number): Array<[number, number]> => [
  apply(m, x, y),
  apply(m, x + w, y),
  apply(m, x + w, y + h),
  apply(m, x, y + h),
];

const r2 = (v: number) => Math.round(v * 100) / 100;
const rr = (r: Rect): Rect => ({ x: r2(r.x), y: r2(r.y), w: r2(r.w), h: r2(r.h) });

/**
 * Every visible clip at `frame`, in draw order, with geometry in canvas (project) pixels. `onClip`: each
 * visible clip with its exact clip-local time (the item's `local` is rounded).
 */
export function collectLayout(r: FrameRenderer, frame: number, onClip?: (clip: RClip, local: number, item: LayoutItem) => void): LayoutItem[] {
  const p = r.project;
  const out: LayoutItem[] = [];
  const env: DrawEnv = { project: p, scale: 1, frame, time: frame / p.fps, media: r.media, measure: r.measure };

  // what a group passes to its children: decorative, the transition it takes part in, a fade
  type Inherit = { deco: boolean; transition?: LayoutItem['transition']; fading: boolean };
  const none: Inherit = { deco: false, fading: false };
  const visitItems = (items: DrawItem[], env: DrawEnv, parent: Mat, groups: string[], op: number, trackId: string, trackIndex: number, inh: Inherit = none) => {
    for (const it of items) {
      if (it.kind === 'clip') visitClip(it.clip, it.local, env, parent, groups, op, trackId, trackIndex, inh.transition, inh);
      else {
        const t = { type: it.transition.type, progress: r2(it.progress) };
        visitClip(it.a, it.localA, env, parent, groups, op, trackId, trackIndex, { ...t, role: 'from' }, inh);
        visitClip(it.b, it.localB, env, parent, groups, op, trackId, trackIndex, { ...t, role: 'to' }, inh);
      }
    }
  };

  const visitClip = (
    clip: RClip,
    local: number,
    env: DrawEnv,
    parent: Mat,
    groups: string[],
    op: number,
    trackId: string,
    trackIndex: number,
    transition?: LayoutItem['transition'],
    inh: Inherit = none,
  ) => {
    const def = reg().clipTypes.get(clip.type);
    if (!def || def.track !== 'visual' || clip.type === 'adjustment') return; // adjustment layers have no picture of their own
    const g = clipGeometry(r, clip, local, env, parent);
    if (!g) return;
    const opacity = op * g.opacity;
    if (opacity <= 0) return;
    const c = corners(g.matrix, 0, 0, g.box.w, g.box.h);
    const item: LayoutItem = {
      id: clip.id,
      type: clip.type,
      track: trackId,
      trackIndex,
      groups,
      path: clip.path,
      local: r2(local),
      opacity: r2(opacity),
      size: { w: r2(g.box.w), h: r2(g.box.h) },
      corners: c.map(([x, y]) => [r2(x), r2(y)] as [number, number]),
      bounds: rr(bounds(c)),
    };
    if (clip.type === 'text') item.text = String(Array.isArray(clip.props.text) ? clip.props.text.map((x: any) => (typeof x === 'string' ? x : x.text)).join('') : clip.props.text);
    if (transition) item.transition = transition;
    if (clip.children) item.group = true;
    const deco = inh.deco || clip.props.decorative === true;
    if (deco) item.decorative = true;
    // a fade in progress: the opacity a frame earlier or later differs (its own; a group's comes inherited)
    const dt = 1 / p.fps;
    const near = [clipGeometry(r, clip, local - dt, env, parent), clipGeometry(r, clip, local + dt, env, parent)];
    const fading = inh.fading || near.some((n) => Math.abs((n?.opacity ?? 0) - g.opacity) > 0.01);
    if (fading) item.fading = true;
    if (clip.type === 'text') {
      const a = textAnimState(clip, local, env);
      if (a) item.animating = { phase: a.phase, until: Math.round((frame / p.fps + (a.end - local)) * 1000) / 1000 };
    }
    if (def.ink) {
      const ink = def.ink(clip, env);
      if (ink) item.ink = rr(bounds(corners(g.matrix, ink.x, ink.y, ink.w, ink.h)));
    }
    out.push(item);
    onClip?.(clip, local, item);
    if (clip.children) {
      const f = groupContentFrame(clip, local, p.fps);
      visitItems(itemsAt(clip.children, f, p.fps), { ...env, frame: f, time: f / p.fps, parentBox: g.box }, g.matrix, [...groups, clip.id], opacity, trackId, trackIndex, { deco, transition: item.transition, fading });
    }
  };

  for (const t of p.tracks) {
    if (t.type !== 'visual' || t.hidden) continue;
    visitItems(itemsAt(t.clips, frame, p.fps), env, IDENTITY, [], 1, t.id, t.index);
  }
  return out;
}

// red is reserved for clips that have a layout warning
const PALETTE = ['#4cc9f0', '#ffd166', '#06d6a0', '#c77dff', '#ff9e00', '#80ed99', '#a0c4ff', '#ffadad'];

/** Draw the boxes (solid), text ink boxes (dashed) and ids of `items` over a rendered frame. */
export function drawLayoutOverlay(ctx: CanvasRenderingContext2D, items: LayoutItem[], scale: number, highlight: Set<string> = new Set()): void {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'source-over';
  const lw = Math.max(1, Math.round(2 * Math.max(scale, 0.5)));
  const fontPx = Math.max(10, Math.round(15 * Math.max(scale, 0.6)));
  ctx.font = `600 ${fontPx}px Consolas, "Cascadia Mono", monospace`;
  ctx.textBaseline = 'top';
  const labels: Rect[] = [];
  items.forEach((it, i) => {
    if (it.group) return;
    const col = highlight.has(it.id) ? '#ff2020' : PALETTE[it.trackIndex % PALETTE.length];
    // full-canvas backgrounds only get a thin frame (they would hide everything else)
    const bg = it.bounds.w >= 0.98 * (W / scale) && it.bounds.h >= 0.98 * (H / scale);
    ctx.strokeStyle = col;
    ctx.lineWidth = bg ? 1 : lw;
    ctx.setLineDash([]);
    ctx.beginPath();
    it.corners.forEach(([x, y], k) => (k ? ctx.lineTo(x * scale, y * scale) : ctx.moveTo(x * scale, y * scale)));
    ctx.closePath();
    ctx.stroke();
    if (it.ink) {
      ctx.setLineDash([6, 4]);
      ctx.lineWidth = Math.max(1, lw - 1);
      ctx.strokeRect(it.ink.x * scale, it.ink.y * scale, it.ink.w * scale, it.ink.h * scale);
      ctx.setLineDash([]);
    }
    if (bg) return;
    // label outside the box: above it, else after the colliding label, else below it
    const label = `${it.id}  ${Math.round(it.bounds.w)}×${Math.round(it.bounds.h)}`;
    const tw = ctx.measureText(label).width + 8;
    const lh = fontPx + 4;
    const hits = (x: number, y: number) => labels.find((l) => x < l.x + l.w && x + tw > l.x && y < l.y + l.h && y + lh > l.y);
    const bx = it.bounds.x * scale;
    const top = it.bounds.y * scale - lh - 2;
    const bottom = (it.bounds.y + it.bounds.h) * scale + 2;
    const cands: Array<[number, number]> = [[bx, top]];
    for (let k = 0; k < 6; k++) {
      const h = hits(...cands[cands.length - 1]);
      if (!h) break;
      cands.push([h.x + h.w + 4, cands[cands.length - 1][1]]);
    }
    cands.push([bx, bottom]);
    const clampX = (x: number) => Math.max(0, Math.min(W - tw, x));
    const clampY = (y: number) => Math.max(0, Math.min(H - lh, y));
    let [lx, ly] = cands.map(([x, y]) => [clampX(x), clampY(y)] as [number, number]).find(([x, y]) => !hits(x, y)) ?? [clampX(bx), clampY(top)];
    lx = clampX(lx);
    ly = clampY(ly);
    labels.push({ x: lx, y: ly, w: tw, h: lh });
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(lx, ly, tw, fontPx + 4);
    ctx.fillStyle = col;
    ctx.fillText(label, lx + 4, ly + 2);
    void i;
  });
  ctx.restore();
}

export { ctx2d, newCanvas };
