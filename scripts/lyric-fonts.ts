#!/usr/bin/env node
// Do the parts keep to a clip's "fontRoles"? Measured (the list @own-fonts in src/core/lyric-deny-lists.ts comes from
// this). The three roles are pinned to one font each; every part of a category is pinned on a test line (10
// characters, 4 s, one shot, every other category plain) and the lyric engine draws it in a page at a few moments;
// the page's font probe (src/web/lyric-adapter.ts, fonts()) gives every font it drew text with — the engine's glyph
// log and text a part writes on a canvas itself. A family that is none of the three (and not the HUD's mono face)
// is the part's own.
//
//   node scripts/lyric-fonts.ts [--roles display=tokumin,serif=shippori,body=mincho_light] [--cats layout,decor,…] [--look noir] [--seed 3] [--limit n] [-o out/fonts.json]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { TMP_DIR } from '../src/server/paths.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { locateEngine, newEngine } from '../src/server/lyric-engine.ts';
import { partsCatalog } from '../src/server/lyric-catalog.ts';
import { openSession } from '../src/cli/session.ts';
import { allClips } from '../src/core/resolve.ts';
import { fieldOf, type CatKey } from '../src/core/lyric-parts.ts';
import { probeSize } from '../src/server/lyric-readability.ts';
import { countedFamilies, familiesOf, type FontFrame } from '../src/server/lyric-fonts.ts';

