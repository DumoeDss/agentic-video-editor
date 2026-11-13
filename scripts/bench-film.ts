// Whole-film render time of a project with GPU transitions/effects against the same film without
// them (GPU transitions → crossfade, adjustment layers and GPU filters removed), at several worker
// counts.
//   node scripts/bench-film.ts <project.json> [--workers 1,2,4] [--out dir]
// The project file is only read; its two variants are written to the out dir (default out/r7/bench-film).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../src/core/registries.ts';
import { reg } from '../src/core/hub.ts';
import { parseJsonc } from '../src/core/jsonc.ts';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const src = path.resolve(args.find((a, i) => !a.startsWith('--') && !['--workers', '--out'].includes(args[i - 1] ?? ''))!);
const outDir = path.resolve(opt('out') ?? path.join(root, 'out', 'r7', 'bench-film'));
const workers = (opt('workers') ?? '1,2,4').split(',').map((x) => parseInt(x, 10));
fs.mkdirSync(outDir, { recursive: true });

const gpuT = (t: string) => !!(reg().transitions.get(t)?.gpu || reg().transitions.get(t)?.custom);
const gpuE = (t: string) => !!(reg().effects.get(t)?.gpu || reg().effects.get(t)?.custom);
const rel = (s: string) => (path.isAbsolute(s) ? s : path.relative(outDir, path.resolve(path.dirname(src), s)).replace(/\\/g, '/'));

function rebase(c: any): any {
  if (!c || typeof c !== 'object') return c;
  if (Array.isArray(c)) return c.map(rebase);
  const o: any = {};
  for (const [k, v] of Object.entries(c)) o[k] = k === 'src' && typeof v === 'string' ? rel(v) : rebase(v);
  return o;
}
function strip(c: any): any {
  if (c.type === 'adjustment') return null;
  const o = { ...c };
  if (o.transitionIn && gpuT(o.transitionIn.type)) o.transitionIn = { type: 'crossfade', duration: o.transitionIn.duration };
  if (o.filters) o.filters = o.filters.filter((f: any) => !gpuE(f.type));
  if (o.clips) o.clips = o.clips.map(strip).filter(Boolean);
  return o;
}
const raw: any = rebase(parseJsonc(fs.readFileSync(src, 'utf8')));
const fxFile = path.join(outDir, 'with-gpu.json');
const plainFile = path.join(outDir, 'without-gpu.json');
fs.writeFileSync(fxFile, JSON.stringify(raw, null, 1));
fs.writeFileSync(plainFile, JSON.stringify({ ...raw, tracks: raw.tracks.map((t: any) => ({ ...t, clips: t.clips.map(strip).filter(Boolean) })) }, null, 1));

function render(file: string, n: number): number {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(root, 'ave.mjs'), 'render', file, '-o', file.replace('.json', `-${n}.mp4`), '--parallel', String(n)], { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  return (Date.now() - t0) / 1000;
}
const dur = JSON.parse(spawnSync(process.execPath, [path.join(root, 'ave.mjs'), 'info', fxFile, '--json'], { cwd: root, encoding: 'utf8' }).stdout).duration as number;
const lines = [`${path.basename(src)} (${dur.toFixed(1)} s film), ${os.cpus().length} CPU threads, AVE_GPU=${process.env.AVE_GPU ?? 'hardware'}`];
for (const n of workers) {
  const a = render(plainFile, n);
  const b = render(fxFile, n);
  lines.push(`  ${n} worker(s): without GPU features ${a.toFixed(1)} s (${(a / dur).toFixed(2)} s per film second), with ${b.toFixed(1)} s (${(b / dur).toFixed(2)}) → ×${(b / a).toFixed(2)}`);
  console.log(lines[lines.length - 1]);
}
fs.writeFileSync(path.join(outDir, 'result.txt'), lines.join('\n') + '\n');
console.log(lines[0]);
