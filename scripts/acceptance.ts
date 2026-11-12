#!/usr/bin/env node
// End-to-end acceptance checks (black-box through the CLI where possible).
// Usage: node scripts/acceptance.ts            (from the repo root; ~2 minutes)
// Writes artifacts + report.json to out/acceptance/.
import { spawnSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const outDir = path.join(root, 'out', 'acceptance');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
// keep every temp file of child processes off the system drive
process.env.TEMP = process.env.TMP = path.join(root, '.cache', 'tmp');
fs.mkdirSync(process.env.TEMP, { recursive: true });

interface Result {
  name: string;
  ok: boolean;
  detail: string;
  ms: number;
}
const results: Result[] = [];

function sh(cmd: string, args: string[], opts: { allowFail?: boolean } = {}) {
  const t = Date.now();
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  const res = { code: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '', ms: Date.now() - t };
  if (!opts.allowFail && res.code !== 0) throw new Error(`${cmd} ${args.join(' ')} -> exit ${res.code}\n${res.stderr.slice(-1500)}`);
  return res;
}
const ave = (...args: string[]) => sh(process.execPath, ['ave.mjs', ...args]);
const aveMayFail = (...args: string[]) => sh(process.execPath, ['ave.mjs', ...args], { allowFail: true });

async function step(name: string, fn: () => Promise<string> | string) {
  const t = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail, ms: Date.now() - t });
    console.log(`PASS  ${name}  (${Date.now() - t} ms)\n      ${detail.replace(/\n/g, '\n      ')}`);
  } catch (e) {
    results.push({ name, ok: false, detail: (e as Error).message, ms: Date.now() - t });
    console.log(`FAIL  ${name}\n      ${(e as Error).message.replace(/\n/g, '\n      ')}`);
  }
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function sha256File(f: string) {
  return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
}

function psnr(a: string, b: string): number {
  const r = sh('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', '[0][1]psnr', '-f', 'null', '-']);
  const m = /average:([\d.]+|inf)/.exec(r.stderr);
  assert(m, 'no psnr in ffmpeg output');
  return m[1] === 'inf' ? Infinity : parseFloat(m[1]);
}

const demo = 'examples/demo.json';
const mp4 = path.join(outDir, 'demo-1080p.mp4');
const checkTimes = [2, 4.0, 5.5, 9, 10.967, 13.5]; // includes a transition frame (4.0) and a wipe frame (10.967)
const checkFrames = checkTimes.map((t) => Math.floor(t * 30 + 1e-6));

await step('unit tests (npm test)', () => {
  const r = sh(process.execPath, ['--test', 'test/schema.test.ts', 'test/anim.test.ts', 'test/timeline.test.ts', 'test/misc.test.ts']);
  const m = /pass (\d+)[\s\S]*fail (\d+)/.exec(r.stdout);
  assert(m && m[2] === '0', r.stdout.slice(-800));
  return `${m![1]} passed, 0 failed`;
});

await step('test assets generated with ffmpeg', () => {
  sh(process.execPath, ['scripts/make-test-assets.mjs']);
  const files = fs.readdirSync('examples/assets').filter((f) => !f.startsWith('.'));
  const probe = JSON.parse(ave('probe', ...['clip-720p30.mp4', 'clip-1080p25.mp4', 'clip-vertical-60.mp4', 'clip-480p24.mp4'].map((f) => `examples/assets/${f}`), '--json').stdout);
  return `${files.length} files: ${files.join(', ')}\n` + probe.map((p: any) => `${path.basename(p.file)} ${p.width}x${p.height} ${p.fps}fps ${p.duration}s audio=${p.hasAudio}`).join('\n');
});

await step('validate demo project', () => {
  const j = JSON.parse(ave('validate', demo, '--json').stdout);
  assert(j.ok, JSON.stringify(j.errors));
  return `ok: ${j.summary.width}x${j.summary.height} ${j.summary.fps}fps ${j.summary.duration}s, warnings: ${j.warnings.length}`;
});

let renderJson: any;
await step('render demo at 1080p', () => {
  renderJson = JSON.parse(ave('render', demo, '-o', mp4, '--json').stdout);
  return `${renderJson.frames} frames in ${(renderJson.elapsedMs / 1000).toFixed(1)} s = ${renderJson.secondsPerVideoSecond} s per video second (${renderJson.renderFps} fps)`;
});

