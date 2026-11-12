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
}

export interface LineInfo {
  x: number;
  width: number;
  baseline: number;
  top: number;
  glyphStart: number;
  glyphEnd: number;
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
