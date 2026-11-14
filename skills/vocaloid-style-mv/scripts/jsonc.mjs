#!/usr/bin/env node
// Read an ave project (JSON with // comments and trailing commas — JSON.parse fails on it) and print it as plain
// JSON, or one field of it.
//
//   node jsonc.mjs film.json                       the whole project as JSON
//   node jsonc.mjs film.json markers.filmEnd        one field (a dotted path; numbers index arrays)
//   node jsonc.mjs film.json tracks.4.clips.0.lines
//
// In a script of your own: import { readJsonc } from '<skill>/scripts/jsonc.mjs'.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Parse JSON with comments (line and block comments) and trailing commas; strings are left alone. */
export function parseJsonc(text) {
  let o = '';
  for (let i = 0, str = false; i < text.length; i++) {
    const c = text[i];
    if (str) {
      o += c;
      if (c === '\\') o += text[++i];
      else if (c === '"') str = false;
    } else if (c === '"') (str = true), (o += c);
    else if (c === '/' && text[i + 1] === '/') while (i < text.length && text[i] !== '\n') i++;
    else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else o += c;
  }
  return JSON.parse(o.replace(/,(\s*[}\]])/g, '$1'));
}

export const readJsonc = (file) => parseJsonc(fs.readFileSync(file, 'utf8'));

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const [file, at] = process.argv.slice(2);
  if (!file) {
    console.error('usage: node jsonc.mjs <project.json> [dotted.path]');
    process.exit(2);
  }
  let v = readJsonc(file);
  for (const k of at ? at.split('.') : []) {
    if (v === undefined || v === null) break;
    v = v[/^\d+$/.test(k) ? Number(k) : k];
  }
  if (v === undefined) {
    console.error(`${file}: no ${at}`);
    process.exit(1);
  }
  console.log(JSON.stringify(v, null, 2));
}
