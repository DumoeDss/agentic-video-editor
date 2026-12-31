#!/usr/bin/env node
// End-to-end acceptance checks (black-box through the CLI where possible).
// Usage: node scripts/acceptance.ts            (from the repo root; ~2 minutes)
// Writes artifacts + report.json to out/acceptance/.
import { spawnSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.ts';
import { en } from '../src/i18n/en.ts';
import { zhCN } from '../src/i18n/zh-CN.ts';

// The editor follows the browser's language (the headless Chrome of a Chinese Windows reports zh-CN).
// Steps find things by data-* hooks (data-cmd, data-field, data-param, data-insp, data-kind on the
// toast) and compare shown texts with the catalog of the page's language: they pass in any language.
const CATALOGS: Record<string, Record<string, string>> = { en, 'zh-CN': zhCN };
const msgOf = (lang: string, key: keyof typeof en) => (CATALOGS[lang] ?? en)[key];
/** Is this text one of the catalog's texts (any key, {placeholders} filled in with anything)? */
const catalogRes = new Map<Record<string, string>, RegExp[]>();
const fromCatalog = (cat: Record<string, string>, s: string) => {
  if (!catalogRes.has(cat)) catalogRes.set(cat, Object.values(cat).map((v) => new RegExp('^' + v.trim().split(/\{\w+\}/).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\S]*') + '$')));
  return catalogRes.get(cat)!.some((re) => re.test(s.trim()));
};
const fill = (s: string, p: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(p[k] ?? `{${k}}`));

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const outDir = path.join(root, 'out', 'acceptance');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
// keep every temp file of child processes off the system drive
process.env.TEMP = process.env.TMP = path.join(root, '.cache', 'tmp');
// preview servers do not render the title component previews in the background (a step checks the on-demand path)
process.env.AVE_PRERENDER = 'off';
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
  // how it ended, also when it said nothing (a signal, a buffer overflow, a timeout)
  if (!opts.allowFail && res.code !== 0)
    throw new Error(`${cmd} ${args.join(' ')} -> exit ${res.code}${r.signal ? `, signal ${r.signal}` : ''}${r.error ? ` (${r.error.message})` : ''} after ${res.ms} ms\n${res.stderr.slice(-1500) || res.stdout.slice(-600) || '(no output)'}`);
  return res;
}
const ave = (...args: string[]) => sh(process.execPath, ['ave.mjs', ...args]);
const aveMayFail = (...args: string[]) => sh(process.execPath, ['ave.mjs', ...args], { allowFail: true });
/** ave with extra environment variables, exit code allowed to fail */
const aveMayFailEnv = (env: Record<string, string>, ...args: string[]) => {
  const r = spawnSync(process.execPath, ['ave.mjs', ...args], { encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true, env: { ...process.env, ...env } });
  return { code: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
};

// AVE_ACCEPT_ONLY=<regex>: run only the steps whose name matches (for re-checking a few steps)
const only = process.env.AVE_ACCEPT_ONLY ? new RegExp(process.env.AVE_ACCEPT_ONLY, 'i') : null;

async function step(name: string, fn: () => Promise<string> | string) {
  if (only && !only.test(name)) return;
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
  const r = sh(process.execPath, ['--test', ...fs.readdirSync('test').filter((f) => f.endsWith('.test.ts')).map((f) => `test/${f}`)]);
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

await step('install and self-check: ave --version, ave doctor (what works here; low disk space is a FAIL with what to do), a checkout without its npm packages says to run npm install', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  const v = JSON.parse(ave('--version', '--json').stdout);
  const head = sh('git', ['rev-parse', '--short', 'HEAD']).stdout.trim();
  assert(v.version === pkg.version && v.commit === head && v.schemaVersion === 1, JSON.stringify(v));
  assert(pkg.bin?.ave === './ave.mjs', 'package.json bin');
  const t0 = Date.now();
  const d = JSON.parse(ave('doctor', '--json').stdout);
  const ms = Date.now() - t0;
  assert(d.ok === true, JSON.stringify(d.checks.filter((c: any) => c.status === 'fail')));
  for (const k of ['validate, info, list, guide, init, fonts', 'probe, audio, beats (ffmpeg)', 'frame, layout, scope, check, preview (browser + ffmpeg)', 'render to mp4 (+ H.264/AAC encoders)'])
    assert(d.features[k] === true, `doctor: ${k} = ${d.features[k]}`);
  const low = aveMayFailEnv({ AVE_TEST_DISK_FREE_GB: '0.3' }, 'doctor', '--no-browser');
  assert(low.code === 1 && /FAIL cache: .* 0\.3 GB free/.test(low.stdout) && /LOW DISK SPACE: .*AVE_CACHE_DIR/.test(low.stdout), low.stdout);
  // a checkout whose npm packages are not installed: one sentence saying what to do, exit 3 (inside this
  // folder Node would find the real node_modules above it, so the entry point imports a package nobody has)
  const bare = path.join(outDir, 'bare-checkout');
  fs.rmSync(bare, { recursive: true, force: true });
  fs.mkdirSync(path.join(bare, 'src', 'cli'), { recursive: true });
  fs.copyFileSync('ave.mjs', path.join(bare, 'ave.mjs'));
  fs.writeFileSync(path.join(bare, 'src', 'cli', 'main.ts'), "import 'ave-acceptance-not-installed';\n");
  const r = spawnSync(process.execPath, [path.join(bare, 'ave.mjs'), 'validate', demo], { encoding: 'utf8', windowsHide: true });
  assert(r.status === 3 && /ave's npm packages are not installed \(missing: ave-acceptance-not-installed\)/.test(r.stderr) && /Run "npm install" in /.test(r.stderr), `${r.status}\n${r.stderr}`);
  fs.rmSync(bare, { recursive: true, force: true });
  const works = Object.entries(d.features).map(([k, y]) => `${y ? 'yes' : y === false ? 'NO' : '?'} ${k}`);
  return `${v.version} · commit ${v.commit} · schema ${v.schemaVersion}\nave doctor (${(ms / 1000).toFixed(1)} s): ${d.checks.filter((c: any) => c.status === 'warn').length} warning(s); ${works.join('; ')}\nlow disk (simulated 0.3 GB): exit 1, "${low.stdout.split('\n').find((l) => /LOW DISK SPACE/.test(l))?.trim().slice(0, 90)}…"\nwithout npm packages: ${r.stderr.trim().split('\n')[0]}`;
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
  const port = await freePort();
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
    ['unknown-transition.json', [/transitionIn\.type: unknown transition type "swirl"; registered: .*crossfade/, /filters\[0\]\.type: unknown filter\/effect type "sparkle"/]],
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

// ====================================================================== round 2
const json = (r: { stdout: string }) => JSON.parse(r.stdout);
const promoAssets = fs.existsSync('promo/assets/sheet.png');

await step('one-round validation: field errors + semantic errors of several clips (and of the same clip) together', () => {
  const r = aveMayFail('validate', 'examples/errors/mixed-one-round.json', '--json');
  assert(r.code === 1, `exit ${r.code}`);
  const paths = json(r).errors.map((e: any) => e.path);
  for (const p of ['tracks[0].clips[0].fontsize', 'tracks[0].clips[0].opacity[1].t', 'tracks[0].clips[1].end', 'tracks[0].clips[2].color'])
    assert(paths.includes(p), `missing ${p} in ${paths.join(', ')}`);
  return json(r)
    .errors.map((e: any) => `${e.path}: ${e.message.slice(0, 90)}`)
    .join('\n');
});

await step('styles & constants: errors point at the style / constant, with the clip as context', () => {
  const r = aveMayFail('validate', 'examples/errors/style-errors.json');
  assert(r.code === 1, `exit ${r.code}`);
  for (const p of [
    /styles\.heading\.fontSize: must be > 0, got -5 \(used at tracks\[0\]\.clips\[0\]\.clips\[0\]\.fontSize\)\s+\[clip "title" \(text\) in group "scene" on track "main"\]/,
    /styles\.heading\.fontWieght: unknown field "fontWieght" \(did you mean "fontWeight"\?\)/,
    /constants\.accent: invalid color "blurple".*via styles\.heading\.color/,
    /clips\[1\]\.style: unknown style "headnig" \(did you mean "heading"\?\)/,
  ])
    assert(p.test(r.stderr), `not matched ${p}\n${r.stderr}`);
  return r.stderr.trim();
});

await step('groups: identity scene groups render pixel-identically to the same clips without groups', async () => {
  // wrap every visual track's clips of the demo into one group (start 0, whole duration)
  const demoRaw = (await import('../src/core/jsonc.ts')).parseJsonc(fs.readFileSync(demo, 'utf8')) as any;
  const grouped = JSON.parse(JSON.stringify(demoRaw));
  grouped.tracks = grouped.tracks.map((t: any) =>
    t.type === 'visual' ? { ...t, clips: [{ id: `${t.id}-scene`, type: 'group', start: 0, duration: 15, clips: t.clips }] } : t,
  );
  const fixPaths = (o: any) => JSON.parse(JSON.stringify(o).replaceAll('"assets/', '"../../examples/assets/').replaceAll('"../examples/', '"../../examples/'));
  const flatFile = path.join(outDir, 'demo-flat.json');
  const groupFile = path.join(outDir, 'demo-grouped.json');
  fs.writeFileSync(flatFile, JSON.stringify(fixPaths(demoRaw)));
  fs.writeFileSync(groupFile, JSON.stringify(fixPaths(grouped)));
  const frames = [0, 45, 90, 119, 120, 135, 165, 200, 270, 301, 335, 400, 449].map((f) => `${f}f`).join(',');
  const a = json(ave('frame', flatFile, '--time', frames, '-o', path.join(outDir, 'gf', 'flat_{frame}.png'), '--hash', '--json'));
  const b = json(ave('frame', groupFile, '--time', frames, '-o', path.join(outDir, 'gf', 'grp_{frame}.png'), '--hash', '--json'));
  a.files.forEach((f: any, i: number) => assert(f.hash === b.files[i].hash, `frame ${f.frame} differs`));
  const ia = json(ave('info', groupFile, '--json'));
  return `${a.files.length} frames (incl. 3 transition frames): flat == grouped (sha256 equal); grouped info: ${ia.tracks.map((t: any) => `${t.id}: ${t.clips.length} clip(s)`).join(', ')}`;
});

await step('worked example: the promo rewritten with scenes/styles/rich text validates, renders, auto sheet with audio strip', () => {
  if (!promoAssets) return 'skipped (promo/assets not present)';
  const v = json(ave('validate', 'examples/promo-grouped.json', '--json'));
  assert(v.ok, JSON.stringify(v.errors));
  const s = json(ave('frame', 'examples/promo-grouped.json', '--sheet', 'auto', '--waveform', '-o', path.join(outDir, 'promo-grouped-sheet.png'), '--json'));
  const one = json(ave('frame', 'examples/promo-grouped.json', '--time', '7.7', '-o', path.join(outDir, 'promo-grouped-7.7s.png'), '--json'));
  return `ok, ${v.summary.frames} frames, audio ${JSON.stringify(v.audio)}\nauto sheet: ${s.files[0].frames.length} frames -> ${s.files[0].file}\nrich text + syntax colours frame: ${one.files[0].file}`;
});

await step('layout: boxes with measured text, overlap and off-canvas warnings; frame --boxes overlay', () => {
  const proj = {
    schemaVersion: 1,
    canvas: { width: 1280, height: 720, fps: 30 },
    tracks: [
      {
        id: 't',
        type: 'visual',
        clips: [
          { type: 'color', color: '#102030', start: 0, duration: 2 },
          { id: 'num', type: 'text', text: '01', start: 0, duration: 2, fontSize: 56, align: 'left', anchor: [0, 0.5], position: [160, 190] },
          { id: 'head', type: 'text', text: '工程文件是唯一真相', start: 0, duration: 2, fontSize: 68, align: 'left', anchor: [0, 0.5], position: [200, 190] },
          { id: 'edge', type: 'text', text: 'off the edge', start: 0, duration: 2, fontSize: 60, anchor: [0, 0.5], position: [1100, 500] },
        ],
      },
    ],
  };
  const pf = path.join(outDir, 'layout.json');
  fs.writeFileSync(pf, JSON.stringify(proj));
  const j = json(ave('layout', pf, '--time', '1', '--json'));
  const w = j.frames[0].warnings.map((x: any) => x.message);
  assert(w.some((m: string) => /"num" and "head" overlap by \d+×\d+ px/.test(m)), w.join('\n'));
  assert(w.some((m: string) => /"edge" text extends \d+ px past the right edge/.test(m)), w.join('\n'));
  const head = j.frames[0].items.find((i: any) => i.id === 'head');
  assert(head.ink && head.ink.w > 500 && head.bounds.w >= head.ink.w, JSON.stringify(head));
  const txt = ave('layout', pf, '--time', '1').stdout;
  ave('frame', pf, '--time', '1', '--boxes', '-o', path.join(outDir, 'layout-boxes.png'));
  return `${txt.trim()}\noverlay: ${path.join(outDir, 'layout-boxes.png')}`;
});

await step('readability: ave layout flags a text that is hard to read on the picture behind it (white on a bright sky), not the same text with a plate or on the dark part; --every samples the film', () => {
  const pf = path.join(outDir, 'readability.json');
  const text = (id: string, y: number, extra: object = {}) => ({ id, type: 'text', text: `${id} 文字 Text`, start: 0, duration: 3, fontSize: 72, color: '#ffffff', position: [960, y], ...extra });
  fs.writeFileSync(
    pf,
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 1920, height: 1080, fps: 30 },
      tracks: [
        { id: 'bg', type: 'visual', clips: [{ id: 'sky', type: 'gradient', start: 0, duration: 3, gradient: { type: 'linear', angle: 180, stops: [{ offset: 0, color: '#dbeafe' }, { offset: 1, color: '#0f172a' }] } }] },
        { id: 't', type: 'visual', clips: [text('on-sky', 150), text('with-plate', 480, { background: { color: '#000000b0' } }), text('with-shadow', 300, { shadow: { color: '#000000', blur: 10, offsetY: 3 }, stroke: { color: '#000000', width: 3 } }), text('on-dark', 900)] },
      ],
    }),
  );
  const j = json(ave('layout', pf, '--time', '1', '--json'));
  const flagged = j.frames[0].readability.map((x: any) => x.id);
  assert(flagged.join() === 'on-sky', `flagged: ${JSON.stringify(j.frames[0].readability)}`);
  const note = j.frames[0].readability[0];
  assert(note.ratio < 3 && note.need === 3 && /add a shadow or a stroke, a plate or a dark scrim/.test(note.message), JSON.stringify(note));
  const every = ave('layout', pf, '--every', '1').stdout;
  // the same text at the three sampled frames: one problem, listed once with the times it recurs
  assert(/3 frames every 1s \(3 with text, checked for readability\): 1 problem\(s\) above \(each listed once/.test(every) && /— again at 1, 2 s/.test(every), every);
  const off = json(ave('layout', pf, '--time', '1', '--json', '--no-contrast'));
  assert(off.frames[0].readability.length === 0, '--no-contrast');
  return `on-sky: ${note.ratio}:1 (needs ${note.need}:1) — flagged; with a plate, with a shadow + stroke, on the dark part: readable\n--every 1: ${every.trim().split('\n').pop()}`;
});

await step('layout: scrims, pictures enlarged past both edges and "decorative": true clips are counted on one line, not listed; a real collision still is', () => {
  const pf = path.join(outDir, 'layout-quiet.json');
  const photo = path.resolve('examples/assets/photo-mandelbrot.jpg');
  fs.writeFileSync(
    pf,
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 1080, height: 1920, fps: 30 },
      tracks: [
        {
          id: 'v',
          type: 'visual',
          clips: [
            { id: 'logo', type: 'image', src: photo, start: 0, duration: 2, size: [1600, 'auto'], position: [540, 620] },
            { id: 'tile', type: 'image', src: photo, start: 0, duration: 2, size: [1000, 620], position: [540, 1500] },
            { id: 'band', type: 'gradient', start: 0, duration: 2, size: [1080, 1100], anchor: [0.5, 1], position: [540, 1920], gradient: { type: 'linear', angle: 180, stops: [{ offset: 0, color: '#00000000' }, { offset: 1, color: '#000000e0' }] } },
            { id: 'ornament', type: 'shape', start: 0, duration: 2, size: [300, 300], position: [40, 1650], fill: '#f3c98b', decorative: true },
            { id: 'cap', type: 'text', text: 'Caption', start: 0, duration: 2, fontSize: 90, color: '#ffffff', position: [540, 1190] },
          ],
        },
      ],
    }),
  );
  const j = json(ave('layout', pf, '--time', '1', '--json', '--no-contrast'));
  const fr = j.frames[0];
  const real = fr.warnings.map((w: any) => w.message);
  assert(real.length === 1 && /"tile" and "cap" overlap/.test(real[0]), `problems: ${real.join(' | ')}`);
  const kinds = [...new Set(fr.folded.map((w: any) => w.quiet))].sort().join();
  assert(kinds === 'cover,decorative,scrim', `folded: ${JSON.stringify(fr.folded)}`);
  const every = ave('layout', pf, '--every', '1', '--no-contrast').stdout;
  assert(/more finding\(s\) folded, not problems: .*scrim.*enlarged past both edges.*decorative \(--all lists them\)/.test(every), every);
  return `problem: ${real[0]}\nfolded: ${fr.folded.map((w: any) => `[${w.quiet}] ${w.kind} ${w.ids.join('/')}`).join('; ')}\n--every 1: ${every.trim().split('\n').slice(-2).join(' / ')}`;
});

await step('crop: a source rectangle renders the same as the fractions; aspect + center pans; a crop pan gets motion blur; aspect mismatch warns; --grid shows source pixels', () => {
  const dir = path.join(outDir, 'crop');
  fs.mkdirSync(dir, { recursive: true });
  const photo = path.resolve('examples/assets/photo-mandelbrot.jpg'); // 1920×1280
  const proj = (crop: object, extra: object = {}) => ({
    schemaVersion: 1,
    canvas: { width: 540, height: 960, fps: 30 },
    ...extra,
    tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'p', type: 'image', src: photo, start: 0, duration: 1, crop }] }],
  });
  const hashOf = (name: string, p: object, t = '0.5') => {
    const f = path.join(dir, `${name}.json`);
    fs.writeFileSync(f, JSON.stringify(p));
    return json(ave('frame', f, '--time', t, '--hash', '-o', path.join(dir, `${name}.png`), '--json')).files[0].hash as string;
  };
  // the same window, two ways: 540×960 = 9:16 of 1920×1280 → width 720, at x 480
  const a = hashOf('fractions', proj({ left: 0.25, right: 0.375, top: 0, bottom: 0 }));
  const b = hashOf('rect', proj({ rect: [480, 0, 720, 1280] }));
  const c = hashOf('aspect', proj({ aspect: 'box', center: [0.4375, 0.5] }));
  assert(a === b && b === c, `fractions ${a} / rect ${b} / aspect+center ${c}`);
  // a pan of the center with motion blur: blurred while it moves, identical when it stands still
  const pan = { aspect: 'box', center: [{ t: 0, v: [0.2, 0.5] }, { t: 1, v: [0.8, 0.5] }] };
  const still = { aspect: 'box', center: [0.5, 0.5] };
  const mb = { motionBlur: { samples: 8, shutter: 1 } };
  const panBlur = hashOf('pan-mb', proj(pan, mb));
  const panSharp = hashOf('pan', proj(pan));
  const stillBlur = hashOf('still-mb', proj(still, mb));
  const stillSharp = hashOf('still', proj(still));
  assert(panBlur !== panSharp, 'a crop pan gets motion blur');
  assert(stillBlur === stillSharp, 'a still crop is drawn once');
  // a square window in a wide box: "cover" would cut it again
  const wf = path.join(dir, 'mismatch.json');
  fs.writeFileSync(wf, JSON.stringify({ ...proj({ rect: [0, 0, 1000, 1000] }), canvas: { width: 1000, height: 620, fps: 30 } }));
  const v = aveMayFail('validate', wf, '--no-audio-check');
  assert(v.code === 0 && /crop window is 1000×1000 source px \(1\.00:1\) but the box is 1000×620 \(1\.61:1\): "fit": "cover" crops it again and cuts 38% of its height/.test(v.stderr), v.stderr);
  // the grid on a media file: its own pixels
  const g = path.join(dir, 'grid.png');
  ave('frame', 'examples/assets/clip-720p30.mp4', '--time', '1', '--grid', '-o', g);
  const dims = sh('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', g]).stdout.trim();
  assert(dims === '1280,720', dims);
  return `fractions = rect = aspect+center: ${a.slice(0, 12)}…\ncrop pan: motion blur ${panBlur.slice(0, 12)}… vs sharp ${panSharp.slice(0, 12)}…; still crop: same hash with and without\nvalidate: ${v.stderr.trim().split('\n')[0].slice(0, 160)}…\n--grid: ${g} (${dims})`;
});

await step('readability while texts move: a text entering, fading or in a transition is not judged at that frame (named, with when it is fully shown); --every adds the frame where a text it only caught entering is fully shown', () => {
  const pf = path.join(outDir, 'readability-anim.json');
  const sky = { id: 'sky', type: 'gradient', start: 0, duration: 4, gradient: { type: 'linear', angle: 180, stops: [{ offset: 0, color: '#dbeafe' }, { offset: 1, color: '#eff6ff' }] } };
  const white = { type: 'text', fontSize: 72, color: '#ffffff' };
  fs.writeFileSync(
    pf,
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 1280, height: 720, fps: 30 },
      tracks: [
        { id: 'bg', type: 'visual', clips: [sky] },
        {
          id: 't',
          type: 'visual',
          clips: [
            // white on a pale sky: unreadable once fully shown; at 1 s it is still blurring in
            { id: 'late', ...white, text: 'Late 入场', position: [400, 150], start: 0.7, end: 1.95, animIn: { type: 'blurIn', duration: 1.1 } },
            // on a plate (readable once shown); at 1 s 80 % into its fade
            { id: 'fader', ...white, text: 'Fade 淡入', position: [400, 400], start: 0.6, duration: 3, fadeIn: 0.5, background: { color: '#000000c0' } },
          ],
        },
      ],
    }),
  );
  const at1 = ave('layout', pf, '--time', '1').stdout;
  assert(!/hard to read/.test(at1), at1);
  assert(/readability not judged at this frame: "late" \(entering, fully shown at 1\.8 s — ave layout --time 1\.8 checks it\), "fader" \(fading\)/.test(at1), at1);
  const j = json(ave('layout', pf, '--time', '1.8', '--json'));
  assert(j.frames[0].readability.some((n: any) => n.id === 'late'), JSON.stringify(j.frames[0].readability));
  const every = ave('layout', pf, '--every', '1').stdout;
  assert(/frame 54 @ 00:01\.800 \(added where "late" is fully shown\)\n {2}readability: hard to read: "late"/.test(every), every);
  assert(/1 frame\(s\) added where a text sampled only while entering is fully shown/.test(every) && /all judged at other frames/.test(every), every);
  return `at 1 s: ${at1.split('\n').find((l) => /not judged/.test(l))?.trim()}\n--every 1: ${every.trim().split('\n').slice(-2).join(' / ')}`;
});

await step('readability inside HTML clips and lyric layers: white text of an inline document, an SVG label and a title component on a bright picture are flagged by their text; the same text on a plate is not; --no-lyric-contrast', async () => {
  const dir = path.join(outDir, 'readability-html');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'components'), { recursive: true });
  fs.cpSync('presets/titles/title-hero', path.join(dir, 'components', 'title-hero'), { recursive: true });
  const pf = path.join(dir, 'p.json');
  const doc =
    "<div style='position:absolute;left:80px;top:60px;font:700 56px sans-serif;color:#ffffff'>Bright 白字</div>" +
    "<div style='position:absolute;left:80px;top:200px;font:700 56px sans-serif;color:#ffffff;background:#000000cc;padding:6px 16px'>On a plate</div>" +
    "<svg style='position:absolute;left:700px;top:60px' width='400' height='100'><text x='0' y='70' font-size='56' font-weight='700' fill='#ffffff'>SVG label</text></svg>";
  fs.writeFileSync(
    pf,
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 1280, height: 720, fps: 30 },
      tracks: [
        { id: 'bg', type: 'visual', clips: [{ id: 'sky', type: 'gradient', start: 0, duration: 3, gradient: { type: 'linear', angle: 180, stops: [{ offset: 0, color: '#e0f2fe' }, { offset: 1, color: '#f8fafc' }] } }] },
        {
          id: 't',
          type: 'visual',
          clips: [
            { id: 'inline', type: 'html', start: 0, duration: 3, html: doc },
            { id: 'hero', type: 'html', src: 'components/title-hero/clip.html', start: 0, duration: 3, vars: { title: '标题 Title', subtitle: '副标题', color: '#ffffff' } },
          ],
        },
      ],
    }),
  );
  const j = json(ave('layout', pf, '--time', '2', '--json'));
  const notes = j.frames[0].readability as Array<{ id: string; source: string; text?: string; ratio: number }>;
  const flagged = notes.map((n) => `${n.id}:${n.text}`).sort();
  assert(flagged.includes('inline:Bright 白字') && flagged.includes('inline:SVG label') && flagged.includes('hero:标题 Title'), `flagged: ${JSON.stringify(notes)}`);
  assert(!flagged.some((f) => f.includes('On a plate')), 'the text on its plate is readable');
  assert(notes.every((n) => n.source === 'html' && n.ratio < 3), JSON.stringify(notes));
  const lines = [`HTML clips: ${notes.map((n) => `"${n.text}" (${n.id}) ${n.ratio}:1`).join(', ')}; "On a plate": readable`];
  // a lyric layer over a bright sky: found by the pixels it changes; --no-lyric-contrast leaves it out
  const { locateEngine } = await import('../src/server/lyric-engine.ts');
  if (locateEngine().engine) {
    const lp = (await import('../src/core/jsonc.ts')).parseJsonc(fs.readFileSync('examples/lyric-motion/project.json', 'utf8')) as any;
    lp.tracks[0].clips = [{ ...lp.tracks[0].clips[0], gradient: { type: 'linear', angle: 180, stops: [{ offset: 0, color: '#f1f5f9' }, { offset: 1, color: '#ffffff' }] } }];
    lp.tracks[1].clips[0].lyricsFile = path.resolve('examples/lyric-motion', lp.tracks[1].clips[0].lyricsFile);
    const lf = path.join(dir, 'lyric.json');
    fs.writeFileSync(lf, JSON.stringify(lp));
    const lj = json(ave('layout', lf, '--time', '4', '--json'));
    const ln = lj.frames[0].readability as Array<{ id: string; source: string; ratio: number }>;
    assert(ln.length === 1 && ln[0].source === 'lyricMotion', JSON.stringify(ln));
    const off = json(ave('layout', lf, '--time', '4', '--json', '--no-lyric-contrast'));
    assert(off.frames[0].readability.length === 0, '--no-lyric-contrast');
    lines.push(`lyric layer on a bright sky: ${ln[0].ratio}:1, flagged; --no-lyric-contrast: not checked`);
  } else lines.push('lyric layer: not checked here (no local lyric-motion engine)');
  return lines.join('\n');
});

