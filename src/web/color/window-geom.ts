// Geometry of the windows of the color page (no DOM): new windows, outlines, handles, hit tests and
// what a drag does — in the graded object's box px; the screen mapping comes from the page.
import { polygonOf, windowValue } from '../../core/grade/key.ts';

export type Win = Record<string, any>;
export type P2 = [number, number];

/** Box px ↔ screen px of the selected object (from its layout corners and the canvas on screen). */
export interface Mapping {
  toScreen(p: P2): P2;
  fromScreen(p: P2): P2;
  /** screen px per box px (average) */
  scale: number;
}

export const r1 = (v: number) => Math.round(v * 10) / 10;
const rot = (p: P2, deg: number): P2 => {
  const a = (deg * Math.PI) / 180;
  return [Math.cos(a) * p[0] - Math.sin(a) * p[1], Math.sin(a) * p[0] + Math.cos(a) * p[1]];
};
export const add = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]];
export const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
export const radii = (w: Win): P2 => (Array.isArray(w.radius) ? [w.radius[0], w.radius[1]] : [w.radius ?? 0, w.radius ?? 0]);

/** a new window in the middle of a w × h box */
export function newWindow(type: string, w: number, h: number): Win {
  const m = Math.min(w, h);
  const f = Math.round(m * 0.06);
  if (type === 'ellipse') return { type, center: [r1(w / 2), r1(h / 2)], radius: [r1(w / 5), r1(h / 5)], feather: f };
  if (type === 'rect') return { type, rect: [r1(w * 0.3), r1(h * 0.3), r1(w * 0.4), r1(h * 0.4)], feather: f };
  if (type === 'path') {
    const pts: P2[] = [];
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      pts.push([r1(w / 2 + Math.cos(a) * m * 0.25), r1(h / 2 + Math.sin(a) * m * 0.25)]);
    }
    return { type, points: pts, feather: f };
  }
  return { type: 'gradient', from: [r1(w / 2), r1(h * 0.2)], to: [r1(w / 2), r1(h * 0.6)] };
}

// ------------------------------------------------------------------ the outline of a window (box px)
export function outline(w: Win): P2[] {
  if (w.type === 'ellipse') {
    const [rx, ry] = radii(w);
    return Array.from({ length: 72 }, (_, i) => add(w.center, rot([rx * Math.cos((i * Math.PI) / 36), ry * Math.sin((i * Math.PI) / 36)], w.rotation ?? 0)));
  }
  if (w.type === 'rect') {
    const [x, y, rw, rh] = w.rect;
    const c: P2 = [x + rw / 2, y + rh / 2];
    const hx = Math.abs(rw) / 2;
    const hy = Math.abs(rh) / 2;
    const r = Math.min(w.radius ?? 0, hx, hy);
    const pts: P2[] = [];
    const corners: Array<[P2, number]> = [[[hx - r, -hy + r], -90], [[hx - r, hy - r], 0], [[-hx + r, hy - r], 90], [[-hx + r, -hy + r], 180]];
    for (const [k, a0] of corners) for (let i = 0; i <= 6; i++) {
      const a = ((a0 + i * 15) * Math.PI) / 180;
      pts.push(add(c, rot([k[0] + r * Math.cos(a), k[1] + r * Math.sin(a)], w.rotation ?? 0)));
    }
    return pts;
  }
  if (w.type === 'path') return polygonOf(w.points, !!w.smooth);
  return [];
}

// ------------------------------------------------------------------ handles
export interface Handle {
  win: number;
  part: string;
  /** polygon point */
  index?: number;
}

