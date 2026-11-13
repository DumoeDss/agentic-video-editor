// Layout checks on the boxes collected by src/render/layout.ts: elements running off the canvas and
// visible elements that partly cover each other. Pure (runs in Node for `ave layout`).
//
// Not every finding is a problem. Three kinds are kept but marked `quiet` (the CLI folds them into one
// count line, the editor does not paint them red):
// - scrim: a fill (gradient, color, shape, path) running edge to edge across the canvas width or height
//   (≥ 98 %: a 1000 px card on a 1080 px canvas is a card, and its collisions count) — a darkening
//   band behind captions, a top fade, a full-width bar. It is meant to lie under everything.
// - cover: a picture (video, image, comp) larger than the canvas in one direction and running past
//   both edges in that direction — enlarged on purpose, the frame crops it.
// - decorative: the clip (or a group around it) has `"decorative": true`.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutItem {
  id: string;
  type: string;
  track: string;
  trackIndex: number;
  /** enclosing group ids, outermost first */
  groups: string[];
  path: string;
  /** clip-local time (s) */
  local: number;
  /** effective opacity (incl. groups and fades) */
  opacity: number;
  /** untransformed box size (text: measured) */
  size: { w: number; h: number };
  /** the 4 box corners on the canvas (after position/anchor/scale/rotation and groups) */
  corners: Array<[number, number]>;
  /** axis-aligned bounds of the corners */
  bounds: Rect;
  /** text: bounds of the drawn glyphs on the canvas */
  ink?: Rect;
  text?: string;
  group?: boolean;
  /** `"decorative": true` on the clip or a group around it: skipped by the overlap and off-canvas checks */
  decorative?: boolean;
  /** text: its entrance (in) or exit (out) animation is running; `until`: project time it is fully shown (in) */
  animating?: { phase: 'in' | 'out'; until: number };
  /** its opacity (or a group's around it) changes at this frame: a fade, keyframed opacity */
  fading?: boolean;
  transition?: { type: string; role: 'from' | 'to'; progress: number };
}

/** Why a finding is not a problem (see the top of this file). */
export type QuietReason = 'scrim' | 'cover' | 'decorative';

export interface LayoutWarning {
  kind: 'outside' | 'overlap';
  ids: string[];
  message: string;
  rect?: Rect;
  /** set: kept for `--all` / JSON, not a problem */
  quiet?: QuietReason;
}

const fmt = (n: number) => String(Math.round(n));

/** The area an item really paints: glyph bounds for text, the box otherwise. */
export function area(it: LayoutItem): Rect {
  return it.ink ?? it.bounds;
}

function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  return x1 - x > 0.5 && y1 - y > 0.5 ? { x, y, w: x1 - x, h: y1 - y } : null;
}

function contains(outer: Rect, inner: Rect, tol = 1): boolean {
  return inner.x >= outer.x - tol && inner.y >= outer.y - tol && inner.x + inner.w <= outer.x + outer.w + tol && inner.y + inner.h <= outer.y + outer.h + tol;
}

/** Items that fill (almost) the whole canvas: backgrounds, full-frame video. Not checked. */
export function isBackground(it: LayoutItem, W: number, H: number): boolean {
  const a = area(it); // a path's box is the canvas, its ink is the drawing
  return a.w >= 0.9 * W && a.h >= 0.9 * H;
}

const SCRIM_TYPES = new Set(['gradient', 'color', 'shape', 'path']);
const PICTURE_TYPES = new Set(['video', 'image', 'comp']);

/** A backing fill (gradient, color, shape, path) running edge to edge (≥ 98 % of the width or height): a scrim, band or bar. */
export function isScrim(it: LayoutItem, W: number, H: number): boolean {
  if (!SCRIM_TYPES.has(it.type) || it.group) return false;
  const a = area(it);
  return a.w >= 0.98 * W || a.h >= 0.98 * H;
}

/** Which directions a picture covers completely, running past both edges (enlarged on purpose). */
export function coverAxes(it: LayoutItem, W: number, H: number): { x: boolean; y: boolean } {
  if (!PICTURE_TYPES.has(it.type)) return { x: false, y: false };
  const a = area(it);
  return { x: a.x < -0.5 && a.x + a.w > W + 0.5, y: a.y < -0.5 && a.y + a.h > H + 0.5 };
}

/** The note `ave layout` shows next to a box: why its findings are quiet (or nothing). */
export function quietReason(it: LayoutItem, W: number, H: number): QuietReason | undefined {
  if (it.decorative) return 'decorative';
  if (isScrim(it, W, H)) return 'scrim';
  const c = coverAxes(it, W, H);
  return c.x || c.y ? 'cover' : undefined;
}

