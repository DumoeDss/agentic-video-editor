// Layout checks on the boxes collected by src/render/layout.ts: elements running off the canvas and
// visible elements that partly cover each other. Pure (runs in Node for `ave layout`).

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
  transition?: { type: string; role: 'from' | 'to'; progress: number };
}

export interface LayoutWarning {
  kind: 'outside' | 'overlap';
  ids: string[];
  message: string;
  rect?: Rect;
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

export function checkLayout(items: LayoutItem[], W: number, H: number): LayoutWarning[] {
  const warnings: LayoutWarning[] = [];
  const content = items.filter((it) => !it.group && !isBackground(it, W, H) && it.opacity >= 0.05);

  for (const it of content) {
    const a = area(it);
    const what = it.ink ? 'text' : 'box';
    if (a.x + a.w <= 0 || a.y + a.h <= 0 || a.x >= W || a.y >= H) {
      warnings.push({ kind: 'outside', ids: [it.id], rect: a, message: `"${it.id}" is entirely outside the canvas (${what} x ${fmt(a.x)}–${fmt(a.x + a.w)}, y ${fmt(a.y)}–${fmt(a.y + a.h)})` });
      continue;
    }
    const over: string[] = [];
    if (a.x < -0.5) over.push(`${fmt(-a.x)} px past the left edge`);
    if (a.x + a.w > W + 0.5) over.push(`${fmt(a.x + a.w - W)} px past the right edge`);
    if (a.y < -0.5) over.push(`${fmt(-a.y)} px past the top edge`);
    if (a.y + a.h > H + 0.5) over.push(`${fmt(a.y + a.h - H)} px past the bottom edge`);
    if (over.length) {
      warnings.push({
        kind: 'outside',
        ids: [it.id],
        rect: a,
        message: `"${it.id}" ${what} extends ${over.join(', ')} (x ${fmt(a.x)}–${fmt(a.x + a.w)}, y ${fmt(a.y)}–${fmt(a.y + a.h)}, canvas ${W}×${H})`,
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
      warnings.push({
        kind: 'overlap',
        ids: [a.id, b.id],
        rect: x,
        message: `"${a.id}" and "${b.id}" overlap by ${fmt(x.w)}×${fmt(x.h)} px at x ${fmt(x.x)}–${fmt(x.x + x.w)}, y ${fmt(x.y)}–${fmt(x.y + x.h)} (${where}${bothText ? ', both text' : ''})`,
      });
    }
  }
  return warnings;
}
