// LRC files for lyric videos made of ordinary text clips (ave lrc): the lines with their times and their
// markup — "/" a break inside the line, *word* emphasis, a final "!" a hit line (決め) — and what it takes
// to read them. Lines that are not lyrics (players' JSON credits, credit lines, header tags, bare time
// stamps) are recognized by the same rules as lyric motion clips (src/core/lyrics.ts).
import { checkLyrics, fmtStamp, skippedKind, type LyricIssue, type SkippedLine } from './lyrics.ts';

export interface LrcPart {
  text: string;
  emph: boolean;
}

export interface LrcLine {
  /** 1-based line number in the file */
  row: number;
  /** the time it is sung (one entry per time stamp; the line may be sung several times) */
  time: number;
  /** display lines ("/" breaks), each a list of runs (emphasis or not) */
  rows: LrcPart[][];
  /** the whole line without markup */
  text: string;
  /** a final "!": the line is a hit */
  kime: boolean;
  /** "lyric|note": the note */
  note?: string;
  /** an [interlude] line: no lyrics from here */
  interlude: boolean;
}

export interface LrcFile {
  /** lines in time order (a line with several stamps appears once per stamp) */
  lines: LrcLine[];
  /** lines without a time stamp (their row) */
  untimed: number[];
  meta: Record<string, string>;
  skipped: SkippedLine[];
  issues: LyricIssue[];
}

const STAMP = /^\[(\d+):(\d+(?:[.:]\d+)?)\]/;

/** The markup of one line's text (after its stamps): break rows, emphasis runs, hit, note. */
export function lineMarkup(body0: string): { rows: LrcPart[][]; text: string; kime: boolean; note?: string } {
  let body = body0.trim();
  let note: string | undefined;
  const bar = body.indexOf('|');
  if (bar >= 0) {
    note = body.slice(bar + 1).trim() || undefined;
    body = body.slice(0, bar).trim();
  }
  let kime = false;
  if (body.length > 1 && /[!！]$/.test(body) && /!$/.test(body)) {
    kime = true;
    body = body.slice(0, -1).trim();
  }
  const rows = body
    .split('/')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const parts: LrcPart[] = [];
      const re = /\*([^*]+)\*/g;
      let at = 0;
      for (let m = re.exec(r); m; m = re.exec(r)) {
        if (m.index > at) parts.push({ text: r.slice(at, m.index), emph: false });
        parts.push({ text: m[1], emph: true });
        at = m.index + m[0].length;
      }
      if (at < r.length) parts.push({ text: r.slice(at), emph: false });
      return parts;
    });
  const latin = rows.some((r) => r.some((p) => /[A-Za-z]/.test(p.text)));
  const text = rows.map((r) => r.map((p) => p.text).join('')).join(latin ? ' ' : '');
  return { rows, text, kime, note };
}

/** Read an LRC file: lines with their times and markup, in time order. */
export function readLrc(text: string): LrcFile {
  const chk = checkLyrics(text);
  const rows = String(text ?? '')
    .replace(/\r/g, '')
    .split('\n');
  const lines: LrcLine[] = [];
  const untimed: number[] = [];
  for (const l of chk.lines) {
    let s = rows[l.row - 1].trim();
    while (STAMP.exec(s)) s = s.slice(STAMP.exec(s)![0].length);
    const mk = l.interlude ? { rows: [], text: '', kime: false, note: undefined } : lineMarkup(s);
    if (!l.times.length) {
      untimed.push(l.row);
      continue;
    }
    for (const t of l.times) lines.push({ row: l.row, time: t, rows: mk.rows, text: mk.text, kime: mk.kime, note: mk.note, interlude: l.interlude });
  }
  lines.sort((a, b) => a.time - b.time || a.row - b.row);
  return { lines, untimed, meta: chk.meta, skipped: chk.skipped, issues: chk.issues };
}

/** How long a line must be on screen to be read: max(0.7 s, 0.09 s per character). */
export function readingTime(text: string): number {
  const n = [...text.replace(/\s+/g, '')].length;
  return Math.max(0.7, 0.09 * n);
}

/**
 * A clean LRC: only the lyric lines (players' credits, tags and bare stamps left out), in time order,
 * stamps written [mm:ss.xx], markup kept; optional shift of every time. Comments with what was left out.
 */
export function cleanLrc(text: string, shift = 0): { text: string; lines: number; removed: SkippedLine[] } {
  const f = readLrc(text);
  const rows = String(text ?? '')
    .replace(/\r/g, '')
    .split('\n');
  const out: string[] = [];
  for (const k of ['ti', 'ar', 'al', 'by']) if (f.meta[k]) out.push(`[${k}:${f.meta[k]}]`);
  const credits = f.skipped.filter((s) => s.kind === 'credit').map((s) => s.raw.replace(/^(\[[^\]]*\])+/, '').trim());
  if (credits.length) out.push(`# ${credits.join(' / ')}`);
  for (const l of f.lines) {
    let s = rows[l.row - 1].trim();
    while (STAMP.exec(s)) s = s.slice(STAMP.exec(s)![0].length);
    out.push(`${fmtStamp(Math.max(0, l.time + shift))}${s.trim()}`);
  }
  // the end mark after the last line (a bare time stamp, "-", "♪" …): kept as "[mm:ss.xx]-" — it says when the last
  // line stops being sung (lyric motion clips show it until then)
  const lastT = Math.max(-Infinity, ...f.lines.map((l) => l.time));
  const marks = f.skipped
    .filter((s) => s.kind === 'empty' || s.kind === 'mark')
    .flatMap((s) => [...s.raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)].map((m) => Number(m[1]) * 60 + Number(m[2].replace(':', '.'))))
    .filter((t) => t > lastT + 0.3);
  if (marks.length) out.push(`${fmtStamp(Math.max(0, Math.min(...marks) + shift))}-`);
  for (const r of f.untimed) out.push(rows[r - 1].trim());
  return { text: out.join('\n') + '\n', lines: f.lines.length, removed: f.skipped };
}

export { skippedKind };
