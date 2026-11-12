// Text layout for canvas: font string, line wrapping (CJK aware), per-glyph positions.
import type { Ctx2D } from '../core/plugin-types.ts';

export interface Glyph {
  ch: string;
  /** x of the glyph's left edge, relative to the text block's left edge (alignment applied) */
  x: number;
  w: number;
  baseline: number;
  line: number;
  word: number;
  /** index among all glyphs (= char unit index) */
  index: number;
  /** rich text: index into TextLayout.runs */
  run?: number;
}

export interface LineInfo {
  x: number;
  width: number;
  baseline: number;
  top: number;
  glyphStart: number;
  glyphEnd: number;
  /** rich text: this line's height (lines with bigger runs are taller); plain text: lineHeightPx */
  height?: number;
}

/** A styled run of rich text (fonts resolved). */
export interface RunStyle {
  font: string;
  fontSize: number;
  /** animatable color; undefined = the clip's color */
  color?: unknown;
  ascent: number;
  descent: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextLayout {
  font: string;
  fontSize: number;
  lineHeightPx: number;
  ascent: number;
  descent: number;
  /** text block size (without padding) */
  width: number;
  height: number;
  lines: LineInfo[];
  glyphs: Glyph[];
  wordCount: number;
  /** [top, right, bottom, left] padding (non-zero only with a background plate) */
  padding: [number, number, number, number];
  boxW: number;
  boxH: number;
  /** unit centers (x,y) relative to the text block, for scale/rotate per unit */
  wordCenter: Map<string, [number, number]>;
  /** rich text only: run styles (glyph.run indexes this) */
  runs?: RunStyle[];
  /** cached ink bounds (see inkBounds) */
  ink?: Rect | null;
}

export const DEFAULT_FONT_FALLBACK = ['Segoe UI', 'Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', 'Noto Sans SC', 'sans-serif'];
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'emoji', 'math', 'ui-sans-serif', 'ui-serif', 'ui-monospace']);

export function fontFamilyList(family: string | string[] | undefined): string {
  const list = [...(Array.isArray(family) ? family : family ? [family] : []), ...DEFAULT_FONT_FALLBACK];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const f of list) {
    const k = f.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(GENERIC.has(k) ? f : `"${f.replace(/"/g, '')}"`);
  }
  return out.join(', ');
}

export function fontString(props: Record<string, any>): string {
  const size = props.fontSize ?? 64;
  const weight = props.fontWeight ?? 600;
  const style = props.fontStyle ?? 'normal';
  return `${style} ${weight} ${size}px ${fontFamilyList(props.fontFamily)}`;
}

const segmenter = typeof Intl !== 'undefined' && (Intl as any).Segmenter ? new (Intl as any).Segmenter('und', { granularity: 'grapheme' }) : null;

export function graphemes(s: string): string[] {
  if (!segmenter) return Array.from(s);
  const out: string[] = [];
  for (const seg of segmenter.segment(s)) out.push(seg.segment);
  return out;
}

const CJK = /[⺀-⿿　-〿぀-ヿ㄀-ㇿ㐀-䶿一-鿿가-힯豈-﫿︰-﹏＀-￯]/;
/** characters that must not start a line (kinsoku) */
const NO_LINE_START = new Set('，。、！？；：）》」』】〉”’…—,.!?;:)]}%'.split(''));

function tokenize(par: string): string[] {
  const out: string[] = [];
  let cur = '';
  for (const g of graphemes(par)) {
    if (CJK.test(g)) {
      if (cur) out.push(cur);
      cur = '';
      if (NO_LINE_START.has(g) && out.length) out[out.length - 1] += g;
      else out.push(g);
    } else if (/\s/.test(g)) {
      cur += g;
      out.push(cur);
      cur = '';
    } else if (NO_LINE_START.has(g) && !cur && out.length && !/\s$/.test(out[out.length - 1])) {
      out[out.length - 1] += g;
    } else cur += g;
  }
  if (cur) out.push(cur);
  return out;
}