await step('ffprobe: duration, resolution, fps, audio', () => {
  const j = JSON.parse(sh('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', mp4]).stdout);
  const v = j.streams.find((s: any) => s.codec_type === 'video');
  const a = j.streams.find((s: any) => s.codec_type === 'audio');
  assert(v.width === 1920 && v.height === 1080, `size ${v.width}x${v.height}`);
  assert(v.r_frame_rate === '30/1', `fps ${v.r_frame_rate}`);
  assert(parseInt(v.nb_frames, 10) === 450, `frames ${v.nb_frames}`);
  assert(a, 'no audio stream');
  const dur = parseFloat(j.format.duration);
  assert(Math.abs(dur - 15) < 0.1, `duration ${dur}`);
  return `video ${v.codec_name} ${v.width}x${v.height} ${v.r_frame_rate} ${v.nb_frames} frames ${v.pix_fmt} ${v.color_space}; audio ${a.codec_name} ${a.sample_rate}Hz ${a.channels}ch; container ${dur}s`;
});

const framePngs: string[] = [];
const hashes1: Record<number, string> = {};
await step('`frame` export of check frames (with pixel hashes)', () => {
  const j = JSON.parse(ave('frame', demo, '--time', checkFrames.map((f) => `${f}f`).join(','), '-o', path.join(outDir, 'frame.png'), '--hash', '--json').stdout);
  for (const f of j.files) {
    framePngs.push(f.file);
    hashes1[f.frame] = f.hash;
  }
  return j.files.map((f: any) => `${path.basename(f.file)} sha256:${f.hash.slice(0, 16)}…`).join('\n') + `\n(${j.elapsedMs} ms for ${j.files.length} frames incl. browser start)`;
});

await step('render == frame (same frame decoded from the mp4, PSNR)', () => {
  const lines: string[] = [];
  let min = Infinity;
  checkFrames.forEach((f, i) => {
    const out = path.join(outDir, `mp4_f${f}.png`);
    sh('ffmpeg', ['-v', 'error', '-y', '-i', mp4, '-vf', `select=eq(n\\,${f})`, '-frames:v', '1', '-update', '1', out]);
    const p = psnr(out, framePngs[i]);
    min = Math.min(min, p);
    lines.push(`frame ${f}: PSNR ${p.toFixed(2)} dB`);
  });
  assert(min > 32, `min PSNR ${min.toFixed(2)} dB (expected > 32 dB: encoding loss only)`);
  return lines.join('\n') + `\n(min ${min.toFixed(2)} dB; x264 crf 18 + 4:2:0 chroma; >40 dB is visually identical)`;
});

await step('determinism: same frame exported twice is pixel-identical', () => {
  const a = JSON.parse(ave('frame', demo, '--time', '165f,335f', '-o', path.join(outDir, 'det-a.png'), '--hash', '--json').stdout);
  // second export in a fresh headless Chrome (no warm daemon)
  const b = JSON.parse(ave('frame', demo, '--time', '165f,335f', '-o', path.join(outDir, 'det-b.png'), '--hash', '--json', '--no-daemon').stdout);
  const lines: string[] = [];
  a.files.forEach((fa: any, i: number) => {
    const fb = b.files[i];
    assert(fa.hash === fb.hash, `frame ${fa.frame}: pixel hash differs`);
    assert(sha256File(fa.file) === sha256File(fb.file), `frame ${fa.frame}: png bytes differ`);
    assert(fa.hash === hashes1[fa.frame] || hashes1[fa.frame] === undefined, `frame ${fa.frame}: differs from the first export`);
    lines.push(`frame ${fa.frame}: pixels sha256 ${fa.hash.slice(0, 16)}… (warm daemon) == ${fb.hash.slice(0, 16)}… (fresh Chrome), png files identical`);
  });
  return lines.join('\n');
});