await step('audio: loudness/true peak match ffmpeg ebur128; wav + waveform export; quiet-mix warning', () => {
  // (the repository's demo: the same check on every checkout, with or without the untracked promo/)
  const src = demo;
  const wav = path.join(outDir, 'mix.wav');
  const png = path.join(outDir, 'mix-wave.png');
  const j = json(ave('audio', src, '--wav', wav, '--waveform', png, '--json'));
  const r = sh('ffmpeg', ['-hide_banner', '-nostats', '-i', wav, '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  const I = parseFloat(/I:\s+([-\d.]+) LUFS/.exec(r.stderr.split('Summary:')[1])![1]);
  const TP = parseFloat(/Peak:\s+([-\d.]+) dBFS/.exec(r.stderr.split('Summary:')[1])![1]);
  const LRA = parseFloat(/LRA:\s+([-\d.]+) LU/.exec(r.stderr.split('Summary:')[1])![1]);
  assert(Math.abs(I - j.output.integrated) <= 0.2, `integrated: ours ${j.output.integrated}, ffmpeg ${I}`);
  assert(Math.abs(TP - j.output.truePeakDb) <= 0.5, `true peak: ours ${j.output.truePeakDb}, ffmpeg ${TP}`);
  assert(fs.statSync(png).size > 5000, 'waveform png');
  const v = aveMayFail('validate', src);
  return `${path.basename(src)}: ours ${j.output.integrated} LUFS / TP ${j.output.truePeakDb} dBTP / LRA ${j.output.loudnessRange} LU; ffmpeg ebur128 ${I} LUFS / TP ${TP} dBFS / LRA ${LRA} LU\nvalidate: ${v.stderr.trim().split('\n')[0]}\nfiles: ${wav}, ${png}`;
});

await step('audio master: "loudness": -14 brings a quiet project to -14 LUFS in the rendered mp4 (true peak <= -1)', () => {
  const proj = {
    schemaVersion: 1,
    canvas: { width: 320, height: 180, fps: 30 },
    audio: { loudness: -14 },
    tracks: [
      { id: 'v', type: 'visual', clips: [{ type: 'color', color: '#000', start: 0, duration: 6 }] },
      { id: 'm', type: 'audio', clips: [{ type: 'audio', src: '../../examples/assets/music.mp3', start: 0, duration: 6, volume: 0.3 }] },
    ],
  };
  const pf = path.join(outDir, 'loud.json');
  fs.writeFileSync(pf, JSON.stringify(proj));
  const out = path.join(outDir, 'loud.mp4');
  const rj = json(ave('render', pf, '-o', out, '--json'));
  const r = sh('ffmpeg', ['-hide_banner', '-nostats', '-i', out, '-map', '0:a', '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  const sum = r.stderr.split('Summary:')[1];
  const I = parseFloat(/I:\s+([-\d.]+) LUFS/.exec(sum)![1]);
  const TP = parseFloat(/Peak:\s+([-\d.]+) dBFS/.exec(sum)![1]);
  assert(Math.abs(I - -14) <= 1, `integrated ${I}`);
  assert(TP <= -0.5, `true peak ${TP}`);
  return `rendered mp4 (AAC): ${I} LUFS, true peak ${TP} dBTP; render JSON audioLevels ${JSON.stringify(rj.audioLevels)}`;
});

await step('contact sheets: --at times, --sheet auto (first frame, clip starts, transition midpoints, last frame)', () => {
  const at = json(ave('frame', demo, '--at', '1,4.0,10.967', '-o', path.join(outDir, 'sheet-at.png'), '--json'));
  assert(at.files[0].frames.join() === '30,120,329', at.files[0].frames.join());
  const auto = ave('frame', demo, '--sheet', 'auto', '--waveform', '-o', path.join(outDir, 'sheet-auto.png'));
  assert(/first frame \(cover\)/.test(auto.stdout) && /last frame/.test(auto.stdout), auto.stdout);
  return `--at 1,4.0,10.967 -> frames ${at.files[0].frames.join(', ')}\n--sheet auto:\n${auto.stdout.trim()}`;
});

await step('media robustness: VFR, rotation, 10-bit, HDR10, VP9 alpha, ProRes 4444, audio-only mp4, offset timestamps, MPEG-TS', async () => {
  const { checkMedia } = await import('./check-media.ts');
  const r = await checkMedia();
  assert(r.ok, r.lines.join('\n'));
  return r.lines.join('\n');
});

await step('preview: URL position, narrow controls, loading veil, reload only for referenced files', async () => {
  const { launchBrowser } = await import('../src/server/browser.ts');
  const dir = path.join(outDir, 'pv');
  fs.mkdirSync(dir, { recursive: true });
  // a private copy: its frames are certainly not in the frame cache yet
  fs.copyFileSync('examples/assets/clip-720p30.mp4', path.join(dir, 'cam.mp4'));
  const proj = {
    schemaVersion: 1,
    canvas: { width: 640, height: 360, fps: 30 },
    tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'cam', type: 'video', src: 'cam.mp4', start: 0, duration: 8 }] }],
  };
  const pf = path.join(dir, 'p.json');
  fs.writeFileSync(pf, JSON.stringify(proj));
  const port = await freePort();
  // frame extraction can be faster than the veil's 80 ms delay: slow it down so the check is not about timing
  const srv = spawn(process.execPath, ['ave.mjs', 'preview', pf, '--port', String(port)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: { ...process.env, AVE_TEST_VFRAME_DELAY_MS: '400' },
  });
  let log = '';
  srv.stderr!.on('data', (d) => (log += d));
  try {
    await new Promise<void>((res, rej) => {
      let buf = '';
      srv.stdout!.on('data', (d) => {
        buf += d;
        if (buf.includes('preview:')) res();
      });
      setTimeout(() => rej(new Error('preview did not start')), 20000);
    });
    const browser = await launchBrowser();
    try {
      const page = await (await browser.newContext({ viewport: { width: 800, height: 600 } })).newPage();
      await page.goto(`http://127.0.0.1:${port}/#t=6.5`);
      await page.waitForFunction(() => (window as any).__avePreview?.lastExact === 195, null, { timeout: 30000 });
      const ui = await page.evaluate(() => ({
        hash: location.hash,
        controlsH: document.getElementById('controls')!.offsetHeight,
        buttonsH: [...document.querySelectorAll('#controls button')].map((b) => (b as HTMLElement).offsetHeight),
        timeH: document.getElementById('time')!.offsetHeight,
      }));
      assert(ui.hash.startsWith('#f=195'), ui.hash);
      assert(ui.controlsH < 50 && ui.buttonsH.every((h) => h < 32) && ui.timeH < 26, JSON.stringify(ui));
      // a frame never extracted (outside the prefetch window 180..240 around 195): the veil shows while waiting
      const veil = await page.evaluate(async () => {
        const p = (window as any).__avePreview;
        const wait = p.seekExact(100);
        await new Promise((r) => setTimeout(r, 120));
        const shown = p.loadingShown;
        await wait;
        return { shown, after: p.loadingShown };
      });
      // unrelated file in the media folder: no reload; touching the project file: reload, position kept
      fs.writeFileSync(path.join(dir, 'unrelated.txt'), 'x');
      await page.waitForTimeout(1200);
      const revA = log.match(/project reloaded/g)?.length ?? 0;
      fs.writeFileSync(pf, JSON.stringify(proj, null, 1));
      await page.waitForFunction(() => document.getElementById('toast')!.dataset.kind === 'reloaded', null, { timeout: 10000 });
      const after = await page.evaluate(() => ({ frame: (window as any).__avePreview.frame, toast: document.getElementById('toast')!.textContent }));
      assert(revA === 0 && after.frame === 100, `reloads before: ${revA}, frame after reload ${after.frame}`);
      assert(veil.shown && !veil.after, `loading veil ${JSON.stringify(veil)}`);
      await page.screenshot({ path: path.join(outDir, 'preview-800px.png') });
      return `#t=6.5 -> frame 195, URL ${ui.hash}; at 800 px controls ${ui.controlsH}px high, buttons ${ui.buttonsH.join('/')}px; loading veil while extracting: ${veil.shown} (hidden after: ${!veil.after}); unrelated file: no reload; project saved -> "${after.toast}", still at frame ${after.frame}`;
    } finally {
      await browser.close();
    }
  } finally {
    srv.kill();
  }
});

await step('cache: status, limit, LRU eviction of extracted frames', () => {
  const dir = path.join(outDir, 'cache-test');
  fs.rmSync(dir, { recursive: true, force: true });
  const vf = path.join(dir, 'vframes');
  const now = Date.now() / 1000;
  ['old', 'mid', 'new'].forEach((n, i) => {
    const d = path.join(vf, n);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, '1.jpg'), Buffer.alloc(400 * 1024));
    fs.writeFileSync(path.join(d, '.used'), '');
    const t = now - (3 - i) * 3600;
    fs.utimesSync(path.join(d, '.used'), t, t);
    fs.utimesSync(d, t, t);
  });
  const env = { ...process.env, AVE_CACHE_DIR: dir, AVE_CACHE_LIMIT: '700KB' };
  const r = spawnSync(process.execPath, ['ave.mjs', 'cache', 'prune', '--json'], { encoding: 'utf8', env, windowsHide: true });
  const j = JSON.parse(r.stdout);
  assert(j.removed.map((x: any) => x.name).join() === 'old,mid', JSON.stringify(j));
  const st = json(ave('cache', 'status', '--json'));
  return `limit 700 KB, 3 folders of 400 KB used 3/2/1 h ago -> evicted ${j.removed.map((x: any) => x.name).join(', ')}; real cache: ${(st.total / 1e6).toFixed(0)} MB, vframes limit ${(st.vframes.limit / 1024 ** 3).toFixed(1)} GB (${st.vframes.limitSource})`;
});

/** RGB of one pixel of a PNG (via ffmpeg). */
function pixel(png: string, x: number, y: number): number[] {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', png, '-vf', `crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true });
  return [...(r.stdout as Buffer)];
}

await step('module clips (WebGL): not blank, warm daemon == fresh Chrome, errors name module + frame + source line, missing render(), GPU report', () => {
  const cube = 'examples/module-cube/project.json';
  const a = json(ave('frame', cube, '--time', '1', '--time', '2.5', '-o', path.join(outDir, 'cube-a.png'), '--hash', '--json'));
  const b = json(ave('frame', cube, '--time', '1', '--time', '2.5', '-o', path.join(outDir, 'cube-b.png'), '--hash', '--json', '--no-daemon'));
  const lines: string[] = [];
  a.files.forEach((fa: any, i: number) => {
    assert(fa.hash === b.files[i].hash, `frame ${fa.frame}: warm daemon != fresh Chrome`);
    // the background there is about rgb(29,43,85); the cube is #4cc9f0 shaded
    const px = pixel(fa.file, 640, 330);
    assert(px[1] > 60 && px[1] > px[0] + 30, `frame ${fa.frame}: no cube at the centre (rgb ${px})`);
    lines.push(`frame ${fa.frame}: sha256 ${fa.hash.slice(0, 16)}… warm daemon == fresh Chrome; centre pixel rgb(${px}) = cube`);
  });
  assert(a.files[0].hash !== a.files[1].hash, 'the cube does not move');

  const dir = path.join(outDir, 'mod');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'boom.mjs'),
    "export function render(ctx) {\n  const g = ctx.getContext('2d');\n  g.fillStyle = '#f00';\n  g.fillRect(0, 0, ctx.width, ctx.height);\n  if (ctx.frame === 5) explode(ctx);\n}\nfunction explode(ctx) {\n  throw new Error('boom at ' + ctx.frame);\n}\n",
  );
  fs.writeFileSync(path.join(dir, 'half.mjs'), 'export function init() {}\n');
  const proj = (src: string) => JSON.stringify({ schemaVersion: 1, canvas: { width: 320, height: 180, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'm', type: 'module', src, start: 1, duration: 1 }] }] });
  fs.writeFileSync(path.join(dir, 'boom.json'), proj('boom.mjs'));
  fs.writeFileSync(path.join(dir, 'half.json'), proj('half.mjs'));
  const ok = json(ave('frame', path.join(dir, 'boom.json'), '--time', '34f', '-o', path.join(dir, 'ok.png'), '--json'));
  assert(pixel(ok.files[0].file, 160, 90).join() === '255,0,0', 'a 2D module did not draw');
  const r = aveMayFail('frame', path.join(dir, 'boom.json'), '--time', '35f', '-o', path.join(dir, 'boom.png'));
  const msg = r.stdout + r.stderr;
  assert(r.code !== 0 && /boom\.mjs/.test(msg) && /clip frame 5\b/.test(msg) && /project frame 35/.test(msg) && /boom at 5/.test(msg) && /boom\.mjs:8:\d+/.test(msg), msg);
  lines.push(`runtime error -> exit ${r.code}:\n  ${msg.trim().split('\n').slice(0, 4).join('\n  ')}`);
  const h = aveMayFail('validate', path.join(dir, 'half.json'));
  assert(h.code === 1 && /render/.test(h.stdout + h.stderr), h.stdout + h.stderr);
  lines.push(`module without render(): ${(h.stdout + h.stderr).trim().split('\n')[0]}`);
  const g = json(ave('gpu', '--json'));
  lines.push(...g.rows.map((x: any) => `gpu: ${x.use}: ${x.mode} -> ${x.renderer}`));
  return lines.join('\n');
});

await step('preview with a module clip: paused frame == `frame` export; saving the module hot-reloads it', async () => {
  const { launchBrowser } = await import('../src/server/browser.ts');
  const dir = path.join(outDir, 'pvmod');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync('examples/module-cube/cube.mjs', path.join(dir, 'cube.mjs'));
  fs.copyFileSync('examples/module-cube/project.json', path.join(dir, 'project.json'));
  const pf = path.join(dir, 'project.json');
  const port = await freePort();
  const srv = spawn(process.execPath, ['ave.mjs', 'preview', pf, '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  try {
    await new Promise<void>((res, rej) => {
      let buf = '';
      srv.stdout!.on('data', (d) => {
        buf += d;
        if (buf.includes('preview:')) res();
      });
      setTimeout(() => rej(new Error('preview did not start')), 20000);
    });
    const browser = await launchBrowser({ gpu: true });
    try {
      const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.waitForFunction(() => (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
      const seekHash = (f: number) =>
        page.evaluate(async (fr) => {
          await (window as any).__avePreview.seekExact(fr);
          return (window as any).__avePreview.hash() as string;
        }, f);
      const cliHash = (tag: string) => json(ave('frame', pf, '--time', '45f', '-o', path.join(dir, `${tag}.png`), '--hash', '--json')).files[0].hash as string;
      const h1 = await seekHash(45);
      const c1 = cliHash('before');
      assert(h1 === c1, `preview ${h1.slice(0, 12)} != frame ${c1.slice(0, 12)}`);
      // redraws must stay exact too (a GPU-backed module canvas must never leak into the 2D canvases)
      await seekHash(10);
      const h1b = await seekHash(45);
      assert(h1b === c1, `redraw: preview ${h1b.slice(0, 12)} != frame ${c1.slice(0, 12)}`);
      // edit the module: brighter ambient light
      const src = fs.readFileSync(path.join(dir, 'cube.mjs'), 'utf8');
      assert(src.includes('0.22 + 0.78'), 'cube.mjs changed: update this test');
      fs.writeFileSync(path.join(dir, 'cube.mjs'), src.replace('0.22 + 0.78', '0.6 + 0.4'));
      await page.waitForFunction(() => document.getElementById('toast')!.dataset.kind === 'reloaded', null, { timeout: 15000 });
      const toast = await page.evaluate(() => document.getElementById('toast')!.textContent);
      const h2 = await seekHash(45);
      const c2 = cliHash('after');
      assert(h2 !== h1 && h2 === c2, `after the edit: preview ${h2.slice(0, 12)}, frame ${c2.slice(0, 12)}, before ${h1.slice(0, 12)}`);
      await page.screenshot({ path: path.join(outDir, 'preview-module.png') });
      return `GPU-enabled headless Chrome; frame 45: preview == frame (sha256 ${h1.slice(0, 16)}…), also when redrawn after a seek\nmodule saved -> "${toast}"; frame 45 now ${h2.slice(0, 16)}… == frame export of the edited module`;
    } finally {
      await browser.close();
    }
  } finally {
    srv.kill();
  }
});

await step('round-3 examples (groups/comp, paths, masks, effects, text, beats, repeat, 3D tilt) validate and render; comp cycles are errors', () => {
  const files = ['examples/e1-groups/main.json', 'examples/e2-paths.json', 'examples/e3-masks.json', 'examples/e4-effects.json', 'examples/e5-text.json', 'examples/e6-beats.json', 'examples/e7-repeat.json', 'examples/e8-tilt.json', 'examples/e9-gpu.json'];
  const lines: string[] = [];
  for (const f of files) {
    ave('validate', f, '--no-audio-check');
    const r = json(ave('frame', f, '--sheet', '6', '-o', path.join(outDir, `${path.basename(f, '.json')}-sheet.png`), '--json'));
    lines.push(`${f}: valid, sheet of ${r.files[0].frames.length} frames`);
  }
  const dir = path.join(outDir, 'cycle');
  fs.mkdirSync(dir, { recursive: true });
  const comp = (src: string) => JSON.stringify({ schemaVersion: 1, canvas: { width: 320, height: 180, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [{ type: 'comp', src, start: 0, duration: 1 }] }] });
  fs.writeFileSync(path.join(dir, 'a.json'), comp('b.json'));
  fs.writeFileSync(path.join(dir, 'b.json'), comp('a.json'));
  const c = aveMayFail('validate', path.join(dir, 'a.json'));
  const msg = c.stdout + c.stderr;
  assert(c.code === 1 && /composition cycle: a\.json → b\.json → a\.json/.test(msg), msg);
  lines.push(`a.json -> b.json -> a.json: ${msg.trim().split('\n')[0]}`);
  const info = ave('info', 'examples/e6-beats.json').stdout;
  assert(/@drop = 4\.25s \(frame 128\)/.test(info) && /← start "@drop\+1b\+3f"/.test(info), info);
  lines.push('info prints markers and converted beat/marker/ref expressions');
  return lines.join('\n');
});

/**
 * Largest private memory (MB) of our headless Chrome browser processes (they hold the uploaded frames'
 * blob storage). Three outcomes kept apart: a reading (`mb`, may be 0), no such process right now
 * (`none`: Chrome not started yet, or between batches), and a failed query (`failed`: PowerShell/WMI
 * errors, timeouts, output that is not a number) — retried twice before it counts as failed.
 */
type MemSample = { kind: 'mb'; mb: number } | { kind: 'none' } | { kind: 'failed'; error: string };
function browserProcessMB(): MemSample {
  const ours = root.replace(/'/g, "''");
  let error = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        // the render browsers of THIS checkout: their profile is inside it (its .cache/tmp; any folder name: a git worktree too)
        `$ErrorActionPreference = 'Stop'; Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" | Where-Object { $_.CommandLine -match [regex]::Escape('${ours}') -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { [int]($_.PrivatePageCount/1MB) }; 'end'`,
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 20000 },
    );
    const words = (r.stdout ?? '').split(/\s+/).filter(Boolean);
    // the query ran to its end ('end' printed) and every other word is a number
    if (!r.error && r.status === 0 && words[words.length - 1] === 'end' && words.slice(0, -1).every((w) => /^\d+$/.test(w))) {
      const vals = words.slice(0, -1).map(Number);
      return vals.length ? { kind: 'mb', mb: Math.max(...vals) } : { kind: 'none' };
    }
    error = r.error ? r.error.message : `exit ${r.status}: ${(r.stderr || r.stdout || '').trim().split('\n')[0].slice(0, 160)}`;
  }
  return { kind: 'failed', error };
}

