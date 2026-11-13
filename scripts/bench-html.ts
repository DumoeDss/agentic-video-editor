// Part 1 — cost of a full-screen 1080p HTML clip: renders the same 10 s background in ONE worker — without an
// HTML clip, with the animated title of examples/html/title.html, with a static HTML card — three
// interleaved rounds each, and prints the medians: extra ms per frame, plus the clip's own timings.
// Part 2 (at the end) — the common combination: video + clip-level GPU effect + 2D filter + HTML overlays.
//   node scripts/bench-html.ts [outDir]   (other load on the machine changes absolute times: compare within a run)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.resolve(process.argv[2] ?? path.join(root, 'out', 'bench-html'));
fs.mkdirSync(out, { recursive: true });
const rel = (p: string) => path.relative(out, p).replace(/\\/g, '/');
const titleSrc = rel(path.join(root, 'examples', 'html', 'title.html'));
fs.writeFileSync(
  path.join(out, 'static.html'),
  `<style>body{font-family:"Segoe UI","Microsoft YaHei",sans-serif;color:#fff}.c{position:absolute;left:260px;top:300px;width:1400px;height:480px;border-radius:28px;background:linear-gradient(135deg,rgba(18,22,46,.85),rgba(46,16,64,.7));box-shadow:0 30px 80px rgba(0,0,0,.45)}h1{position:absolute;left:80px;top:120px;margin:0;font-size:110px}p{position:absolute;left:84px;top:300px;margin:0;font-size:40px;color:#ffb86b}</style><div class="c"><h1>静态卡片 Static card</h1><p>nothing moves: rasterized once</p></div>`,
);
const D = 10;
const N = D * 30;
const ROUNDS = 3;
const bg = [
  { id: 'sky', type: 'shape', shape: 'rect', size: [1920, 1080], start: 0, duration: D, fill: { type: 'linear', angle: 160, stops: [{ offset: 0, color: '#0d1430' }, { offset: 1, color: '#140a1e' }] } },
];
const variants: Record<string, unknown[]> = {
  none: [],
  animated: [{ id: 'title', type: 'html', src: titleSrc, start: 0, duration: D }],
  static: [{ id: 'card', type: 'html', src: 'static.html', start: 0, duration: D }],
};
const runs: Record<string, Array<{ ms: number; html?: string }>> = {};
for (let round = 0; round < ROUNDS; round++)
for (const [name, clips] of Object.entries(variants)) {
  const file = path.join(out, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, canvas: { width: 1920, height: 1080, fps: 30 }, tracks: [{ id: 'bg', type: 'visual', clips: bg }, { id: 'h', type: 'visual', clips: clips.length ? clips : [{ id: 'none', type: 'color', color: '#00000000', start: 0, duration: D }] }] }));
  const r = spawnSync(process.execPath, [path.join(root, 'ave.mjs'), 'render', file, '-o', path.join(out, `${name}.mp4`), '--parallel', '1', '--no-audio'], {
    env: { ...process.env, AVE_PROFILE: '1' },
    encoding: 'utf8',
  });
  const log = r.stderr + r.stdout;
  const start = Number(/render start at (\d+)ms/.exec(log)?.[1]);
  const end = Number(/all frames written at (\d+)ms/.exec(log)?.[1]);
  const html = /page HTML clips \(ms\): (.*)/.exec(log)?.[1];
  (runs[name] ??= []).push({ ms: end - start, html });
}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const per: Record<string, number> = {};
for (const [name, rs] of Object.entries(runs)) {
  per[name] = median(rs.map((r) => r.ms)) / N;
  console.log(`${name.padEnd(9)} ${N} frames 1080p, 1 worker: ${rs.map((r) => (r.ms / N).toFixed(1)).join(' / ')} ms/frame (median ${per[name].toFixed(1)})`);
  if (rs[0].html) console.log(`          HTML clip (last round): ${rs.at(-1)!.html}`);
}
for (const n of ['animated', 'static']) console.log(`${n} HTML clip: +${(per[n] - per.none).toFixed(1)} ms per 1080p frame (median; incl. its share of the worker's start-up)`);