export function handlePoints(w: Win, m: Mapping): Array<{ part: string; at: P2; index?: number; kind: 'size' | 'rot' | 'feather' | 'point' }> {
  const out: Array<{ part: string; at: P2; index?: number; kind: 'size' | 'rot' | 'feather' | 'point' }> = [];
  const knob = (c: P2, top: P2): P2 => {
    // 26 screen px beyond the top edge, along the shape's own "up"
    const sc = m.toScreen(c);
    const st = m.toScreen(top);
    const d = Math.hypot(st[0] - sc[0], st[1] - sc[1]) || 1;
    return [st[0] + ((st[0] - sc[0]) / d) * 26, st[1] + ((st[1] - sc[1]) / d) * 26];
  };
  if (w.type === 'ellipse') {
    const [rx, ry] = radii(w);
    const r = w.rotation ?? 0;
    const f = w.feather ?? 0;
    out.push({ part: 'rx', at: m.toScreen(add(w.center, rot([rx, 0], r))), kind: 'size' });
    out.push({ part: 'ry', at: m.toScreen(add(w.center, rot([0, ry], r))), kind: 'size' });
    out.push({ part: 'rot', at: knob(w.center, add(w.center, rot([0, -ry], r))), kind: 'rot' });
    out.push({ part: 'feather', at: m.toScreen(add(w.center, rot([-(rx + f / 2), 0], r))), kind: 'feather' });
  } else if (w.type === 'rect') {
    const [x, y, rw, rh] = w.rect;
    const c: P2 = [x + rw / 2, y + rh / 2];
    const r = w.rotation ?? 0;
    const hx = Math.abs(rw) / 2;
    const hy = Math.abs(rh) / 2;
    const f = w.feather ?? 0;
    [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([sx, sy], i) => out.push({ part: `c${i}`, at: m.toScreen(add(c, rot([sx * hx, sy * hy], r))), kind: 'size' }));
    out.push({ part: 'rot', at: knob(c, add(c, rot([0, -hy], r))), kind: 'rot' });
    out.push({ part: 'feather', at: m.toScreen(add(c, rot([-(hx + f / 2), 0], r))), kind: 'feather' });
  } else if (w.type === 'path') {
    (w.points as P2[]).forEach((p, i) => out.push({ part: 'pt', index: i, at: m.toScreen(p), kind: 'point' }));
  } else {
    out.push({ part: 'from', at: m.toScreen(w.from), kind: 'size' });
    out.push({ part: 'to', at: m.toScreen(w.to), kind: 'size' });
  }
  return out;
}

/** The handle under a screen point (the selected window first), or null. */
export function hitWindow(ws: Win[], sel: number, m: Mapping, pt: P2): Handle | null {
  const order = ws.map((_, j) => j).sort((a, b) => (a === sel ? -1 : b === sel ? 1 : b - a));
  for (const j of order) {
    const w = ws[j];
    if (w.enabled === false && j !== sel) continue;
    for (const hp of handlePoints(w, m)) if (Math.hypot(hp.at[0] - pt[0], hp.at[1] - pt[1]) <= 8) return { win: j, part: hp.part, index: hp.index };
  }
  for (const j of order) {
    const w = ws[j];
    if (w.enabled === false && j !== sel) continue;
    const b = m.fromScreen(pt);
    if (w.type === 'gradient') {
      // near the line between its ends
      const a = m.toScreen(w.from);
      const c = m.toScreen(w.to);
      const e = sub(c, a);
      const u = Math.max(0, Math.min(1, ((pt[0] - a[0]) * e[0] + (pt[1] - a[1]) * e[1]) / Math.max(1e-9, e[0] * e[0] + e[1] * e[1])));
      if (Math.hypot(a[0] + e[0] * u - pt[0], a[1] + e[1] * u - pt[1]) <= 6) return { win: j, part: 'move' };
      continue;
    }
    if (windowValue({ ...w, feather: 0 }, b, 1e-3) > 0.5) return { win: j, part: 'move' };
  }
  return null;
}