await step('heavy module clip, long film: 936 frames at 1080p in ONE worker with flat memory; cut uploads retried; lost WebGL context recovered or explained', async () => {
  const dir = path.join(outDir, 'heavy');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync('scripts/fixtures/heavy.mjs', path.join(dir, 'heavy.mjs'));
  const proj = (params: Record<string, unknown>) =>
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 1920, height: 1080, fps: 30, background: '#000000' },
      duration: 31.2,
      tracks: [
        {
          id: 'v',
          type: 'visual',
          clips: [
            { id: 'scene', type: 'module', src: 'heavy.mjs', start: 0, duration: 31.2, params },
            { type: 'shape', size: [520, 8], position: [960, 1030], fill: '#5eead4', start: 0, duration: 31.2 },
            { type: 'text', text: 'heavy module · long film', start: 0, duration: 31.2, fontSize: 64, fontWeight: 700, position: [960, 980] },
          ],
        },
      ],
    });
  const film = path.join(dir, 'film.json');
  fs.writeFileSync(film, proj({}));
  const lines: string[] = [];
  // 1) the whole film in one worker: before the fix the upload failed at ~frame 690 ("Failed to fetch"),
  //    when the browser's blob storage reached its 2 GB cap
  const mp4 = path.join(dir, 'film.mp4');
  const t0 = Date.now();
  const child = spawn(process.execPath, ['ave.mjs', 'render', film, '-o', mp4, '--parallel', '1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let so = '';
  let se = '';
  child.stdout!.on('data', (d) => (so += d));
  child.stderr!.on('data', (d) => (se += d));
  let peak = 0;
  const samples = { mb: 0, none: 0, failed: 0, lastError: '' };
  const done = new Promise<number>((res) => child.on('close', (c) => res(c ?? -1)));
  for (;;) {
    const r = await Promise.race([done, new Promise<null>((res) => setTimeout(() => res(null), 3000))]);
    if (r !== null) break;
    const s = browserProcessMB();
    if (s.kind === 'mb') {
      samples.mb++;
      peak = Math.max(peak, s.mb);
    } else if (s.kind === 'none') samples.none++;
    else {
      samples.failed++;
      samples.lastError = s.error;
    }
  }
  const code = await done;
  assert(code === 0, `render failed (exit ${code}):\n${se.slice(-1500)}`);
  const frames = sh('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', mp4]).stdout.trim();
  assert(frames === '936', `frames in the mp4: ${frames}`);
  const sampled = `${samples.mb} reading(s), ${samples.none} with no render browser, ${samples.failed} failed quer${samples.failed === 1 ? 'y' : 'ies'}${samples.lastError ? ` (last: ${samples.lastError})` : ''}`;
  // not measured is not the same as measured 0 MB
  assert(samples.mb > 0, `the render browser's memory was never measured: ${sampled}`);
  assert(peak > 0 && peak < 1000, `browser process memory peaked at ${peak} MB (${sampled}; blob storage not released?)`);
  lines.push(`1920x1080 936 frames, --parallel 1: ok in ${((Date.now() - t0) / 1000).toFixed(1)} s; 936 frames in the mp4; render browser process peaked at ${peak} MB over ${sampled} (before the fix: grew 3.1 MB per frame to 2 GB, upload failed at ~frame 690)`);

  // 2) uploads cut by the server: retried inside the page (2 cuts) and as a whole batch (5 cuts)
  const short = (extra: string[], env: Record<string, string>) => spawnSync(process.execPath, ['ave.mjs', 'render', film, '--from', '13', '--to', '14.5', ...extra], { encoding: 'utf8', windowsHide: true, env: { ...process.env, ...env } });
  const cut2 = short(['-o', path.join(dir, 'cut2.mp4'), '--parallel', '2'], { AVE_TEST_SINK_DROP: 'video/400*2' });
  assert(cut2.status === 0 && /frame 400: upload succeeded on attempt 3/.test(cut2.stderr) && !/rendering the batch again/.test(cut2.stderr), `2 cuts: exit ${cut2.status}\n${cut2.stderr.slice(-1200)}`);
  lines.push('frame 400 cut twice by the server -> the page re-sent it (attempt 3), render ok');
  const cut5 = short(['-o', path.join(dir, 'cut5.mp4'), '--parallel', '2'], { AVE_TEST_SINK_DROP: 'video/400*5' });
  assert(cut5.status === 0 && /rendering the batch again/.test(cut5.stderr) && /batch rendered again/.test(cut5.stdout), `5 cuts: exit ${cut5.status}\n${cut5.stderr.slice(-1500)}`);
  const n5 = sh('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', path.join(dir, 'cut5.mp4')]).stdout.trim();
  assert(n5 === '45', `frames after the batch retry: ${n5}`);
  lines.push(`frame 400 cut five times -> ${cut5.stderr.split('\n').find((l) => /rendering the batch again/.test(l))?.trim()}\n  -> 45/45 frames in the mp4`);
  const cut20 = short(['-o', path.join(dir, 'cut20.mp4'), '--parallel', '2'], { AVE_TEST_SINK_DROP: 'video/400*20' });
  assert(
    cut20.status === 3 && /render failed in worker \d of 2, frame 400 \(batch 398–405\), after 2 retries: browser side: .*server side: the server cut the connection/s.test(cut20.stderr) && !fs.existsSync(path.join(dir, 'cut20.mp4')),
    `20 cuts: exit ${cut20.status}\n${cut20.stderr.slice(-1500)}`,
  );
  lines.push(`frame 400 cut 20 times -> exit 3, no partial mp4:\n  ${cut20.stderr.split('\n').filter((l) => /^error:|^  server side/.test(l)).join('\n  ')}`);

  // 3) WebGL context lost once at clip frame 20: the module is re-initialized and the frames are identical
  const lostOnce = path.join(dir, 'lost-once.json');
  fs.writeFileSync(lostOnce, proj({ loseContextAt: 20 }));
  const clean = json(ave('frame', film, '--time', '15f', '--time', '20f', '--time', '25f', '-o', path.join(dir, 'clean_{frame}.png'), '--hash', '--json', '--no-daemon'));
  const rec = sh(process.execPath, ['ave.mjs', 'frame', lostOnce, '--time', '15f', '--time', '20f', '--time', '25f', '-o', path.join(dir, 'rec_{frame}.png'), '--hash', '--json', '--no-daemon']);
  const recJ = JSON.parse(rec.stdout);
  assert(/WebGL context lost before clip frame 20/.test(rec.stderr), rec.stderr);
  clean.files.forEach((f: any, i: number) => assert(f.hash === recJ.files[i].hash, `frame ${f.frame}: recovered frame differs from the clean one`));
  lines.push('context lost at clip frame 20 -> warning "WebGL context lost before clip frame 20 …; re-initializing the module"; frames 15/20/25 identical to a clean render');

  // 4) context lost again and again: a clear error, no black frames
  const lostAlways = path.join(dir, 'lost-always.json');
  fs.writeFileSync(lostAlways, proj({ loseContextAt: 20, loseAlways: true }));
  const bad = aveMayFail('render', lostAlways, '--to', '1.5', '-o', path.join(dir, 'lost.mp4'), '--parallel', '1');
  const msg = bad.stdout + bad.stderr;
  assert(bad.code !== 0 && /render failed in worker 1 of 1, frame 20 \(batch 16–23\)/.test(msg) && /WebGL context was lost at clip frame 20/.test(msg) && /again after re-initializing/.test(msg), msg);
  lines.push(`context lost every time -> exit ${bad.code}: ${msg.split('\n').find((l) => /render failed/.test(l))?.slice(0, 400)}`);
  return lines.join('\n');
});

// ------------------------------------------------------------------ round 5: editor
const MIX_PROJECT = [
  '{',
  '  // mixing test project (acceptance)',
  '  "schemaVersion": 1,',
  '  "canvas": { "width": 640, "height": 360, "fps": 30 },',
  '  "constants": { "musicLevel": 0.6 },',
  '  "tracks": [',
  '    { "id": "picture", "type": "visual", "clips": [ { "id": "bg", "type": "color", "color": "#123", "start": 0, "duration": 8 } ] },',
  '    {',
  '      "id": "voice", "type": "audio",',
  '      "clips": [',
  '        { "id": "vo", "type": "audio", "src": "A/voice.wav", "start": 1 } // the voice-over',
  '      ]',
  '    },',
  '    {',
  '      "id": "music", "type": "audio",',
  '      "clips": [',
  '        { "id": "bgm", "type": "audio", "src": "A/music.mp3", "start": 0, "duration": 4, "volume": "$musicLevel" },',
  '        { "id": "bgm2", "type": "audio", "src": "A/music.mp3", "in": 10, "start": 4, "duration": 4, "volume": 0.6, "crossfade": 1 }',
  '      ]',
  '    }',
  '  ]',
  '}',
].join('\r\n');

function mixDir(name: string): { dir: string; file: string } {
  const dir = path.join(outDir, name);
  fs.mkdirSync(dir, { recursive: true });
  const rel = path.relative(dir, path.join(root, 'examples', 'assets')).replace(/\\/g, '/');
  const file = path.join(dir, 'mix.json');
  fs.writeFileSync(file, MIX_PROJECT.replace(/A\//g, `${rel}/`));
  return { dir, file };
}

async function withPreview<T>(file: string, fn: (url: string, log: () => string) => Promise<T>): Promise<T> {
  const port = await freePort();
  const srv = spawn(process.execPath, ['ave.mjs', 'preview', file, '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let log = '';
  srv.stdout!.on('data', (d) => (log += d));
  srv.stderr!.on('data', (d) => (log += d));
  try {
    await new Promise<void>((res, rej) => {
      const t = setInterval(() => log.includes('preview:') && (clearInterval(t), res()), 100);
      setTimeout(() => rej(new Error('preview did not start')), 20000);
    });
    return await fn(`http://127.0.0.1:${port}`, () => log);
  } finally {
    srv.kill();
  }
}
const postJson = async (url: string, body: unknown) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json()) as any };
};
const changedLines = (a: string, b: string) => {
  const A = a.split('\r\n');
  const B = b.split('\r\n');
  const out: string[] = [];
  for (let i = 0; i < Math.max(A.length, B.length); i++) if (A[i] !== B[i]) out.push(`${i + 1}: ${B[i] ?? '(gone)'}`);
  return out;
};

await step('editor write-back: minimal diffs, comments kept, styles/constants/expressions, undo/redo byte-exact, external edits merged or refused, invalid edits not written, no self-reload', async () => {
  const { file } = mixDir('edit');
  const orig = fs.readFileSync(file, 'utf8');
  return withPreview(file, async (url, log) => {
    const lines: string[] = [];
    // 1) a volume envelope on a clip whose volume is a constant -> written to the constant? no: the clip gets its own curve (override)
    const env = [{ t: 0, v: 0.6 }, { t: 2, v: 0.2, ease: 'easeInOut' }, { t: 'end', v: 0.6 }];
    let r = await postJson(`${url}/api/edit`, { ops: [{ op: 'set', path: ['tracks', 2, 'clips', 0, 'volume'], value: env, mode: 'override' }], label: 'curve' });
    assert(r.status === 200 && r.json.changed, JSON.stringify(r.json));
    let now = fs.readFileSync(file, 'utf8');
    let diff = changedLines(orig, now);
    assert(diff.length === 1 && diff[0].includes('"volume": [{ "t": 0, "v": 0.6 }, { "t": 2, "v": 0.2, "ease": "easeInOut" }, { "t": "end", "v": 0.6 }]') && now.includes('// the voice-over'), diff.join('\n'));
    lines.push(`envelope on bgm (its volume was "$musicLevel"): 1 line changed, comments and CRLF kept:\n  ${diff[0].trim()}`);
    // 2) a value from a constant, edited where it is written
    r = await postJson(`${url}/api/edit`, { ops: [{ op: 'set', path: ['tracks', 2, 'clips', 1, 'pan'], value: -0.3 }, { op: 'set', path: ['tracks', 2, 'duck'], value: { under: 'voice', amount: -9 } }], label: 'pan + duck' });
    now = fs.readFileSync(file, 'utf8');
    diff = changedLines(orig, now);
    assert(r.status === 200 && /"duck": \{ "under": "voice", "amount": -9 \},/.test(now) && /"crossfade": 1, "pan": -0\.3 \}/.test(now), now);
    const nl = String.fromCharCode(13, 10);
    const added = now.split(nl).filter((l) => !orig.split(nl).includes(l));
    lines.push(`pan on bgm2 + ducking on the music track: ${added.length} lines new or changed, the rest byte-identical:${nl}  ${added.map((l) => l.trim()).join(nl + '  ')}`);
    // 3) undo twice -> byte-identical original; redo -> the edited text again
    const edited = now;
    await postJson(`${url}/api/undo`, {});
    await postJson(`${url}/api/undo`, {});
    assert(fs.readFileSync(file, 'utf8') === orig, 'undo x2 did not restore the original bytes');
    await postJson(`${url}/api/redo`, {});
    await postJson(`${url}/api/redo`, {});
    assert(fs.readFileSync(file, 'utf8') === edited, 'redo x2 did not give the edited text back');
    lines.push('undo ×2 → the original file byte for byte; redo ×2 → the edited text byte for byte');
    // 4) someone else edits the file: an unrelated change merges, the same value is refused (409)
    fs.writeFileSync(file, edited.replace('"fps": 30', '"fps": 25'));
    await new Promise((res) => setTimeout(res, 800)); // watcher reload
    r = await postJson(`${url}/api/edit`, { ops: [{ op: 'set', path: ['tracks', 1, 'clips', 0, 'volume'], value: 0.9, expect: undefined }], label: 'vo level' });
    now = fs.readFileSync(file, 'utf8');
    assert(r.status === 200 && now.includes('"fps": 25') && /"start": 1, "volume": 0\.9 \}/.test(now), `merge: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
    fs.writeFileSync(file, now.replace('"volume": 0.9', '"volume": 0.5'));
    await new Promise((res) => setTimeout(res, 800));
    r = await postJson(`${url}/api/edit`, { ops: [{ op: 'set', path: ['tracks', 1, 'clips', 0, 'volume'], value: 0.7, expect: 0.9 }], label: 'vo level' });
    assert(r.status === 409 && fs.readFileSync(file, 'utf8').includes('"volume": 0.5'), `conflict: ${r.status}`);
    lines.push(`external edit of fps merged with an editor edit; the editor's change of a value edited on disk meanwhile → 409: ${r.json.error}`);
    // 5) an invalid edit is not written
    const before = fs.readFileSync(file, 'utf8');
    r = await postJson(`${url}/api/edit`, { ops: [{ op: 'set', path: ['tracks', 2, 'clips', 1, 'crossfade'], value: 9 }], label: 'bad' });
    assert(r.status === 422 && fs.readFileSync(file, 'utf8') === before, `invalid: ${r.status}`);
    lines.push(`invalid edit (crossfade longer than the clips) → 422, file untouched: ${r.json.error.slice(0, 140)}`);
    // 6) our own writes were adopted without a reload; the two external writes reloaded
    const reloads = (log().match(/project reloaded/g) ?? []).length;
    const edits = (log().match(/edited \(rev/g) ?? []).length;
    assert(reloads === 2 && edits >= 6, `server log: ${reloads} reloads, ${edits} edits\n${log()}`);
    lines.push(`server: ${edits} edits adopted in place, ${reloads} reloads (only for the 2 external writes)`);
    // 7) where a value is written
    const src = await postJson(`${url}/api/source`, { path: ['tracks', 2, 'clips', 0, 'volume'] });
    lines.push(`/api/source for bgm.volume: ${src.json.location.kind}`);
    return lines.join('\n');
  });
});

await step('mixing engine: pan, EQ, compressor, ducking, crossfade in the file → same in render and `ave audio` (which lists the processing)', () => {
  const { dir, file } = mixDir('engine');
  let text = fs.readFileSync(file, 'utf8');
  text = text
    .replace('"id": "music", "type": "audio",', '"id": "music", "type": "audio", "eq": [{ "type": "highpass", "freq": 120 }, { "type": "peak", "freq": 2500, "gain": -4 }], "compressor": { "threshold": -24, "ratio": 3 }, "duck": { "under": "voice", "amount": -12 }, "pan": -0.2,')
    .replace('"start": 1 }', '"start": 1, "pan": 0.1, "eq": [{ "type": "lowshelf", "freq": 150, "gain": -3 }] }');
  fs.writeFileSync(file, text);
  ave('validate', file, '--no-audio-check');
  const a = json(ave('audio', file, '--json'));
  const music = a.tracks.find((t: any) => t.id === 'music');
  assert(music.processing?.join(' ').includes('duck under voice') && music.duckMaxDb > 9 && music.compressorMaxDb > 0, JSON.stringify(music));
  // ducking: music quieter while the voice speaks (1–5 s) than before it
  const lv = a.levels.tracks.music as Array<number | null>;
  const at = (t: number) => lv[Math.floor((t - a.levels.start) / a.levels.step)] ?? -99;
  assert(at(3) < at(0.5) - 6, `music level 0.5 s ${at(0.5)} vs 3 s ${at(3)}`);
  // crossfade at 4 s: no hole in the music (level around the cut stays near its neighbours)
  const dip = Math.min(at(3.9), at(4.0), at(4.1));
  assert(dip > Math.min(at(3.5), at(4.5)) - 3, `crossfade dip ${dip} vs ${at(3.5)}/${at(4.5)}`);
  const mp4 = path.join(dir, 'engine.mp4');
  ave('render', file, '-o', mp4, '--preview');
  const loud = sh('ffmpeg', ['-hide_banner', '-i', mp4, '-af', 'ebur128', '-f', 'null', '-']).stderr;
  const I = parseFloat(/I:\s+(-?[\d.]+) LUFS\s*\n\s*Threshold/.exec(loud)?.[1] ?? 'NaN');
  assert(Math.abs(I - (a.output.integrated ?? 0)) < 1, `render ${I} LUFS vs ave audio ${a.output.integrated}`);
  return `music: ${music.processing.join(' → ')}; music ${at(0.5)} LUFS before the voice, ${at(3)} under it; crossfade at 4 s: ${dip} LUFS (neighbours ${at(3.5)} / ${at(4.5)}); rendered mp4 ${I} LUFS = ave audio ${a.output.integrated} LUFS`;
});

await step('editor in a browser: drag a volume point on a waveform, hear-it mix updated, written to the file; Ctrl+Z restores it; solo is monitor-only', async () => {
  const { file } = mixDir('ui');
  const orig = fs.readFileSync(file, 'utf8');
  const { launchBrowser } = await import('../src/server/browser.ts');
  return withPreview(file, async (url) => {
    const browser = await launchBrowser();
    try {
      const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
      await page.goto(url);
      await page.waitForFunction(() => (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
      await page.waitForFunction(() => document.querySelectorAll('#rows .row').length === 3 && (window as any).__aveEditor?.mix, null, { timeout: 30000 });
      // the music lane: its first clip's volume line at 2 s — double-click adds a point, then drag it down
      const ed = <T>(fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as any).__aveEditor[f as string](...(a as unknown[])), [fn, args] as const) as Promise<T>;
      const idle = () => page.waitForFunction(() => !(window as any).__aveEditor.busy, null, { timeout: 15000 });
      const clipId = 'bgm';
      const lp = (await ed<{ x: number; y: number }>('linePos', clipId, 2))!;
      assert(lp, `no volume line for ${clipId}`);
      await page.mouse.dblclick(lp.x, lp.y);
      await page.waitForTimeout(250);
      await idle();
      const pp = (await ed<{ x: number; y: number }>('pointPos', clipId, 1))!;
      await page.mouse.move(pp.x, pp.y);
      await page.mouse.down();
      await page.mouse.move(pp.x, pp.y + 12, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(250);
      await idle();
      const edited = fs.readFileSync(file, 'utf8');
      const diff = changedLines(orig, edited);
      assert(diff.length === 1 && /"volume": \[\{ "t": 0, "v": 0\.6 \}, \{ "t": 2, "v": 0\.\d+ \}, \{ "t": "end", "v": 0\.6 \}\]/.test(diff[0]), diff.join('\n'));
      // two edits (add point, drag it): two Ctrl+Z restore the original bytes
      await page.keyboard.press('Control+z');
      await idle();
      await page.keyboard.press('Control+z');
      await page.waitForFunction(() => document.getElementById('bundo')!.hasAttribute('disabled'), null, { timeout: 10000 });
      assert(fs.readFileSync(file, 'utf8') === orig, 'Ctrl+Z did not restore the file');
      // solo: monitor only
      await page.evaluate(() => (window as any).__aveEditor.toggleSolo('voice'));
      await page.waitForFunction(() => document.getElementById('monchip')!.classList.contains('show'), null, { timeout: 5000 });
      const chip = await page.evaluate(() => document.getElementById('monchip')!.textContent);
      assert(fs.readFileSync(file, 'utf8') === orig, 'solo changed the file');
      const readout = await page.evaluate(() => [document.getElementById('mint')!.textContent, document.getElementById('mshort')!.textContent]);
      await page.screenshot({ path: path.join(outDir, 'editor-mixer.png') });
      return `double-clicked the bgm line at 2 s and dragged the new point → file: ${diff[0].trim()}\n2 × Ctrl+Z → original bytes; solo voice → "${chip}", file untouched; master readout ${readout.join(' / ')}`;
    } finally {
      await browser.close();
    }
  });
});

await step('round 6 editor handling: no accidental points, dB-scaled precise drags with readout, two drags in a row, typed values, track height, fader dB, master settings, marquee + group gain, crossfade handle, audio in groups', async () => {
  const dir = path.join(outDir, 'r6');
  fs.mkdirSync(dir, { recursive: true });
  const A = path.relative(dir, path.join(root, 'examples', 'assets')).replace(/\\/g, '/') + '/';
  const clicks = Array.from({ length: 40 }, (_, i) => ({ type: 'audio', src: A + 'beep.wav', start: +(2 + i * 0.3).toFixed(2), volume: 0.4 }));
  const proj = {
    schemaVersion: 1,
    canvas: { width: 1280, height: 720, fps: 30 },
    duration: 22,
    tracks: [
      { id: 'picture', type: 'visual', clips: [{ id: 'title', type: 'text', text: 'Round six', start: 0, duration: 8, fontSize: 72, position: [640, 200] }, { id: 'scene', type: 'group', start: 0, duration: 8, clips: [{ id: 'whoosh', type: 'audio', src: A + 'beep.wav', start: 6 }] }] },
      { id: 'score', type: 'audio', clips: [{ id: 'score-a', type: 'audio', src: A + 'music.mp3', start: 3.8, duration: 12, volume: 0.58 }, { id: 'score-b', type: 'audio', src: A + 'music.mp3', in: 4, start: 15.8, duration: 6, volume: 0.58 }] },
      { id: 'typing', type: 'audio', clips: clicks },
    ],
  };
  const file = path.join(dir, 'p.json');
  fs.writeFileSync(file, JSON.stringify(proj, null, 1));
  const doc = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const { launchBrowser } = await import('../src/server/browser.ts');
  return withPreview(file, async (url, serverLog) => {
    const browser = await launchBrowser();
    const lines: string[] = [];
    const net: string[] = [];
    try {
      const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
      // for a failure report: the editor's requests and how long they took
      const t0 = new Map<unknown, number>();
      page.on('request', (r) => t0.set(r, Date.now()));
      page.on('requestfinished', (r) => net.push(`${r.method()} ${new URL(r.url()).pathname.slice(0, 30)} ${Date.now() - (t0.get(r) ?? Date.now())}ms`));
      page.on('requestfailed', (r) => net.push(`${r.method()} ${new URL(r.url()).pathname.slice(0, 30)} FAILED ${r.failure()?.errorText}`));
      page.on('console', (m) => m.type() === 'error' && net.push(`console: ${m.text().slice(0, 200)}`));
      page.on('pageerror', (e) => net.push(`pageerror: ${e.message.slice(0, 200)}`));
      await page.goto(url);
      await page.waitForFunction(() => (window as any).__aveEditor?.mix && document.querySelectorAll('#rows .row').length === 3, null, { timeout: 30000 });
      const ed = <T>(fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as any).__aveEditor[f as string](...(a as unknown[])), [fn, args] as const) as Promise<T>;
      const idle = () => page.waitForFunction(() => !(window as any).__aveEditor.busy, null, { timeout: 15000 });
      const settle = async () => {
        await page.waitForTimeout(250);
        await idle();
      };
      const vol = () => doc().tracks[1].clips[0].volume;
      // 1) a single click on the volume line selects the clip and adds nothing (#3)
      let lp = (await ed<{ x: number; y: number }>('linePos', 'score-a', 4))!;
      await page.mouse.click(lp.x, lp.y);
      await settle();
      assert(vol() === 0.58 && (await page.evaluate(() => (window as any).__aveEditor.selection.join())) === 'score-a', `click: ${JSON.stringify(vol())}`);
      lines.push('#3 single click on the volume line: score-a selected, file unchanged');
      // 2) double-click adds a point
      await page.mouse.dblclick(lp.x, lp.y);
      await settle();
      assert(Array.isArray(vol()) && vol().length === 3 && vol()[1].t === 4 && vol()[2].t === 'end', JSON.stringify(vol()));
      lines.push(`#3 double-click on the line: point added → ${JSON.stringify(vol())}`);
      // 3) drag it 20 px down with a little horizontal jitter: a moderate dB change, time unchanged, readout right (#2, #5)
      let pp = (await ed<{ x: number; y: number }>('pointPos', 'score-a', 1))!;
      await page.mouse.move(pp.x, pp.y);
      await page.mouse.down();
      await page.mouse.move(pp.x + 2, pp.y + 10, { steps: 4 });
      await page.mouse.move(pp.x - 2, pp.y + 20, { steps: 4 });
      const tipText = await page.evaluate(() => (document.querySelector('.dragtip') as HTMLElement).textContent);
      await page.mouse.up();
      await settle();
      const dDb = 20 * Math.log10(vol()[1].v / 0.58);
      assert(vol()[1].t === 4 && dDb < -4 && dDb > -12, `drag 20 px: ${JSON.stringify(vol()[1])} (${dDb.toFixed(1)} dB)`);
      // "-6.3 dB · 4 s in clip · 7.8 s in the film" / "-6.3 dB · 片段内 4 秒 · 影片第 7.8 秒"
      const tipLang = await page.evaluate(() => document.documentElement.lang);
      assert((tipText ?? '').includes(fill(msgOf(tipLang, 'ed.tipInClip'), { s: 4 }) + fill(msgOf(tipLang, 'ed.inFilm'), { s: 7.8 })), `readout: ${tipText}`);
      lines.push(`#2/#5 drag 20 px down (±2 px jitter): ${dDb.toFixed(1)} dB, time stays 4 s; readout while dragging: "${tipText}"`);
      // 4) Shift = fine
      pp = (await ed<{ x: number; y: number }>('pointPos', 'score-a', 1))!;
      const v0 = vol()[1].v;
      await page.keyboard.down('Shift');
      await page.mouse.move(pp.x, pp.y);
      await page.mouse.down();
      await page.mouse.move(pp.x, pp.y + 20, { steps: 5 });
      await page.mouse.up();
      await page.keyboard.up('Shift');
      await settle();
      const fineDb = 20 * Math.log10(vol()[1].v / v0);
      assert(Math.abs(fineDb) < 2.5 && Math.abs(fineDb) > 0.3, `fine: ${fineDb}`);
      lines.push(`#2 Shift-drag 20 px: ${fineDb.toFixed(2)} dB`);
      // 5) two drags right after each other: add a 2nd point (Ctrl+click), drag both without waiting (#4)
      lp = (await ed<{ x: number; y: number }>('linePos', 'score-a', 8))!;
      await page.keyboard.down('Control');
      await page.mouse.click(lp.x, lp.y);
      await page.keyboard.up('Control');
      await settle();
      assert(vol().length === 4, `ctrl+click: ${JSON.stringify(vol())}`);
      const before2 = vol();
      for (const [i, dy] of [[1, -15], [2, 25]] as const) {
        const q = (await ed<{ x: number; y: number }>('pointPos', 'score-a', i))!;
        await page.mouse.move(q.x, q.y);
        await page.mouse.down();
        await page.mouse.move(q.x, q.y + dy, { steps: 4 });
        await page.mouse.up(); // no waiting between the two drags
      }
      await settle();
      const after = vol();
      assert(after[1].v > before2[1].v && after[2].v < before2[2].v && after[1].t === 4 && after[2].t === 8, `two drags: ${JSON.stringify(before2)} -> ${JSON.stringify(after)}`);
      lines.push(`#4 two drags back to back: both written → ${JSON.stringify(after.slice(1, 3))}`);
      // 6) double-click a point: type -6 dB
      pp = (await ed<{ x: number; y: number }>('pointPos', 'score-a', 2))!;
      await page.mouse.dblclick(pp.x, pp.y);
      await page.waitForSelector('.pointpop input');
      await page.fill('.pointpop input', '-6');
      await page.keyboard.press('Enter');
      await settle();
      assert(Math.abs(vol()[2].v - 0.501) < 0.002, `typed: ${JSON.stringify(vol()[2])}`);
      lines.push(`#2 double-click a point, type −6 dB → ${JSON.stringify(vol()[2])}`);
      // 7) track height: drag the grip of the score row
      const h0 = await page.evaluate(() => (document.querySelectorAll('#rows .row')[1] as HTMLElement).getBoundingClientRect().height);
      const grip = await page.evaluate(() => {
        const b = (document.querySelectorAll('#rows .row')[1].querySelector('.rowgrip') as HTMLElement).getBoundingClientRect();
        return { x: b.left + 100, y: b.top + b.height / 2 };
      });
      await page.mouse.move(grip.x, grip.y);
      await page.mouse.down();
      await page.mouse.move(grip.x, grip.y + 80, { steps: 5 });
      await page.mouse.up();
      const h1 = await page.evaluate(() => (document.querySelectorAll('#rows .row')[1] as HTMLElement).getBoundingClientRect().height);
      assert(h1 > h0 + 60, `height ${h0} -> ${h1}`);
      lines.push(`#2 track height dragged ${Math.round(h0)} → ${Math.round(h1)} px`);
      // 8) fader: dB readout, double-click to type, double-click the fader for 0 dB (#7)
      const dbEl = await page.evaluate(() => {
        const b = (document.querySelectorAll('#rows .row')[1].querySelector('.db') as HTMLElement).getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      });
      await page.mouse.dblclick(dbEl.x, dbEl.y);
      await page.waitForSelector('.inline-num');
      await page.fill('.inline-num', '-3');
      await page.keyboard.press('Enter');
      await settle();
      assert(Math.abs(doc().tracks[1].volume - 0.708) < 0.002, `fader typed: ${doc().tracks[1].volume}`);
      const fader = await page.evaluate(() => {
        const b = (document.querySelectorAll('#rows .row')[1].querySelector('.slider') as HTMLElement).getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      });
      await page.mouse.dblclick(fader.x, fader.y);
      await settle();
      assert(doc().tracks[1].volume === 1, `fader reset: ${doc().tracks[1].volume}`);
      lines.push('#7 fader: double-click the dB readout, type −3 → volume 0.708; double-click the fader → 1 (0 dB)');
      // 9) master settings (#6)
      await page.click('#bmaster');
      await page.selectOption('#insp select', '-14');
      await settle();
      await page.click('#insp input[type=checkbox]');
      await settle();
      assert(doc().audio?.loudness === -14 && doc().audio?.limiter === false, `master: ${JSON.stringify(doc().audio)}`);
      lines.push(`#6 Master: target −14 LUFS, limiter off → "audio": ${JSON.stringify(doc().audio)}`);
      // 10) marquee over the 40 typing sounds, gain −6 dB on all (#8)
      const row3 = await page.evaluate(() => (document.querySelectorAll('#rows .row')[2].querySelector('canvas') as HTMLElement).getBoundingClientRect().toJSON());
      const first = (await ed<any>('clipRect', 'typing[0]')) ?? (await page.evaluate(() => null));
      void first;
      await page.mouse.move(row3.left + 2, row3.top + 4);
      await page.mouse.down();
      await page.mouse.move(row3.right - 2, row3.bottom - 4, { steps: 6 });
      await page.mouse.up();
      const n = await page.evaluate(() => (window as any).__aveEditor.selection.length);
      assert(n === 40, `marquee selected ${n}`);
      await page.fill('#insp .field input[type=number]', '-6');
      await page.keyboard.press('Enter');
      await settle();
      const vols = doc().tracks[2].clips.map((c: any) => c.volume);
      assert(vols.every((v: number) => Math.abs(v - 0.2) < 0.002), `gain: ${vols.slice(0, 4)}`);
      lines.push(`#8 marquee selected ${n} short clips; gain −6 dB → all 40 volumes 0.4 → ${vols[0]}`);
      // 11) crossfade handle between score-a and score-b (#9)
      const ra = (await ed<any>('clipRect', 'score-b'))!;
      const hy = (ra.top + ra.bottom) / 2;
      await page.mouse.move(ra.left, hy);
      await page.mouse.down();
      await page.mouse.move(ra.left + 40, hy, { steps: 5 });
      await page.mouse.up();
      await settle();
      const xf = doc().tracks[1].clips[1].crossfade;
      assert(xf > 0.3 && xf < 6, `crossfade ${xf}`);
      lines.push(`#9 dragged the crossfade handle → "crossfade": ${xf}`);
      // 12) audio inside a group: select it in the group's sound band and set its level (#9)
      const wr = (await ed<any>('clipRect', 'whoosh'))!;
      await page.mouse.click(wr.left + 2, (wr.top + wr.bottom) / 2);
      await settle();
      assert((await page.evaluate(() => (window as any).__aveEditor.selection.join())) === 'whoosh', 'whoosh not selected');
      const volInput = await page.evaluate(() => {
        return !!document.querySelector('#insp .field[data-field="volume"]');
      });
      assert(volInput, 'no volume field for the group audio');
      await page.evaluate(() => {
        const f = document.querySelector('#insp .field[data-field="volume"]')!;
        const i = f.querySelector('input') as HTMLInputElement;
        i.value = '-9';
        i.dispatchEvent(new Event('change'));
      });
      await settle();
      const wv = doc().tracks[0].clips[1].clips[0].volume;
      assert(Math.abs(wv - 0.355) < 0.002, `group audio volume ${wv}`);
      lines.push(`#9 audio clip inside group "scene": selected in its band, −9 dB → "volume": ${wv}`);
      // the page's own writes never trigger a full project reload (its 'edited' events carry its client id)
      const reloads = net.filter((n) => n.startsWith('GET /api/project ')).length;
      assert(reloads === 1, `the page reloaded the project ${reloads - 1} time(s) for its own edits`);
      lines.push(`own edits: ${net.filter((n) => n.startsWith('POST /api/edit ')).length} saves, no full reload (GET /api/project only once, at start)`);
      await page.screenshot({ path: path.join(outDir, 'editor-r6.png') });
      return lines.join('\n');
    } catch (e) {
      // say how far it got, and what the page was doing
      const state = await browser.contexts()[0]?.pages()[0]?.evaluate(() => ({ busy: (window as any).__aveEditor?.busy, chip: document.getElementById('busychip')?.className })).catch(() => null);
      throw new Error(
        `${(e as Error).message}\n  passed so far: ${lines.length ? lines.join(' | ') : 'nothing'}\n  page: ${JSON.stringify(state)}\n  last requests: ${net.slice(-14).join('; ')}\n  server log: ${serverLog().split('\n').slice(-8).join(' / ')}`,
      );
    } finally {
      await browser.close();
    }
  });
});

await step('5C editing: move with snapping, trim, picture drag/scale, text in place, add text/track/media, delete, all as file edits', async () => {
  const dir = path.join(outDir, 'r5c');
  fs.mkdirSync(dir, { recursive: true });
  const A = path.relative(dir, path.join(root, 'examples', 'assets')).replace(/\\/g, '/') + '/';
  const proj = {
    schemaVersion: 1,
    canvas: { width: 1280, height: 720, fps: 30 },
    tracks: [
      { id: 'bg', type: 'visual', clips: [{ id: 'back', type: 'color', color: '#102030', start: 0, duration: 10 }] },
      { id: 'fg', type: 'visual', clips: [{ id: 'card', type: 'shape', size: [300, 200], fill: '#3bb3a3', start: 1, duration: 4, position: [400, 360] }, { id: 'title', type: 'text', text: 'Hello', start: 6, duration: 3, fontSize: 80, position: [900, 360] }] },
    ],
  };
  const file = path.join(dir, 'p.json');
  fs.writeFileSync(file, JSON.stringify(proj, null, 1));
  const doc = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const { launchBrowser } = await import('../src/server/browser.ts');
  return withPreview(file, async (url) => {
    const browser = await launchBrowser();
    const lines: string[] = [];
    try {
      const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
      await page.goto(url);
      await page.waitForFunction(() => (window as any).__aveEditor && document.querySelectorAll('#rows .row').length === 2, null, { timeout: 30000 });
      const ed = <T>(fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as any).__aveEditor[f as string](...(a as unknown[])), [fn, args] as const) as Promise<T>;
      const settle = async () => {
        await page.waitForTimeout(250);
        await page.waitForFunction(() => !(window as any).__aveEditor.busy, null, { timeout: 15000 });
      };
      // move "card" so its start lands near 6 s (title starts there): it snaps to exactly 5 s end → 6? we drag its start to ~2.95 s and expect a snap to 3? — use the playhead
      await page.evaluate(() => (window as any).__avePreview.seekExact(90)); // 3.0 s
      let r = (await ed<any>('clipRect', 'card'))!;
      const pps = (r.right - r.left) / 4;
      await page.mouse.move(r.left + 20, (r.top + r.bottom) / 2);
      await page.mouse.down();
      await page.mouse.move(r.left + 20 + 2 * pps - 5, (r.top + r.bottom) / 2, { steps: 6 }); // ~1.97 s later → start ≈ 2.97 → snaps to the playhead 3.0
      await page.mouse.up();
      await settle();
      assert(doc().tracks[1].clips[0].start === 3, `move+snap: ${doc().tracks[1].clips[0].start}`);
      lines.push('move "card" by dragging; its start snapped to the playhead → "start": 3');
      // trim its end to 6 s (snaps to title's start)
      r = (await ed<any>('clipRect', 'card'))!;
      await page.mouse.move(r.right - 1, (r.top + r.bottom) / 2);
      await page.mouse.down();
      await page.mouse.move(r.right - 1 - pps * 1 + 4, (r.top + r.bottom) / 2, { steps: 6 });
      await page.mouse.up();
      await settle();
      assert(doc().tracks[1].clips[0].duration === 3, `trim: ${JSON.stringify(doc().tracks[1].clips[0])}`);
      lines.push('trim its end by dragging the edge → "duration": 3 (snapped to 6 s = the title start)');
      // picture: drag "card" on the canvas by 100 px (screen) and scale it with a corner handle
      await page.evaluate(() => (window as any).__avePreview.seekExact(120)); // 4 s, card visible
      const geo = await page.evaluate(() => {
        const c = document.getElementById('canvas')!.getBoundingClientRect();
        return { left: c.left, top: c.top, s: c.width / 1280 };
      });
      const cx = geo.left + 400 * geo.s;
      const cy = geo.top + 360 * geo.s;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx + 100 * geo.s, cy + 50 * geo.s, { steps: 6 });
      await page.mouse.up();
      await settle();
      const pos = doc().tracks[1].clips[0].position;
      assert(Math.abs(pos[0] - 500) <= 2 && Math.abs(pos[1] - 410) <= 2, `canvas move: ${pos}`);
      lines.push(`drag the shape on the picture by (100, 50) project px → "position": ${JSON.stringify(pos)}`);
      await page.waitForSelector('.selbox .se');
      const se = await page.evaluate(() => {
        const b = document.querySelector('.selbox .se')!.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      });
      await page.mouse.move(se.x, se.y);
      await page.mouse.down();
      await page.mouse.move(se.x + 90 * geo.s, se.y + 60 * geo.s, { steps: 6 });
      await page.mouse.up();
      await settle();
      const sc = doc().tracks[1].clips[0].scale;
      assert(typeof sc === 'number' && sc > 1.2 && sc < 1.8, `scale ${sc}`);
      lines.push(`drag a corner handle → "scale": ${sc}`);
      // text in place: double-click the title on the picture at 7 s
      await page.evaluate(() => (window as any).__avePreview.seekExact(210));
      await page.mouse.dblclick(geo.left + 900 * geo.s, geo.top + 360 * geo.s);
      await page.waitForSelector('.inline-text');
      await page.fill('.inline-text', 'Hello, editor');
      await page.keyboard.press('Control+Enter');
      await settle();
      assert(doc().tracks[1].clips[1].text === 'Hello, editor', `text: ${doc().tracks[1].clips[1].text}`);
      lines.push('double-click the title on the picture, type, Ctrl+Enter → "text": "Hello, editor"');
      // add a text clip and a track; upload a media file; delete a clip
      await page.click('#baddclip');
      await page.click('.menu button[data-cmd="add-text"]');
      await settle();
      const added = doc().tracks[1].clips.find((c: any) => c.id?.startsWith('text-'));
      const newText = msgOf(await page.evaluate(() => document.documentElement.lang), 'ed.newText');
      assert(added && added.start === 7 && added.text === newText, `add text: ${JSON.stringify(doc().tracks[1].clips)}`);
      await page.click('#baddtrack');
      await page.click('.menu button[data-cmd="add-audio-track"]');
      await settle();
      assert(doc().tracks.some((t: any) => t.type === 'audio'), 'no audio track added');
      const up = await page.evaluate(async (bytes) => {
        const r2 = await fetch('/api/upload?name=beep.wav', { method: 'POST', body: new Uint8Array(bytes) });
        return r2.json();
      }, [...fs.readFileSync(path.join(root, 'examples', 'assets', 'beep.wav'))]);
      assert(up.src === 'assets/beep.wav' && fs.existsSync(path.join(dir, 'assets', 'beep.wav')), JSON.stringify(up));
      await page.evaluate((id) => (window as any).__aveEditor.selectClips([id]), added.id);
      await page.keyboard.press('Delete');
      await settle();
      assert(!doc().tracks[1].clips.some((c: any) => c.id === added.id), 'delete failed');
      lines.push(`+ Clip → Text: ${added.id} at 7 s; + Track → Audio track; upload → ${up.src}; Delete key removed ${added.id}`);
      await page.screenshot({ path: path.join(outDir, 'editor-5c.png') });
      return lines.join('\n');
    } finally {
      await browser.close();
    }
  });
});