const { values } = parseArgs({ options: { roles: { type: 'string' }, cats: { type: 'string' }, look: { type: 'string' }, seed: { type: 'string' }, limit: { type: 'string' }, o: { type: 'string' } } });
const CATS = (values.cats ?? 'layout,enter,hold,exit,decor,treatment,background,camera,effect,transition').split(',') as CatKey[];
const LOOK = values.look ?? 'noir';
const ROLES = Object.fromEntries((values.roles ?? 'display=tokumin,serif=shippori,body=mincho_light').split(',').map((x) => x.split('=')));
const LINE = '夜の街を歩いてゆく先';
const SPAN = 4;
const { engine } = locateEngine();
if (!engine) throw new Error('no lyric engine');
const J = newEngine(engine);
const allowed = new Set(Object.values(ROLES).map((k) => String(J.FONTS[k]?.family ?? k).replace(/"/g, '').toLowerCase()));
const cat = partsCatalog(engine);
const PLAIN: Record<string, unknown> = { layout: 'center', enter: 'cut', hold: 'still', exit: 'cut', decor: [], treatment: 'none', background: 'none', camera: 'push', effect: 'none', transitionOut: 'none' };
/** the moments (seconds into the 4-s shot) */
const MOMENTS: Record<string, number[]> = {
  layout: [1.2, 2.6],
  enter: [0.3, 1.0],
  hold: [1.5, 2.8],
  exit: [3.6, 3.85],
  decor: [1.2, 2.6],
  treatment: [1.5],
  background: [1.5],
  camera: [1.5],
  effect: [0.05, 0.15, 1.5],
  transition: [4.08, 4.25],
};

interface Row {
  part: string;
  name: string;
  /** families drawn that are none of the pinned roles (HUD left out): lyric / other characters */
  own: Array<{ family: string; weights: number[]; lyric: number; other: number; size: number; chars: string }>;
}

const results: Record<string, Row[]> = {};
const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'fonts-')));
const t0 = Date.now();
for (const k of CATS) {
  let parts = cat.parts.filter((p) => p.category === k && !(k === 'effect' || k === 'transition' ? p.id === 'none' : false));
  if (values.limit) parts = parts.slice(0, Number(values.limit));
  const step = k === 'transition' ? 2 : 1;
  const n = parts.length * step;
  const lyrics = Array.from({ length: n + 1 }, (_, i) => `[${String(Math.floor((1 + i * SPAN) / 60)).padStart(2, '0')}:${((1 + i * SPAN) % 60).toFixed(2).padStart(5, '0')}]${LINE}`).join('\n');
  const lines = parts.map((p, i) => ({ text: LINE, nth: i * step + 1, ...PLAIN, [fieldOf(k)]: k === 'decor' ? [p.id] : p.id }));
  if (k === 'transition') parts.forEach((_, i) => lines.push({ text: LINE, nth: i * step + 2, ...PLAIN } as any));
  const clip = { id: 'probe', type: 'lyricMotion', start: 0, duration: 1 + (n + 1) * SPAN, lyrics, look: LOOK, seed: Number(values.seed ?? 3), split: 'line', fx: { flash: false }, fontRoles: ROLES, lines };
  const file = path.join(dir, `${k}.json`);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, canvas: { width: 640, height: 360, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [clip] }] }));
  const ld = await loadProject(file);
  if (!ld.ok) throw new Error(`${k}: ${JSON.stringify(ld.issues.filter((i) => i.severity === 'error').slice(0, 3))}`);
  const c = [...allClips(ld.project!)].map((x) => x.clip).find((x) => x.id === 'probe')!;
  const shots = (c.props.lyricInfo.parts as any[]).filter((x) => !x.interlude);
  const [w, h] = probeSize(c.props.params.project.aspect);
  const want: Array<{ part: number; t: number }> = [];
  parts.forEach((_, i) => {
    const s0 = shots[i * step].shots[0];
    for (const at of MOMENTS[k]) want.push({ part: i, t: s0.start + at });
  });
  const session = await openSession(ld, 2);
  const frames: FontFrame[] = new Array(want.length);
  try {
    const url = ld.project!.assets[c.asset!].url;
    const chunks: number[][] = [];
    for (let i = 0; i < want.length; i += 150) chunks.push(want.slice(i, i + 150).map((_, j) => i + j));
    let next = 0;
    await Promise.all(
      session.pages.map(async (page) => {
        while (next < chunks.length) {
          const ch = chunks[next++];
          const r: FontFrame[] = await page.evaluate(async (o: any) => (await import(o.url)).fonts({ params: o.params, times: o.times, width: o.w, height: o.h }), { url, params: c.props.params, times: ch.map((i) => want[i].t), w, h });
          ch.forEach((i, j) => (frames[i] = r[j]));
          process.stderr.write(`\r${k}: ${frames.filter(Boolean).length}/${want.length}`);
        }
      }),
    );
  } finally {
    await session.close();
  }
  process.stderr.write('\n');
  results[k] = parts.map((p, i) => {
    const own = new Map<string, Row['own'][number]>();
    want.forEach((x, j) => {
      if (x.part !== i) return;
      const fr = frames[j];
      const chars = new Map<string, string>();
      for (const f of fr.fonts) {
        const fam = familiesOf({ ...fr, fonts: [f] })[0]?.family;
        if (fam) chars.set(fam.toLowerCase(), (chars.get(fam.toLowerCase()) ?? '') + f.chars);
      }
      for (const u of countedFamilies(familiesOf(fr))) {
        if (allowed.has(u.family.toLowerCase())) continue;
        const e = own.get(u.family) ?? { family: u.family, weights: [], lyric: 0, other: 0, size: 0, chars: '' };
        for (const wt of u.weights) if (!e.weights.includes(wt)) e.weights.push(wt);
        e.lyric = Math.max(e.lyric, u.lyric);
        e.other = Math.max(e.other, u.other);
        e.size = Math.max(e.size, u.size);
        for (const ch of chars.get(u.family.toLowerCase()) ?? '') if (e.chars.length < 16 && !e.chars.includes(ch)) e.chars += ch;
        own.set(u.family, e);
      }
    });
    return { part: `${k}:${p.id}`, name: p.en ?? p.name, own: [...own.values()] };
  });
}
const outFile = path.resolve(values.o ?? 'out/fonts.json');
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ engine: cat.engine.version, look: LOOK, roles: ROLES, line: LINE, span: SPAN, moments: MOMENTS, results }, null, 1));
const bad = Object.values(results).flat().filter((r) => r.own.length);
for (const r of bad) console.log(`${r.part.padEnd(28)} ${r.own.map((o) => `${o.family} ${o.weights.join('/')} (${o.lyric} lyric, ${o.other} other: ${o.chars})`).join('; ')}`);
console.log(`${bad.length} of ${Object.values(results).flat().length} parts draw a family that is none of the roles (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
console.log(outFile);
fs.rmSync(dir, { recursive: true, force: true });