/** The windows after dragging a handle from `a` to `b` (box px); `alt`: free aspect / uniform. */
export function dragWindow(ws0: Win[], hd: Handle, a: P2, b: P2): Win[] {
  const ws = clone(ws0);
  const w = ws[hd.win];
  const d = sub(b, a);
  const rd = (p: P2): P2 => [r1(p[0]), r1(p[1])];
  if (hd.part === 'move') {
    if (w.type === 'ellipse') w.center = rd(add(w.center, d));
    else if (w.type === 'rect') w.rect = [r1(w.rect[0] + d[0]), r1(w.rect[1] + d[1]), w.rect[2], w.rect[3]];
    else if (w.type === 'path') w.points = (w.points as P2[]).map((p) => rd(add(p, d)));
    else {
      w.from = rd(add(w.from, d));
      w.to = rd(add(w.to, d));
    }
    return ws;
  }
  const r = w.rotation ?? 0;
  if (w.type === 'ellipse') {
    const local = rot(sub(b, w.center), -r);
    const [rx, ry] = radii(w);
    if (hd.part === 'rx') w.radius = [r1(Math.max(1, Math.abs(local[0]))), ry];
    else if (hd.part === 'ry') w.radius = [rx, r1(Math.max(1, Math.abs(local[1])))];
    else if (hd.part === 'rot') w.rotation = r1(((Math.atan2(local[1], local[0]) * 180) / Math.PI + 90 + r + 540) % 360 - 180);
    else if (hd.part === 'feather') w.feather = r1(Math.max(0, 2 * (Math.abs(local[0]) - rx)));
    return ws;
  }
  if (w.type === 'rect') {
    const [x, y, rw, rh] = w.rect;
    const c: P2 = [x + rw / 2, y + rh / 2];
    const local = rot(sub(b, c), -r);
    const hx = Math.abs(rw) / 2;
    const hy = Math.abs(rh) / 2;
    if (hd.part === 'rot') w.rotation = r1(((Math.atan2(local[1], local[0]) * 180) / Math.PI + 90 + r + 540) % 360 - 180);
    else if (hd.part === 'feather') w.feather = r1(Math.max(0, 2 * (Math.abs(local[0]) - hx)));
    else {
      // a corner: the opposite corner stays where it is
      const i = Number(hd.part.slice(1));
      const s = [[1, 1], [-1, 1], [-1, -1], [1, -1]][i];
      const opp: P2 = [-s[0] * hx, -s[1] * hy];
      const nc = rot([(opp[0] + local[0]) / 2, (opp[1] + local[1]) / 2], r);
      const center = add(c, nc);
      const nw = Math.max(2, Math.abs(local[0] - opp[0]));
      const nh = Math.max(2, Math.abs(local[1] - opp[1]));
      w.rect = [r1(center[0] - nw / 2), r1(center[1] - nh / 2), r1(nw), r1(nh)];
    }
    return ws;
  }
  if (w.type === 'path' && hd.part === 'pt') {
    w.points[hd.index!] = rd(b);
    return ws;
  }
  if (w.type === 'gradient') {
    if (hd.part === 'from') w.from = rd(b);
    if (hd.part === 'to') w.to = rd(b);
  }
  return ws;
}

/** Alt+click on a polygon edge: a new point there (or null when no edge is near) */
export function insertPoint(ws0: Win[], sel: number, m: Mapping, pt: P2): Win[] | null {
  const w = ws0[sel];
  if (!w || w.type !== 'path') return null;
  const pts = w.points as P2[];
  for (let i = 0; i < pts.length; i++) {
    const a = m.toScreen(pts[i]);
    const c = m.toScreen(pts[(i + 1) % pts.length]);
    const e = sub(c, a);
    const u = Math.max(0, Math.min(1, ((pt[0] - a[0]) * e[0] + (pt[1] - a[1]) * e[1]) / Math.max(1e-9, e[0] * e[0] + e[1] * e[1])));
    if (Math.hypot(a[0] + e[0] * u - pt[0], a[1] + e[1] * u - pt[1]) <= 6 && pts.length < 64) {
      const ws = clone(ws0);
      const b = m.fromScreen(pt);
      ws[sel].points.splice(i + 1, 0, [r1(b[0]), r1(b[1])]);
      return ws;
    }
  }
  return null;
}

