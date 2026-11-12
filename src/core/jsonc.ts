// JSON-with-comments parsing that keeps byte positions stable, so parse errors can
// report line:column of the original file.

export class JsonParseError extends Error {
  line: number;
  column: number;
  snippet: string;
  constructor(message: string, line: number, column: number, snippet: string) {
    super(message);
    this.line = line;
    this.column = column;
    this.snippet = snippet;
  }
}

/** Replace // and /* *\/ comments and trailing commas with spaces (same length, newlines kept). */
export function stripJsonc(src: string): string {
  const out = src.split('');
  let i = 0;
  const n = src.length;
  let inStr = false;
  while (i < n) {
    const c = src[i];
    if (inStr) {
      if (c === '\\') {
        i += 2;
        continue;
      }
      if (c === '"') inStr = false;
      i++;
      continue;
    }
    if (c === '"') {
      inStr = true;
      i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') out[i++] = ' ';
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      out[i++] = ' ';
      out[i++] = ' ';
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] !== '\n' && src[i] !== '\r') out[i] = ' ';
        i++;
      }
      if (i < n) {
        out[i++] = ' ';
        out[i++] = ' ';
      }
      continue;
    }
    if (c === ',') {
      // trailing comma: next non-space/comment char is } or ]
      let j = i + 1;
      while (j < n) {
        if (/\s/.test(src[j])) {
          j++;
          continue;
        }
        if (src[j] === '/' && src[j + 1] === '/') {
          while (j < n && src[j] !== '\n') j++;
          continue;
        }
        if (src[j] === '/' && src[j + 1] === '*') {
          j += 2;
          while (j < n && !(src[j] === '*' && src[j + 1] === '/')) j++;
          j += 2;
          continue;
        }
        break;
      }
      if (src[j] === '}' || src[j] === ']') out[i] = ' ';
    }
    i++;
  }
  return out.join('');
}

function lineCol(src: string, pos: number): { line: number; column: number } {
  let line = 1;
  let col = 1;
  for (let i = 0; i < pos && i < src.length; i++) {
    if (src[i] === '\n') {
      line++;
      col = 1;
    } else col++;
  }
  return { line, column: col };
}

export function parseJsonc(src: string): unknown {
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  const stripped = stripJsonc(src);
  try {
    return JSON.parse(stripped);
  } catch (e) {
    const msg = (e as Error).message;
    let pos = -1;
    const m1 = /position (\d+)/.exec(msg);
    const m2 = /line (\d+) column (\d+)/.exec(msg);
    let line = 0;
    let column = 0;
    if (m2) {
      line = parseInt(m2[1], 10);
      column = parseInt(m2[2], 10);
    } else if (m1) {
      pos = parseInt(m1[1], 10);
      ({ line, column } = lineCol(src, pos));
    } else if (/end of JSON input/i.test(msg)) {
      ({ line, column } = lineCol(src, src.length));
    }
    const lines = src.split('\n');
    const show = (n: number) => (n >= 1 && n <= lines.length ? `${String(n).padStart(5)} | ${lines[n - 1].replace(/\r$/, '')}` : '');
    const snippet = line > 0 ? [show(line - 1), show(line), ' '.repeat(8 + Math.max(0, column - 1)) + '^'].filter(Boolean).join('\n') : '';
    const clean = msg
      .replace(/^JSON\.parse: /, '')
      .replace(/\s*\(line \d+ column \d+\)/, '')
      .replace(/ in JSON at position \d+/, '');
    const hint = /Expected ',' or|Unexpected token|Unexpected string|Unexpected number/.test(clean)
      ? ' (usually a missing comma or bracket at the end of the previous value/line)'
      : '';
    throw new JsonParseError(`invalid JSON at line ${line}, column ${column}: ${clean}${hint}`, line, column, snippet);
  }
}
