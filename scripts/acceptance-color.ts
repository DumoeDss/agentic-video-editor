#!/usr/bin/env node
// Acceptance checks of color grading (docs/color.md). Called by scripts/acceptance.ts (one line),
// or on its own: node scripts/acceptance-color.ts   (artifacts in out/acceptance/color/)
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.ts';

type Step = (name: string, fn: () => Promise<string> | string) => Promise<void>;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'out', 'acceptance', 'color');
process.env.TEMP = process.env.TMP = path.join(root, '.cache', 'tmp');

function sh(cmd: string, args: string[], opts: { allowFail?: boolean; env?: NodeJS.ProcessEnv } = {}) {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true, env: opts.env ?? process.env });
  const res = { code: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
  if (!opts.allowFail && res.code !== 0) throw new Error(`${cmd} ${args.join(' ')} -> exit ${res.code}\n${res.stderr.slice(-1500)}${res.stdout.slice(-800)}`);
  return res;
}
const ave = (...a: string[]) => sh(process.execPath, ['ave.mjs', ...a]);
function assert(c: unknown, msg: string): asserts c {
  if (!c) throw new Error(msg);
}
const rawRgb = (png: string) => spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true, maxBuffer: 1 << 28 }).stdout as Buffer;
const A = (p: string) => path.relative(dir, path.join(root, 'examples', 'assets', p)).replace(/\\/g, '/');
const write = (name: string, p: unknown) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, JSON.stringify(p, null, 1));
  return f;
};