export function measureLayout(measure: Ctx2D, props: Record<string, any>): TextLayout {
  const font = fontString(props);
  const fontSize: number = props.fontSize ?? 64;
  const ls: number = props.letterSpacing ?? 0;
  const lineHeightPx = fontSize * (props.lineHeight ?? 1.25);
  const maxWidth: number | undefined = props.maxWidth;
  const align: string = props.align ?? 'center';
  measure.save();
  measure.font = font;
  measure.letterSpacing = '0px';
  measure.fontKerning = 'normal';
  const mw = (s: string) => {
    if (!s) return 0;
    const n = graphemes(s).length;
    return measure.measureText(s).width + ls * Math.max(0, n - 1);
  };
  const m = measure.measureText('Hg中');
  const ascent = m.fontBoundingBoxAscent ?? fontSize * 0.8;
  const descent = m.fontBoundingBoxDescent ?? fontSize * 0.2;

  // ---- wrap into lines
  const lineTexts: Array<{ text: string; words: number[] }> = [];
  let wordIndex = 0;
  const text: string = String(props.text ?? '').replace(/\r\n?/g, '\n');
  for (const par of text.split('\n')) {
    let line = '';
    let lineWords: number[] = [];
    const push = () => {
      lineTexts.push({ text: line.replace(/\s+$/, ''), words: lineWords });
      line = '';
      lineWords = [];
    };
    let toks = tokenize(par);
    if (maxWidth) {
      // split tokens that are wider than maxWidth on their own
      toks = toks.flatMap((t) => (mw(t.trim()) > maxWidth ? graphemes(t) : [t]));
    }
    for (const tok of toks) {
      const candidate = line + tok;
      if (maxWidth && line.trim() && mw(candidate.replace(/\s+$/, '')) > maxWidth) {
        push();
        line = tok.replace(/^\s+/, '');
      } else line = candidate;
      // record word index for each grapheme of the token
      const g = graphemes(tok);
      const isWord = /\S/.test(tok);
      for (let i = 0; i < g.length; i++) lineWords.push(wordIndex);
      if (isWord) wordIndex++;
      // leading whitespace removed after a wrap: drop matching word entries
      const lineG = graphemes(line).length;
      if (lineWords.length > lineG) lineWords = lineWords.slice(lineWords.length - lineG);
    }
    push();
  }

  // ---- glyph positions
  const glyphs: Glyph[] = [];
  const lines: LineInfo[] = [];
  let width = 0;
  const widths = lineTexts.map((l) => mw(l.text));
  for (const w of widths) width = Math.max(width, w);
  lineTexts.forEach((l, li) => {
    const lw = widths[li];
    const x0 = align === 'left' ? 0 : align === 'right' ? width - lw : (width - lw) / 2;
    const top = li * lineHeightPx;
    const baseline = top + (lineHeightPx - (ascent + descent)) / 2 + ascent;
    const gs = graphemes(l.text);
    const start = glyphs.length;
    let prefix = '';
    gs.forEach((ch, i) => {
      const x = (prefix ? measure.measureText(prefix).width : 0) + ls * i;
      const w = measure.measureText(ch).width;
      glyphs.push({ ch, x: x0 + x, w, baseline, line: li, word: l.words[i] ?? 0, index: glyphs.length });
      prefix += ch;
    });
    lines.push({ x: x0, width: lw, baseline, top, glyphStart: start, glyphEnd: glyphs.length });
  });
  measure.restore();

  const wordCenter = new Map<string, [number, number]>();
  const spans = new Map<string, [number, number, number]>();
  for (const g of glyphs) {
    if (!/\S/.test(g.ch)) continue;
    const k = `${g.line}:${g.word}`;
    const s = spans.get(k);
    if (!s) spans.set(k, [g.x, g.x + g.w, g.line]);
    else {
      s[0] = Math.min(s[0], g.x);
      s[1] = Math.max(s[1], g.x + g.w);
    }
  }
  for (const [k, [x0, x1, li]] of spans) wordCenter.set(k, [(x0 + x1) / 2, li * lineHeightPx + lineHeightPx / 2]);

  const height = lineTexts.length * lineHeightPx;
  let padding: [number, number, number, number] = [0, 0, 0, 0];
  if (props.background) {
    const p = props.background.padding;
    if (p === undefined) padding = [fontSize * 0.25, fontSize * 0.5, fontSize * 0.25, fontSize * 0.5];
    else if (typeof p === 'number') padding = [p, p, p, p];
    else if (p.length === 2) padding = [p[0], p[1], p[0], p[1]];
    else padding = [p[0], p[1], p[2], p[3]];
  }
  return {
    font,
    fontSize,
    lineHeightPx,
    ascent,
    descent,
    width,
    height,
    lines,
    glyphs,
    wordCount: wordIndex,
    padding,
    boxW: width + padding[1] + padding[3],
    boxH: height + padding[0] + padding[2],
    wordCenter,
  };
}

function backgroundPadding(props: Record<string, any>, fontSize: number): [number, number, number, number] {
  if (!props.background) return [0, 0, 0, 0];
  const p = props.background.padding;
  if (p === undefined) return [fontSize * 0.25, fontSize * 0.5, fontSize * 0.25, fontSize * 0.5];
  if (typeof p === 'number') return [p, p, p, p];
  if (p.length === 2) return [p[0], p[1], p[0], p[1]];
  return [p[0], p[1], p[2], p[3]];
}

