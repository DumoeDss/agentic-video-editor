// Overview of every transition and effect: one project per kind with every entry in sequence,
// rendered as contact sheets (and optionally as short films) so all of them can be looked at at once.
//
//   node scripts/fx-overview.ts [outDir] [--video] [--only name,name] [--width 1280]
//
// Transitions: scene A (fractal photo + title) → scene B (gradient photo + shapes) with the
// transition centered on the cut; the sheet shows each one at 15/35/50/65/85 % of its window.
// Effects: the same two scenes, left without and right with the effect (an adjustment layer).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import '../src/core/registries.ts';
import { reg } from '../src/core/hub.ts';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--only', '--width'].includes(args[i - 1])));
const outDir = path.resolve(positional[0] ?? path.join(root, 'out', 'r7', 'overview'));
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const only = opt('only')?.split(',');
const W = parseInt(opt('width') ?? '1280', 10);
const H = Math.round((W * 9) / 16);
fs.mkdirSync(outDir, { recursive: true });
const A = path.relative(outDir, path.join(root, 'examples', 'assets')).replace(/\\/g, '/') + '/';
const fps = 30;

const sceneA = (id: string, dur: number, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'group',
  duration: dur,
  ...extra,
  clips: [
    { type: 'image', src: A + 'photo-mandelbrot.jpg', fit: 'cover' },
    { type: 'gradient', gradient: { type: 'linear', angle: 180, stops: [{ offset: 0.55, color: '#00000000' }, { offset: 1, color: '#000000aa' }] } },
    { type: 'text', text: 'Aurora', fontSize: 120, fontWeight: 700, color: '#ffffff', position: [W * 0.08, H * 0.78], anchor: [0, 0.5], filters: [{ type: 'dropShadow', color: '#00000088', blur: 18, offsetY: 4 }] },
  ],
});
const sceneB = (id: string, dur: number, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'group',
  duration: dur,
  ...extra,
  clips: [
    { type: 'image', src: A + 'photo-gradient.png', fit: 'cover' },
    { type: 'shape', shape: 'ellipse', size: [H * 0.42, H * 0.42], position: [W * 0.7, H * 0.42], fill: '#ffffffd0' },
    { type: 'shape', size: [W * 0.32, 14], position: [W * 0.25, H * 0.62], fill: '#1b1f2a', radius: 7 },
    { type: 'text', text: 'Borealis', fontSize: 104, fontWeight: 700, color: '#1b1f2a', position: [W * 0.08, H * 0.48], anchor: [0, 0.5] },
  ],
});
const label = (text: string, start: number, dur: number) => ({
  type: 'text',
  text,
  start,
  duration: dur,
  fontSize: 26,
  fontFamily: 'Consolas, monospace',
  color: '#ffffff',
  position: [W - 24, 30],
  anchor: [1, 0.5],
  filters: [{ type: 'dropShadow', color: '#000000cc', blur: 6 }],
});

function ave(...a: string[]) {
  const r = spawnSync(process.execPath, [path.join(root, 'ave.mjs'), ...a], { encoding: 'utf8', cwd: root, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ave ${a.join(' ')}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

// ------------------------------------------------------------------ transitions
const transitions = reg()
  .transitions.list()
  .filter((t) => !t.custom && (!only || only.includes(t.name)));
const SEG = 2.4;
const TD = 1.2;
if (transitions.length) {
  const scenes: unknown[] = [];
  const labels: unknown[] = [];
  const at: number[] = [];
  transitions.forEach((t, i) => {
    const s0 = i * 2 * SEG;
    scenes.push({ ...sceneA(`a${i}`, SEG), start: s0 });
    scenes.push({ ...sceneB(`b${i}`, SEG), start: s0 + SEG, transitionIn: { type: t.name, duration: TD } });
    labels.push(label(`${t.name}  ·  ${t.category ?? 'basic'} · ${t.gpu ? 'gpu' : '2d'}`, s0, 2 * SEG));
    const cut = s0 + SEG;
    for (const p of [0.15, 0.35, 0.5, 0.65, 0.85]) at.push(+(cut - TD / 2 + p * TD).toFixed(4));
  });
  const proj = { schemaVersion: 1, canvas: { width: W, height: H, fps }, tracks: [{ id: 'scenes', type: 'visual', clips: scenes }, { id: 'labels', type: 'visual', clips: labels }] };
  const file = path.join(outDir, 'transitions.json');
  fs.writeFileSync(file, JSON.stringify(proj, null, 1));
  const sheet = path.join(outDir, 'transitions-sheet.png');
  ave('frame', file, '--at', at.join(','), '-o', sheet, '--cols', '5', '--width', '300');
  console.log(`${transitions.length} transitions → ${sheet}`);
  if (flag('video')) {
    ave('render', file, '-o', path.join(outDir, 'transitions.mp4'), '--preview');
    console.log(`  film: ${path.join(outDir, 'transitions.mp4')}`);
  }
}

// ------------------------------------------------------------------ effects
const effects = reg()
  .effects.list()
  // (shake moves the clip and dropShadow follows its alpha: nothing to see on an adjustment layer)
  .filter((e) => !e.custom && e.name !== 'shake' && e.name !== 'dropShadow' && (!only || only.includes(e.name)));
if (effects.length) {
  const base: unknown[] = [];
  const adj: unknown[] = [];
  const labels: unknown[] = [];
  const at: number[] = [];
  const defaults: Record<string, Record<string, unknown>> = {
    brightness: { value: 1.25 },
    contrast: { value: 1.3 },
    saturation: { value: 1.6 },
    grayscale: { value: 1 },
    sepia: { value: 0.8 },
    invert: { value: 1 },
    hueRotate: { value: 90 },
    blur: { radius: 10 },
  };
  effects.forEach((e, i) => {
    const s0 = i * SEG;
    base.push(i % 2 ? { ...sceneB(`s${i}`, SEG), start: s0 } : { ...sceneA(`s${i}`, SEG), start: s0 });
    adj.push({ type: 'adjustment', start: s0 + SEG / 2, duration: SEG / 2, filters: [{ type: e.name, ...(defaults[e.name] ?? {}) }] });
    labels.push(label(`${e.name}  ·  ${e.category ?? 'basic'} · ${e.gpu ? 'gpu' : '2d'}`, s0, SEG));
    at.push(+(s0 + SEG * 0.25).toFixed(4), +(s0 + SEG * 0.75).toFixed(4));
  });
  const proj = {
    schemaVersion: 1,
    canvas: { width: W, height: H, fps },
    tracks: [
      { id: 'scenes', type: 'visual', clips: base },
      { id: 'fx', type: 'visual', clips: adj },
      { id: 'labels', type: 'visual', clips: labels },
    ],
  };
  const file = path.join(outDir, 'effects.json');
  fs.writeFileSync(file, JSON.stringify(proj, null, 1));
  const sheet = path.join(outDir, 'effects-sheet.png');
  ave('frame', file, '--at', at.join(','), '-o', sheet, '--cols', '4', '--width', '360');
  console.log(`${effects.length} effects → ${sheet} (left: original, right: with the effect)`);
  if (flag('video')) {
    ave('render', file, '-o', path.join(outDir, 'effects.mp4'), '--preview');
    console.log(`  film: ${path.join(outDir, 'effects.mp4')}`);
  }
}