/** Every finding; problems have no `quiet`. Use `problems()` for the ones to show. */
export function checkLayout(items: LayoutItem[], W: number, H: number): LayoutWarning[] {
  const warnings: LayoutWarning[] = [];
  const content = items.filter((it) => !it.group && !isBackground(it, W, H) && it.opacity >= 0.05);

  for (const it of content) {
    const a = area(it);
    const what = it.ink ? 'text' : 'box';
    const quiet: QuietReason | undefined = it.decorative ? 'decorative' : isScrim(it, W, H) ? 'scrim' : undefined;
    if (a.x + a.w <= 0 || a.y + a.h <= 0 || a.x >= W || a.y >= H) {
      warnings.push({
        kind: 'outside',
        ids: [it.id],
        rect: a,
        message: `"${it.id}" is entirely outside the canvas (${what} x ${fmt(a.x)}–${fmt(a.x + a.w)}, y ${fmt(a.y)}–${fmt(a.y + a.h)})`,
        ...(it.decorative ? { quiet: 'decorative' as const } : {}),
      });
      continue;
    }
    const cover = coverAxes(it, W, H);
    const over: string[] = [];
    const real: string[] = [];
    const edge = (past: boolean, text: string, covered: boolean) => {
      if (!past) return;
      over.push(text);
      if (!covered) real.push(text);
    };
    edge(a.x < -0.5, `${fmt(-a.x)} px past the left edge`, cover.x);
    edge(a.x + a.w > W + 0.5, `${fmt(a.x + a.w - W)} px past the right edge`, cover.x);
    edge(a.y < -0.5, `${fmt(-a.y)} px past the top edge`, cover.y);
    edge(a.y + a.h > H + 0.5, `${fmt(a.y + a.h - H)} px past the bottom edge`, cover.y);
    if (over.length) {
      const why = quiet ?? (real.length ? undefined : 'cover');
      const list = why ? over : real;
      warnings.push({
        kind: 'outside',
        ids: [it.id],
        rect: a,
        message: `"${it.id}" ${what} extends ${list.join(', ')} (x ${fmt(a.x)}–${fmt(a.x + a.w)}, y ${fmt(a.y)}–${fmt(a.y + a.h)}, canvas ${W}×${H})`,
        ...(why ? { quiet: why } : {}),
      });
    }
  }

  for (let i = 0; i < content.length; i++) {
    for (let j = i + 1; j < content.length; j++) {
      const a = content[i];
      const b = content[j];
      // the two sides of one transition are meant to overlap
      if (a.transition && b.transition && a.transition.type === b.transition.type && a.transition.role !== b.transition.role) continue;
      const ra = area(a);
      const rb = area(b);
      const x = intersect(ra, rb);
      if (!x) continue;
      const bothText = !!a.ink && !!b.ink;
      // a text on its card / an image inside a frame is layering, not a collision
      if (!bothText && (contains(ra, rb) || contains(rb, ra))) continue;
      const where = a.track === b.track ? `same track "${a.track}"` : `tracks "${a.track}" / "${b.track}"`;
      const quiet: QuietReason | undefined = a.decorative || b.decorative ? 'decorative' : isScrim(a, W, H) || isScrim(b, W, H) ? 'scrim' : undefined;
      warnings.push({
        kind: 'overlap',
        ids: [a.id, b.id],
        rect: x,
        message: `"${a.id}" and "${b.id}" overlap by ${fmt(x.w)}×${fmt(x.h)} px at x ${fmt(x.x)}–${fmt(x.x + x.w)}, y ${fmt(x.y)}–${fmt(x.y + x.h)} (${where}${bothText ? ', both text' : ''})`,
        ...(quiet ? { quiet } : {}),
      });
    }
  }
  return warnings;
}

/** The findings that are problems (not scrims, enlarged pictures or decorative clips). */
export function problems(warnings: LayoutWarning[]): LayoutWarning[] {
  return warnings.filter((w) => !w.quiet);
}

/** "76 involve a scrim or full-width fill, 14 a picture enlarged past both edges" — the quiet findings, counted. */
export function quietSummary(warnings: LayoutWarning[]): string {
  const n = { scrim: 0, cover: 0, decorative: 0 };
  for (const w of warnings) if (w.quiet) n[w.quiet]++;
  const parts: string[] = [];
  if (n.scrim) parts.push(`${n.scrim} involve a scrim or full-width fill`);
  if (n.cover) parts.push(`${n.cover} a picture enlarged past both edges`);
  if (n.decorative) parts.push(`${n.decorative} a clip marked decorative`);
  return parts.join(', ');
}
