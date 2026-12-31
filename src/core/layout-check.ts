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

import type { ProvenanceOwner, ReasonCode } from './reason-codes.ts';
import type { RClip, RProject } from './types.ts';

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
  /** optional clip duration in seconds (for tooBrief reading-time checks) */
  duration?: number;
  /** optional effective font height in canvas pixels (for tooSmall and line-count checks) */
  fontSize?: number;
  /** optional line-height multiplier (default 1.25) */
  lineHeight?: number;
  /** optional measured or estimated wrapped line count (for wrapOutlier checks) */
  lineCount?: number;
  /** optional style name/key for grouping captions on the same track (for wrapOutlier checks) */
  style?: string;
}

/** Why a finding is not a problem (see the top of this file). */
export type QuietReason = 'scrim' | 'cover' | 'decorative';

export type LayoutWarningKind = 'outside' | 'overlap' | 'tooBrief' | 'tooSmall' | 'wrapOutlier';

export interface LayoutWarning {
  kind: LayoutWarningKind;
  code?: ReasonCode;
  ids: string[];
  message: string;
  rect?: Rect;
  /** set: kept for `--all` / JSON, not a problem */
  quiet?: QuietReason;
  /** optional provenance owner attached from project source */
  owner?: ProvenanceOwner;
  /** optional numeric/string metrics for reading time, size, or wrap consistency */
  details?: Record<string, number | string>;
}

/** Minimum readable font height as a fraction of min(canvasWidth, canvasHeight). */
export const MIN_FONT_HEIGHT_RATIO = 0.024;

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;
const LATIN_WORD_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;

/**
 * Minimum on-screen reading time for a text string based on English/Latin word count and CJK
 * character count (~3 words/s, ~4.5 CJK chars/s, plus 0.4 s recognition overhead, floor 0.8 s).
 */
export function minReadingTime(text: string): { seconds: number; words: number; cjkChars: number } {
  const trimmed = text.trim();
  if (!trimmed) return { seconds: 0, words: 0, cjkChars: 0 };
  const cjkMatches = trimmed.match(CJK_CHAR_RE);
  const cjkChars = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = trimmed.replace(CJK_CHAR_RE, ' ');
  const wordMatches = nonCjk.match(LATIN_WORD_RE);
  const words = wordMatches ? wordMatches.length : 0;
  if (words === 0 && cjkChars === 0) return { seconds: 0, words: 0, cjkChars: 0 };
  const raw = 0.4 + words * 0.33 + cjkChars * 0.22;
  const seconds = Math.round(Math.max(0.8, raw) * 100) / 100;
  return { seconds, words, cjkChars };
}

/** Estimate the rendered visual line count of a text LayoutItem. */
export function estimateLineCount(it: LayoutItem): number | undefined {
  if (it.type !== 'text') return undefined;
  if (typeof it.lineCount === 'number' && Number.isFinite(it.lineCount) && it.lineCount >= 1) {
    return Math.round(it.lineCount);
  }
  const explicitLines = it.text ? it.text.split(/\r?\n/).length : 0;
  if (typeof it.fontSize === 'number' && it.fontSize > 0) {
    const lh = it.fontSize * (it.lineHeight ?? 1.25);
    const boxH = it.ink?.h ?? it.bounds.h;
    if (boxH > 0 && lh > 0) {
      const est = Math.max(1, Math.round(boxH / lh));
      return Math.max(est, explicitLines || 1);
    }
  }
  return explicitLines >= 1 ? explicitLines : undefined;
}

/** Compute effective vertical scale factor from transformed box corners vs untransformed box height. */
function effectiveScaleY(it: LayoutItem): number {
  if (it.corners.length === 4 && it.size.h > 0) {
    const h = Math.hypot(it.corners[3][0] - it.corners[0][0], it.corners[3][1] - it.corners[0][1]);
    if (Number.isFinite(h) && h > 0) return h / it.size.h;
  }
  return 1;
}

/**
 * Pure helper: enrich measured LayoutItems with clip metadata from a resolved RProject
 * (`duration`, effective `fontSize`, `lineHeight`, `lineCount`, and optional `style` key).
 */
