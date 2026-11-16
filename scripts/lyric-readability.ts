#!/usr/bin/env node
// Which lyric parts keep words from being read, measured (the named lists @scramble @slow-reveal @count-in @occlude
// @smear @faint-copies in src/core/lyric-deny-lists.ts come from this). Every part of a category is pinned on a test
// line — 10 characters, 4 s, one shot, every other category plain (layout center, entrance / exit cut, hold still,
// no decoration / effect / background / transition) — and the lyric engine draws it in a page at the moments where
// that category acts; src/server/lyric-readability.ts judges each moment from the engine's own glyph log and the
// picture (characters drawn, opaque, uncovered, in reading order).
//
//   node scripts/lyric-readability.ts [--cats enter,exit,hold,decor,effect,transition,layout] [--look noir] [--limit n] [-o out/readability.json]
//
// Writes the measurements (per part: the moments and what was wrong) and prints the lists.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { TMP_DIR } from '../src/server/paths.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { locateEngine } from '../src/server/lyric-engine.ts';
import { partsCatalog } from '../src/server/lyric-catalog.ts';
import { openSession } from '../src/cli/session.ts';
import { allClips } from '../src/core/resolve.ts';
import { fieldOf, type CatKey } from '../src/core/lyric-parts.ts';
import { judgeFrame, probeSize, type ProbeFrame, type Problem } from '../src/server/lyric-readability.ts';

const { values } = parseArgs({ options: { cats: { type: 'string' }, look: { type: 'string' }, limit: { type: 'string' }, o: { type: 'string' } } });
const CATS = (values.cats ?? 'enter,exit,hold,decor,effect,transition,layout').split(',') as CatKey[];
const LOOK = values.look ?? 'noir';
const LINE = '夜の街を歩いてゆく先';
const SPAN = 4;
const { engine } = locateEngine();
if (!engine) throw new Error('no lyric engine');
const cat = partsCatalog(engine);
const PLAIN: Record<string, unknown> = { layout: 'center', enter: 'cut', hold: 'still', exit: 'cut', decor: [], treatment: 'none', background: 'none', camera: 'push', effect: 'none', transitionOut: 'none' };
/** the moments (seconds into the 4-s shot) where a category acts */
const MOMENTS: Record<string, number[]> = {
  enter: [0.15, 0.35, 0.6, 0.9, 1.3, 1.8, 2.4],
  exit: [3.45, 3.7, 3.9],
  hold: [1.5, 2.5, 3.2],
  decor: [1.5, 2.5],
  effect: [0.05, 0.15, 0.3, 1.5],
  transition: [4.08, 4.2, 4.35],
  layout: [1.5, 2.5],
};

interface Row {
  part: string;
  name: string;
  moments: Array<{ at: number; problems: Problem[] }>;
}

const results: Record<string, Row[]> = {};
const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'readability-')));
for (const k of CATS) {
  let parts = cat.parts.filter((p) => p.category === k);
  if (values.limit) parts = parts.slice(0, Number(values.limit));
  // one line per part (a transition joins two shots: its line and the next, plain)
  const step = k === 'transition' ? 2 : 1;
  const n = parts.length * step;
  const lyrics = Array.from({ length: n + 1 }, (_, i) => `[${String(Math.floor((1 + i * SPAN) / 60)).padStart(2, '0')}:${((1 + i * SPAN) % 60).toFixed(2).padStart(5, '0')}]${LINE}`).join('\n');
  const lines = parts.map((p, i) => ({ text: LINE, nth: i * step + 1, ...PLAIN, [fieldOf(k)]: k === 'decor' ? [p.id] : p.id }));
  if (k === 'transition') parts.forEach((_, i) => lines.push({ text: LINE, nth: i * step + 2, ...PLAIN } as any));
  const clip = { id: 'probe', type: 'lyricMotion', start: 0, duration: 1 + (n + 1) * SPAN, lyrics, look: LOOK, seed: 3, split: 'line', fx: { flash: false }, lines };
  const file = path.join(dir, `${k}.json`);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, canvas: { width: 640, height: 360, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [clip] }] }));
  const ld = await loadProject(file);
  if (!ld.ok) throw new Error(`${k}: ${JSON.stringify(ld.issues.filter((i) => i.severity === 'error').slice(0, 3))}`);
  const c = [...allClips(ld.project!)].map((x) => x.clip).find((x) => x.id === 'probe')!;
  const shots = (c.props.lyricInfo.parts as any[]).filter((x) => !x.interlude);
  const [w, h] = probeSize(c.props.params.project.aspect);
  const want: Array<{ part: number; at: number; t: number }> = [];
  parts.forEach((_, i) => {
    const s0 = shots[i * step].shots[0];
    for (const at of MOMENTS[k]) want.push({ part: i, at, t: s0.start + at });
  });
  const session = await openSession(ld, 2);
  const frames: ProbeFrame[] = new Array(want.length);
  try {
    const url = ld.project!.assets[c.asset!].url;
    const chunks: number[][] = [];
    for (let i = 0; i < want.length; i += 150) chunks.push(want.slice(i, i + 150).map((_, j) => i + j));
    let next = 0;
    await Promise.all(
      session.pages.map(async (page) => {
        while (next < chunks.length) {
          const ch = chunks[next++];
          const r: ProbeFrame[] = await page.evaluate(async (o: any) => (await import(o.url)).readability({ params: o.params, times: o.times, width: o.w, height: o.h }), { url, params: c.props.params, times: ch.map((i) => want[i].t), w, h });
          ch.forEach((i, j) => (frames[i] = r[j]));
          process.stderr.write(`\r${k}: ${frames.filter(Boolean).length}/${want.length}`);
        }
      }),
    );
  } finally {
    await session.close();
  }
  process.stderr.write('\n');
  results[k] = parts.map((p, i) => ({
    part: `${k}:${p.id}`,
    name: p.en ?? p.name,
    moments: want.map((x, j) => ({ x, j })).filter(({ x }) => x.part === i).map(({ x, j }) => ({ at: x.at, problems: judgeFrame(frames[j], w, h) })),
  }));
}
const outFile = path.resolve(values.o ?? 'out/readability.json');
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ engine: cat.engine.version, look: LOOK, line: LINE, span: SPAN, moments: MOMENTS, results }, null, 1));
console.log(outFile);
fs.rmSync(dir, { recursive: true, force: true });