/** Token ranges [start, end) of graphemes gs[a..b), with the same rules as tokenize(). */
function tokenRanges(gs: string[], a: number, b: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let cur = -1;
  for (let i = a; i < b; i++) {
    const g = gs[i];
    if (CJK.test(g)) {
      if (cur >= 0) out.push([cur, i]);
      cur = -1;
      if (NO_LINE_START.has(g) && out.length) out[out.length - 1][1] = i + 1;
      else out.push([i, i + 1]);
    } else if (/\s/.test(g)) {
      out.push([cur >= 0 ? cur : i, i + 1]);
      cur = -1;
    } else if (NO_LINE_START.has(g) && cur < 0 && out.length && !/\s/.test(gs[out[out.length - 1][1] - 1])) {
      out[out.length - 1][1] = i + 1;
    } else if (cur < 0) cur = i;
  }
  if (cur >= 0) out.push([cur, b]);
  return out;
}

/**
 * Layout of rich text: `runs` = strings (clip style) and objects {text, color?, fontFamily?,
 * fontSize?, fontWeight?, fontStyle?}. Same wrapping rules as measureLayout; runs share a baseline per
 * line, and a line is as tall as its largest run.
 */
export function measureRichLayout(measure: Ctx2D, props: Record<string, any>, runsIn: Array<string | Record<string, any>>): TextLayout {
  const baseFont = fontString(props);
  const fontSize: number = props.fontSize ?? 64;
  const lhMul: number = props.lineHeight ?? 1.25;
  const ls: number = props.letterSpacing ?? 0;
  const maxWidth: number | undefined = props.maxWidth;
  const align: string = props.align ?? 'center';
  measure.save();
  measure.letterSpacing = '0px';
  measure.fontKerning = 'normal';
  const metrics = (font: string, size: number) => {
    measure.font = font;
    const m = measure.measureText('Hg中');
    return { ascent: m.fontBoundingBoxAscent ?? size * 0.8, descent: m.fontBoundingBoxDescent ?? size * 0.2 };
  };
  const base = { font: baseFont, fontSize, ...metrics(baseFont, fontSize) };

  const runs: RunStyle[] = [];
  const gs: string[] = [];
  const gr: number[] = [];
  for (const r of runsIn) {
    const o: Record<string, any> = typeof r === 'string' ? { text: r } : r;
    const merged = { ...props };
    for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle']) if (o[k] !== undefined) merged[k] = o[k];
    const font = fontString(merged);
    const size: number = merged.fontSize ?? 64;
    const ri = runs.length;
    runs.push({ font, fontSize: size, color: o.color, ...metrics(font, size) });
    for (const g of graphemes(String(o.text ?? '').replace(/\r\n?/g, '\n'))) {
      gs.push(g);
      gr.push(ri);
    }
  }
  const segWidth = (a: number, b: number) => {
    measure.font = runs[gr[a]].font;
    return measure.measureText(gs.slice(a, b).join('')).width;
  };
  /** width of graphemes [a, b) */
  const widthOf = (a: number, b: number) => {
    let w = 0;
    let i = a;
    while (i < b) {
      let j = i;
      while (j < b && gr[j] === gr[i]) j++;
      w += segWidth(i, j);
      i = j;
    }
    return w + ls * Math.max(0, b - a - 1);
  };
  const isSpace = (i: number) => /\s/.test(gs[i]);
  const trimEnd = (a: number, b: number) => {
    while (b > a && isSpace(b - 1)) b--;
    return b;
  };

  // ---- wrap into lines (ranges of graphemes)
  const lineRanges: Array<[number, number]> = [];
  const gw = new Array<number>(gs.length).fill(0);
  let wordIndex = 0;
  let p0 = 0;
  for (let i = 0; i <= gs.length; i++) {
    if (i < gs.length && gs[i] !== '\n') continue;
    // paragraph [p0, i)
    let toks = tokenRanges(gs, p0, i);
    if (maxWidth) {
      toks = toks.flatMap(([a, b]) => {
        let s = a;
        while (s < b && isSpace(s)) s++;
        return widthOf(s, trimEnd(s, b)) > maxWidth ? Array.from({ length: b - a }, (_, k) => [a + k, a + k + 1] as [number, number]) : [[a, b] as [number, number]];
      });
    }
    let la = p0;
    let le = p0;
    for (const [a, b] of toks) {
      const hasText = (() => {
        for (let k = la; k < le; k++) if (!isSpace(k)) return true;
        return false;
      })();
      if (maxWidth && hasText && widthOf(la, trimEnd(la, b)) > maxWidth) {
        lineRanges.push([la, trimEnd(la, le)]);
        la = a;
        while (la < b && isSpace(la)) la++;
        le = b;
      } else le = b;
      const isWord = (() => {
        for (let k = a; k < b; k++) if (!isSpace(k)) return true;
        return false;
      })();
      for (let k = a; k < b; k++) gw[k] = wordIndex;
      if (isWord) wordIndex++;
    }
    lineRanges.push([la, trimEnd(la, le)]);
    p0 = i + 1;
  }

  // ---- glyph positions
  const glyphs: Glyph[] = [];
  const lines: LineInfo[] = [];
  const widths = lineRanges.map(([a, b]) => widthOf(a, b));
  let width = 0;
  for (const w of widths) width = Math.max(width, w);
  let top = 0;
  lineRanges.forEach(([a, b], li) => {
    let size = 0;
    let asc = 0;
    let desc = 0;
    for (let k = a; k < b; k++) {
      const r = runs[gr[k]];
      size = Math.max(size, r.fontSize);
      asc = Math.max(asc, r.ascent);
      desc = Math.max(desc, r.descent);
    }
    if (b <= a) {
      size = base.fontSize;
      asc = base.ascent;
      desc = base.descent;
    }
    const lh = size * lhMul;
    const lw = widths[li];
    const x0 = align === 'left' ? 0 : align === 'right' ? width - lw : (width - lw) / 2;
    const baseline = top + (lh - (asc + desc)) / 2 + asc;
    const start = glyphs.length;
    let segX = 0;
    let segStart = a;
    for (let k = a; k < b; k++) {
      if (k > a && gr[k] !== gr[k - 1]) {
        segX += segWidth(segStart, k);
        segStart = k;
      }
      measure.font = runs[gr[k]].font;
      const prefix = k > segStart ? measure.measureText(gs.slice(segStart, k).join('')).width : 0;
      const w = measure.measureText(gs[k]).width;
      glyphs.push({ ch: gs[k], x: x0 + segX + prefix + ls * (k - a), w, baseline, line: li, word: gw[k], index: glyphs.length, run: gr[k] });
    }
    lines.push({ x: x0, width: lw, baseline, top, glyphStart: start, glyphEnd: glyphs.length, height: lh });
    top += lh;
  });
  measure.restore();

  const wordCenter = new Map<string, [number, number]>();
  const spans = new Map<string, [number, number, number]>();
  for (const g of glyphs) {
    if (!/\S/.test(g.ch)) continue;
    const k = `${g.line}:${g.word}`;
    const s = spans.get(k);
    if (!s) spans.set(k, [g.x, g.x + g.w, g.line]);
    else {
      s[0] = Math.min(s[0], g.x);
      s[1] = Math.max(s[1], g.x + g.w);
    }
  }
  for (const [k, [x0, x1, li]] of spans) wordCenter.set(k, [(x0 + x1) / 2, lines[li].top + lines[li].height! / 2]);

  const height = top;
  const padding = backgroundPadding(props, fontSize);
  return {
    font: baseFont,
    fontSize,
    lineHeightPx: fontSize * lhMul,
    ascent: base.ascent,
    descent: base.descent,
    width,
    height,
    lines,
    glyphs,
    wordCount: wordIndex,
    padding,
    boxW: width + padding[1] + padding[3],
    boxH: height + padding[0] + padding[2],
    wordCenter,
    runs,
  };
}