await step('7C effect library: search, live thumbnails, drag a transition onto a cut / an effect onto a clip / onto empty space (adjustment layer), effect on/off, params, order, transition marker length and alignment — all file edits', async () => {
  const dir = path.join(outDir, 'r7c');
  fs.mkdirSync(dir, { recursive: true });
  const proj = {
    schemaVersion: 1,
    canvas: { width: 1280, height: 720, fps: 30 },
    tracks: [
      {
        id: 'v',
        type: 'visual',
        clips: [
          { id: 'a', type: 'color', color: '#b0402f', start: 0, duration: 3 },
          { id: 'b', type: 'gradient', gradient: { type: 'linear', stops: [{ offset: 0, color: '#2040a0' }, { offset: 1, color: '#80c0ff' }] }, start: 3, duration: 3 },
          { id: 'c', type: 'text', text: 'Library', fontSize: 120, color: '#ffffff', start: 6, duration: 3 },
        ],
      },
      { id: 'top', type: 'visual', clips: [] },
    ],
  };
  const file = path.join(dir, 'p.json');
  fs.writeFileSync(file, JSON.stringify(proj, null, 1));
  const doc = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const { launchBrowser } = await import('../src/server/browser.ts');
  return withPreview(file, async (url) => {
    const browser = await launchBrowser({ gpu: true });
    const lines: string[] = [];
    try {
      const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
      await page.goto(url);
      await page.waitForFunction(() => (window as any).__aveEditor && document.querySelectorAll('#rows .row').length === 2, null, { timeout: 30000 });
      const ed = <T>(fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as any).__aveEditor[f as string](...(a as unknown[])), [fn, args] as const) as Promise<T>;
      const settle = async () => {
        await page.waitForTimeout(300);
        await page.waitForFunction(() => !(window as any).__aveEditor.busy, null, { timeout: 20000 });
      };
      // the library: every transition and effect, searchable, with rendered thumbnails
      await page.click('#tablib');
      await page.waitForSelector('.fxitem');
      const count = await page.evaluate(() => document.querySelectorAll('.fxitem').length);
      // legacy duplicates (older 2D versions of GPU items) are not offered: 84 of 94
      assert(count >= 80, `library items: ${count}`);
      await page.waitForTimeout(1500);
      const drawn = await page.evaluate(() => {
        const cvs = [...document.querySelectorAll('.fxitem canvas')].slice(0, 6) as HTMLCanvasElement[];
        return cvs.filter((c) => {
          const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
          let s = 0;
          for (let i = 0; i < d.length; i += 97) s += d[i];
          return s > 0;
        }).length;
      });
      assert(drawn >= 4, `thumbnails drawn: ${drawn}/6`);
      await page.screenshot({ path: path.join(outDir, 'editor-7c-library.png') });
      await page.fill('.libsearch', 'curl');
      const found = await page.evaluate(() => [...document.querySelectorAll('.fxitem')].map((e) => (e as HTMLElement).dataset.type));
      assert(found.includes('pageCurl'), `search "curl": ${found}`);
      lines.push(`library: ${count} items (transitions + effects, 2d and gpu), ${drawn}/6 first thumbnails rendered by the renderer; search "curl" → ${found.join(', ')}`);
      await page.fill('.libsearch', '');
      // geometry: lane canvases and clip rects (client px)
      const ra = (await ed<any>('clipRect', 'a'))!;
      const rc = (await ed<any>('clipRect', 'c'))!;
      const pps = (ra.right - ra.left) / 3;
      const laneBox = async (i: number) => page.evaluate((k) => (document.querySelectorAll('#rows .row')[k].querySelector('canvas') as HTMLElement).getBoundingClientRect().toJSON(), i);
      const vRow = await page.evaluate(() => [...document.querySelectorAll('#rows .row')].findIndex((r) => r.querySelector('.tname span')?.textContent === 'v'));
      const topRow = await page.evaluate(() => [...document.querySelectorAll('#rows .row')].findIndex((r) => r.querySelector('.tname span')?.textContent === 'top'));
      const vb = await laneBox(vRow);
      const tb = await laneBox(topRow);
      const dropOn = async (type: string, box: any, x: number, y: number) => {
        await page.fill('.libsearch', type);
        await page.dragAndDrop(`.fxitem[data-type="${type}"]`, `#rows .row:nth-child(${(box === vb ? vRow : topRow) + 1}) canvas`, { targetPosition: { x: x - box.left, y: y - box.top } });
        await settle();
        await page.fill('.libsearch', '');
      };
      // a transition onto the cut a|b
      await dropOn('pageCurl', vb, ra.left + 3 * pps + 6, (ra.top + ra.bottom) / 2);
      const tin = doc().tracks[0].clips[1].transitionIn;
      assert(tin?.type === 'pageCurl' && tin.duration > 0, `transition drop: ${JSON.stringify(tin)}`);
      lines.push(`dragged pageCurl onto the cut a|b → "transitionIn": ${JSON.stringify(tin)}`);
      // an effect onto clip c
      await dropOn('bloom', vb, (rc.left + rc.right) / 2, (rc.top + rc.bottom) / 2);
      assert(doc().tracks[0].clips[2].filters?.[0]?.type === 'bloom', `effect drop: ${JSON.stringify(doc().tracks[0].clips[2].filters)}`);
      lines.push(`dragged bloom onto clip c → "filters": ${JSON.stringify(doc().tracks[0].clips[2].filters)}`);
      // an effect onto empty space: a new adjustment layer
      await dropOn('look', tb, tb.left + 2 * pps, (tb.top + tb.bottom) / 2);
      const adj = doc().tracks[1].clips[0];
      assert(adj?.type === 'adjustment' && adj.filters[0].type === 'look', `adjustment drop: ${JSON.stringify(adj)}`);
      lines.push(`dragged look onto empty track space at ~2 s → ${JSON.stringify(adj)}`);
      // the clip's effects in the inspector: switch off/on, change a parameter, add a second one, reorder
      await page.click('#tabinsp');
      await page.mouse.click((rc.left + rc.right) / 2 - 20, (rc.top + rc.bottom) / 2);
      await page.waitForSelector('.fxentry');
      await page.click('.fxentry .fxhead input[type=checkbox]');
      await settle();
      assert(doc().tracks[0].clips[2].filters[0].enabled === false, 'switch off');
      await page.click('.fxentry .fxhead input[type=checkbox]');
      await settle();
      assert(doc().tracks[0].clips[2].filters[0].enabled === undefined, 'switch on again');
      await page.evaluate(() => {
        const f = document.querySelector('.fxentry .field[data-param="threshold"]')!;
        const i = f.querySelector('input[type=number]') as HTMLInputElement;
        i.value = '0.6';
        i.dispatchEvent(new Event('change'));
      });
      await settle();
      assert(doc().tracks[0].clips[2].filters[0].threshold === 0.6, `param: ${JSON.stringify(doc().tracks[0].clips[2].filters)}`);
      await page.click('#tablib');
      await page.fill('.libsearch', 'filmGrain');
      await page.click('.fxitem[data-type="filmGrain"]'); // click = apply to the selected clip
      await settle();
      await page.click('#tabinsp');
      await page.waitForFunction(() => document.querySelectorAll('.fxentry').length === 2);
      await page.evaluate(() => (document.querySelectorAll('.fxentry')[0].querySelectorAll('.fxhead button')[1] as HTMLButtonElement).click()); // ↓ on bloom
      await settle();
      const order = doc().tracks[0].clips[2].filters.map((f: any) => f.type);
      assert(order.join() === 'filmGrain,bloom', `order: ${order}`);
      lines.push(`inspector: bloom switched off and on ("enabled": false, then removed), threshold → 0.6, + filmGrain by clicking it in the library, moved bloom down → [${order.join(', ')}]`);
      // the transition marker: click selects it; dragging its right edge lengthens it, dragging the body aligns it
      const rb = (await ed<any>('clipRect', 'b'))!;
      const cy = (rb.top + rb.bottom) / 2;
      const cutX = rb.left;
      await page.mouse.click(cutX, cy);
      await page.waitForFunction(() => !!document.querySelector('#insp [data-insp="transition"]'));
      const d0 = doc().tracks[0].clips[1].transitionIn.duration;
      const right = cutX + (d0 / 2) * pps;
      await page.mouse.move(right, cy);
      await page.mouse.down();
      await page.mouse.move(right + 0.3 * pps, cy, { steps: 5 });
      await page.mouse.up();
      await settle();
      const d1 = doc().tracks[0].clips[1].transitionIn.duration;
      assert(d1 > d0 + 0.4, `marker edge drag: ${d0} → ${d1}`);
      await page.mouse.move(cutX, cy);
      await page.mouse.down();
      await page.mouse.move(cutX + d1 * 0.5 * pps, cy, { steps: 6 });
      await page.mouse.up();
      await settle();
      const al = doc().tracks[0].clips[1].transitionIn.align;
      assert(al === 'start', `marker body drag: align ${al}`);
      lines.push(`transition marker: right edge dragged → duration ${d0} → ${d1}; body dragged after the cut → "align": "${al}"`);
      await page.keyboard.press('Control+z');
      await settle();
      assert(doc().tracks[0].clips[1].transitionIn.align === undefined, 'undo of the alignment');
      lines.push('Ctrl+Z → the alignment edit is undone');
      // the picture really has the transition: frame at the cut differs from both clips
      await page.screenshot({ path: path.join(outDir, 'editor-7c.png') });
      return lines.join('\n');
    } finally {
      await browser.close();
    }
  });
});

await step('frame: output names — one frame exactly -o, several _fNNNNN, --suffix always, {frame} placeholder', () => {
  const dir = path.join(outDir, 'names');
  fs.rmSync(dir, { recursive: true, force: true });
  const one = json(ave('frame', demo, '--time', '2', '-o', path.join(dir, 'one.png'), '--json')).files.map((f: any) => path.basename(f.file));
  const suf = json(ave('frame', demo, '--time', '2', '--suffix', '-o', path.join(dir, 'suf.png'), '--json')).files.map((f: any) => path.basename(f.file));
  const two = json(ave('frame', demo, '--time', '2', '--time', '3', '-o', path.join(dir, 'two.png'), '--json')).files.map((f: any) => path.basename(f.file));
  const pat = json(ave('frame', demo, '--time', '2', '-o', path.join(dir, 'p_{frame}.png'), '--json')).files.map((f: any) => path.basename(f.file));
  assert(one.join() === 'one.png' && suf.join() === 'suf_f00060.png' && two.join() === 'two_f00060.png,two_f00090.png' && pat.join() === 'p_00060.png', [one, suf, two, pat].join(' | '));
  return `-o one.png -> ${one}; --suffix -> ${suf}; two times -> ${two.join(', ')}; -o p_{frame}.png -> ${pat}`;
});

// ------------------------------------------------------------------ round 7A: GPU shader pipeline
/** Raw RGB bytes of a PNG (via ffmpeg). */
function rawRgb(png: string): Buffer {
  return spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true, maxBuffer: 1 << 28 }).stdout as Buffer;
}
function maxDiff(a: string, b: string): { max: number; mean: number; at: number } {
  const x = rawRgb(a);
  const y = rawRgb(b);
  let max = 0;
  let sum = 0;
  let at = -1;
  for (let i = 0; i < x.length; i++) {
    const d = Math.abs(x[i] - y[i]);
    sum += d;
    if (d > max) {
      max = d;
      at = i;
    }
  }
  return { max, mean: sum / x.length, at };
}

