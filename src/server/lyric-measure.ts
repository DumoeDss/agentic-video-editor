// What `ave lyric try --measure` measured of lyric parts: how much of the frame a part covers (its text,
// plates, backgrounds, decorations — every pixel it changes over the picture), per engine version, look
// and mode. Kept in .cache/lyric-parts/measured.json so `ave list lyric-parts --covers` can filter by it;
// nothing is measured ahead of time and nothing is guessed: a part nobody tried has no number.
import fs from 'node:fs';
import path from 'node:path';
import { cacheSubdir } from './paths.ts';

type Store = Record<string, Record<string, Record<string, number>>>;

const fileOf = () => path.join(cacheSubdir('lyric-parts'), 'measured.json');

function readStore(): Store {
  try {
    return JSON.parse(fs.readFileSync(fileOf(), 'utf8')) as Store;
  } catch {
    return {};
  }
}

/** Remember measurements: `covers` per "category:id" (0..1), for an engine version, look and mode. */
export function rememberCovers(version: string, look: string, mode: string, covers: Record<string, number>): void {
  const s = readStore();
  const v = (s[version] ??= {});
  for (const [part, c] of Object.entries(covers)) (v[part] ??= {})[`${look}|${mode}`] = Math.round(c * 1000) / 1000;
  try {
    fs.mkdirSync(path.dirname(fileOf()), { recursive: true });
    fs.writeFileSync(fileOf(), JSON.stringify(s));
  } catch {
    /* best effort */
  }
}

/** The measured coverage of each part ("category:id" → median over the looks / modes it was tried in, and how many). */
export function measuredCovers(version: string): Map<string, { covers: number; n: number }> {
  const out = new Map<string, { covers: number; n: number }>();
  for (const [part, by] of Object.entries(readStore()[version] ?? {})) {
    const xs = Object.values(by).sort((a, b) => a - b);
    if (!xs.length) continue;
    const m = xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
    out.set(part, { covers: m, n: xs.length });
  }
  return out;
}

/** "--covers >=30" style filters: a comparison with a percentage. */
export function coversFilter(spec: string): ((c: number) => boolean) | null {
  const m = /^\s*(<=|>=|<|>|=)?\s*(\d+(?:\.\d+)?)\s*%?\s*$/.exec(spec);
  if (!m) return null;
  const v = Number(m[2]) / 100;
  switch (m[1] ?? '>=') {
    case '<':
      return (c) => c < v;
    case '<=':
      return (c) => c <= v;
    case '>':
      return (c) => c > v;
    case '=':
      return (c) => Math.abs(c - v) < 0.005;
    default:
      return (c) => c >= v;
  }
}