/**
 * Ink bounds of the laid-out text in box coordinates (padding included): the union of every visible
 * glyph's actual drawn extent. Smaller than the layout box (no line-height slack, no side bearings).
 */
export function inkBounds(measure: Ctx2D, l: TextLayout): Rect | null {
  if (l.ink !== undefined) return l.ink;
  measure.save();
  measure.letterSpacing = '0px';
  measure.fontKerning = 'normal';
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let font = '';
  for (const g of l.glyphs) {
    if (!/\S/.test(g.ch)) continue;
    const f = l.runs && g.run !== undefined ? l.runs[g.run].font : l.font;
    if (f !== font) {
      measure.font = f;
      font = f;
    }
    const m = measure.measureText(g.ch);
    x0 = Math.min(x0, g.x - m.actualBoundingBoxLeft);
    x1 = Math.max(x1, g.x + m.actualBoundingBoxRight);
    y0 = Math.min(y0, g.baseline - m.actualBoundingBoxAscent);
    y1 = Math.max(y1, g.baseline + m.actualBoundingBoxDescent);
  }
  measure.restore();
  const [pt, , , pl] = l.padding;
  l.ink = x1 > x0 ? { x: x0 + pl, y: y0 + pt, w: x1 - x0, h: y1 - y0 } : null;
  return l.ink;
}
