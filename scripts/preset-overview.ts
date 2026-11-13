// Overview of the built-in presets: every title component (and every text animation) on two kinds of
// background — dark footage and a saturated graphic — as contact sheets.
//   node scripts/preset-overview.ts [outDir] [--plate real-footage.mp4]     (default out/preset-overview)
// Dark footage: --plate, else the generated stand-in examples/assets/dark-plate.mp4 (node
// scripts/make-test-assets.mjs). Writes <outDir>/titles-dark.png, titles-vivid.png,
// text-dark.png, text-vivid.png (and the projects that make them).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { TITLE_PRESETS, TITLES_DIR } from '../src/presets/titles.ts';
import { TEXT_ANIMATIONS } from '../src/presets/text-animations.ts';

const root = path.resolve(import.meta.dirname, '..');
const outArg = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && all[i - 1] !== '--plate');
const out = path.resolve(outArg ?? path.join(root, 'out', 'preset-overview'));
fs.mkdirSync(out, { recursive: true });
const rel = (p: string) => path.relative(out, p).replace(/\\/g, '/');
// dark live action: a real clip with --plate <file> (at least 12 s), else the generated stand-in
const plateArg = process.argv.indexOf('--plate');
const plate = plateArg > 0 ? path.resolve(process.argv[plateArg + 1]) : '';
const darkSrc = plate || path.join(root, 'examples', 'assets', 'dark-plate.mp4');

const background = (kind: 'dark' | 'vivid', start: number, duration: number) =>
  kind === 'dark'
    ? [{ type: 'video', src: rel(darkSrc), start, duration, muted: true, fit: 'cover' }]
    : [
        { type: 'gradient', start, duration, gradient: { type: 'linear', angle: 135, stops: [{ offset: 0, color: '#ff2d75' }, { offset: 0.5, color: '#7c3aed' }, { offset: 1, color: '#00c2ff' }] } },
        { type: 'shape', shape: 'ellipse', start, duration, size: [900, 900], position: [1500, 260], fill: '#ffd60a', opacity: 0.85 },
        { type: 'shape', shape: 'rect', start, duration, size: [1920, 140], position: [960, 1010], fill: '#00e5a0', opacity: 0.8 },
      ];

const label = (text: string, start: number, duration: number) => ({ type: 'text', text, start, duration, fontSize: 26, fontWeight: 700, color: '#ffffff', align: 'left', anchor: [0, 0], position: [24, 20], background: { color: '#000000b0', padding: [6, 12], radius: 6 } });

function sheet(name: string, kind: 'dark' | 'vivid', segments: Array<{ id: string; duration: number; clip: Record<string, unknown>; at: number[] }>) {
  let t = 0;
  const bg: unknown[] = [];
  const fg: unknown[] = [];
  const lb: unknown[] = [];
  const at: number[] = [];
  for (const s of segments) {
    bg.push(...background(kind, t, s.duration));
    fg.push({ ...s.clip, id: `c-${s.id}`, start: t, duration: s.duration });
    lb.push(label(s.id, t, s.duration));
    for (const a of s.at) at.push(Math.round((t + a) * 1000) / 1000);
    t += s.duration;
  }
  const file = path.join(out, `${name}-${kind}.json`);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, canvas: { width: 1920, height: 1080, fps: 30, background: '#000000' }, tracks: [{ id: 'bg', type: 'visual', clips: bg }, { id: 'fg', type: 'visual', clips: fg }, { id: 'label', type: 'visual', clips: lb }] }, null, 1));
  const png = path.join(out, `${name}-${kind}.png`);
  const r = spawnSync(process.execPath, [path.join(root, 'ave.mjs'), 'frame', file, '--at', at.join(','), '--cols', String(segments[0].at.length * 2), '--width', '420', '-o', png], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr + r.stdout);
  const warnings = (r.stderr ?? '').split('\n').filter((l) => /^warning/.test(l));
  console.log(`${png}${warnings.length ? `  (${warnings.length} warnings: ${warnings.slice(0, 3).join(' | ')})` : ''}`);
}

for (const kind of ['dark', 'vivid'] as const) {
  // titles: on the way in, and settled
  sheet(
    'titles',
    kind,
    TITLE_PRESETS.map((p) => ({ id: p.id, duration: p.duration, clip: { type: 'html', src: rel(path.join(TITLES_DIR, p.id, 'clip.html')) }, at: [0.3, p.id === 'credits-roll' ? p.duration * 0.45 : Math.min(2.2, p.duration * 0.55)] })),
  );
  // text animations on a sample line: in (during, after), out (during), emphasis (during, after)
  sheet(
    'text',
    kind,
    TEXT_ANIMATIONS.map((a) => ({
      id: a.id,
      duration: 2.4,
      clip: { type: 'text', text: '文字动画 Text in motion', fontSize: 110, fontWeight: 800, color: '#ffffff', shadow: { color: '#00000080', blur: 18, offsetY: 4 }, ...a.patch },
      at: a.category === 'out' ? [2.4 - 0.45, 2.4 - 0.2] : a.category === 'in' ? [0.3, 1.6] : [0.7, 1.6],
    })),
  );
}
