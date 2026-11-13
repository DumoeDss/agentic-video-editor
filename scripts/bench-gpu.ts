// GPU pipeline cost at 1080p: a GPU transition plus an adjustment layer with three chained effects,
// against the same frames without any GPU feature (2D crossfade, no adjustment).
//
//   node scripts/bench-gpu.ts [outDir] [--frames 60]     (AVE_GPU=software for the SwiftShader numbers)
//
// Prints per-frame draw time (renderFrame in the page) and the GPU breakdown: uploads, shader
// passes, read-backs. Uses `ave render --parallel 1` with AVE_PROFILE=1.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const outDir = path.resolve(args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--frames') ?? path.join(root, 'out', 'r7', 'bench'));
const fi = args.indexOf('--frames');
const N = fi >= 0 ? parseInt(args[fi + 1], 10) : 60;
fs.mkdirSync(outDir, { recursive: true });
const A = path.relative(outDir, path.join(root, 'examples', 'assets')).replace(/\\/g, '/') + '/';
const W = 1920;
const H = 1080;

const scene = (id: string, img: string, title: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'group',
  ...extra,
  clips: [
    { type: 'image', src: A + img, fit: 'cover' },
    { type: 'text', text: title, fontSize: 160, fontWeight: 700, color: '#ffffff', position: [W * 0.08, H * 0.75], anchor: [0, 0.5] },
  ],
});

function project(gpu: boolean) {
  const len = N / 30 + 2;
  return {
    schemaVersion: 1,
    canvas: { width: W, height: H, fps: 30 },
    tracks: [
      {
        id: 'scenes',
        type: 'visual',
        clips: [
          scene('a', 'photo-mandelbrot.jpg', 'Aurora', { start: 0, duration: len / 2 }),
          scene('b', 'photo-gradient.png', 'Borealis', { start: len / 2, duration: len / 2, transitionIn: { type: gpu ? 'crossZoom' : 'crossfade', duration: N / 30 } }),
        ],
      },
      ...(gpu
        ? [{ id: 'grade', type: 'visual', clips: [{ type: 'adjustment', start: 0, duration: len, filters: [{ type: 'bloom' }, { type: 'look', look: 'warmFilm' }, { type: 'filmGrain', amount: 0.3 }] }] }]
        : []),
    ],
  };
}

function run(name: string, gpu: boolean) {
  const file = path.join(outDir, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(project(gpu), null, 1));
  const len = N / 30 + 2;
  const from = Math.round((len / 2) * 30 - N / 2);
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(root, 'ave.mjs'), 'render', file, '-o', path.join(outDir, `${name}.mp4`), '--parallel', '1', '--from', `${from}f`, '--to', `${from + N}f`], {
    encoding: 'utf8',
    env: { ...process.env, AVE_PROFILE: '1' },
    cwd: root,
  });
  if (r.status !== 0) throw new Error(`${name}: ${r.stderr}`);
  const wall = Date.now() - t0;
  const prof = JSON.parse(/page profile \(ms\): (\{.*\})/.exec(r.stderr)?.[1] ?? '{}');
  const gs = /page GPU \(ms\): (\{.*\})/.exec(r.stderr);
  return { name, wall, drawPerFrame: prof.draw / N, readPerFrame: prof.read / N, gpu: gs ? JSON.parse(gs[1]) : null };
}

const base = run('base-2d', false);
const full = run('gpu-transition-plus-3-effects', true);
const f = (x: number) => x.toFixed(1);
const g = full.gpu;
const lines = [
  `1920x1080, ${N} frames inside the transition window, --parallel 1, ${process.env.AVE_GPU ?? 'hardware'} GPU (${g?.renderer ?? '?'})`,
  `without GPU features (2D crossfade):          draw ${f(base.drawPerFrame)} ms/frame   (render wall ${(base.wall / 1000).toFixed(1)} s)`,
  `crossZoom + adjustment [bloom, look, grain]:  draw ${f(full.drawPerFrame)} ms/frame   (render wall ${(full.wall / 1000).toFixed(1)} s)`,
  g
    ? `  GPU per frame: ${f(g.uploads / N)} uploads ${f(g.uploadMs / N)} ms, ${f(g.passes / N)} passes ${f(g.passMs / N)} ms, ${f(g.readbacks / N)} read-backs ${f(g.readMs / N)} ms; shader compiles ${g.compiles} (${f(g.compileMs)} ms once)`
    : '  (no GPU stats)',
  `  added cost of the GPU features: ${f(full.drawPerFrame - base.drawPerFrame)} ms/frame`,
];
fs.writeFileSync(path.join(outDir, `bench-${process.env.AVE_GPU ?? 'hardware'}.txt`), lines.join('\n') + '\n');
console.log(lines.join('\n'));
