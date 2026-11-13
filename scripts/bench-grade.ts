#!/usr/bin/env node
// Cost of color grading in a whole export (docs/color.md): the same film rendered without grades,
// with a whole-film adjustment layer that grades, with one graded clip, and with both. Each variant
// is rendered `--runs` times; the minimum counts (other work on the machine only ever adds time).
//   node scripts/bench-grade.ts [--video path.mp4] [--seconds 8] [--runs 3] [--parallel n]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { video: { type: 'string' }, seconds: { type: 'string' }, runs: { type: 'string' }, parallel: { type: 'string' } } });
const video = path.resolve(values.video ?? path.join(root, 'examples', 'assets', 'clip-1080p25.mp4'));
const seconds = parseFloat(values.seconds ?? '8');
const runs = parseInt(values.runs ?? '3', 10);
const dir = path.join(root, 'out', 'bench-grade');
fs.mkdirSync(dir, { recursive: true });
process.env.TEMP = process.env.TMP = path.join(root, '.cache', 'tmp');

const primary = { type: 'primary', offset: [0.02, 0, -0.03, -0.2], contrast: 1.12, saturation: 0.9, temperature: 8, gamma: [0, 0, 0, 0.03], midtoneDetail: 0.2 };
/** a keyed layer: a qualifier with the dark-footage matte finesse and two windows (docs/color.md) */
const keyed = { type: 'primary', name: 'keyed', saturation: 1.2, temperature: -6, qualifier: { hue: { center: 230, width: 50, soft: 20 }, sat: { low: 0.1, soft: 0.05 }, denoise: 3, blur: 1.5, cleanBlack: 0.1, cleanWhite: 0.05 }, windows: [{ type: 'ellipse', center: [960, 540], radius: [700, 420], feather: 300 }, { type: 'gradient', from: [960, 1080], to: [960, 700], subtract: true }] };
const film = (clipGrade: boolean, adjGrade: boolean, keys = false) => ({
  schemaVersion: 1,
  canvas: { width: 1920, height: 1080, fps: 30 },
  tracks: [
    { id: 'v', type: 'visual', clips: [{ id: 'shot', type: 'video', src: video, start: 0, duration: seconds, muted: true, ...(clipGrade ? { grade: [primary, { type: 'primary', name: 'look', gain: [1.02, 1, 0.97, 1], saturation: 1.05 }, ...(keys ? [keyed] : [])] } : {}) }] },
    {
      id: 'g',
      type: 'visual',
      clips: [
        { id: 'title', type: 'text', text: 'Grading benchmark', fontSize: 96, fontWeight: 700, color: '#ffffff', position: [960, 900], start: 0, duration: seconds },
        { id: 'card', type: 'shape', size: [420, 240], position: [1560, 220], fill: '#ff2a6d', radius: 16, opacity: 0.85, start: 0, duration: seconds },
      ],
    },
    ...(adjGrade ? [{ id: 'grade', type: 'visual', clips: [{ id: 'film', type: 'adjustment', start: 0, duration: seconds, grade: [{ type: 'primary', contrast: 1.05, saturation: 0.95, offset: [0, 0, 0.02, 0] }] }] }] : []),
  ],
});
const variants = [
  { name: 'no grades', clip: false, adj: false },
  { name: 'whole-film adjustment layer with a grade', clip: false, adj: true },
  { name: 'one graded clip (2 layers, source domain)', clip: true, adj: false },
  { name: 'graded clip + graded adjustment layer', clip: true, adj: true },
  { name: 'graded clip + a keyed layer (qualifier, denoise, blur, 2 windows)', clip: true, adj: false, keys: true },
];
const res: Record<string, number[]> = {};
for (let r = 0; r < runs; r++) {
  for (const v of variants) {
    const f = path.join(dir, `${v.clip ? 'c' : ''}${v.adj ? 'a' : ''}${v.keys ? 'k' : ''}film.json`);
    fs.writeFileSync(f, JSON.stringify(film(v.clip, v.adj, !!v.keys), null, 1));
    const args = ['ave.mjs', 'render', f, '-o', path.join(dir, 'out.mp4'), '--no-audio', '--json', ...(values.parallel ? ['--parallel', values.parallel] : [])];
    const p = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
    if (p.status !== 0) throw new Error(`${v.name}: ${p.stderr}`);
    (res[v.name] ??= []).push(JSON.parse(p.stdout).elapsedMs);
    console.error(`run ${r + 1}/${runs}  ${v.name}: ${(JSON.parse(p.stdout).elapsedMs / 1000).toFixed(2)} s`);
  }
}
const base = Math.min(...res['no grades']);
console.log(`${path.basename(video)}, ${seconds} s at 1080p30 (${Math.round(seconds * 30)} frames), ${runs} runs each, minimum:`);
for (const v of variants) {
  const m = Math.min(...res[v.name]);
  console.log(`  ${v.name.padEnd(44)} ${(m / 1000).toFixed(2)} s   ×${(m / base).toFixed(2)}   (runs: ${res[v.name].map((x) => (x / 1000).toFixed(2)).join(', ')})`);
}
fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ video, seconds, runs, ms: res }, null, 1));