export function enrichLayoutItems(
  items: LayoutItem[],
  project: RProject,
  clipStyles?: ReadonlyMap<string, string>,
): LayoutItem[] {
  const byPath = new Map<string, RClip>();
  const byId = new Map<string, RClip>();
  const walk = (clips: RClip[]) => {
    for (const c of clips) {
      byPath.set(c.path, c);
      if (!byId.has(c.id)) byId.set(c.id, c);
      if (c.children) walk(c.children);
      if (c.maskClip) walk([c.maskClip]);
    }
  };
  for (const t of project.tracks) walk(t.clips);

  return items.map((it) => {
    const clip = (it.path ? byPath.get(it.path) : undefined) ?? byId.get(it.id);
    if (!clip) return it;
    const next: LayoutItem = { ...it };
    if (next.duration === undefined && Number.isFinite(clip.duration)) next.duration = clip.duration;
    if (clip.type === 'text') {
      const rawFontSize = typeof clip.props.fontSize === 'number' ? clip.props.fontSize : undefined;
      const lineHeight = typeof clip.props.lineHeight === 'number' && clip.props.lineHeight > 0 ? clip.props.lineHeight : 1.25;
      if (next.lineHeight === undefined) next.lineHeight = lineHeight;
      if (next.fontSize === undefined && rawFontSize !== undefined && rawFontSize > 0) {
        next.fontSize = Math.round(rawFontSize * effectiveScaleY(it) * 100) / 100;
      }
      if (next.lineCount === undefined && rawFontSize !== undefined && rawFontSize > 0 && it.size.h > 0) {
        let padY = 0;
        if (clip.props.background) {
          const pad = clip.props.background.padding;
          if (pad === undefined) padY = rawFontSize * 0.5;
          else if (typeof pad === 'number') padY = pad * 2;
          else if (Array.isArray(pad) && pad.length === 2) padY = Number(pad[0] ?? 0) * 2;
          else if (Array.isArray(pad) && pad.length >= 4) padY = Number(pad[0] ?? 0) + Number(pad[2] ?? 0);
        }
        const innerH = Math.max(rawFontSize, it.size.h - padY);
        const explicit = next.text ? next.text.split(/\r?\n/).length : 1;
        next.lineCount = Math.max(explicit, Math.max(1, Math.round(innerH / (rawFontSize * lineHeight))));
      }
      const styleKey = clipStyles?.get(clip.path) ?? clipStyles?.get(clip.id);
      if (next.style === undefined && styleKey) next.style = styleKey;
    }
    return next;
  });
}