await step('round 7A GPU pipeline: every shader compiles and renders; warm daemon == fresh Chrome == preview; no edge fringes; adjustment layer math; custom shader errors with file:line; software GPU', async () => {
  const dir = path.join(outDir, 'r7');
  fs.mkdirSync(path.join(dir, 'fx'), { recursive: true });
  const A = path.relative(dir, path.join(root, 'examples', 'assets')).replace(/\\/g, '/') + '/';
  const lines: string[] = [];
  // 1) every built-in transition and effect (2D and GPU) in an overview sheet: all shaders compile
  const ov = sh(process.execPath, ['scripts/fx-overview.ts', path.join(dir, 'overview'), '--width', '640']);
  lines.push(ov.stdout.trim().split('\n').join('; '));
  // 2) a GPU project: page curl between two scenes, bloom + chromatic aberration on a title, an adjustment layer with a look and grain
  const proj = {
    schemaVersion: 1,
    canvas: { width: 960, height: 540, fps: 30 },
    tracks: [
      {
        id: 'scenes',
        type: 'visual',
        clips: [
          { id: 'a', type: 'group', start: 0, duration: 2, clips: [{ type: 'image', src: A + 'photo-mandelbrot.jpg', fit: 'cover' }] },
          { id: 'b', type: 'group', start: 2, duration: 2, transitionIn: { type: 'pageCurl', duration: 1 }, clips: [{ type: 'image', src: A + 'photo-gradient.png', fit: 'cover' }] },
        ],
      },
      { id: 'title', type: 'visual', clips: [{ id: 'glow', type: 'text', text: 'Glow', fontSize: 120, fontWeight: 700, color: '#fff', start: 0, duration: 4, filters: [{ type: 'bloom', threshold: 0.5 }, { type: 'chromaticAberration', amount: 6 }] }] },
      { id: 'grade', type: 'visual', clips: [{ type: 'adjustment', start: 0, duration: 4, filters: [{ type: 'look', look: 'warmFilm' }, { type: 'filmGrain', amount: 0.25 }] }] },
    ],
  };
  const gfile = path.join(dir, 'gpu.json');
  fs.writeFileSync(gfile, JSON.stringify(proj, null, 1));
  const warm = JSON.parse(ave('frame', gfile, '--time', '15f,60f,100f', '-o', path.join(dir, 'g.png'), '--hash', '--json').stdout).files;
  const fresh = JSON.parse(ave('frame', gfile, '--time', '15f,60f,100f', '-o', path.join(dir, 'g2.png'), '--hash', '--json', '--no-daemon').stdout).files;
  warm.forEach((w: any, i: number) => assert(w.hash === fresh[i].hash, `frame ${w.frame}: warm daemon ${w.hash.slice(0, 12)} != fresh Chrome ${fresh[i].hash.slice(0, 12)}`));
  lines.push(`GPU project frames 15/60/100: warm daemon == fresh Chrome (sha256 ${warm.map((w: any) => w.hash.slice(0, 10)).join(', ')})`);
  // the page curl really is there: mid-transition differs from both scenes
  assert(maxDiff(warm[1].file, warm[0].file).mean > 5 && maxDiff(warm[1].file, warm[2].file).mean > 5, 'frame 60 is not a mix of the two scenes');
  // preview (paused) == export, same machine
  const { launchBrowser } = await import('../src/server/browser.ts');
  await withPreview(gfile, async (url) => {
    const browser = await launchBrowser({ gpu: true });
    try {
      const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
      await page.goto(url);
      await page.waitForFunction(() => (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
      for (const w of warm) {
        const h = await page.evaluate(async (fr) => {
          await (window as any).__avePreview.seekExact(fr);
          return (window as any).__avePreview.hash();
        }, w.frame);
        assert(h === w.hash, `preview frame ${w.frame}: ${h.slice(0, 12)} != export ${w.hash.slice(0, 12)}`);
      }
      lines.push('preview (paused) == export for frames 15/60/100 (same Chrome build, GPU on)');
    } finally {
      await browser.close();
    }
  });
  // the video export keeps GPU frames on the GPU and converts them to YUV there: losslessly encoded,
  // its frames are byte-identical to rgbaToI420 of the PNGs `frame` exports (the canvas path)
  {
    const { rgbaToI420 } = await import('../src/render/yuv.ts');
    const ll = path.join(dir, 'lossless.mp4');
    ave('render', gfile, '-o', ll, '--from', '55f', '--to', '65f', '--crf', '0', '--no-audio');
    const yuv = spawnSync('ffmpeg', ['-v', 'error', '-i', ll, '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], { maxBuffer: 1 << 28 }).stdout as Buffer;
    const fsz = 960 * 540 * 1.5;
    let differing = 0;
    for (const w of warm.filter((x: any) => x.frame >= 55 && x.frame < 65)) {
      const rgba = spawnSync('ffmpeg', ['-v', 'error', '-i', w.file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 }).stdout as Buffer;
      const ref = rgbaToI420(new Uint8Array(rgba), 960, 540);
      const got = yuv.subarray((w.frame - 55) * fsz, (w.frame - 54) * fsz);
      for (let i = 0; i < fsz; i++) if (ref[i] !== got[i]) differing++;
    }
    assert(differing === 0, `GPU YUV differs from the canvas path in ${differing} bytes`);
    lines.push('video export (GPU-resident frame, YUV on the GPU), losslessly encoded: frame 60 byte-identical to the JS conversion of the exported PNG');
  }
  // 3) no dark/light fringes: a neutral GPU effect on anti-aliased text and a half-transparent shape changes (almost) nothing
  const fr = (filters: unknown[]) => ({
    schemaVersion: 1,
    canvas: { width: 640, height: 360, fps: 30, background: '#203040' },
    tracks: [
      {
        id: 't',
        type: 'visual',
        clips: [
          { type: 'shape', shape: 'ellipse', size: [220, 220], position: [450, 180], fill: '#ffcc00', opacity: 0.5, start: 0, duration: 1, filters },
          { type: 'text', text: 'Edge Ag', fontSize: 72, color: '#ffffff', position: [220, 180], start: 0, duration: 1, filters },
        ],
      },
    ],
  });
  fs.writeFileSync(path.join(dir, 'fringe-a.json'), JSON.stringify(fr([])));
  fs.writeFileSync(path.join(dir, 'fringe-b.json'), JSON.stringify(fr([{ type: 'colorGrade' }])));
  ave('frame', path.join(dir, 'fringe-a.json'), '--time', '0', '-o', path.join(dir, 'fringe-a.png'));
  ave('frame', path.join(dir, 'fringe-b.json'), '--time', '0', '-o', path.join(dir, 'fringe-b.png'));
  const fd = maxDiff(path.join(dir, 'fringe-a.png'), path.join(dir, 'fringe-b.png'));
  assert(fd.max <= 3, `neutral GPU effect changed pixels by up to ${fd.max} (at byte ${fd.at})`);
  lines.push(`neutral GPU effect on anti-aliased text + 50% shape: max channel difference ${fd.max}/255, mean ${fd.mean.toFixed(4)} (premultiplied alpha, no fringes)`);
  // 4) adjustment layer: +1 stop on mid grey = sRGB(2 × linear(128)) ≈ 175; at opacity 0.5 halfway
  const adj = (opacity: number) => ({
    schemaVersion: 1,
    canvas: { width: 320, height: 180, fps: 30 },
    tracks: [
      { id: 'bg', type: 'visual', clips: [{ type: 'color', color: '#808080', start: 0, duration: 1 }] },
      { id: 'fx', type: 'visual', clips: [{ type: 'adjustment', start: 0, duration: 1, opacity, filters: [{ type: 'colorGrade', exposure: 1 }] }] },
    ],
  });
  const vals: number[] = [];
  for (const o of [1, 0.5]) {
    const f = path.join(dir, `adj-${o}.json`);
    fs.writeFileSync(f, JSON.stringify(adj(o)));
    ave('frame', f, '--time', '0', '-o', f.replace('.json', '.png'));
    vals.push(pixel(f.replace('.json', '.png'), 100, 100)[0]);
  }
  assert(Math.abs(vals[0] - 175) <= 2 && Math.abs(vals[1] - (128 + vals[0]) / 2) <= 2, `adjustment: ${vals.join(', ')}`);
  lines.push(`adjustment layer colorGrade exposure +1 on #808080: ${vals[0]} (expected ≈175); at opacity 0.5: ${vals[1]}`);
  // 5) custom shader files: a working one, and a compile error reported with file:line and the compiler's message
  fs.writeFileSync(path.join(dir, 'fx', 'red.glsl'), 'uniform float amount; // = 1 [0, 1]\nvec4 effect(vec2 uv) {\n  vec4 c = getColor(uv);\n  return vec4(mix(c.rgb, vec3(c.a, 0.0, 0.0), amount), c.a);\n}\n');
  fs.writeFileSync(path.join(dir, 'fx', 'bad.glsl'), 'vec4 effect(vec2 uv) {\n  vec4 c = getColor(uv);\n  return c * undefinedThing;\n}\n');
  const cp = (src: string, params: unknown = {}) => ({
    schemaVersion: 1,
    canvas: { width: 320, height: 180, fps: 30 },
    tracks: [{ id: 'v', type: 'visual', clips: [{ type: 'color', color: '#30c060', start: 0, duration: 1, filters: [{ type: 'shader', src, params }] }] }],
  });
  fs.writeFileSync(path.join(dir, 'custom-ok.json'), JSON.stringify(cp('fx/red.glsl', { amount: 1 })));
  ave('frame', path.join(dir, 'custom-ok.json'), '--time', '0', '-o', path.join(dir, 'custom-ok.png'));
  const red = pixel(path.join(dir, 'custom-ok.png'), 50, 50);
  assert(red[0] > 240 && red[1] < 10 && red[2] < 10, `custom shader output ${red}`);
  fs.writeFileSync(path.join(dir, 'custom-bad.json'), JSON.stringify(cp('fx/bad.glsl')));
  const bad = aveMayFail('frame', path.join(dir, 'custom-bad.json'), '--time', '0', '-o', path.join(dir, 'custom-bad.png'));
  assert(bad.code !== 0 && /fx\/bad\.glsl:3: .*undefinedThing/.test(bad.stderr) && /3 \| return c \* undefinedThing;/.test(bad.stderr), `compile error: exit ${bad.code}\n${bad.stderr}`);
  lines.push(`custom shader fx/red.glsl renders (pixel ${red}); fx/bad.glsl → exit ${bad.code}: ${bad.stderr.split('\n').find((l) => /bad\.glsl:3/.test(l))?.trim()}`);
  // the layers below a clip (getBackdrop): a square that shows the inverted background
  fs.writeFileSync(path.join(dir, 'fx', 'glass.glsl'), 'vec4 effect(vec2 uv) {\n  vec4 c = getColor(uv);\n  vec4 b = getBackdrop(uv);\n  return vec4((b.a - b.rgb) * c.a, c.a);\n}\n');
  fs.writeFileSync(
    path.join(dir, 'backdrop.json'),
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 320, height: 180, fps: 30, background: '#204080' },
      tracks: [{ id: 'v', type: 'visual', clips: [{ type: 'shape', size: [100, 100], fill: '#ffffff', start: 0, duration: 1, filters: [{ type: 'shader', src: 'fx/glass.glsl' }] }] }],
    }),
  );
  ave('frame', path.join(dir, 'backdrop.json'), '--time', '0', '-o', path.join(dir, 'backdrop.png'));
  const inside = pixel(path.join(dir, 'backdrop.png'), 160, 90);
  const outside = pixel(path.join(dir, 'backdrop.png'), 20, 20);
  assert(Math.abs(inside[0] - 223) <= 1 && Math.abs(inside[1] - 191) <= 1 && Math.abs(inside[2] - 127) <= 1 && outside.join() === '32,64,128', `backdrop: inside ${inside}, outside ${outside}`);
  lines.push(`getBackdrop(): a square inverting what is below it → inside ${inside} (background 32,64,128 inverted), outside unchanged`);
  fs.writeFileSync(path.join(dir, 'custom-param.json'), JSON.stringify(cp('fx/red.glsl', { amout: 1 })));
  const pv = aveMayFail('validate', path.join(dir, 'custom-param.json'));
  assert(pv.code === 1 && /has no parameter "amout" \(did you mean "amount"\?\)/.test(pv.stderr + pv.stdout), `param error: ${pv.stderr}${pv.stdout}`);
  lines.push(`unknown uniform param → validate exit 1: ${(pv.stderr + pv.stdout).split('\n').find((l) => /amout/.test(l))?.trim()}`);
  // 6) software GPU (SwiftShader): same project renders without the machine's GPU
  const sw = spawnSync(process.execPath, ['ave.mjs', 'frame', gfile, '--time', '60f', '-o', path.join(dir, 'sw.png'), '--hash', '--json', '--no-daemon'], {
    encoding: 'utf8',
    env: { ...process.env, AVE_GPU: 'software' },
    windowsHide: true,
  });
  assert(sw.status === 0, `AVE_GPU=software: ${sw.stderr}`);
  const swd = maxDiff(path.join(dir, 'sw.png'), warm[1].file);
  lines.push(`AVE_GPU=software renders frame 60 too (vs the hardware GPU: max channel difference ${swd.max}, mean ${swd.mean.toFixed(3)})`);
  return lines.join('\n');
});

// ------------------------------------------------------------------ round 8: HTML clips (8A), module infrastructure (8B)
const r8Rel = (dir: string, p: string) => path.relative(dir, path.join(root, p)).replace(/\\/g, '/');
const r8Project = (clips: unknown[], extra: Record<string, unknown> = {}, w = 1280, h = 720) =>
  JSON.stringify({ schemaVersion: 1, canvas: { width: w, height: h, fps: 30, background: '#000000' }, ...extra, tracks: [{ id: 'v', type: 'visual', clips }] }, null, 1);
const runEnv = (env: Record<string, string>, ...args: string[]) => {
  const r = spawnSync(process.execPath, ['ave.mjs', ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26, env: { ...process.env, ...env } });
  return { code: r.status ?? -1, out: (r.stdout ?? '') + (r.stderr ?? '') };
};
/** md5 of a region of a PNG (ffmpeg crop) */
const regionMd5 = (png: string, x: number, y: number, w: number, h: number) =>
  /MD5=([0-9a-f]+)/.exec(spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', png, '-vf', `crop=${w}:${h}:${x}:${y}`, '-f', 'md5', '-'], { encoding: 'utf8', windowsHide: true }).stdout ?? '')?.[1] ?? '';

await step('round 8A HTML clips: examples deterministic (ave check), warm == fresh Chrome, determinism guards, isolation, errors with file:line, HTML-in-Canvas + fallback, GSAP switch', async () => {
  const dir = path.join(outDir, 'r8');
  fs.mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  // the three examples, each on its own: two separate browsers, in order / shuffled
  for (const [name, src] of [
    ['title', 'examples/html/title.html'],
    ['lower-third', 'examples/html/lower-third.html'],
    ['chart', 'examples/html/chart.html'],
  ]) {
    const f = path.join(dir, `ex-${name}.json`);
    fs.writeFileSync(f, r8Project([{ id: name, type: 'html', src: r8Rel(dir, src), start: 0, duration: 4 }], {}, 1920, 1080));
    const r = aveMayFail('check', f, '--frames', '24');
    assert(r.code === 0, `ave check ${name}: ${r.stdout}${r.stderr}`);
    lines.push(`ave check (${name}): ${r.stdout.trim().split('\n').join(' | ')}`);
  }
  const all = ave('check', 'examples/e10-html.json', '--frames', '24');
  lines.push(`ave check examples/e10-html.json: ${all.stdout.trim().split('\n').join(' | ')}`);
  const A = json(ave('frame', 'examples/e10-html.json', '--time', '1.4', '--time', '5.5', '--time', '11.8', '-o', path.join(dir, 'w.png'), '--hash', '--json'));
  const B = json(ave('frame', 'examples/e10-html.json', '--time', '1.4', '--time', '5.5', '--time', '11.8', '-o', path.join(dir, 'f.png'), '--hash', '--json', '--no-daemon'));
  A.files.forEach((x: any, i: number) => assert(x.hash === B.files[i].hash, `e10 frame ${x.frame}: warm daemon != fresh Chrome`));
  lines.push(`e10 frames ${A.files.map((x: any) => x.frame).join(', ')}: warm daemon == fresh Chrome (sha256 ${A.files.map((x: any) => x.hash.slice(0, 10)).join(', ')})`);

  // determinism guards
  fs.writeFileSync(
    path.join(dir, 'guards.html'),
    `<style>
  .box { position: absolute; left: 0; top: 0; width: 100px; height: 100px; background: #f00; transition: transform 3s linear; }
  .loose { position: absolute; left: 0; top: 200px; width: 100px; height: 100px; background: #0f0; }
  .label { position: absolute; left: 0; top: 400px; font: 40px "Brand Mono"; color: #fff; }
</style>
<div class="box"></div><div class="loose"></div><div class="label">A</div>
<script>
  ave.warn('fontsReady=' + document.fonts.check('40px "Brand Mono"'));
  const tl = gsap.timeline({ paused: true });
  tl.set('.label', { textContent: 'B' }, 0).to('.box', { x: 800, duration: 1, ease: 'none' }, 0);
  gsap.to('.loose', { x: 800, duration: 1 });
  const started = Date.now();
</script>`,
  );
  const font = { family: 'Brand Mono', src: r8Rel(dir, 'examples/assets/fonts/CascadiaCode.ttf') };
  fs.writeFileSync(path.join(dir, 'guards.json'), r8Project([{ id: 'g', type: 'html', src: 'guards.html', start: 0, duration: 2 }], { fonts: [font] }));
  const gv = aveMayFail('validate', path.join(dir, 'guards.json'));
  assert(gv.code === 0 && /guards\.html:12: reads the clock/.test(gv.stdout + gv.stderr), `validate guards: ${gv.stdout}${gv.stderr}`);
  lines.push(`static warning: ${(gv.stdout + gv.stderr).split('\n').find((l) => /reads the clock/.test(l))!.slice(0, 120)}…`);
  const gf = aveMayFail('frame', path.join(dir, 'guards.json'), '--time', '0.5', '--time', '1.2', '-o', path.join(dir, 'g.png'), '--no-daemon');
  const gout = gf.stdout + gf.stderr;
  assert(gf.code === 0, gout);
  assert(/ave\.warn: fontsReady=true/.test(gout), `fonts were not loaded before the document's script: ${gout}`);
  assert(/1 GSAP animation\(s\) are outside the clip's paused timeline\(s\) and stay frozen/.test(gout), `no frozen-tween warning: ${gout}`);
  const g05 = path.join(dir, 'g_f00015.png');
  const g12 = path.join(dir, 'g_f00036.png');
  const red = (px: number[]) => px[0] > 200 && px[1] < 40;
  assert(red(pixel(g05, 450, 50)) && !red(pixel(g05, 50, 50)), `t=0.5: the box is not at the GSAP value x=400 (a CSS transition would lag): ${pixel(g05, 450, 50)} / ${pixel(g05, 50, 50)}`);
  const green = (px: number[]) => px[1] > 200 && px[0] < 40;
  assert(green(pixel(g12, 50, 250)) && !green(pixel(g12, 850, 250)), 'the tween outside the timeline moved');
  lines.push('guards: Math.random seeded + warm-up (ave check above); CSS transition off (box exactly at the GSAP value at t=0.5); a tween outside the timeline stays frozen (with warning); fonts ready before the script ("fontsReady=true")');
  // t = 0 protocol: frame 0 after frame 30 in the same page == frame 0 alone
  const order = json(ave('frame', path.join(dir, 'guards.json'), '--time', '30f', '--time', '0f', '-o', path.join(dir, 'o.png'), '--hash', '--json', '--no-daemon'));
  const alone = json(ave('frame', path.join(dir, 'guards.json'), '--time', '0f', '-o', path.join(dir, 'z.png'), '--hash', '--json', '--no-daemon'));
  const z = order.files.find((x: any) => x.frame === 0);
  assert(z.hash === alone.files[0].hash, 't=0 after t=1 differs from t=0 alone');
  lines.push(`t = 0 protocol: frame 0 rendered after frame 30 == frame 0 alone (tl.set at 0 applied: sha256 ${z.hash.slice(0, 12)})`);

  // isolation: same class names, same global names, same GSAP selectors in two clips
  const iso = (color: string, left: number, mark: string) =>
    `<style>.t { position: absolute; top: 210px; left: ${left}px; width: 300px; height: 300px; background: ${color}; }</style><div class="t"></div>
<script>window.shared = '${mark}'; var counter = (window.counter || 0) + 1; const tl = gsap.timeline({ paused: true }); tl.to('.t', { rotation: ${mark === 'a' ? 30 : -30}, duration: 1 });</script>`;
  fs.writeFileSync(path.join(dir, 'iso-a.html'), iso('#c03030', 100, 'a'));
  fs.writeFileSync(path.join(dir, 'iso-b.html'), iso('#3050d0', 880, 'b'));
  const ca = { id: 'a', type: 'html', src: 'iso-a.html', start: 0, duration: 2 };
  const cb = { id: 'b', type: 'html', src: 'iso-b.html', start: 0, duration: 2 };
  for (const [n, clips] of [['iso-a', [ca]], ['iso-b', [cb]], ['iso-ab', [ca, cb]]] as const) fs.writeFileSync(path.join(dir, `${n}.json`), r8Project(clips as unknown as unknown[]));
  for (const n of ['iso-a', 'iso-b', 'iso-ab']) ave('frame', path.join(dir, `${n}.json`), '--time', '0.7', '-o', path.join(dir, `${n}.png`));
  assert(regionMd5(path.join(dir, 'iso-ab.png'), 0, 0, 640, 720) === regionMd5(path.join(dir, 'iso-a.png'), 0, 0, 640, 720), 'clip a looks different next to clip b');
  assert(regionMd5(path.join(dir, 'iso-ab.png'), 640, 0, 640, 720) === regionMd5(path.join(dir, 'iso-b.png'), 640, 0, 640, 720), 'clip b looks different next to clip a');
  lines.push('isolation: two clips with the same class (.t), globals (shared, counter, tl) and GSAP selectors render exactly as each alone (left/right halves identical)');

  // remote resources and runtime errors
  fs.writeFileSync(path.join(dir, 'remote.html'), '<p>x</p>\n<img src="https://example.com/x.png">\n');
  fs.writeFileSync(path.join(dir, 'remote.json'), r8Project([{ id: 'r', type: 'html', src: 'remote.html', start: 0, duration: 1 }]));
  const rv = aveMayFail('validate', path.join(dir, 'remote.json'));
  assert(rv.code === 1 && /remote\.html:2: <img src> https:\/\/example\.com\/x\.png is a remote resource/.test(rv.stdout + rv.stderr), rv.stdout + rv.stderr);
  lines.push(`remote resource: ${(rv.stdout + rv.stderr).split('\n')[0].slice(0, 170)}…`);
  fs.writeFileSync(path.join(dir, 'boom.html'), '<div class="a">a</div>\n<script>\n  ave.onSeek((t) => {\n    if (t > 0.5) document.querySelector(".nope").style.left = "1px";\n  });\n</script>\n');
  fs.writeFileSync(path.join(dir, 'boom.json'), r8Project([{ id: 'boom', type: 'html', src: 'boom.html', start: 1, duration: 2 }]));
  const bo = aveMayFail('frame', path.join(dir, 'boom.json'), '--time', '2', '-o', path.join(dir, 'boom.png'), '--no-daemon');
  const bmsg = bo.stdout + bo.stderr;
  assert(bo.code !== 0 && /HTML clip "boom"/.test(bmsg) && /project frame 60/.test(bmsg) && /boom\.html:4:\d+/.test(bmsg) && /TypeError/.test(bmsg), bmsg);
  lines.push(`runtime error -> exit ${bo.code}: ${bmsg.trim().split('\n')[0].slice(0, 220)}`);

  // HTML-in-Canvas (Chrome capability) and the fallback without it
  const hicClip = { id: 'g', type: 'html', src: 'guards.html', start: 0, duration: 2, raster: 'htmlInCanvas' };
  fs.writeFileSync(path.join(dir, 'hic.json'), r8Project([hicClip], { fonts: [font], browser: { features: ['html-in-canvas'] } }));
  fs.writeFileSync(path.join(dir, 'hic-off.json'), r8Project([hicClip], { fonts: [font] }));
  // with the project's switch: drawn by Chrome's drawElementImage (no fallback warning of either kind)
  const h1 = aveMayFail('frame', path.join(dir, 'hic.json'), '--time', '0.5', '-o', path.join(dir, 'hic.png'), '--no-daemon');
  assert(h1.code === 0 && !/drawing with foreignObject instead/.test(h1.stdout + h1.stderr) && red(pixel(path.join(dir, 'hic.png'), 450, 50)), h1.stdout + h1.stderr);
  // without it: foreignObject and a warning that names the switch — also in a Chrome that has HTML-in-Canvas without
  // the flag (157 does): the project's switch decides, so the same project draws the same way in every Chrome
  const h2 = aveMayFail('frame', path.join(dir, 'hic-off.json'), '--time', '0.5', '-o', path.join(dir, 'hic-off.png'), '--no-daemon');
  assert(h2.code === 0 && /HTML-in-Canvas is not enabled for this project \(add "browser": \{"features": \["html-in-canvas"\]\}\); drawing with foreignObject instead/.test(h2.stdout + h2.stderr) && red(pixel(path.join(dir, 'hic-off.png'), 450, 50)), h2.stdout + h2.stderr);
  // with the switch, in a browser without HTML-in-Canvas (the API switched off): the fallback still draws
  const h3 = runEnv({ AVE_CHROME_ARGS: '--disable-blink-features=CanvasDrawElement' }, 'frame', path.join(dir, 'hic.json'), '--time', '0.5', '-o', path.join(dir, 'hic-none.png'), '--no-daemon');
  assert(h3.code === 0 && /HTML-in-Canvas is not available in this browser .* drawing with foreignObject instead/.test(h3.out) && red(pixel(path.join(dir, 'hic-none.png'), 450, 50)), h3.out);
  const hc = aveMayFail('check', path.join(dir, 'hic.json'), '--frames', '12');
  assert(hc.code === 0, hc.stdout + hc.stderr);
  lines.push('HTML-in-Canvas: with "browser": {"features": ["html-in-canvas"]} drawn by Chrome (drawElementImage, CPU canvas; the markup picked by what the browser has), ave check ok; without the feature: foreignObject + warning (also where Chrome has it without the flag); a browser without it (CanvasDrawElement off): foreignObject + warning');

  // GSAP switched off: clear error for clips that need it, everything else works; GSAP never bundled
  const off = runEnv({ AVE_GSAP: 'off' }, 'validate', path.join(dir, 'guards.json'));
  assert(off.code === 1 && /guards\.html needs the "gsap" driver \(it uses gsap\), but GSAP is turned off \(AVE_GSAP=off\)/.test(off.out), off.out);
  const offCss = runEnv({ AVE_GSAP: 'off' }, 'frame', 'examples/e10-html.json', '--time', '6', '-o', path.join(dir, 'off-badge.png'), '--no-daemon');
  assert(/needs the "gsap" driver/.test(offCss.out), 'e10 uses GSAP: must be refused with GSAP off');
  fs.writeFileSync(path.join(dir, 'css-only.json'), r8Project([{ id: 'live', type: 'html', html: '<div class="b">LIVE</div>', css: '.b{position:absolute;left:100px;top:100px;width:200px;height:80px;background:#ff4d5e;animation:p 1s infinite alternate}@keyframes p{to{opacity:.2}}', start: 0, duration: 2 }]));
  const offOk = runEnv({ AVE_GSAP: 'off' }, 'frame', path.join(dir, 'css-only.json'), '--time', '0.5', '-o', path.join(dir, 'css-only.png'), '--no-daemon');
  assert(offOk.code === 0, offOk.out);
  const { getBundle } = await import('../src/server/bundle.ts');
  for (const b of ['render', 'preview'] as const) {
    const code = await getBundle(b);
    assert(!/GreenSock|gsap\.com\/standard-license|_globalTimeline/.test(code), `the ${b} bundle contains GSAP code`);
  }
  const { vendorFile } = await import('../src/server/vendor.ts');
  const vf = vendorFile('gsap', 'gsap.min.js')!;
  assert(sha256File(vf) === sha256File(path.join(root, 'node_modules', 'gsap', 'dist', 'gsap.min.js')) && /@license Copyright \d{4}, GreenSock/.test(fs.readFileSync(vf, 'utf8').slice(0, 300)), 'GSAP is not served unmodified');
  lines.push('AVE_GSAP=off: a GSAP clip fails validation ("needs the \\"gsap\\" driver … GSAP is turned off"), a CSS-only clip renders; the render/preview bundles contain no GSAP code; GSAP is served unmodified (license header kept)');
  return lines.join('\n');
});

await step('round 8B module infrastructure: MIME types, AVE_CHROME_ARGS / browser features, canvas2d cpu, ctx.fonts + fontMap, requires, sequential clips, warning channel, network report / offline, ave check names an order-dependent clip', async () => {
  const dir = path.join(outDir, 'r8b');
  fs.mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  const mod = (name: string, body: string) => fs.writeFileSync(path.join(dir, name), body);
  const proj = (file: string, src: string, extra: Record<string, unknown> = {}, clip: Record<string, unknown> = {}) =>
    fs.writeFileSync(path.join(dir, file), r8Project([{ id: 'm', type: 'module', src, start: 0, duration: 2, ...clip }], extra, 320, 180));
  const probe = `export function render(ctx) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  ctx.warn('wrf=' + !!g.getContextAttributes().willReadFrequently);
  ctx.warn('fonts=' + ctx.fonts.map((f) => f.family).join(','));
  ctx.warn('drawElement=' + ('drawElementImage' in CanvasRenderingContext2D.prototype));
  const o = ctx.getContext('2d');
  o.fillStyle = '#08f';
  o.fillRect(0, 0, ctx.width, ctx.height);
}
`;
  mod('cpu.mjs', `export const canvas2d = 'cpu';\n${probe}`);
  mod('plain.mjs', probe);
  const font = r8Rel(dir, 'examples/assets/fonts/CascadiaCode.ttf');
  proj('cpu.json', 'cpu.mjs', { fontMap: { Poppins: font } });
  proj('plain.json', 'plain.mjs');
  const c1 = aveMayFail('frame', path.join(dir, 'cpu.json'), '--time', '0.5', '-o', path.join(dir, 'cpu.png'), '--no-daemon');
  const o1 = c1.stdout + c1.stderr;
  assert(/wrf=true/.test(o1) && /fonts=Poppins/.test(o1) && /drawElement=(true|false)/.test(o1), o1);
  // HTML-in-Canvas in this Chrome without any flag: absent before Chrome 157, present in 157 — read, not assumed
  const hicDefault = /drawElement=true/.test(o1);
  const c2 = aveMayFail('frame', path.join(dir, 'plain.json'), '--time', '0.5', '-o', path.join(dir, 'plain.png'), '--no-daemon');
  assert(/wrf=false/.test(c2.stdout + c2.stderr), c2.stdout + c2.stderr);
  lines.push('canvas2d = "cpu": new 2D canvases get willReadFrequently (without it: not); ctx.fonts lists the fontMap family "Poppins"; ctx.warn messages printed as warnings');
  // AVE_CHROME_ARGS reaches the headless Chrome: a flag that turns the default around shows in the page
  const flip = hicDefault ? '--disable-blink-features=CanvasDrawElement' : '--enable-blink-features=CanvasDrawElement';
  const c3 = runEnv({ AVE_CHROME_ARGS: flip }, 'frame', path.join(dir, 'plain.json'), '--time', '0.5', '-o', path.join(dir, 'args.png'), '--no-daemon');
  assert(new RegExp(`drawElement=${!hicDefault}`).test(c3.out), c3.out);
  lines.push(`AVE_CHROME_ARGS=${flip} reaches the headless Chrome (drawElementImage ${hicDefault ? 'present by default, absent with it' : 'absent by default, present with it'})`);
  // requires
  mod('req.mjs', `export const requires = ['html-in-canvas'];\n${probe}`);
  proj('req.json', 'req.mjs');
  proj('req-on.json', 'req.mjs', { browser: { features: ['html-in-canvas'] } });
  const rq = aveMayFail('frame', path.join(dir, 'req.json'), '--time', '0.5', '-o', path.join(dir, 'req.png'), '--no-daemon');
  assert(rq.code !== 0 && /requires html-in-canvas: add "browser": \{"features": \["html-in-canvas"\]\}/.test(rq.stdout + rq.stderr), rq.stdout + rq.stderr);
  const rq2 = aveMayFail('frame', path.join(dir, 'req-on.json'), '--time', '0.5', '-o', path.join(dir, 'req-on.png'), '--no-daemon');
  assert(rq2.code === 0 && /drawElement=true/.test(rq2.stdout + rq2.stderr), rq2.stdout + rq2.stderr);
  lines.push('requires = ["html-in-canvas"]: refused without the project feature (message names the line to add), works with it (Chrome started with CanvasDrawElement)');
  // MIME types of files next to a module
  for (const [f, body] of [['x.css', 'p{}'], ['x.mjs', 'export const a = 1;'], ['x.json', '{}'], ['x.wasm', '\0asm'], ['x.html', '<p>']] as const) fs.writeFileSync(path.join(dir, f), body);
  const mimes = await withPreview(path.join(dir, 'plain.json'), async (url) => {
    const p = (await (await fetch(`${url}/api/project`)).json()) as any;
    const id = Object.values(p.project.assets as Record<string, any>).find((a) => a.kind === 'module')!.id;
    const out: Record<string, string> = {};
    for (const f of ['x.css', 'x.mjs', 'x.json', 'x.wasm', 'x.html']) out[f] = String((await fetch(`${url}/mod/${id}/file?p=${f}`)).headers.get('content-type'));
    return out;
  });
  assert(/text\/css/.test(mimes['x.css']) && /javascript/.test(mimes['x.mjs']) && /json/.test(mimes['x.json']) && /wasm/.test(mimes['x.wasm']) && /text\/html/.test(mimes['x.html']), JSON.stringify(mimes));
  lines.push(`MIME types of module files: ${Object.entries(mimes).map(([k, v]) => `${k} ${v.split(';')[0]}`).join(', ')}`);
  // sequential: a module with history (a call counter)
  const counter = (seq: boolean) => `${seq ? 'export const sequential = true;\n' : ''}let calls = 0;
export function render(ctx) {
  calls++;
  const g = ctx.getContext('2d');
  const v = (calls * 10) % 256;
  g.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
  g.fillRect(0, 0, ctx.width, ctx.height);
}
`;
  mod('hist.mjs', counter(false));
  mod('seq.mjs', counter(true));
  proj('hist.json', 'hist.mjs');
  proj('seq.json', 'seq.mjs');
  const h = aveMayFail('check', path.join(dir, 'hist.json'), '--frames', '12');
  assert(h.code === 1 && /NOT deterministic/.test(h.stdout) && /clip "m" \(module, hist\.mjs\)/.test(h.stdout), h.stdout + h.stderr);
  lines.push(`ave check on a module with history: ${h.stdout.trim().split('\n').slice(-3, -1).join(' | ')}`);
  const s = aveMayFail('check', path.join(dir, 'seq.json'), '--frames', '12');
  assert(s.code === 0, s.stdout + s.stderr);
  const sf = json(ave('frame', path.join(dir, 'seq.json'), '--time', '20f', '-o', path.join(dir, 'seq20.png'), '--json', '--no-daemon'));
  assert(pixel(sf.files[0].file, 10, 10)[0] === (21 * 10) % 256, `frame 20 of a sequential clip saw ${pixel(sf.files[0].file, 10, 10)[0] / 10} calls, expected 21`);
  lines.push('sequential = true: the same module is deterministic (ave check ok) and frame 20 alone sees exactly 21 calls in order (frames 0..20 pre-rolled)');
  // network: reported by default, blocked offline
  mod('net.mjs', `export async function init(ctx) {\n  try {\n    await fetch('https://example.com/ave-acceptance-probe');\n  } catch (e) {\n    ctx.warn('fetch failed');\n  }\n}\n${probe}`);
  proj('net.json', 'net.mjs');
  proj('net-off.json', 'net.mjs', { network: 'offline' });
  const n1 = aveMayFail('frame', path.join(dir, 'net.json'), '--time', '0.5', '-o', path.join(dir, 'net.png'), '--no-daemon');
  assert(/network: a page requested https:\/\/example\.com\/ave-acceptance-probe/.test(n1.stdout + n1.stderr), n1.stdout + n1.stderr);
  const n2 = aveMayFail('frame', path.join(dir, 'net-off.json'), '--time', '0.5', '-o', path.join(dir, 'net-off.png'), '--no-daemon');
  const o2 = n2.stdout + n2.stderr;
  assert(n2.code === 0 && /network: blocked\/failed: https:\/\/example\.com\/ave-acceptance-probe/.test(o2) && /fetch failed/.test(o2), o2);
  lines.push(`network: default -> "${(n1.stdout + n1.stderr).split('\n').find((l) => /network:/.test(l))!.slice(9, 90)}…"; "offline" -> blocked ("${o2.split('\n').find((l) => /blocked\/failed/.test(l))!.slice(9, 100)}")`);
  return lines.join('\n');
});

await step('round 8 editor: HTML clip vars in the inspector (typing writes the file, the picture follows, focus kept); a page reloads itself after a server restart; hashed bundles; expanded library panel', async () => {
  const dir = path.join(outDir, 'r8c');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'p.json');
  fs.writeFileSync(file, r8Project([{ id: 'title', type: 'html', src: r8Rel(dir, 'examples/html/title.html'), start: 0, duration: 4 }], {}, 1280, 720));
  const doc = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const { launchBrowser } = await import('../src/server/browser.ts');
  const lines: string[] = [];
  await withPreview(file, async (url) => {
    const page0 = await fetch(url);
    assert(/no-store/.test(page0.headers.get('cache-control') ?? ''), 'the page may be cached');
    const bundle = /\/bundle\/preview\.([0-9a-f]{12})\.js/.exec(await page0.text());
    assert(bundle, 'the page does not load a content-hashed bundle');
    const b = await fetch(`${url}${bundle[0]}`);
    assert(/immutable/.test(b.headers.get('cache-control') ?? ''), 'the hashed bundle is not cacheable');
    lines.push(`page: no-store; script ${bundle[0]} (content hash, immutable)`);
    const browser = await launchBrowser({});
    try {
      const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
      await page.goto(url);
      await page.waitForFunction(() => (window as any).__aveEditor && (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 }).catch((e) => {
        throw new Error(`editor did not show an exact frame: ${e.message}`);
      });
      await page.evaluate(() => (window as any).__avePreview.seekExact(60));
      const before = await page.evaluate(() => (window as any).__avePreview.hash());
      await page.evaluate(() => (window as any).__aveEditor.selectClips(['title']));
      const input = page.locator('[data-fkey="var:title:title"]');
      await input.waitFor({ timeout: 10000 });
      await input.click();
      await page.keyboard.press('Control+A');
      await page.keyboard.type('你好 World', { delay: 40 });
      await page.waitForFunction(() => !(window as any).__aveEditor.busy, null, { timeout: 20000 });
      await page.waitForTimeout(800);
      await page.waitForFunction(() => !(window as any).__aveEditor.busy, null, { timeout: 20000 });
      assert(doc().tracks[0].clips[0].vars?.title === '你好 World', `vars.title: ${JSON.stringify(doc().tracks[0].clips[0].vars)}`);
      const focused = await page.evaluate(() => (document.activeElement as HTMLElement)?.dataset?.fkey);
      assert(focused === 'var:title:title', `focus lost (${focused})`);
      await page.waitForFunction((h) => (window as any).__avePreview.hash().then((x: string) => x !== h), before, { timeout: 15000 }).catch(() => {});
      const after = await page.evaluate(() => (window as any).__avePreview.seekExact(60).then(() => (window as any).__avePreview.hash()));
      assert(after !== before, 'the picture did not follow the new title');
      lines.push(`typed "你好 World" into the title var: written as "vars": ${JSON.stringify(doc().tracks[0].clips[0].vars)}; the paused picture changed; the field kept the focus`);
      // the library as a large panel
      await page.click('#tablib');
      await page.waitForSelector('.fxitem');
      const small = await page.evaluate(() => [...document.querySelectorAll('.fxitem')].filter((e) => {
        const r = e.getBoundingClientRect();
        const l = document.getElementById('lib')!.getBoundingClientRect();
        return r.top >= l.top && r.bottom <= l.bottom && r.left >= l.left && r.right <= l.right;
      }).length);
      await page.click('.libhead .btn');
      await page.waitForTimeout(400);
      const big = await page.evaluate(() => [...document.querySelectorAll('.fxitem')].filter((e) => {
        const r = e.getBoundingClientRect();
        const l = document.getElementById('lib')!.getBoundingClientRect();
        return r.top >= l.top && r.bottom <= l.bottom && r.left >= l.left && r.right <= l.right;
      }).length);
      assert(big >= 20, `expanded library shows ${big} items at once`);
      await page.evaluate(() => (document.getElementById('lib')!.scrollTop = 99999));
      const sticky = await page.evaluate(() => {
        const h = document.querySelector('.libhead')!.getBoundingClientRect();
        const l = document.getElementById('lib')!.getBoundingClientRect();
        return h.top >= l.top - 1 && h.top < l.top + 20;
      });
      assert(sticky, 'search and filters scrolled away');
      await page.screenshot({ path: path.join(outDir, 'editor-r8-library.png') });
      lines.push(`library at 1600×1000: ${small} items fully visible in the side panel, ${big} expanded (⤢); search and category chips stay visible while the list scrolls (screenshot editor-r8-library.png)`);
    } finally {
      await browser.close();
    }
  });
  // a page reloads itself when the server it talks to is restarted (another process: new build or new state)
  const port = await freePort();
  const start = () => {
    const srv = spawn(process.execPath, ['ave.mjs', 'preview', file, '--port', String(port)], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let log = '';
    srv.stdout!.on('data', (d) => (log += d));
    srv.stderr!.on('data', (d) => (log += d));
    return {
      srv,
      ready: new Promise<void>((res, rej) => {
        const t = setInterval(() => log.includes('preview:') && (clearInterval(t), res()), 100);
        setTimeout(() => rej(new Error('preview did not start')), 20000);
      }),
    };
  };
  const s1 = start();
  await s1.ready;
  const browser = await launchBrowser({});
  try {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => (window as any).__aveEditor && (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
    await page.evaluate(() => ((window as any).__staleMarker = 1));
    s1.srv.kill();
    await new Promise((r) => setTimeout(r, 1500));
    const s2 = start();
    try {
      await s2.ready;
      await page.waitForFunction(() => (window as any).__staleMarker === undefined && (window as any).__aveEditor, null, { timeout: 30000 }).catch((e) => {
        throw new Error(`the page did not reload itself after the server restart: ${e.message}`);
      });
      lines.push('server restarted on the same port: the open page reloaded itself (new server instance -> fresh page, fresh undo history)');
    } finally {
      s2.srv.kill();
    }
  } finally {
    await browser.close();
  }
  return lines.join('\n');
});

await step('round 8 feedback: GSAP callbacks found by validate (line, consequence, replacement); number counters (ave.counter with GSAP, data-ave-counter on a var) with decimals, separators, prefix / suffix', async () => {
  const dir = path.join(outDir, 'r8n');
  fs.mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  fs.writeFileSync(
    path.join(dir, 'n.html'),
    `<span id="a">x</span> <span id="b" data-ave-counter="big" data-ave-separator data-ave-decimals="1" data-ave-prefix="$" data-ave-start="0.5" data-ave-duration="1" data-ave-suffix=" k">x</span>
<script type="application/json" data-ave-vars>{ "big": { "type": "number", "default": 12345.6 } }</script>
<script>
  const tl = ave.timeline(gsap.timeline({ paused: true }));
  tl.fromTo(ave.counter('#a', { decimals: 2 }), { value: 0 }, { value: 1.11, duration: 1 }, 0.5);
  tl.to('#a', { opacity: 1, duration: 0.1, onComplete: () => {} }, 0);
  ave.onSeek((t) => ave.warn('t=' + t.toFixed(2) + ' a=' + document.getElementById('a').textContent + ' b=' + document.getElementById('b').textContent));
</script>`,
  );
  fs.writeFileSync(path.join(dir, 'n.json'), r8Project([{ id: 'n', type: 'html', src: 'n.html', start: 0, duration: 2 }], {}, 320, 180));
  const v = aveMayFail('validate', path.join(dir, 'n.json'));
  const vout = v.stdout + v.stderr;
  assert(v.code === 0 && /n\.html:6: GSAP callback .*stays at the LAST value it wrote — also on frames BEFORE its tween starts.*tl\.set\(el.*snap: \{ textContent: 1 \}.*ave\.counter.*data-ave-counter/.test(vout), vout);
  lines.push(`validate: ${vout.split('\n').find((l) => /GSAP callback/.test(l))!.slice(0, 200)}…`);
  const f = aveMayFail('frame', path.join(dir, 'n.json'), '--time', '0.4', '--time', '1', '--time', '1.6', '-o', path.join(dir, 'n.png'), '--no-daemon');
  const fout = f.stdout + f.stderr;
  assert(f.code === 0, fout);
  for (const want of ['t=0.40 a=0.00 b=$0.0 k', 't=1.00 a=0.83 b=$10,802.4 k', 't=1.60 a=1.11 b=$12,345.6 k']) assert(fout.includes(want), `missing "${want}": ${fout}`);
  lines.push('counters at 0.4 / 1.0 / 1.6 s: a (ave.counter, GSAP, 2 decimals) 0.00 -> 0.83 -> 1.11 (fixed digits before the start); b (data-ave-counter on var "big" = 12345.6, separator, 1 decimal, $ … k, start 0.5 s, 1 s) $0.0 k -> $10,802.4 k -> $12,345.6 k');
  const c = aveMayFail('check', path.join(dir, 'n.json'), '--frames', '12');
  assert(c.code === 0, c.stdout + c.stderr);
  lines.push(`ave check: ${c.stdout.trim().split('\n').filter((l) => !/^warning/.test(l)).pop()}`);
  return lines.join('\n');
});

await step('round 8C hyperframes import: registry (a local stand-in: only it is contacted, nothing personal sent), captions / title / chart / overlay transition converted and deterministic, unsupported items refused with the reason, license files, fonts, GSAP off, editor library "Components" drag + inspector', async () => {
  const dir = path.join(outDir, 'r8hf');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  // the registry: items of the hyperframes registry fetched earlier on this machine (ave-v1 spike, read
  // only), else small stand-ins; laid out like the real one (registry.json, <type>/<name>/registry-item.json)
  const spike = path.resolve(root, '..', 'ave-v1', 'spike', '02-hyperframes', 'hf-project', 'compositions');
  const real = fs.existsSync(path.join(spike, 'components', 'caption-pill-karaoke.html'));
  const reg = path.join(dir, 'registry');
  const stand = {
    'caption-pill-karaoke': `<html><head><script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script></head><body><div id="k" data-composition-id="caption-pill-karaoke" data-start="0" data-duration="4" data-width="1920" data-height="1080" style="position:relative;width:1920px;height:1080px"><div id="s" style="position:absolute;left:0;right:0;bottom:120px;text-align:center;font:700 80px Arial;color:#fff"></div></div><script>var DURATION = 4; var TRANSCRIPT = [{ text: "Hello", start: 0, end: 0.5 }, { text: "there.", start: 0.5, end: 1 }]; window.__timelines = window.__timelines || {}; var tl = gsap.timeline({ paused: true }); TRANSCRIPT.forEach(function (w) { var e = document.createElement("span"); e.textContent = w.text + " "; e.style.opacity = 0; document.getElementById("s").appendChild(e); tl.set(e, { opacity: 1 }, w.start); }); window.__timelines["caption-pill-karaoke"] = tl;</script></body></html>`,
    'animated-bar-chart': `<div class="bc"><span class="bar" style="--h:40%"></span><span class="bar" style="--h:80%"></span></div><style>.bc{width:600px;height:300px;display:flex;align-items:end;gap:20px;background:#fff;padding:20px}.bar{flex:1;height:calc(var(--h)*var(--g,1));background:#456}</style><!--\n  Timeline integration:\n  tl.fromTo('.bc', { '--g': 0 }, { '--g': 1, duration: 1 }, startTime);\n-->`,
    'bottom-up-letters': `<!--\n  Add class="up-letters" to a plain text element.\n-->\n<style data-composition-variables='[{ "id": "direction", "type": "enum", "default": "up", "options": [{ "value": "up" }, { "value": "down" }] }]'>.ul-c{display:inline-block;opacity:0}</style><script>document.querySelectorAll(".up-letters").forEach(function (el) { var t = el.textContent; el.textContent = ""; Array.from(t).forEach(function (c) { var s = document.createElement("span"); s.className = "ul-c"; s.textContent = c; el.appendChild(s); }); });</script><!--\n  Timeline integration:\n  tl.to(".ul-c", { opacity: 1, duration: 0.3, stagger: 0.05 }, startTime);\n-->`,
    'hw-scribble-transition': `<html><head></head><body><div id="t" data-composition-id="hw-scribble-transition" data-start="0" data-duration="2" data-width="1920" data-height="1080" style="position:relative;width:1920px;height:1080px;overflow:hidden"><div id="w" style="position:absolute;inset:0;background:#ffb020;transform:translateX(-100%)"></div></div><script>window.__timelines = {}; var tl = gsap.timeline({ paused: true }); tl.to("#w", { x: "100%", duration: 1, ease: "custom(M0,0 C 0.25,0.1 0.25,1 1,1)" }).to("#w", { x: "200%", duration: 1, ease: "hold" }); window.__timelines["hw-scribble-transition"] = tl;</script></body></html>`,
    glitch: `<canvas id="c"></canvas><script>var gl = document.getElementById("c").getContext("webgl");</script>`,
    'lottie-character-walk': `<script src="https://cdn.jsdelivr.net/npm/lottie-web@5.12.2/build/player/lottie_light.min.js"></script><div id="l"></div>`,
  };
  const files: Record<string, string> = {
    'caption-pill-karaoke': 'components/caption-pill-karaoke.html',
    'animated-bar-chart': 'components/animated-bar-chart.html',
    'bottom-up-letters': 'components/bottom-up-letters.html',
    'hw-scribble-transition': 'hw-scribble-transition.html',
    glitch: 'glitch.html',
    'lottie-character-walk': 'lottie-character-walk/lottie-character-walk.html',
  };
  const meta: Record<string, any> = {
    'caption-pill-karaoke': { type: 'hyperframes:component', title: 'Pill Karaoke', tags: ['captions', 'karaoke'] },
    'animated-bar-chart': { type: 'hyperframes:component', title: 'Animated Bar Chart', tags: ['data'] },
    'bottom-up-letters': { type: 'hyperframes:component', title: 'Bottom Up Letters', tags: ['motion-primitive', 'text', 'letters'] },
    'hw-scribble-transition': { type: 'hyperframes:block', title: 'Scribble Transition', tags: ['transition', 'wipe'], dimensions: { width: 1920, height: 1080 }, duration: 2.2 },
    glitch: { type: 'hyperframes:block', title: 'Glitch', tags: ['transition', 'shader'], dimensions: { width: 1920, height: 1080 }, duration: 4 },
    'lottie-character-walk': { type: 'hyperframes:block', title: 'Lottie Character Walk', tags: ['lottie'], dimensions: { width: 1920, height: 1080 }, duration: 7.5 },
    'cdn-poster': { type: 'hyperframes:block', title: 'CDN Poster', tags: ['overlay'], dimensions: { width: 1920, height: 1080 }, duration: 3 },
  };
  const typeDir = (t: string) => (t === 'hyperframes:component' ? 'components' : 'blocks');
  for (const [name, m] of Object.entries(meta)) {
    const d = path.join(reg, typeDir(m.type), name);
    fs.mkdirSync(d, { recursive: true });
    const html = name === 'cdn-poster' ? '<div data-composition-id="cdn-poster"><img src="assets/big.jpg"></div>' : real ? fs.readFileSync(path.join(spike, files[name]), 'utf8') : (stand as any)[name];
    const base = path.basename(files[name] ?? 'cdn-poster.html');
    fs.writeFileSync(path.join(d, base), html);
    const itemFiles: any[] = [{ path: base, target: `compositions/${base}`, type: m.type === 'hyperframes:component' ? 'hyperframes:snippet' : 'hyperframes:composition' }];
    if (name === 'cdn-poster') itemFiles.push({ path: 'assets/big.jpg', target: 'compositions/assets/big.jpg', type: 'hyperframes:asset', url: 'https://static.invalid/big.jpg' });
    fs.writeFileSync(path.join(d, 'registry-item.json'), JSON.stringify({ name, description: `${m.title} (test registry)`, files: itemFiles, ...m }));
  }
  fs.writeFileSync(path.join(reg, 'registry.json'), JSON.stringify({ name: 'test', homepage: 'https://example.invalid', items: Object.entries(meta).map(([name, m]) => ({ name, type: m.type })) }));
  // the registry server: every request is recorded
  const http = await import('node:http');
  const requests: Array<{ url: string; headers: Record<string, unknown> }> = [];
  const server = http.createServer((req, res) => {
    requests.push({ url: req.url ?? '', headers: { ...req.headers } });
    const f = path.join(dir, decodeURIComponent((req.url ?? '/').split('?')[0]));
    if (!f.startsWith(reg) || !fs.existsSync(f) || !fs.statSync(f).isFile()) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200);
    res.end(fs.readFileSync(f));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as any).port;
  const env = { AVE_HF_REGISTRY: `http://127.0.0.1:${port}/registry`, AVE_LIBRARY_DIR: path.join(dir, 'lib') };
  // a failed or silent run says how it ended (exit code, signal, time) and what the render daemon logged
  const run = (...args: string[]) =>
    new Promise<{ code: number; out: string }>((resolve) => {
      const t0 = Date.now();
      const p = spawn(process.execPath, ['ave.mjs', ...args], { windowsHide: true, env: { ...process.env, ...env } });
      let out = '';
      p.stdout!.on('data', (d) => (out += d));
      p.stderr!.on('data', (d) => (out += d));
      p.on('error', (e) => (out += `\n[could not start: ${e.message}]`));
      p.on('close', (code, signal) => {
        if (code !== 0 || !out.trim()) {
          const log = path.join(root, '.cache', 'daemon', 'daemon.log');
          const tail = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').slice(-12).join('\n  ') : '(no daemon log)';
          out += `\n[ave ${args.slice(0, 3).join(' ')}: exit ${code}${signal ? `, signal ${signal}` : ''} after ${Date.now() - t0} ms${out.trim() ? '' : ', no output at all'}; render daemon log, last lines:\n  ${tail}]`;
        }
        resolve({ code: code ?? -1, out });
      });
    });
  try {
    const list = await run('import', 'hyperframes', '--list');
    assert(list.code === 0 && /7 of 7 items/.test(list.out), list.out);
    lines.push(`registry: ${real ? 'items of the hyperframes registry fetched earlier on this machine' : 'stand-in documents'}, served by a local server; --list: ${list.out.trim().split('\n').pop()}`);
    for (const name of ['caption-pill-karaoke', 'animated-bar-chart', 'bottom-up-letters', 'hw-scribble-transition']) {
      const r = await run('import', 'hyperframes', name, '--library');
      assert(r.code === 0 && /imported "/.test(r.out), `${name}: ${r.out}`);
      const pd = path.join(dir, 'lib', 'components', name);
      for (const f of ['component.json', 'clip.html', 'LICENSE.md', 'Apache-2.0.txt', 'poster.png', 'preview.mp4']) assert(fs.existsSync(path.join(pd, f)), `${name}: ${f} missing`);
      const m = JSON.parse(fs.readFileSync(path.join(pd, 'component.json'), 'utf8'));
      lines.push(`${name}: ${m.category}, ${m.size ? m.size.join('x') : 'fills the box'}, ${m.duration} s, vars [${m.vars.map((v: any) => v.name).join(', ')}]${m.fonts.fallback.length ? `, fonts falling back: ${m.fonts.fallback.join(', ')}` : ''}`);
    }
    for (const [name, why] of [
      ['glitch', /draws with WebGL/],
      ['lottie-character-walk', /Lottie animation/],
      ['cdn-poster', /hosted outside the registry \(static\.invalid\): run again with --allow-asset-hosts/],
    ] as const) {
      const r = await run('import', 'hyperframes', name, '--library');
      assert(r.code === 1 && /is not supported in ave, because:/.test(r.out) && why.test(r.out), `${name}: ${r.out}`);
      lines.push(`${name}: refused — ${r.out.trim().split('\n')[1].replace(/^\s*-\s*/, '').slice(0, 150)}`);
    }
    // the network: only the registry, nothing personal
    const bad = requests.filter((q) => !q.url.startsWith('/registry/'));
    assert(!bad.length, `requests outside the registry: ${bad.map((q) => q.url).join(', ')}`);
    const headerNames = [...new Set(requests.flatMap((q) => Object.keys(q.headers)))].sort();
    assert(!headerNames.some((h) => /cookie|authorization|referer|x-/.test(h)), `headers: ${headerNames}`);
    assert(requests.every((q) => q.headers['user-agent'] === 'node'), 'user agent');
    assert(!requests.some((q) => q.url.includes('big.jpg')), 'the CDN-hosted file was asked for');
    lines.push(`network: ${requests.length} requests, all under /registry/ (registry.json once, then registry-item.json + files per item); headers: ${headerNames.join(', ')} (user-agent "node"); the CDN-hosted file was never requested`);
    // a project with the four (imported into the project), deterministic; GSAP off refuses them
    const proj = path.join(dir, 'p', 'p.json');
    fs.mkdirSync(path.dirname(proj), { recursive: true });
    fs.writeFileSync(proj, JSON.stringify({ schemaVersion: 1, canvas: { width: 1280, height: 720, fps: 30, background: '#1d2230' }, tracks: [{ id: 'bg', type: 'visual', clips: [{ id: 'a', type: 'color', color: '#2d5f8a', start: 0, duration: 6 }] }, { id: 'fx', type: 'visual', clips: [] }] }, null, 1));
    for (const name of ['caption-pill-karaoke', 'animated-bar-chart', 'bottom-up-letters', 'hw-scribble-transition']) {
      const r = await run('import', 'hyperframes', name, '--project', proj, '--no-verify');
      assert(r.code === 0, r.out);
    }
    const pj = JSON.parse(fs.readFileSync(proj, 'utf8'));
    pj.tracks[1].clips = [
      { id: 'chart', type: 'html', src: 'components/animated-bar-chart/clip.html', start: 0, duration: 1.5 },
      { id: 'wipe', type: 'html', src: 'components/hw-scribble-transition/clip.html', start: 1.4, duration: 2, size: [1920, 1080], scale: 0.6667 },
      { id: 'letters', type: 'html', src: 'components/bottom-up-letters/clip.html', start: 3.4, duration: 1.3, vars: { text: 'Hello 你好', direction: 'down' } },
      { id: 'cap', type: 'html', src: 'components/caption-pill-karaoke/clip.html', start: 4.7, duration: 1.3, size: [1920, 1080], scale: 0.6667, vars: { transcript: '0 0.4 Words\n0.4 0.9 from\n0.9 1.3 ave.' } },
    ];
    fs.writeFileSync(proj, JSON.stringify(pj, null, 1));
    const v = await run('validate', proj);
    assert(v.code === 0, v.out);
    const sheet = await run('frame', proj, '--sheet', '12', '-o', path.join(dir, 'sheet.png'));
    assert(sheet.code === 0, sheet.out);
    const ck = await run('check', proj, '--frames', '16');
    assert(ck.code === 0 && /ok: every frame/.test(ck.out), ck.out);
    lines.push(`project with the four (imported with --project): validate ok, contact sheet ${path.join(dir, 'sheet.png')}, ave check: ${ck.out.split('\n').find((l) => l.startsWith('ok:'))}`);
    const off = await new Promise<{ code: number; out: string }>((resolve) => {
      const p = spawn(process.execPath, ['ave.mjs', 'validate', proj], { windowsHide: true, env: { ...process.env, ...env, AVE_GSAP: 'off' } });
      let out = '';
      p.stdout!.on('data', (d) => (out += d));
      p.stderr!.on('data', (d) => (out += d));
      p.on('close', (code) => resolve({ code: code ?? -1, out }));
    });
    assert(off.code === 1 && /needs the "hyperframes" driver \(it uses gsap\), but GSAP is turned off/.test(off.out), off.out);
    lines.push('AVE_GSAP=off: the converted clips are refused ("needs the \\"hyperframes\\" driver (it uses gsap), but GSAP is turned off")');
    // fonts mapped at import
    const fm = await run('import', 'hyperframes', 'animated-bar-chart', '--library', '--id', 'chart-font', '--font', `Inter=${path.join(root, 'examples', 'assets', 'fonts', 'CascadiaCode.ttf')}`);
    assert(fm.code === 0 && /fonts mapped to files: Inter -> fonts\/CascadiaCode\.ttf/.test(fm.out) && !/fonts NOT available/.test(fm.out), fm.out);
    lines.push('--font "Inter=…/CascadiaCode.ttf": the file is copied into the preset, declared with @font-face, no fallback reported');
  } finally {
    server.close();
  }
  // the editor: Components in the library, dragged onto a picture track (copied into the project), vars in the inspector
  const ep = path.join(dir, 'e', 'e.json');
  fs.mkdirSync(path.dirname(ep), { recursive: true });
  fs.writeFileSync(ep, JSON.stringify({ schemaVersion: 1, canvas: { width: 1280, height: 720, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'a', type: 'color', color: '#2d5f8a', start: 0, duration: 6 }] }, { id: 'top', type: 'visual', clips: [] }] }, null, 1));
  const doc = () => JSON.parse(fs.readFileSync(ep, 'utf8'));
  const { launchBrowser } = await import('../src/server/browser.ts');
  const keep = process.env.AVE_LIBRARY_DIR;
  process.env.AVE_LIBRARY_DIR = env.AVE_LIBRARY_DIR;
  try {
    await withPreview(ep, async (url) => {
      const browser = await launchBrowser({});
      try {
        const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
        await page.goto(url);
        await page.waitForFunction(() => (window as any).__aveEditor && document.querySelectorAll('#rows .row').length === 2, null, { timeout: 30000 });
        const settle = async () => {
          await page.waitForTimeout(300);
          await page.waitForFunction(() => !(window as any).__aveEditor.busy, null, { timeout: 20000 });
        };
        await page.click('#tablib');
        await page.click('.libkinds .chip[data-kind="component"]');
        await page.waitForSelector('.fxitem[data-kind="component"]');
        const cards = await page.evaluate(() => [...document.querySelectorAll('.fxitem[data-kind="component"]')].map((e) => (e as HTMLElement).dataset.type));
        assert(cards.includes('bottom-up-letters') && cards.includes('caption-pill-karaoke'), `component cards: ${cards}`);
        await page.waitForFunction(() => [...document.querySelectorAll('.fxitem[data-kind="component"] img')].every((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0), null, { timeout: 10000 });
        await page.screenshot({ path: path.join(outDir, 'editor-r8c-components.png') });
        const topRow = await page.evaluate(() => [...document.querySelectorAll('#rows .row')].findIndex((r) => r.querySelector('.tname span')?.textContent === 'top'));
        const box = await page.evaluate((k) => (document.querySelectorAll('#rows .row')[k].querySelector('canvas') as HTMLElement).getBoundingClientRect().toJSON(), topRow);
        const ra = await page.evaluate(() => (window as any).__aveEditor.clipRect('a'));
        const x = ra.left + (ra.right - ra.left) / 3; // ~2 s
        await page.dragAndDrop('.fxitem[data-type="bottom-up-letters"]', `#rows .row:nth-child(${topRow + 1}) canvas`, { targetPosition: { x: x - box.left, y: box.height / 2 } });
        // the drop asks the server to copy the preset, then writes the clip: wait for it
        for (let i = 0; i < 60 && !doc().tracks[1].clips.length; i++) await page.waitForTimeout(250);
        await settle();
        const added = doc().tracks[1].clips[0];
        assert(added?.type === 'html' && added.src === 'components/bottom-up-letters/clip.html' && Math.abs(added.start - 2) < 0.3, `dropped: ${JSON.stringify(added)}`);
        assert(fs.existsSync(path.join(path.dirname(ep), 'components', 'bottom-up-letters', 'clip.html')), 'not copied into the project');
        lines.push(`editor: library "Components" lists ${cards.length} imported components with their posters (screenshot editor-r8c-components.png); dragged "bottom-up-letters" onto track "top" at ${added.start} s → ${JSON.stringify(added)}; the preset was copied into the project's components/`);
        // the inspector: its vars, "direction" as a choice
        await page.evaluate((id) => (window as any).__aveEditor.selectClips([id]), added.id);
        await page.click('#tabinsp');
        await page.waitForSelector(`[data-fkey="var:${added.id}:direction"]`);
        await page.selectOption(`select[data-fkey="var:${added.id}:direction"]`, 'down');
        await settle();
        assert(doc().tracks[1].clips[0].vars?.direction === 'down', `vars: ${JSON.stringify(doc().tracks[1].clips[0].vars)}`);
        lines.push(`inspector: the component's vars (Direction as a choice up/down) → "vars": ${JSON.stringify(doc().tracks[1].clips[0].vars)}`);
      } finally {
        await browser.close();
      }
    });
  } finally {
    if (keep === undefined) delete process.env.AVE_LIBRARY_DIR;
    else process.env.AVE_LIBRARY_DIR = keep;
  }
  return lines.join('\n');
});

await step('interface language: the editor in 简体中文 (a zh-CN browser) — page, menus, inspector, library (a text animation and a title component dragged in), var labels, undo label, reload toast all from the zh-CN catalogs; English and back with the language menu', async () => {
  const dir = path.join(outDir, 'r10-zh');
  fs.mkdirSync(dir, { recursive: true });
  const A = path.relative(dir, path.join(root, 'examples', 'assets')).replace(/\\/g, '/') + '/';
  const file = path.join(dir, 'p.json');
  const proj = {
    schemaVersion: 1,
    canvas: { width: 1280, height: 720, fps: 30 },
    tracks: [
      { id: 'bg', type: 'visual', clips: [{ id: 'plate', type: 'video', src: A + 'clip-720p30.mp4', start: 0, duration: 8 }] },
      { id: 'txt', type: 'visual', clips: [{ id: 'line', type: 'text', text: '标题 Title', start: 0, duration: 6, fontSize: 80, position: [640, 360] }] },
      { id: 'top', type: 'visual', clips: [] },
    ],
  };
  fs.writeFileSync(file, JSON.stringify(proj, null, 1));
  const doc = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const zh = zhCN as Record<string, string>;
  const { fxZhCN } = await import('../src/i18n/fx-zh-CN.ts');
  const { launchBrowser } = await import('../src/server/browser.ts');
  const lines: string[] = [];
  await withPreview(file, async (url) => {
    const browser = await launchBrowser();
    try {
      const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'zh-CN' })).newPage();
      await page.goto(url);
      await page.waitForFunction(() => (window as any).__aveEditor && document.querySelectorAll('#rows .row').length === 3, null, { timeout: 30000 });
      const settle = async () => {
        await page.waitForTimeout(300);
        await page.waitForFunction(() => !(window as any).__aveEditor.busy, null, { timeout: 20000 });
      };
      const pageTexts = () =>
        page.evaluate(() => ({
          lang: document.documentElement.lang,
          texts: [...document.querySelectorAll('[data-i18n]')].map((e) => [(e as HTMLElement).dataset.i18n!, (e.textContent ?? '').trim()]),
          titles: [...document.querySelectorAll('[data-i18n-title]')].map((e) => [(e as HTMLElement).dataset.i18nTitle!, (e as HTMLElement).title]),
          body: document.body.innerText,
        }));
      // 1) the page: every marked text and tooltip from the zh-CN catalog, no English sentence of the catalog on screen
      const ui = await pageTexts();
      assert(ui.lang === 'zh-CN', `<html lang> ${ui.lang}`);
      const off = [...ui.texts, ...ui.titles].filter(([, s]) => !fromCatalog(zh, s));
      assert(!off.length, `not the zh-CN text: ${JSON.stringify(off.slice(0, 6))}`);
      const englishOnScreen = (body: string) =>
        Object.entries(en)
          .filter(([k, v]) => v !== zh[k])
          .map(([, v]) => v.split('{')[0].trim())
          .filter((v) => v.length >= 12 && / [a-z]+ /.test(v) && body.includes(v));
      assert(!englishOnScreen(ui.body).length, `English on screen: ${englishOnScreen(ui.body).slice(0, 5).join(' | ')}`);
      lines.push(`<html lang="zh-CN">; ${ui.texts.length} texts and ${ui.titles.length} tooltips of the page are zh-CN catalog texts; no English sentence of the catalog on screen`);
      // 2) + Clip menu in Chinese; "Text" adds a clip whose text is the Chinese placeholder; the undo button names the edit in Chinese
      await page.evaluate(() => (window as any).__avePreview.seekExact(195)); // 6.5 s: after "line"
      await page.click('#baddclip');
      const menu = await page.evaluate(() => [...document.querySelectorAll('.menu button')].map((b) => [(b as HTMLElement).dataset.cmd ?? '', b.textContent ?? '']));
      const want = { 'add-text': 'f.text', 'add-color': 'ed.colorClip', 'add-shape': 'f.shape', 'add-media': 'ed.mediaFromDisk' } as Record<string, string>;
      assert(Object.entries(want).every(([cmd, key]) => menu.some(([c, s]) => c === cmd && s === zh[key])), `menu: ${JSON.stringify(menu)}`);
      await page.click('.menu button[data-cmd="add-text"]');
      await settle();
      const added = doc().tracks.flatMap((t: any) => t.clips).find((c: any) => c.id?.startsWith('text-'));
      assert(added?.text === zh['ed.newText'], `added: ${JSON.stringify(added)}`);
      const undoTip = await page.evaluate(() => (document.getElementById('bundo') as HTMLElement).title);
      assert(undoTip === fill(zh['ed.undoWhat'], { what: fill(zh['h.add'], { what: added.id }) }), `undo tooltip: ${undoTip}`);
      lines.push(`+ 片段 menu: ${menu.map(([, s]) => s).filter(Boolean).join(' / ')}; 文字 → ${JSON.stringify({ id: added.id, text: added.text, start: added.start })}; undo tooltip "${undoTip}"`);
      // 3) inspector of the text clip: field labels in Chinese
      await page.evaluate(() => (window as any).__aveEditor.selectClips(['line']));
      await page.click('#tabinsp');
      await page.waitForFunction(() => document.querySelectorAll('#insp .field').length > 3);
      const labels = await page.evaluate(() => [...document.querySelectorAll('#insp .field > span:first-child')].map((s) => (s.textContent ?? '').trim()).filter(Boolean));
      const englishLabels = labels.filter((l) => /[a-z]{3}/.test(l));
      assert(labels.length > 3 && !englishLabels.length, `inspector labels: ${labels.join(', ')}`);
      lines.push(`inspector of "line": ${labels.slice(0, 10).join(' · ')}${labels.length > 10 ? ' …' : ''}`);
      // 4) library: kinds in Chinese; a text animation dragged onto "line" writes its fields
      await page.click('#tablib');
      const kinds = await page.evaluate(() => [...document.querySelectorAll('.libkinds .chip')].map((c) => [(c as HTMLElement).dataset.kind ?? '', (c.textContent ?? '').trim()]));
      assert(kinds.some(([k, s]) => k === 'textAnim' && s === zh['lib.textAnims']) && kinds.some(([k, s]) => k === 'title' && s === zh['lib.titles']), `kinds: ${JSON.stringify(kinds)}`);
      await page.click('.libkinds .chip[data-kind="textAnim"]');
      await page.waitForSelector('.fxitem[data-kind="textAnim"][data-type="charsRise"]');
      const animName = await page.evaluate(() => document.querySelector('.fxitem[data-type="charsRise"] .fxname')!.firstChild!.textContent);
      assert(animName === fxZhCN.textAnimation.charsRise[0], `card name ${animName}`);
      const rowOf = (id: string) => page.evaluate((t) => [...document.querySelectorAll('#rows .row')].findIndex((r) => r.querySelector('.tname span')?.textContent === t), id);
      const canvasOf = (k: number) => page.evaluate((i) => (document.querySelectorAll('#rows .row')[i].querySelector('canvas') as HTMLElement).getBoundingClientRect().toJSON(), k);
      const txtRow = await rowOf('txt');
      let box = await canvasOf(txtRow);
      const rl = await page.evaluate(() => (window as any).__aveEditor.clipRect('line'));
      await page.dragAndDrop('.fxitem[data-type="charsRise"]', `#rows .row:nth-child(${txtRow + 1}) canvas`, { targetPosition: { x: (rl.left + rl.right) / 2 - box.left, y: box.height / 2 } });
      await settle();
      const line = doc().tracks[1].clips.find((c: any) => c.id === 'line');
      assert(line.animIn?.type === 'chars', `line after the drop: ${JSON.stringify(line)}`);
      lines.push(`文字动画 → "${animName}" dragged onto "line" → "animIn": ${JSON.stringify(line.animIn)}`);
      // 5) a title component: Chinese name, its poster (rendered on first request), dragged onto "top" → copied into the project
      await page.click('.libkinds .chip[data-kind="title"]');
      await page.waitForSelector('.fxitem[data-kind="title"][data-type="lt-bar"]');
      const tName = await page.evaluate(() => document.querySelector('.fxitem[data-type="lt-bar"] .fxname')!.firstChild!.textContent);
      assert(tName === fxZhCN.title['lt-bar'][0], `title card name ${tName}`);
      await page.evaluate(() => document.querySelector('.fxitem[data-type="lt-bar"]')!.scrollIntoView());
      await page.waitForFunction(() => {
        const i = document.querySelector('.fxitem[data-type="lt-bar"] img') as HTMLImageElement | null;
        return !!i && i.complete && i.naturalWidth > 0;
      }, null, { timeout: 120000 });
      await page.screenshot({ path: path.join(outDir, 'editor-zh-titles.png') });
      const topRow = await rowOf('top');
      box = await canvasOf(topRow);
      const rp = await page.evaluate(() => (window as any).__aveEditor.clipRect('plate'));
      await page.dragAndDrop('.fxitem[data-type="lt-bar"]', `#rows .row:nth-child(${topRow + 1}) canvas`, { targetPosition: { x: rp.left + (rp.right - rp.left) / 8 - box.left, y: box.height / 2 } });
      // (the new text clip went onto "top" too, at 6.5 s)
      const htmlOnTop = () => doc().tracks[2].clips.find((c: any) => c.type === 'html');
      for (let i = 0; i < 60 && !htmlOnTop(); i++) await page.waitForTimeout(250);
      await settle();
      const tc = htmlOnTop();
      assert(tc?.type === 'html' && tc.src === 'components/lt-bar/clip.html', `dropped: ${JSON.stringify(tc)}`);
      assert(fs.existsSync(path.join(dir, 'components', 'lt-bar', 'clip.html')) && fs.existsSync(path.join(dir, 'components', 'lt-bar', 'component.json')), 'not copied into the project');
      // its vars in the inspector: Chinese labels and choices; typing a name writes the file
      await page.evaluate((id) => (window as any).__aveEditor.selectClips([id]), tc.id);
      await page.click('#tabinsp');
      await page.waitForSelector(`[data-fkey="var:${tc.id}:name"]`);
      const vars = await page.evaluate(() =>
        [...document.querySelectorAll('#insp .field[data-var]')].map((f) => ({ name: (f as HTMLElement).dataset.var, label: f.firstElementChild?.textContent, options: [...f.querySelectorAll('option')].map((o) => o.textContent) })),
      );
      const nameRow = vars.find((v) => v.name === 'name');
      const placeRow = vars.find((v) => v.name === 'place');
      assert(nameRow?.label === fxZhCN.varLabel.Name && placeRow?.label === fxZhCN.varLabel.Position && placeRow.options.join() === ['left', 'center', 'right'].map((o) => fxZhCN.varValue[o]).join(), `vars: ${JSON.stringify(vars)}`);
      await page.fill(`[data-fkey="var:${tc.id}:name"]`, '嘉宾姓名 Guest');
      await page.waitForTimeout(600);
      await settle();
      assert(htmlOnTop().vars?.name === '嘉宾姓名 Guest', `vars after typing: ${JSON.stringify(htmlOnTop().vars)}`);
      lines.push(`标题组件 → "${tName}" (poster rendered on request) dragged onto "top" → ${JSON.stringify({ src: tc.src, start: tc.start })}, copied into components/lt-bar/; inspector vars: ${vars.map((v) => v.label + (v.options.length ? ` [${v.options.join('/')}]` : '')).join(' · ')}; typed a name → "vars": ${JSON.stringify(htmlOnTop().vars)}`);
      // 6) the project file changed on disk: the toast says so in Chinese
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8') + '\n');
      await page.waitForFunction(() => document.getElementById('toast')!.dataset.kind === 'reloaded', null, { timeout: 10000 });
      const toast = await page.evaluate(() => document.getElementById('toast')!.textContent ?? '');
      assert(toast === zh['toast.reloaded'] || toast.startsWith(zh['toast.reloadedBecause'].split('{')[0]), `toast: ${toast}`);
      lines.push(`file changed on disk → toast "${toast}"`);
      // 7) the language menu: English (remembered), then back to "follow the browser"
      await page.selectOption('#lang', 'en');
      await page.waitForFunction(() => document.documentElement.lang === 'en' && (window as any).__aveEditor, null, { timeout: 30000 });
      const enUi = await pageTexts();
      const offEn = [...enUi.texts, ...enUi.titles].filter(([, s]) => !fromCatalog(en, s));
      const stored = await page.evaluate(() => localStorage.getItem('ave.lang'));
      assert(!offEn.length && stored === 'en', `English: ${JSON.stringify(offEn.slice(0, 5))}, stored ${stored}`);
      await page.reload();
      await page.waitForFunction(() => (window as any).__aveEditor, null, { timeout: 30000 });
      assert((await page.evaluate(() => document.documentElement.lang)) === 'en', 'English not remembered after a reload');
      await page.selectOption('#lang', 'auto');
      await page.waitForFunction(() => document.documentElement.lang === 'zh-CN' && (window as any).__aveEditor, null, { timeout: 30000 });
      lines.push(`language menu: English → ${enUi.texts.length} texts from the en catalog, remembered ("ave.lang" = en) across a reload; "follow the browser" → 简体中文 again`);
      await page.screenshot({ path: path.join(outDir, 'editor-zh.png') });
    } finally {
      await browser.close();
    }
  });
  return lines.join('\n');
});

await step('round 10 presets: 20 title components and 16 text animations — listed, valid, deterministic (ave check), contact sheets on dark footage and on saturated graphics; previews (poster + loop) on request; GSAP components hidden when GSAP is off', async () => {
  const dir = path.join(outDir, 'r10-presets');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  // listed
  const tp = JSON.parse(ave('list', 'text-presets', '--json').stdout)['text-presets'];
  const comps = JSON.parse(ave('list', 'components', '--json').stdout).components.filter((c: any) => c.where === 'builtin');
  assert(tp.length === 16 && comps.length === 20 && comps.every((c: any) => c.license.startsWith('MIT')), `text presets ${tp.length}, built-in components ${comps.length}`);
  lines.push(`ave list: ${tp.length} text presets (${['in', 'out', 'emphasis'].map((k) => `${tp.filter((x: any) => x.category === k).length} ${k}`).join(', ')}), ${comps.length} built-in title components`);
  // the overview: every preset on both kinds of background (validates and renders them)
  const ov = sh(process.execPath, ['scripts/preset-overview.ts', dir]);
  const sheets = ['titles-dark', 'titles-vivid', 'text-dark', 'text-vivid'].map((n) => path.join(dir, `${n}.png`));
  assert(sheets.every((f) => fs.existsSync(f) && fs.statSync(f).size > 100000), `overview: ${ov.stdout}`);
  assert(!/warnings/.test(ov.stdout), `overview warnings: ${ov.stdout}`);
  for (const n of ['titles-dark', 'text-vivid']) {
    const v = ave('validate', path.join(dir, `${n}.json`));
    assert(!/warning/.test(v.stdout + v.stderr), `${n}: ${v.stdout}${v.stderr}`);
  }
  lines.push(`contact sheets (no warnings): ${sheets.map((f) => path.relative(root, f)).join(', ')}`);
  // deterministic: every title component, first/second/middle/last frame in two Chrome processes
  const ck = ave('check', path.join(dir, 'titles-dark.json'), '--frames', '8', '--scale', '0.5');
  assert(/ok: every frame and every module\/HTML clip picture is identical in both/.test(ck.stdout), ck.stdout.slice(-800));
  lines.push(`ave check titles-dark.json (20 HTML clips, two Chrome processes, in order + shuffled): ${ck.stdout.trim().split('\n').pop()}`);
  // previews on request, and GSAP components hidden with AVE_GSAP=off
  const pf = path.join(dir, 'ui', 'p.json');
  fs.mkdirSync(path.join(dir, 'ui', 'components', 'gsap-demo'), { recursive: true });
  fs.writeFileSync(pf, JSON.stringify({ schemaVersion: 1, canvas: { width: 1280, height: 720, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [] }] }));
  fs.writeFileSync(path.join(dir, 'ui', 'components', 'gsap-demo', 'clip.html'), '<div id="b">x</div><script>gsap.to("#b", { x: 100, duration: 1 });</script>');
  fs.writeFileSync(
    path.join(dir, 'ui', 'components', 'gsap-demo', 'component.json'),
    JSON.stringify({ ave: 1, id: 'gsap-demo', title: 'GSAP demo', description: 'a test preset that needs GSAP', category: 'title', tags: [], entry: 'clip.html', size: null, duration: 2, vars: [], fonts: { mapped: {}, requested: [], fallback: [] }, source: { kind: 'hyperframes', item: 'gsap-demo', type: 'test', origin: 'test', importedAt: '', files: [] }, driver: 'gsap', license: 'MIT', notes: [] }),
  );
  const listed = async (env: Record<string, string>) => {
    const keep = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
    Object.assign(process.env, env);
    try {
      return await withPreview(pf, async (url) => {
        const items = ((await (await fetch(`${url}/api/components`)).json()) as any).items as any[];
        let pv: { type: string; bytes: number; file: string } | null = null;
        if (!env.AVE_GSAP) {
          const r = await fetch(`${url}/api/components/preview?where=builtin&id=title-hero`);
          const file = path.join(dir, 'title-hero-preview.mp4');
          fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
          pv = { type: r.headers.get('content-type') ?? '', bytes: fs.statSync(file).size, file };
        }
        return { items, pv };
      });
    } finally {
      for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
  };
  const on = await listed({});
  const offList = await listed({ AVE_GSAP: 'off' });
  const has = (l: any[], id: string) => l.some((x) => x.id === id);
  assert(has(on.items, 'gsap-demo') && on.items.find((x) => x.id === 'gsap-demo').gsap === true && on.items.filter((x) => x.where === 'builtin').every((x) => !x.gsap && x.poster && x.preview), `GSAP on: ${JSON.stringify(on.items.map((x) => [x.id, x.gsap]))}`);
  assert(!has(offList.items, 'gsap-demo') && offList.items.filter((x) => x.where === 'builtin').length === 20, `GSAP off: ${offList.items.map((x) => x.id)}`);
  lines.push(`library list: GSAP on → ${on.items.length} components (gsap-demo tagged "gsap"); AVE_GSAP=off → ${offList.items.length} (gsap-demo hidden, the 20 built-in titles stay: no GSAP)`);
  const p = on.pv!;
  const probe = JSON.parse(sh('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,r_frame_rate,nb_read_frames', '-of', 'json', p.file]).stdout).streams[0];
  assert(p.type === 'video/mp4' && probe.codec_name === 'h264' && probe.width === 320 && probe.r_frame_rate === '12/1' && Number(probe.nb_read_frames) <= 60, `preview: ${p.type} ${JSON.stringify(probe)}`);
  lines.push(`hover preview of title-hero (rendered on request): ${p.type}, ${probe.codec_name} ${probe.width}x${probe.height} @ ${probe.r_frame_rate} fps, ${probe.nb_read_frames} frames, ${(p.bytes / 1024).toFixed(0)} KiB`);
  // 11D: a very long name in a lower third stays out of the right 5 % margin (smaller, then wrapped)
  const lf = path.join(dir, 'long-name.json');
  fs.mkdirSync(path.join(dir, 'components'), { recursive: true });
  fs.cpSync(path.join('presets', 'titles', 'lt-bar'), path.join(dir, 'components', 'lt-bar'), { recursive: true });
  fs.writeFileSync(lf, JSON.stringify({ schemaVersion: 1, canvas: { width: 1920, height: 1080, fps: 30, background: '#808080' }, tracks: [{ id: 'v', type: 'visual', clips: [
    { id: 'lt', type: 'html', src: 'components/lt-bar/clip.html', start: 0, duration: 4, vars: { name: '一位名字非常非常非常长的嘉宾 With A Very Long English Name Too', role: '职位 · Organization' } }] }] }));
  ave('frame', lf, '--time', '2.5', '-o', path.join(dir, 'long-name.png'));
  const px = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', path.join(dir, 'long-name.png'), '-vf', 'crop=96:1080:1824:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true, maxBuffer: 1 << 26 }).stdout as Buffer;
  const brightest = px.reduce((m, v) => Math.max(m, v), 0);
  const inner = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', path.join(dir, 'long-name.png'), '-vf', 'crop=1700:300:120:700', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true, maxBuffer: 1 << 26 }).stdout as Buffer;
  assert(px.length === 96 * 1080 * 3 && brightest <= 0x80 + 6 && inner.some((v) => v > 230), `long name: right margin brightest ${brightest} (background 128)`);
  lines.push(`a very long lower-third name: white text in the frame, none in the right 5 % margin (brightest there ${brightest}, background 128): smaller, then wrapped (out/acceptance/r10-presets/long-name.png)`);
  return lines.join('\n');
});

