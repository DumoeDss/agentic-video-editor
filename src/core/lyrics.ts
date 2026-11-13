// Lyric text of "lyricMotion" clips: the LRC-like syntax of the text-motion engine they are drawn with
// (JIZURA; see docs/lyric-motion.md). Isomorphic: used by validation (errors with line numbers), the
// editor (line markers, rewriting a line's time stamp) and the loader.
//
//   [mm:ss.xx]lyric line        one time per line (several stamps = the line is sung several times)
//   lyric/line                  "/" = cut here           *word* = emphasis      a final "!" = hit (flash + shake)
//   lyric|note                  small annotation text    # comment              [interlude 8] = 8 s without lyrics
//   [ti:Title] [ar:Artist]      title / artist (title card)

export interface LyricLine {
  /** 1-based line number in the text */
  row: number;
  /** the line as written (trimmed) */
  raw: string;
  /** what is shown: markup removed */
  text: string;
  /** time stamps on the line, seconds (empty: the engine estimates the time) */
  times: number[];
  interlude: boolean;
}

export interface LyricIssue {
  row: number;
  severity: 'error' | 'warning';
  message: string;
}

export interface LyricCheck {
  lines: LyricLine[];
  meta: Record<string, string>;
  issues: LyricIssue[];
}

const STAMP = /^\[(\d+):(\d+(?:[.:]\d+)?)\]/;
const META = /^\[(ti|ar|al|by|offset|length|re|ve|au):(.*)\]$/i;
const INTERLUDE = /^\[\s*(間奏|间奏|interlude|instrumental|inst|간주)(?:\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:s|sec|秒|초)?)?\s*\]$/i;

export function fmtStamp(sec: number): string {
  const s = Math.max(0, sec);
  let m = Math.floor(s / 60);
  let r = Math.round((s - m * 60) * 100) / 100;
  if (r >= 60) {
    m++;
    r -= 60;
  }
  return `[${String(m).padStart(2, '0')}:${r.toFixed(2).padStart(5, '0')}]`;
}

const t2s = (m: string, s: string) => +m * 60 + parseFloat(s.replace(':', '.'));

/** Parse and check lyric text the way the engine reads it; problems carry the 1-based line number. */
export function checkLyrics(text: string): LyricCheck {
  const lines: LyricLine[] = [];
  const meta: Record<string, string> = {};
  const issues: LyricIssue[] = [];
  const rows = String(text ?? '')
    .replace(/\r/g, '')
    .split('\n');
  const err = (row: number, message: string) => issues.push({ row, severity: 'error', message });
  const warn = (row: number, message: string) => issues.push({ row, severity: 'warning', message });
  let lastTime = -Infinity;
  let lastRow = 0;
  rows.forEach((r0, i) => {
    const row = i + 1;
    const s0 = r0.trim();
    if (!s0 || s0.startsWith('#')) return;
    const mm = META.exec(s0);
    if (mm) {
      meta[mm[1].toLowerCase()] = mm[2].trim();
      if (mm[1].toLowerCase() === 'offset') warn(row, `"[offset:…]" is not applied by the engine; shift the lyrics with the clip's "offset" (seconds) instead`);
      return;
    }
    let s = s0;
    const times: number[] = [];
    for (let m = STAMP.exec(s); m; m = STAMP.exec(s)) {
      const sec = parseFloat(m[2].replace(':', '.'));
      if (sec >= 60) warn(row, `time stamp "${m[0]}": seconds should be below 60 (read as ${t2s(m[1], m[2]).toFixed(2)} s)`);
      times.push(t2s(m[1], m[2]));
      s = s.slice(m[0].length);
    }
    s = s.trim();
    // something stamp-like the engine does not read as a time: it would be shown as lyric text
    const bad = /^\[\s*\d[^\]]*\]?/.exec(s);
    if (bad) {
      err(row, `malformed time stamp "${bad[0]}" (it would be shown as lyric text); write [mm:ss.xx], e.g. [01:23.45]`);
      return;
    }
    if (INTERLUDE.test(s)) {
      lines.push({ row, raw: s0, text: '', times, interlude: true });
      if (times.length) checkOrder(times, row);
      return;
    }
    const tag = /^\[[^\]]*\]/.exec(s);
    if (tag) warn(row, `"${tag[0]}" is not a time stamp, a title/artist tag or [interlude]: it is shown as lyric text`);
    const mid = /\[\d+:\d+(?:[.:]\d+)?\]|<\d+:\d+(?:[.:]\d+)?>/.exec(s);
    if (mid) warn(row, `"${mid[0]}" in the middle of the line: only one time per line (at its start) is used; word times are not supported, it is shown as text`);
    let body = s;
    const bar = body.indexOf('|');
    if (bar >= 0) body = body.slice(0, bar).trim();
    if (/[!！]$/.test(body) && body.length > 1 && /!$/.test(body)) body = body.slice(0, -1).trim();
    const stars = (body.replace(/\*([^*]+)\*/g, '$1').match(/\*/g) ?? []).length;
    if (stars) err(row, `unclosed emphasis: ${stars === 1 ? 'a "*" has' : `${stars} "*" have`} no partner (write *word*); it would be shown as a literal *`);
    body = body.replace(/\*([^*]+)\*/g, '$1');
    if (body.includes('/')) {
      const parts = body.split('/').map((x) => x.trim());
      if (parts.some((x) => !x)) warn(row, `empty part between "/" cuts (a "/" at the start or end, or "//")`);
      const latin = parts.some((x) => /[A-Za-z]/.test(x));
      body = parts.filter(Boolean).join(latin ? ' ' : '');
    }
    if (!body) {
      if (times.length) warn(row, `a time stamp without lyric text is ignored by the engine; for an instrumental part write [interlude] or [interlude 8] (seconds)`);
      return;
    }
    lines.push({ row, raw: s0, text: body, times, interlude: false });
    if (times.length) checkOrder(times, row);
  });
  function checkOrder(times: number[], row: number) {
    for (const t of times) {
      if (t < lastTime - 1e-9) warn(row, `time ${fmtStamp(t)} is earlier than line ${lastRow} (${fmtStamp(lastTime)}); the engine sorts lines by time, so they are shown in a different order than written`);
      else if (Math.abs(t - lastTime) < 1e-9) warn(row, `same time as line ${lastRow} (${fmtStamp(t)})`);
      if (t >= lastTime) {
        lastTime = t;
        lastRow = row;
      }
    }
  }
  if (!lines.length) err(0, 'no lyric lines (every line is empty, a comment or a tag)');
  return { lines, meta, issues };
}

/**
 * The text with the `k`-th leading time stamp of line `row` (1-based) set to `sec`; a line without one
 * gets one. Everything else in the text stays as it is.
 */
export function setLineTime(text: string, row: number, sec: number, k = 0): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const rows = text.split(/\r?\n/);
  const i = row - 1;
  if (i < 0 || i >= rows.length) return text;
  const line = rows[i];
  const lead = /^\s*/.exec(line)![0];
  let rest = line.slice(lead.length);
  const stamps: string[] = [];
  for (let m = STAMP.exec(rest); m; m = STAMP.exec(rest)) {
    stamps.push(m[0]);
    rest = rest.slice(m[0].length);
  }
  if (k < stamps.length) stamps[k] = fmtStamp(sec);
  else stamps.unshift(fmtStamp(sec));
  rows[i] = lead + stamps.join('') + rest;
  return rows.join(eol);
}