async function withPreview<T>(file: string, fn: (url: string) => Promise<T>): Promise<T> {
  const port = await freePort();
  const srv = spawn(process.execPath, ['ave.mjs', 'preview', file, '--port', String(port)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let log = '';
  srv.stdout!.on('data', (d) => (log += d));
  srv.stderr!.on('data', (d) => (log += d));
  try {
    await new Promise<void>((res, rej) => {
      const t = setInterval(() => log.includes('preview:') && (clearInterval(t), res()), 100);
      setTimeout(() => rej(new Error(`preview did not start: ${log}`)), 20000);
    });
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    srv.kill();
  }
}

/** a 1280×720 film: video + title + card, optional grades */
function film(o: { clipGrade?: unknown[]; textGrade?: unknown[]; adj?: Record<string, unknown>; colorSpace?: unknown } = {}) {
  return {
    schemaVersion: 1,
    canvas: { width: 1280, height: 720, fps: 30 },
    tracks: [
      { id: 'v', type: 'visual', clips: [{ id: 'shot', type: 'video', src: A('clip-720p30.mp4'), start: 0, duration: 3, ...(o.clipGrade ? { grade: o.clipGrade } : {}), ...(o.colorSpace ? { colorSpace: o.colorSpace } : {}) }] },
      {
        id: 't',
        type: 'visual',
        clips: [
          { id: 'title', type: 'text', text: 'Grade 调色', fontSize: 90, fontWeight: 700, color: '#ffffff', position: [640, 600], start: 0, duration: 3, ...(o.textGrade ? { grade: o.textGrade } : {}) },
          { id: 'card', type: 'shape', size: [300, 160], position: [1020, 160], fill: { type: 'linear', angle: 90, stops: [{ offset: 0, color: '#ff2a6d' }, { offset: 1, color: '#05d9e8' }] }, radius: 14, start: 0, duration: 3 },
        ],
      },
      ...(o.adj ? [{ id: 'a', type: 'visual', clips: [{ id: 'film', type: 'adjustment', start: 0, duration: 3, ...o.adj }] }] : []),
    ],
  };
}
/** the graded film of the checks: source-domain clip grade with detail + an effect layer, a title, a GPU adjustment layer */
const gradedFilm = () =>
  film({
    clipGrade: [{ type: 'primary', offset: [0.05, 0, -0.08, 0.2], contrast: 1.15, midtoneDetail: 0.4 }, { type: 'effect', effect: 'look', look: 'tealOrange', amount: 0.5, opacity: 0.8 }],
    textGrade: [{ type: 'primary', gain: [1, 0.85, 0.7, 1] }],
    adj: { grade: [{ type: 'primary', saturation: 0.85, temperature: 6 }], filters: [{ type: 'filmGrain', amount: 0.15 }], opacity: 0.9 },
  });
const hashes = (f: string, frames: string, extra: string[] = [], name = path.basename(f, '.json')) => (JSON.parse(ave('frame', f, '--time', frames, '-o', path.join(dir, `${name}.png`), '--hash', '--json', ...extra).stdout).files as any[]).map((x) => x.hash as string);
const png = (name: string, f: number) => path.join(dir, `${name}_f${String(f).padStart(5, '0')}.png`);

/** Pixels (RGB) that differ between two pictures of the same size, and the largest difference. */
function pxDiff(a: Buffer, b: Buffer): { n: number; max: number } {
  let n = 0;
  let max = 0;
  for (let i = 0; i < a.length; i += 3) {
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
    if (d) {
      n++;
      max = Math.max(max, d);
    }
  }
  return { n, max };
}
/**
 * Graded frames from two browser instances: identical, or (GPU driver; docs/color.md, "Reproducibility")
 * a few pixels one code apart. Returns a description; throws when they differ by more.
 */
const GPU_TOLERANCE = 0.0005;
function sameGraded(what: string, a: Buffer, b: Buffer, pixels: number): string {
  const d = pxDiff(a, b);
  assert(d.max <= 1 && d.n <= pixels * GPU_TOLERANCE, `${what}: ${d.n} pixels differ, by up to ${d.max} codes`);
  return d.n ? `${d.n} px one code apart` : 'identical';
}

export async function colorSteps(step: Step): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });

  await step('color grading: GPU == CPU reference (every input space and control, spec anchor colors) and the banding proof (float chain smooth, 8-bit chain bands)', () => {
    const r = sh(process.execPath, ['scripts/color-check.ts', '--out', path.join(dir, 'color-check.json')], { allowFail: true });
    assert(r.code === 0, r.stdout + r.stderr);
    return r.stdout.trim();
  });

  await step('color grading: no grade = untouched; neutral grades and an explicit rec709 change no pixel; graded frames: warm daemon == fresh Chrome == preview == lossless render', async () => {
    const lines: string[] = [];
    const plain = write('plain.json', film());
    const neutral = write(
      'neutral.json',
      film({ clipGrade: [{ type: 'primary' }, { type: 'primary', gain: [1, 1, 1, 1], opacity: 0.5 }], textGrade: [{ type: 'primary', enabled: false, saturation: 2 }], adj: { grade: [{ type: 'primary' }] }, colorSpace: 'rec709' }),
    );
    const h0 = hashes(plain, '10f,45f,80f');
    const h1 = hashes(neutral, '10f,45f,80f');
    assert(h0.join() === h1.join(), `neutral grades changed pixels: ${h0.map((x) => x.slice(0, 8))} vs ${h1.map((x) => x.slice(0, 8))}`);
    lines.push(`3 frames: no grade == neutral primary layers on the video / text / adjustment layer + "colorSpace": "rec709" (sha256 ${h0.map((x) => x.slice(0, 10)).join(', ')})`);
    const graded = write('graded.json', gradedFilm());
    const FR = [10, 45, 80];
    const warm = hashes(graded, '10f,45f,80f', [], 'graded-warm');
    const fresh = hashes(graded, '10f,45f,80f', ['--no-daemon'], 'graded-fresh');
    assert(warm.join() !== h0.join(), 'the grades changed nothing');
    const wf = FR.map((f, i) => (warm[i] === fresh[i] ? 'identical' : sameGraded(`frame ${f}, warm daemon vs fresh Chrome`, rawRgb(png('graded-warm', f)), rawRgb(png('graded-fresh', f)), 1280 * 720)));
    lines.push(`graded film (source-domain clip grade with detail + effect layer, layer grade on a title, GPU-resident adjustment layer with grain at 0.9), warm daemon vs fresh Chrome, frames 10/45/80: ${wf.join(' / ')}`);
    // the preview (paused) shows the same pixels
    const { launchBrowser } = await import('../src/server/browser.ts');
    const pv: string[] = [];
    await withPreview(graded, async (url) => {
      const browser = await launchBrowser({ gpu: true });
      try {
        const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
        await page.goto(url);
        await page.waitForFunction(() => (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
        for (const [i, f] of FR.entries()) {
          const h = await page.evaluate(async (fr) => {
            await (window as any).__avePreview.seekExact(fr);
            return (window as any).__avePreview.hash();
          }, f);
          if (h === warm[i]) {
            pv.push('identical');
            continue;
          }
          const url64: string = await page.evaluate(() => (document.getElementById('canvas') as HTMLCanvasElement).toDataURL('image/png'));
          const file = png('graded-preview', f);
          fs.writeFileSync(file, Buffer.from(url64.split(',')[1], 'base64'));
          pv.push(sameGraded(`preview frame ${f} vs export`, rawRgb(file), rawRgb(png('graded-warm', f)), 1280 * 720));
        }
      } finally {
        await browser.close();
      }
    });
    lines.push(`preview (paused) vs export, frames 10/45/80: ${pv.join(' / ')}`);
    // lossless render: the frame of the video equals the RGBA → I420 conversion of the exported PNG
    const { rgbaToI420 } = await import('../src/render/yuv.ts');
    const ll = path.join(dir, 'graded-lossless.mp4');
    ave('render', graded, '-o', ll, '--from', '44f', '--to', '47f', '--crf', '0', '--no-audio');
    const yuv = spawnSync('ffmpeg', ['-v', 'error', '-i', ll, '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], { maxBuffer: 1 << 28 }).stdout as Buffer;
    const fsz = 1280 * 720 * 1.5;
    const got = yuv.subarray(1 * fsz, 2 * fsz);
    const rgba = spawnSync('ffmpeg', ['-v', 'error', '-i', png('graded-warm', 45), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { maxBuffer: 1 << 28 }).stdout as Buffer;
    const ref = rgbaToI420(new Uint8Array(rgba), 1280, 720);
    let n = 0;
    let max = 0;
    for (let i = 0; i < fsz; i++)
      if (ref[i] !== got[i]) {
        n++;
        max = Math.max(max, Math.abs(ref[i] - got[i]));
      }
    assert(max <= 1 && n <= fsz * GPU_TOLERANCE, `lossless render frame 45 differs from the exported PNG in ${n} bytes (up to ${max})`);
    lines.push(`lossless render (GPU-resident frame, YUV on the GPU), frame 45 vs the exported PNG in I420: ${n ? `${n} bytes one step apart` : 'byte-identical'}`);
    return lines.join('\n');
  });

  await step('color grading: ave scope numbers on known pictures, ave color sample traces a grade layer by layer, --grade off / split', () => {
    const lines: string[] = [];
    const flat = write('flat.json', { schemaVersion: 1, canvas: { width: 320, height: 180, fps: 30 }, tracks: [{ id: 'v', type: 'visual', clips: [{ type: 'color', color: '#808080', start: 0, duration: 1 }, { type: 'color', color: '#ff0000', size: [160, 180], position: [240, 90], start: 0, duration: 1 }] }] });
    const s = JSON.parse(ave('scope', flat, '--time', '0', '--json', '-o', path.join(dir, 'flat-scopes.png')).stdout).frames[0].summary;
    // half gray (128 → Y′ 50.2 %), half red (Y′ 21.3 %)
    assert(Math.abs(s.luma.p75 - 50.2) < 0.3 && Math.abs(s.luma.p25 - 21.2) < 0.5, `luma ${JSON.stringify(s.luma)}`);
    assert(s.huePeaks[0] && Math.abs(s.huePeaks[0].hue - 103) <= 6, `hue peak ${JSON.stringify(s.huePeaks)}`);
    assert(s.balance.midtones.cast === 'neutral', `midtones ${JSON.stringify(s.balance.midtones)}`);
    lines.push(`flat gray + red: luma p25 ${s.luma.p25}% / p75 ${s.luma.p75}% (expected 21.2 / 50.2), hue peak ${s.huePeaks[0].hue}° (red ≈ 103°), gray band neutral`);
    const region = JSON.parse(ave('scope', flat, '--time', '0', '--json', '--region', '0,0,100,180').stdout).frames[0].summary;
    assert(region.saturation.mean < 0.01, `region: ${JSON.stringify(region.saturation)}`);
    lines.push(`--region on the gray half: saturation ${region.saturation.mean}`);
    const graded = write('graded.json', gradedFilm());
    const t = JSON.parse(ave('color', 'sample', graded, '--clip', 'shot', '--time', '45f', '--at', '300,200,6,6', '--json').stdout);
    assert(t.trace && t.trace.domain === 'source' && t.trace.stages.length === 2, `trace ${JSON.stringify(t.trace)?.slice(0, 300)}`);
    lines.push(`ave color sample: source-domain trace, 2 layers (primary, effect look); shown ${t.shown.map((v: number) => (v * 100).toFixed(1)).join('/')} %, without grades ${t.shownWithoutGrades.map((v: number) => (v * 100).toFixed(1)).join('/')} %`);
    const pg = write('point.json', film({ clipGrade: [{ type: 'primary', offset: [0, 0, 0, 0.7], saturation: 1.3 }, { type: 'primary', gain: [1.04, 1, 0.96, 1], contrast: 1.1 }] }));
    const tp = JSON.parse(ave('color', 'sample', pg, '--clip', 'shot', '--time', '45f', '--at', '640,360,8,8', '--json').stdout);
    let maxErr = 0;
    tp.trace.cpu.stages.forEach((st: any, i: number) => st.working.forEach((v: number, k: number) => (maxErr = Math.max(maxErr, Math.abs(v - tp.trace.stages[i].working[k])))));
    assert(maxErr < 2e-4, `GPU vs CPU in the trace (8 × 8 px area, CPU per pixel and averaged): ${maxErr}`);
    lines.push(`trace of two primary layers: GPU == CPU reference within ${maxErr.toExponential(1)} (ACEScct)`);
    ave('frame', graded, '--time', '45f', '--grade', 'off', '-o', path.join(dir, 'off.png'));
    ave('frame', graded, '--time', '45f', '--grade', 'split', '-o', path.join(dir, 'split.png'));
    // the same film without its "grade" fields (the adjustment layer keeps its grain filter)
    const nograde = write('nograde.json', film({ adj: { filters: [{ type: 'filmGrain', amount: 0.15 }], opacity: 0.9 } }));
    ave('frame', nograde, '--time', '45f', '-o', path.join(dir, 'nograde.png'));
    const off = rawRgb(path.join(dir, 'off.png'));
    const sp = rawRgb(path.join(dir, 'split.png'));
    const plainF = rawRgb(path.join(dir, 'nograde.png'));
    let leftDiff = 0;
    let offDiff = 0;
    for (let y = 0; y < 720; y++)
      for (let x = 0; x < 600; x++)
        for (let c = 0; c < 3; c++) {
          const i = (y * 1280 + x) * 3 + c;
          leftDiff = Math.max(leftDiff, Math.abs(sp[i] - off[i]));
          offDiff = Math.max(offDiff, Math.abs(off[i] - plainF[i]));
        }
    assert(leftDiff === 0 && offDiff === 0, `split left ≠ off (${leftDiff}) or off ≠ no grade (${offDiff})`);
    lines.push('--grade off == the same film without its "grade" fields; --grade split: left half == off');
    const lg = ave('list', 'grade').stdout;
    assert(/123°\s+skin tone line/.test(lg) && /slog3-sgamut3cine/.test(lg) && /gain: \[R, G, B, master\]/.test(lg), lg.slice(0, 500));
    lines.push('ave list grade: layers with parameters, color spaces, hue angle table');
    return lines.join('\n');
  });

  await step('color page in the editor: switch, select a shot, drag the gain ring (file edit, one undo step, byte-exact undo), Delete does not delete the clip, compare is monitor-only, an external edit shows up in the controls', async () => {
    const lines: string[] = [];
    const f = write('page.json', film({ clipGrade: [{ type: 'primary', name: 'base' }] }));
    const orig = fs.readFileSync(f, 'utf8');
    const { launchBrowser } = await import('../src/server/browser.ts');
    await withPreview(f, async (url) => {
      const browser = await launchBrowser({ gpu: true });
      try {
        // the page speaks the browser's language (docs/i18n.md); this step reads English labels
        const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'en-US' })).newPage();
        await page.goto(`${url}/#f=45`);
        await page.waitForFunction(() => (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
        await page.click('.cg-switch button:nth-child(2)');
        await page.waitForFunction(() => document.body.classList.contains('cg-color'));
        await page.evaluate(() => (window as any).__aveColor.selectClip('shot'));
        await page.waitForSelector('.cg-wcv');
        const wheels = await page.$$('.cg-wcv');
        const b = (await wheels[2].boundingBox())!;
        const cx = b.x + b.width / 2;
        const cy = b.y + b.height / 2;
        const rx = cx + b.width / 2 - 8;
        await page.mouse.move(rx, cy);
        await page.mouse.down();
        for (let i = 1; i <= 12; i++) await page.mouse.move(rx + i * 5, cy);
        await page.mouse.up();
        await page.waitForFunction(() => !(window as any).__aveEditor.busy);
        await new Promise((r) => setTimeout(r, 300));
        const after = fs.readFileSync(f, 'utf8');
        const m = /"gain": \[1, 1, 1, ([\d.]+)\]/.exec(after);
        assert(m && parseFloat(m[1]) > 1.04 && parseFloat(m[1]) < 1.07, `gain after a 60 px drag on the ring: ${after.match(/"gain".*/)?.[0]}`);
        // a minimal diff: the new field's line, and a comma on the line before it
        const before = new Set(orig.split('\n'));
        const added = after.split('\n').filter((l) => !before.has(l));
        assert(added.length <= 2 && added.some((l) => l.includes('"gain"')) && after.split('\n').length === orig.split('\n').length + 1, `diff: ${added.join(' | ')}`);
        lines.push(`60 px on the Gain ring → "gain": [1, 1, 1, ${m[1]}] (one line added to the file: ${added.map((l) => l.trim()).join(' / ')})`);
        // Delete on the color page must not delete the clip
        await page.mouse.click(b.x + 20, b.y - 60);
        await page.keyboard.press('Delete');
        await new Promise((r) => setTimeout(r, 400));
        assert(fs.readFileSync(f, 'utf8') === after, 'Delete changed the file on the color page');
        lines.push('Delete / Backspace on the color page: file unchanged');
        // compare: monitor only
        await page.click('.cg-seg button:nth-child(3)');
        await new Promise((r) => setTimeout(r, 400));
        const shown = await page.evaluate(() => getComputedStyle(document.querySelector('.cg-over')!).display);
        assert(shown === 'block' && fs.readFileSync(f, 'utf8') === after, 'split compare');
        await page.click('.cg-seg button:nth-child(1)');
        lines.push('Split compare shows the original over the left part; nothing written');
        // undo restores the file byte for byte
        await page.keyboard.press('Control+z');
        await page.waitForFunction(() => !(window as any).__aveEditor.busy);
        await new Promise((r) => setTimeout(r, 300));
        assert(fs.readFileSync(f, 'utf8') === orig, 'undo did not restore the file');
        lines.push('Ctrl+Z: the file is byte-identical to before');
        // an external edit (an agent) shows up in the controls
        fs.writeFileSync(f, orig.replace('"name": "base"', '"name": "base", "saturation": 1.25'));
        await page.waitForFunction(() => [...document.querySelectorAll('.cg-scrub')].some((e) => /Saturation/.test(e.textContent!) && /1\.250/.test(e.textContent!)), null, { timeout: 10000 });
        lines.push('external edit (saturation 1.25 written by "an agent"): the Saturation field shows 1.250');
        const scopesInk = await page.evaluate(() => {
          const c = document.querySelector('.cg-scope canvas') as HTMLCanvasElement;
          const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
          let n = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 200) n++;
          return n;
        });
        assert(scopesInk > 50, `scopes look empty (${scopesInk} bright px)`);
        lines.push(`scopes drawn (${scopesInk} bright pixels in the first scope)`);
        await page.screenshot({ path: path.join(dir, 'color-page.png') });
        // the same page in Chinese: labels from the catalogs (grade.* keys)
        const zh = await (await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'zh-CN' })).newPage();
        await zh.goto(`${url}/#f=45`);
        await zh.waitForFunction(() => (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
        await zh.click('.cg-switch button:nth-child(2)');
        await zh.evaluate(() => (window as any).__aveColor.selectClip('shot'));
        await zh.waitForSelector('.cg-wcv');
        const zhText = await zh.evaluate(() => [document.querySelector('.cg-switch')!.textContent, [...document.querySelectorAll('.cg-wname')].map((e) => e.textContent).join(' '), document.querySelector('.cg-scrubs')!.textContent].join(' | '));
        assert(/剪辑.*调色/.test(zhText) && /暗部 中灰 亮部 偏移/.test(zhText) && /饱和度/.test(zhText), `Chinese labels: ${zhText.slice(0, 200)}`);
        lines.push(`zh-CN browser: ${zhText.split(' | ').slice(0, 2).join(' · ')} …`);
        await zh.screenshot({ path: path.join(dir, 'color-page-zh.png') });
      } finally {
        await browser.close();
      }
    });
    fs.writeFileSync(f, orig);
    return lines.join('\n');
  });

  await step('color grading: existing projects frame-identical to the baseline of master (out/compat/color-baseline.json)', () => {
    const base = path.join(root, 'out', 'compat', 'color-baseline.json');
    if (!fs.existsSync(base)) return 'skipped (no baseline: node scripts/frame-hashes.ts <examples…> --out out/compat/color-baseline.json on master)';
    const files = Object.keys(JSON.parse(fs.readFileSync(base, 'utf8'))).filter((k) => fs.existsSync(path.join(root, k)));
    const r = sh(process.execPath, ['scripts/frame-hashes.ts', ...files, '--parallel', '2', '--compare', base], { allowFail: true });
    assert(r.code === 0, r.stdout + r.stderr);
    return r.stdout.trim().split('\n').filter((l) => /identical|differ/.test(l)).join('\n');
  });
}

// on its own
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const results: Array<{ name: string; ok: boolean; detail: string }> = [];
  const only = process.env.AVE_ACCEPT_ONLY ? new RegExp(process.env.AVE_ACCEPT_ONLY, 'i') : null;
  await colorSteps(async (name, fn) => {
    if (only && !only.test(name)) return;
    const t = Date.now();
    try {
      const d = await fn();
      results.push({ name, ok: true, detail: d });
      console.log(`PASS  ${name}  (${Date.now() - t} ms)\n      ${d.replace(/\n/g, '\n      ')}`);
    } catch (e) {
      results.push({ name, ok: false, detail: (e as Error).message });
      console.log(`FAIL  ${name}\n      ${(e as Error).message.replace(/\n/g, '\n      ')}`);
    }
  });
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(results, null, 1));
  process.exit(results.some((r) => !r.ok) ? 1 : 0);
}