// ------------------------------------------------------------------ the common combination
// A 1080p video with a clip-level GPU effect and a 2D color filter, two HTML overlays (lower third +
// chart card) on top — rendered like a user would (default workers, whole command timed) against the
// same video alone, with fresh browsers (--no-daemon, like a first render) and with the render
// daemon's warm browsers (every later render). Prints seconds per second of film (total wall time),
// the frame phase, and the machine's CPU load before the runs (other programs slow everything down).
const video = rel(path.join(root, 'examples', 'assets', 'clip-1080p25.mp4'));
const combo = (withFx: boolean) => ({
  schemaVersion: 1,
  canvas: { width: 1920, height: 1080, fps: 30 },
  tracks: [
    { id: 'plate', type: 'visual', clips: [{ id: 'bg', type: 'video', src: video, start: 0, duration: 6, muted: true, ...(withFx ? { filters: [{ type: 'softBlur' }, { type: 'brightness', value: 0.6 }] } : {}) }] },
    ...(withFx
      ? [
          {
            id: 'ui',
            type: 'visual',
            clips: [
              { id: 'chart', type: 'html', src: rel(path.join(root, 'examples', 'html', 'chart.html')), start: 0.2, duration: 5.8 },
              { id: 'lt', type: 'html', src: rel(path.join(root, 'examples', 'html', 'lower-third.html')), start: 1.2, duration: 4.2, vars: { x: 1080 } },
            ],
          },
        ]
      : []),
  ],
});
const comboRuns: Record<string, Array<{ wall: number; frames: number }>> = {};
if (process.platform === 'win32') {
  const load = spawnSync('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average'], { encoding: 'utf8' }).stdout.trim();
  console.log(`CPU load before the combination runs: ${load} %`);
}
const renderCombo = (withFx: boolean, warm: boolean) => {
  const file = path.join(out, `combo-${withFx ? 'fx' : 'plain'}.json`);
  fs.writeFileSync(file, JSON.stringify(combo(withFx)));
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(root, 'ave.mjs'), 'render', file, '-o', path.join(out, `combo-${withFx ? 'fx' : 'plain'}.mp4`), '--no-audio', ...(warm ? [] : ['--no-daemon'])], {
    env: { ...process.env, AVE_PROFILE: '1' },
    encoding: 'utf8',
  });
  const wall = Date.now() - t0;
  const log = r.stderr + r.stdout;
  const s = Number(/render start at (\d+)ms/.exec(log)?.[1]);
  const e = Number(/all frames written at (\d+)ms/.exec(log)?.[1]);
  const wm = /browsers ready \((\d+) of (\d+) warm\)/.exec(log);
  if (warm && (!wm || wm[1] !== wm[2])) console.log(`  (a "warm" run did not get warm browsers: ${wm?.[0]})`);
  return { wall, frames: e - s };
};
// start the daemon's browsers (both projects need the same kind)
renderCombo(true, true);
for (let round = 0; round < ROUNDS; round++)
  for (const [name, withFx] of [['video only', false], ['video + softBlur + brightness + 2 HTML overlays', true]] as const)
    for (const warm of [false, true]) (comboRuns[`${name}, ${warm ? 'warm browsers' : 'fresh browsers'}`] ??= []).push(renderCombo(withFx, warm));
for (const [name, rs] of Object.entries(comboRuns)) {
  const w = median(rs.map((r) => r.wall));
  const f = median(rs.map((r) => r.frames));
  console.log(`${name}: 6 s of 1080p film, default workers: ${(w / 1000).toFixed(1)} s total = ${(w / 6000).toFixed(2)} s per second of film (median of ${rs.map((r) => (r.wall / 1000).toFixed(1)).join(' / ')}); frame phase ${(f / 1000).toFixed(1)} s`);
}