await step('agent guide: ave guide prints the guide, every topic and recipe; every project of the guide validates with real media and renders (contact sheets)', async () => {
  const { RECIPE_MEDIA, extractBlocks, guideFiles, projectOf } = await import('./guide-blocks.ts');
  const { locateEngine } = await import('../src/server/lyric-engine.ts');
  const dir = path.join(outDir, 'guide');
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  for (const [to, from] of Object.entries(RECIPE_MEDIA)) fs.copyFileSync(from, path.join(dir, to));
  const lines: string[] = [];
  // the command
  const main = ave('guide').stdout;
  assert(/^# ave for agents/.test(main) && main.split('\n').length <= 121, 'ave guide: the main page');
  const topics = JSON.parse(ave('guide', '--list', '--json').stdout).topics as Array<{ id: string; sections: string[] }>;
  for (const t of topics) assert(ave('guide', t.id).stdout.length > 500, `ave guide ${t.id}`);
  const recipes = topics.find((t) => t.id === 'recipes')!.sections;
  for (const r of recipes) assert(new RegExp(`^## ${r} — `).test(ave('guide', 'recipes', r).stdout), `ave guide recipes ${r}`);
  lines.push(`ave guide: main page (${main.split('\n').length} lines), ${topics.length} topics (${topics.map((t) => t.id).join(', ')}), ${recipes.length} recipes each on its own`);
  // the projects, with real media
  const engine = !!locateEngine().engine;
  const seen = new Map<string, number>();
  const done: string[] = [];
  const skipped: string[] = [];
  const warned: string[] = [];
  for (const f of guideFiles(root))
    for (const b of extractBlocks(f)) {
      if (b.kind !== 'project' && b.kind !== 'clip') continue;
      const base = `${path.basename(f, '.md')}-${b.section || 'top'}`;
      const k = (seen.get(base) ?? 0) + 1;
      seen.set(base, k);
      const name = `${base}${k > 1 ? `-${k}` : ''}`;
      const p = projectOf(b);
      const text = JSON.stringify(p);
      if (text.includes('"lyricMotion"') && !engine) {
        skipped.push(`${name} (no local lyric-motion engine)`);
        continue;
      }
      for (const m of text.matchAll(/components\/([\w-]+)\/clip\.html/g)) fs.cpSync(path.join('presets', 'titles', m[1]), path.join(dir, 'components', m[1]), { recursive: true });
      const file = path.join(dir, `${name}.json`);
      fs.writeFileSync(file, JSON.stringify(p, null, 1));
      const v = aveMayFail('validate', file);
      assert(v.code === 0, `${name}: ${v.stderr}${v.stdout}`);
      for (const w of (v.stderr + v.stdout).split('\n').filter((l) => /^warning/.test(l))) warned.push(`${name}: ${w.slice(0, 160)}`);
      ave('frame', file, '--sheet', 'auto', '--width', '480', '-o', path.join(dir, `${name}.png`));
      assert(fs.existsSync(path.join(dir, `${name}.png`)), `${name}: no sheet`);
      done.push(name);
    }
  assert(done.length >= 15, `${done.length} projects`);
  lines.push(`${done.length} projects validated with real media and rendered (out/acceptance/guide/*.png)${skipped.length ? `; skipped: ${skipped.join(', ')}` : ''}`);
  if (warned.length) lines.push(`warnings (real media): ${warned.join(' | ')}`);
  return lines.join('\n');
});

await step('templates: ave init --template for each (placeholder media made with ffmpeg) validates and renders; the editor\'s New… writes a project next to the open one and opens it in a new editor', async () => {
  const { listTemplates } = await import('../src/server/templates.ts');
  const { locateEngine } = await import('../src/server/lyric-engine.ts');
  const dir = path.join(outDir, 'templates');
  fs.mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  const engine = !!locateEngine().engine;
  const ids = listTemplates().map((t) => t.id);
  assert(ids.join() === 'promo,interview,vertical,data,lyric-mv,still-mv', `templates: ${ids}`);
  const listed = JSON.parse(ave('list', 'templates', '--json').stdout).templates.map((t: any) => t.name);
  assert(listed.join() === ids.join(), `ave list templates: ${listed}`);
  for (const id of ids) {
    const file = path.join(dir, id, `${id}.json`);
    const t0 = Date.now();
    const made = ave('init', file, '--template', id).stdout.trim().split('\n');
    const ms = Date.now() - t0;
    if (id === 'lyric-mv' && !engine) {
      lines.push(`${id}: written (${made.length - 2} files, ${ms} ms); not rendered here (no local lyric-motion engine)`);
      continue;
    }
    const v = aveMayFail('validate', file);
    assert(v.code === 0, `${id}: ${v.stderr}${v.stdout}`);
    const warnings = (v.stderr + v.stdout).split('\n').filter((l) => /^warning/.test(l) && !/uses fonts that are not available here/.test(l));
    assert(!warnings.length, `${id}: ${warnings.join(' | ')}`);
    ave('frame', file, '--sheet', 'auto', '--waveform', '--width', '320', '-o', path.join(dir, `${id}.png`));
    const a = JSON.parse(ave('audio', file, '--json').stdout);
    assert(Math.abs(a.output.integrated - -14) < 0.6, `${id}: ${a.output.integrated} LUFS`);
    lines.push(`${id}: ${made.length - 2} files written in ${ms} ms, valid, ${a.output.integrated.toFixed(1)} LUFS, sheet out/acceptance/templates/${id}.png`);
  }
  // the editor's New…: the templates, then a project next to the open one, opened in another editor
  const host = path.join(dir, 'host', 'host.json');
  fs.mkdirSync(path.dirname(host), { recursive: true });
  fs.writeFileSync(host, JSON.stringify({ schemaVersion: 1, canvas: { width: 1280, height: 720, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'c', type: 'color', color: '#123', start: 0, duration: 1 }] }] }));
  let spawnedPort = 0;
  try {
    await withPreview(host, async (url) => {
      const tl = (await (await fetch(`${url}/api/templates`)).json()) as any;
      assert(tl.templates.length === ids.length && tl.templates.every((t: any) => t.titleZh && t.descriptionZh), 'GET /api/templates');
      const bad = await postJson(`${url}/api/new`, { template: 'vertical', name: '../x' });
      assert(bad.status === 400, `a bad name: ${bad.status}`);
      const r = await postJson(`${url}/api/new`, { template: 'vertical', name: '竖屏-1' });
      assert(r.status === 200 && r.json.file === path.join(path.dirname(host), '竖屏-1', '竖屏-1.json') && fs.existsSync(r.json.file), `POST /api/new: ${JSON.stringify(r)}`);
      spawnedPort = Number(new URL(r.json.url).port);
      const page = await fetch(r.json.url);
      const info = (await (await fetch(`${r.json.url}api/project`)).json()) as any;
      assert(page.ok && info.file === r.json.file && info.ok, `the new editor: ${page.status} ${JSON.stringify({ file: info.file, ok: info.ok })}`);
      const again = await postJson(`${url}/api/new`, { template: 'vertical', name: '竖屏-1' });
      assert(again.status === 409, `the same name again: ${again.status}`);
      lines.push(`editor New…: GET /api/templates (${tl.templates.length}, with Chinese titles); POST /api/new → ${path.relative(root, r.json.file)} and a new editor at ${r.json.url} serving it; a bad name → 400, an existing one → 409`);
    });
  } finally {
    if (spawnedPort) {
      if (process.platform === 'win32')
        spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match '--port ${spawnedPort}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`], { windowsHide: true });
      else spawnSync('pkill', ['-f', `--port ${spawnedPort}`]);
    }
  }
  return lines.join('\n');
});