await step('preview page (paused) == `frame` export, pixel hash, same Chrome', async () => {
  const { launchBrowser } = await import('../src/server/browser.ts');
  const port = 4900 + Math.floor(Math.random() * 90);
  const srv = spawn(process.execPath, ['ave.mjs', 'preview', demo, '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  try {
    await new Promise<void>((res, rej) => {
      let buf = '';
      srv.stdout!.on('data', (d) => {
        buf += d;
        if (buf.includes('preview:')) res();
      });
      srv.on('exit', (c) => rej(new Error(`preview exited ${c}`)));
      setTimeout(() => rej(new Error('preview did not start')), 20000);
    });
    const browser = await launchBrowser();
    try {
      const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForFunction(() => (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
      const lines: string[] = [];
      for (const f of [60, 165, 270, 335]) {
        const h = await page.evaluate(async (fr) => {
          await (window as any).__avePreview.seekExact(fr);
          return (window as any).__avePreview.hash();
        }, f);
        const cli = hashes1[f] ?? JSON.parse(ave('frame', demo, '--time', `${f}f`, '-o', path.join(outDir, `pv_${f}.png`), '--hash', '--json').stdout).files[0].hash;
        assert(h === cli, `frame ${f}: preview ${h.slice(0, 12)} != frame ${cli.slice(0, 12)}`);
        lines.push(`frame ${f}: preview == frame (sha256 ${h.slice(0, 16)}…)`);
      }
      // playback advances and pausing returns to an exact frame
      await page.evaluate(() => (window as any).__avePreview.seekExact(0));
      await page.evaluate(() => (window as any).__avePreview.togglePlay());
      await page.waitForTimeout(1500);
      const playing = await page.evaluate(() => ({
        f: (window as any).__avePreview.frame,
        p: (window as any).__avePreview.playing,
        why: (window as any).__avePreview.lastPause,
        s: document.getElementById('status')!.textContent,
      }));
      await page.evaluate(() => (window as any).__avePreview.togglePlay());
      await page.waitForFunction(() => (window as any).__avePreview.lastExact === (window as any).__avePreview.frame, null, { timeout: 10000 });
      assert(playing.p && playing.f > 20, `playback did not advance: ${JSON.stringify(playing)}`);
      lines.push(`playback: advanced to frame ${playing.f} after 1.5 s, pause -> exact frame redrawn`);
      await page.screenshot({ path: path.join(outDir, 'preview-page.png') });
      return lines.join('\n');
    } finally {
      await browser.close();
    }
  } finally {
    srv.kill();
  }
});

await step('error reports for broken projects (exit code 1, path + expectation in message)', () => {
  const cases: Array<[string, RegExp[]]> = [
    ['typo-field.json', [/clips\[0\]\.durration: unknown field "durration" \(did you mean "duration"\?\)/, /fontsize.*did you mean "fontSize"/]],
    ['wrong-type.json', [/canvas\.width: expected number, got string "1280"/, /opacity: expected a number 0\.\.1/, /color: invalid color "blurple"/]],
    ['missing-media.json', [/clips\[0\]\.src: file not found: .*clip-720p3O\.mp4.*did you mean "\.\.\/assets\/clip-720p30\.mp4"/, /has no audio stream/]],
    ['negative-time.json', [/clips\[0\]\.start: must be >= 0, got -1/]],
    ['unknown-transition.json', [/transitionIn\.type: unknown transition type "swirl"; registered: .*crossfade/, /filters\[0\]\.type: unknown filter\/effect type "glow"/]],
    ['bad-json.json', [/invalid JSON at line 4, column 3/]],
  ];
  const lines: string[] = [];
  for (const [file, pats] of cases) {
    const r = aveMayFail('validate', `examples/errors/${file}`);
    assert(r.code === 1, `${file}: exit ${r.code}`);
    for (const p of pats) assert(p.test(r.stderr), `${file}: message not matched ${p}\n${r.stderr}`);
    lines.push(`${file}: exit 1 — ${r.stderr.split('\n')[0].slice(0, 150)}`);
  }
  // render/frame refuse invalid projects with the same messages
  const fr = aveMayFail('frame', 'examples/errors/typo-field.json', '--time', '1', '-o', path.join(outDir, 'x.png'));
  assert(fr.code === 1, `frame on invalid project exit ${fr.code}`);
  // usage errors are exit 2
  const us = aveMayFail('frame', demo, '--time', '99', '-o', path.join(outDir, 'x.png'));
  assert(us.code === 2 && /outside the project/.test(us.stderr), `usage error: exit ${us.code} ${us.stderr}`);
  lines.push(`frame on invalid project: exit 1; --time beyond the end: exit 2 (${us.stderr.trim().split('\n')[0]})`);
  return lines.join('\n');
});

await step('extensibility: the "iris" transition (1 new file + 1 line) is registered and renders', () => {
  const list = JSON.parse(ave('list', 'transitions', '--json').stdout).transitions.map((t: any) => t.name);
  assert(list.includes('iris'), 'iris not listed');
  const j = JSON.parse(ave('frame', 'examples/transitions.json', '--time', '9.0', '-o', path.join(outDir, 'iris.png'), '--json').stdout);
  return `registered transitions: ${list.join(', ')}\niris mid-transition frame: ${j.files[0].file}`;
});

await step('audio: volume keyframes duck the music by the requested amount', () => {
  const proj = {
    schemaVersion: 1,
    canvas: { width: 320, height: 180, fps: 30 },
    duration: 4,
    tracks: [
      { id: 'v', type: 'visual', clips: [{ type: 'color', color: '#000', start: 0, duration: 4 }] },
      {
        id: 'm',
        type: 'audio',
        clips: [{ type: 'audio', src: '../../examples/assets/music.mp3', start: 0, duration: 4, volume: [{ t: 0, v: 1 }, { t: 1.9, v: 1 }, { t: 2.0, v: 0.25 }] }],
      },
    ],
  };
  const pf = path.join(outDir, 'duck.json');
  fs.writeFileSync(pf, JSON.stringify(proj));
  const out = path.join(outDir, 'duck.mp4');
  ave('render', pf, '-o', out, '-q');
  const rms = (ss: number) => {
    const r = sh('ffmpeg', ['-hide_banner', '-ss', String(ss), '-t', '1.5', '-i', out, '-map', '0:a', '-af', 'astats=measure_overall=RMS_level:measure_perchannel=none', '-f', 'null', '-']);
    const m = /RMS level dB: ([-\d.]+)/.exec(r.stderr);
    assert(m, 'no RMS');
    return parseFloat(m[1]);
  };
  // compare equivalent musical material: seconds 0.25-1.75 vs 2.25-3.75 have the same chord pattern length
  const loud = rms(0.25);
  const ducked = rms(2.25);
  const diff = loud - ducked;
  assert(diff > 9 && diff < 15, `expected ~12 dB drop, got ${diff.toFixed(1)} dB`);
  return `RMS before duck ${loud.toFixed(1)} dB, after ${ducked.toFixed(1)} dB: drop ${diff.toFixed(1)} dB (volume 0.25 = -12.0 dB)`;
});

await step('preview-quality render (--preview: half size, fast encode)', () => {
  const j = JSON.parse(ave('render', demo, '-o', path.join(outDir, 'demo-preview.mp4'), '--preview', '--json').stdout);
  return `${j.width}x${j.height}, ${j.frames} frames in ${(j.elapsedMs / 1000).toFixed(1)} s = ${j.secondsPerVideoSecond} s per video second`;
});

await step('partial render (--from/--to)', () => {
  const j = JSON.parse(ave('render', demo, '-o', path.join(outDir, 'demo-part.mp4'), '--from', '10', '--to', '12', '--json').stdout);
  const d = parseFloat(sh('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path.join(outDir, 'demo-part.mp4')]).stdout);
  assert(Math.abs(d - 2) < 0.1, `duration ${d}`);
  return `2.000 s requested -> ${d}s file, ${j.frames} frames in ${(j.elapsedMs / 1000).toFixed(1)} s`;
});

await step('contact sheet', () => {
  const r = ave('frame', demo, '--sheet', '12', '-o', path.join(outDir, 'sheet.png'), '--json');
  const j = JSON.parse(r.stdout);
  return `${j.files[0].file} (${j.files[0].frames.length} frames) in ${j.elapsedMs} ms`;
});

const failed = results.filter((r) => !r.ok);
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} checks passed; report: ${path.join(outDir, 'report.json')}`);
process.exit(failed.length ? 1 : 0);