function medianOf(nums: number[]): number {
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Pure check for subtitle/caption wrap outliers across items (single frame or aggregated across
 * sampled frames): flags text clips whose visual line count deviates by >= 1 line from the median
 * of clips sharing the same track and style (requires at least 3 distinct clips in the group).
 */
export function checkWrapConsistency(items: LayoutItem[]): LayoutWarning[] {
  // Deduplicate by clip path/id, keeping the maximum observed line count per clip
  const perClip = new Map<string, { item: LayoutItem; lines: number }>();
  for (const it of items) {
    if (it.group || it.decorative || it.type !== 'text' || it.opacity < 0.05) continue;
    const lines = estimateLineCount(it);
    if (lines === undefined) continue;
    const key = it.path || `${it.track}\0${it.id}`;
    const prev = perClip.get(key);
    if (!prev || lines > prev.lines) perClip.set(key, { item: it, lines });
  }

  const groups = new Map<string, Array<{ item: LayoutItem; lines: number }>>();
  for (const entry of perClip.values()) {
    const gKey = `${entry.item.track}\0${entry.item.style ?? ''}`;
    const list = groups.get(gKey) ?? [];
    list.push(entry);
    groups.set(gKey, list);
  }

  const warnings: LayoutWarning[] = [];
  for (const [gKey, list] of groups) {
    if (list.length < 3) continue;
    const med = medianOf(list.map((e) => e.lines));
    for (const { item, lines } of list) {
      if (Math.abs(lines - med) < 1) continue;
      const where = item.style ? `track "${item.track}" / style "${item.style}"` : `track "${item.track}"`;
      warnings.push({
        kind: 'wrapOutlier',
        code: 'LAYOUT_WRAP_OUTLIER',
        ids: [item.id],
        rect: area(item),
        message: `"${item.id}" wraps to ${lines} line(s), deviating from median ${med} line(s) on ${where} (${list.length} clips)`,
        details: {
          lines,
          median: med,
          groupSize: list.length,
          groupKey: gKey.replace('\0', ':'),
        },
      });
    }
  }
  return warnings;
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
  const minFontHeight = Math.round(MIN_FONT_HEIGHT_RATIO * Math.min(W, H) * 100) / 100;

  for (const it of content) {
    const a = area(it);
    const what = it.ink ? 'text' : 'box';
    const quiet: QuietReason | undefined = it.decorative ? 'decorative' : isScrim(it, W, H) ? 'scrim' : undefined;
    if (a.x + a.w <= 0 || a.y + a.h <= 0 || a.x >= W || a.y >= H) {
      warnings.push({
        kind: 'outside',
        code: 'LAYOUT_OUTSIDE_CANVAS',
        ids: [it.id],
        rect: a,
        message: `"${it.id}" is entirely outside the canvas (${what} x ${fmt(a.x)}–${fmt(a.x + a.w)}, y ${fmt(a.y)}–${fmt(a.y + a.h)})`,
        ...(it.decorative ? { quiet: 'decorative' as const } : {}),
      });
    } else {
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
          code: 'LAYOUT_OUTSIDE_CANVAS',
          ids: [it.id],
          rect: a,
          message: `"${it.id}" ${what} extends ${list.join(', ')} (x ${fmt(a.x)}–${fmt(a.x + a.w)}, y ${fmt(a.y)}–${fmt(a.y + a.h)}, canvas ${W}×${H})`,
          ...(why ? { quiet: why } : {}),
        });
      }
    }

    // Text legibility checks: tooSmall and tooBrief
    if (it.type === 'text') {
      const lines = estimateLineCount(it) ?? 1;
      const fontHeight =
        typeof it.fontSize === 'number' && it.fontSize > 0
          ? it.fontSize
          : it.ink && it.ink.h > 0
            ? Math.round((it.ink.h / Math.max(1, lines)) * 100) / 100
            : undefined;
      if (fontHeight !== undefined && fontHeight < minFontHeight) {
        warnings.push({
          kind: 'tooSmall',
          code: 'LAYOUT_TEXT_TOO_SMALL',
          ids: [it.id],
          rect: a,
          message: `"${it.id}" font height ${fontHeight.toFixed(1)} px is below ${minFontHeight.toFixed(1)} px (${(MIN_FONT_HEIGHT_RATIO * 100).toFixed(1)}% of min(${W}, ${H}))`,
          details: { fontHeight, minHeight: minFontHeight },
          ...(it.decorative ? { quiet: 'decorative' as const } : {}),
        });
      }

      if (typeof it.duration === 'number' && Number.isFinite(it.duration) && it.text) {
        const rt = minReadingTime(it.text);
        if (rt.seconds > 0 && it.duration < rt.seconds - 1e-6) {
          warnings.push({
            kind: 'tooBrief',
            code: 'LAYOUT_TEXT_TOO_BRIEF',
            ids: [it.id],
            rect: a,
            message: `"${it.id}" stays ${it.duration.toFixed(2)}s, below minimum reading time ${rt.seconds.toFixed(2)}s (${rt.words} word(s), ${rt.cjkChars} CJK char(s))`,
            details: { duration: it.duration, minSeconds: rt.seconds, words: rt.words, cjkChars: rt.cjkChars },
            ...(it.decorative ? { quiet: 'decorative' as const } : {}),
          });
        }
      }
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
        code: 'LAYOUT_OVERLAP',
        ids: [a.id, b.id],
        rect: x,
        message: `"${a.id}" and "${b.id}" overlap by ${fmt(x.w)}×${fmt(x.h)} px at x ${fmt(x.x)}–${fmt(x.x + x.w)}, y ${fmt(x.y)}–${fmt(x.y + x.h)} (${where}${bothText ? ', both text' : ''})`,
        ...(quiet ? { quiet } : {}),
      });
    }
  }

  warnings.push(...checkWrapConsistency(content));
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