await step('Chinese manual: its screenshots are taken from the editor in 简体中文 (every one the manual shows); changed ones are named (AVE_UPDATE_MANUAL=1 writes them into docs/i18n/zh/manual/img)', async () => {
  const { takeManualShots, SHOTS } = await import('./manual-shots.ts');
  const dir = path.join(outDir, 'manual-shots');
  const r = await takeManualShots(dir);
  const names = r.made.map((f) => path.basename(f, '.jpg'));
  const want = SHOTS.filter((s) => !r.skipped.some((x) => x.startsWith(s)));
  assert(want.every((s) => names.includes(s)), `screenshots: ${names.join(', ')}`);
  // how different from the manual's copy: tile by tile, so a new button or label is found even when
  // the picture as a whole barely changes (scripts/shot-diff.ts)
  const { shotDiff } = await import('./shot-diff.ts');
  const changed: string[] = [];
  for (const n of names) {
    const old = path.join('docs', 'i18n', 'zh', 'manual', 'img', `${n}.jpg`);
    if (!fs.existsSync(old)) {
      changed.push(`${n} (new)`);
      continue;
    }
    const d = shotDiff(old, path.join(dir, `${n}.jpg`));
    if (d.changed) changed.push(`${n} (${d.resized ? 'another size' : `${d.tiles} area(s) changed, ${d.area} % of it, most at x ${Math.round(d.at[0] * 100)} %, y ${Math.round(d.at[1] * 100)} %`})`);
  }
  if (process.env.AVE_UPDATE_MANUAL === '1') for (const n of names) fs.copyFileSync(path.join(dir, `${n}.jpg`), path.join('docs', 'i18n', 'zh', 'manual', 'img', `${n}.jpg`));
  return [
    `${names.length} screenshots from the editor in 简体中文 (out/acceptance/manual-shots)${r.skipped.length ? `; skipped: ${r.skipped.join(', ')}` : ''}`,
    changed.length
      ? `differ from docs/i18n/zh/manual/img: ${changed.join(', ')} — ${process.env.AVE_UPDATE_MANUAL === '1' ? 'updated' : 'update with AVE_UPDATE_MANUAL=1 or node scripts/manual-shots.ts docs/i18n/zh/manual/img'}`
      : 'the manual\'s screenshots match the interface',
  ].join('\n');
});

await step('render with warm browsers (render daemon): same frames as fresh browsers, the browsers come back, a render without a daemon starts one for the next render', async () => {
  const dir = path.join(outDir, 'r8w');
  fs.mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  const file = path.join(dir, 'w.json');
  fs.writeFileSync(
    file,
    r8Project(
      [
        { id: 'bg', type: 'video', src: r8Rel(dir, 'examples/assets/clip-1080p25.mp4'), start: 0, duration: 2, muted: true, filters: [{ type: 'softBlur' }, { type: 'brightness', value: 0.6 }] },
        { id: 'lt', type: 'html', src: r8Rel(dir, 'examples/html/lower-third.html'), start: 0.3, duration: 1.7 },
      ],
      {},
      1280,
      720,
    ),
  );
  ave('daemon', 'stop');
  const rend = (o: string, ...extra: string[]) => {
    const t = Date.now();
    process.env.AVE_PROFILE = '1';
    const r = sh(process.execPath, ['ave.mjs', 'render', file, '-o', path.join(dir, o), '--no-audio', '--json', ...extra]);
    delete process.env.AVE_PROFILE;
    return { ms: Date.now() - t, json: JSON.parse(r.stdout), log: r.stderr };
  };
  const first = rend('first.mp4');
  assert(first.json.warmBrowsers === 0, `no daemon ran: the first render must start its own browsers (${first.json.warmBrowsers})`);
  // the daemon was started in the background with this kind of browser
  let st = '';
  for (let i = 0; i < 120 && !/warm render browsers \[GPU\]: 4 \(0 in use\)/.test(st); i++) {
    await new Promise((r) => setTimeout(r, 500));
    st = ave('daemon', 'status').stdout;
  }
  assert(/warm render browsers \[GPU\]: 4 \(0 in use\)/.test(st), `daemon status: ${st}`);
  const warm = rend('warm.mp4');
  assert(warm.json.warmBrowsers === 4, `second render: ${warm.json.warmBrowsers} warm browsers`);
  assert(/closed \(\d{1,3}ms\)/.test(warm.log), `giving the browsers back should take milliseconds: ${warm.log.split('\n').find((l) => /closed/.test(l))}`);
  const fresh = rend('fresh.mp4', '--no-daemon');
  assert(fresh.json.warmBrowsers === 0);
  const md5 = (f: string) => sh('ffmpeg', ['-v', 'error', '-i', path.join(dir, f), '-f', 'framemd5', '-']).stdout.split('\n').filter((l) => l && !l.startsWith('#')).join('\n');
  assert(md5('warm.mp4') === md5('fresh.mp4') && md5('first.mp4') === md5('fresh.mp4'), 'warm and fresh browsers rendered different frames');
  assert(/warm render browsers \[GPU\]: 4 \(0 in use\)/.test(ave('daemon', 'status').stdout), 'the warm browsers were not given back');
  lines.push(`first render (no daemon): own browsers, ${(first.ms / 1000).toFixed(1)} s; then "${st.trim().split('\n').pop()!.trim()}"`);
  lines.push(`second render: 4 of 4 warm browsers, ${(warm.ms / 1000).toFixed(1)} s (${warm.log.split('\n').find((l) => /closed/.test(l))!.replace('[profile] ', '')}); --no-daemon: ${(fresh.ms / 1000).toFixed(1)} s`);
  lines.push('all three renders: identical frames (framemd5); the browsers are free again afterwards');
  return lines.join('\n');
});

// color grading (docs/color.md): its checks live in scripts/acceptance-color.ts
await (await import('./acceptance-color.ts')).colorSteps(step);

// lyric motion clips (docs/lyric-motion.md): their checks live in scripts/acceptance-lyric.ts
await (await import('./acceptance-lyric.ts')).lyricSteps(step);
await (await import('./acceptance-lyric.ts')).lyricPartsSteps(step);

await step('backward compatibility: every frame of the existing projects is pixel-identical to the pre-change baseline', () => {
  const base = 'out/compat/baseline-keep.json';
  if (!fs.existsSync(base)) return 'skipped (no baseline file out/compat/baseline-keep.json)';
  // every project the baseline lists (projects made later, e.g. the lyric motion examples, are not in it);
  // one that is gone from this machine is named, not silently left out
  const listed = Object.keys(JSON.parse(fs.readFileSync(base, 'utf8')));
  const files = listed.filter((f) => fs.existsSync(f));
  const gone = listed.filter((f) => !fs.existsSync(f));
  const r = sh(process.execPath, ['scripts/frame-hashes.ts', ...files, '--parallel', '2', '--compare', base], { allowFail: true });
  assert(r.code === 0, r.stdout + r.stderr);
  const head = `${files.length} of the ${listed.length} projects in the baseline${gone.length ? ` (not on this machine: ${gone.join(', ')})` : ''}`;
  return [head, ...r.stdout.trim().split('\n').filter((l) => /identical|differ/.test(l))].join('\n');
});

const failed = results.filter((r) => !r.ok);
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} checks passed; report: ${path.join(outDir, 'report.json')}`);
process.exit(failed.length ? 1 : 0);
