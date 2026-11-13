#!/usr/bin/env node
// Acceptance checks of color grading (docs/color.md). Called by scripts/acceptance.ts (one line),
// or on its own: node scripts/acceptance-color.ts   (artifacts in out/acceptance/color/)
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.ts';

export type Step = (name: string, fn: () => Promise<string> | string) => Promise<void>;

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

/** helpers shared with the checks of keys (scripts/acceptance-color-keys.ts) */
export const H = { root, dir, sh, ave, assert, rawRgb, A, write, withPreview, film, pxDiff, sameGraded, GPU_TOLERANCE };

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
    // max difference and number of differing values (left 600 px); separate renders of a GPU frame
    // (here the grain of the adjustment layer, no grade at all) may differ by one code on a few
    // pixels (docs/color.md, "Reproducibility")
    const cmp = (x: Buffer, y: Buffer) => {
      let max = 0;
      let n = 0;
      for (let yy = 0; yy < 720; yy++)
        for (let xx = 0; xx < 600; xx++)
          for (let c = 0; c < 3; c++) {
            const i = (yy * 1280 + xx) * 3 + c;
            const d = Math.abs(x[i] - y[i]);
            if (d) n++;
            max = Math.max(max, d);
          }
      return { max, n };
    };
    const left = cmp(sp, off);
    const offd = cmp(off, plainF);
    const ok = (d: { max: number; n: number }) => d.max <= 1 && d.n <= 600 * 720 * 3 * 0.0005;
    assert(ok(left) && ok(offd), `split left vs off ${JSON.stringify(left)}, off vs no grade ${JSON.stringify(offd)}`);
    const say = (d: { max: number; n: number }) => (d.n ? `${d.n} values one code apart` : 'identical');
    lines.push(`--grade off vs the same film without its "grade" fields: ${say(offd)}; --grade split, left half vs off: ${say(left)}`);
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
        // markers, not words (docs/i18n.md): the page is in the browser's language (zh-CN on a Chinese Windows)
        const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
        await page.goto(`${url}/#f=45`);
        await page.waitForFunction(() => (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
        await page.click('[data-cmd="mode-color"]');
        await page.waitForFunction(() => document.body.classList.contains('cg-color'));
        await page.evaluate(() => (window as any).__aveColor.selectClip('shot'));
        await page.waitForSelector('[data-param="gain"] .cg-wcv');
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
        await page.click('[data-cmd="compare-split"]');
        await new Promise((r) => setTimeout(r, 400));
        const shown = await page.evaluate(() => getComputedStyle(document.querySelector('.cg-over')!).display);
        assert(shown === 'block' && fs.readFileSync(f, 'utf8') === after, 'split compare');
        await page.click('[data-cmd="compare-off"]');
        lines.push('Split compare shows the original over the left part; nothing written');
        // undo restores the file byte for byte
        await page.keyboard.press('Control+z');
        await page.waitForFunction(() => !(window as any).__aveEditor.busy);
        await new Promise((r) => setTimeout(r, 300));
        assert(fs.readFileSync(f, 'utf8') === orig, 'undo did not restore the file');
        lines.push('Ctrl+Z: the file is byte-identical to before');
        // an external edit (an agent) shows up in the controls
        fs.writeFileSync(f, orig.replace('"name": "base"', '"name": "base", "saturation": 1.25'));
        await page.waitForFunction(() => /1\.250/.test(document.querySelector('[data-param="saturation"]')?.textContent ?? ''), null, { timeout: 10000 });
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
        await zh.click('[data-cmd="mode-color"]');
        await zh.evaluate(() => (window as any).__aveColor.selectClip('shot'));
        await zh.waitForSelector('.cg-wcv');
        const { zhCN } = await import('../src/i18n/zh-CN.ts');
        const zhShown = await zh.evaluate(() => ({
          lang: document.documentElement.lang,
          mode: document.querySelector('[data-cmd="mode-color"]')!.textContent,
          wheels: ['lift', 'gamma', 'gain', 'offset'].map((k) => document.querySelector(`[data-param="${k}"] .cg-wname`)!.textContent),
          sat: document.querySelector('[data-param="saturation"] .cg-slabel')!.textContent,
        }));
        const zhWant = { mode: zhCN['grade.modeColor'], wheels: [zhCN['grade.lift'], zhCN['grade.gamma'], zhCN['grade.gain'], zhCN['grade.offset']], sat: zhCN['grade.saturation'] };
        assert(zhShown.lang === 'zh-CN' && zhShown.mode === zhWant.mode && zhShown.wheels.join() === zhWant.wheels.join() && zhShown.sat === zhWant.sat, `zh-CN labels ${JSON.stringify(zhShown)} vs the catalog ${JSON.stringify(zhWant)}`);
        lines.push(`zh-CN browser: every label from the zh-CN catalog (${zhShown.mode} · ${zhShown.wheels.join(' ')} · ${zhShown.sat})`);
        await zh.screenshot({ path: path.join(dir, 'color-page-zh.png') });
      } finally {
        await browser.close();
      }
    });
    fs.writeFileSync(f, orig);
    return lines.join('\n');
  });

  await step('LUT round trip: grades baked by ave lut export (33³ / 65³) against the grades (20 000 colors on the CPU, a rendered frame); an identity LUT changes nothing beyond 32-bit float limits; ave lut info; spatial parts refused', async () => {
    const lines: string[] = [];
    await import('../src/core/registries.ts');
    const { reg } = await import('../src/core/hub.ts');
    const { gradeCpu } = await import('../src/core/grade/reference.ts');
    const { resolveInputSpace } = await import('../src/core/grade/spaces.ts');
    const { parseCube, identity3d, writeCube, sampleColors, lutError } = await import('../src/core/grade/cube.ts');
    // two grades: a tonal one (contrast, luma curve, a hue-vs-saturation bump) and the same with a
    // saturation boost that pushes channels of saturated colors through 0 (clipped): a 3D LUT can only
    // approximate that kink (and the steep display encoding next to 0) between its grid points
    const tonal = [
      { type: 'primary', offset: [0.03, 0, -0.04, 0.15], contrast: 1.2, gain: [1.02, 1, 0.97, 1] },
      { type: 'curves', luma: [[0, 0], [0.3, 0.25], [0.7, 0.78], [1, 1]], hueSat: [[280, 1], [318, 1.3], [350, 1]] },
    ];
    const boosted = [{ ...tonal[0], saturation: 1.1 }, tonal[1]];
    fs.mkdirSync(path.join(dir, 'luts'), { recursive: true });
    // the random colors ave lut export measures its own LUT on: the CPU reference here must give the
    // numbers the command prints (it measures with the render engine)
    const colors = sampleColors(20000);
    const stats: Record<string, { max: number; p99: number; mean: number; over1: number }> = {};
    for (const [name, grade] of [['tonal', tonal], ['boosted', boosted]] as const) {
      const full = grade.map((l) => reg().gradeLayers.require(l.type).schema().parse(l));
      const file = write(`lut-src-${name}.json`, film({ clipGrade: grade }));
      const want = colors.map((c) => gradeCpu(full, resolveInputSpace(undefined), c)!.out.map((v) => Math.max(0, Math.min(1, v))) as [number, number, number]);
      for (const size of [33, 65]) {
        const out = path.join(dir, 'luts', `rt-${name}-${size}.cube`);
        const said = JSON.parse(ave('lut', 'export', file, '--clip', 'shot', '-o', out, '--size', String(size), '--json').stdout).sampledError;
        const st = (stats[`${name}${size}`] = lutError(parseCube(fs.readFileSync(out, 'utf8')), colors, want));
        lines.push(`${name} grade, ${size}³ tetrahedral vs the grade, 20 000 random colors (CPU, codes): mean ${st.mean.toFixed(3)}, p99 ${st.p99.toFixed(3)}, max ${st.max.toFixed(3)}, over 1 code ${(st.over1 * 100).toFixed(2)} %`);
        // the line ave lut export prints (render engine, same colors) tells the same
        assert(said && Math.abs(said.mean - st.mean) <= 0.01 && Math.abs(said.p99 - st.p99) <= 0.05 && Math.abs(said.max - st.max) <= 0.1, `ave lut export says ${JSON.stringify(said)}, the CPU reference ${JSON.stringify(st)}`);
      }
    }
    lines.push('ave lut export --json "sampledError" (measured by the render engine on the same colors) agrees in all four cases: mean within 0.01, p99 within 0.05, max within 0.1 codes');
    // the large single errors sit where a channel is pushed through 0 and clipped (any color shift on a
    // saturated color does that): the LUT interpolates across the kink; elsewhere it is within ~1 code
    assert(stats.tonal65.p99 <= 2 && stats.tonal65.mean <= 0.15, `tonal grade, 65³: ${JSON.stringify(stats.tonal65)}`);
    assert(stats.boosted65.mean <= 0.25 && stats.boosted65.p99 <= 4, `boosted grade, 65³: ${JSON.stringify(stats.boosted65)}`);
    const srcFile = path.join(dir, 'lut-src-boosted.json');
    fs.copyFileSync(path.join(dir, 'luts', 'rt-boosted-65.cube'), path.join(dir, 'luts', 'rt65.cube'));
    // rendered: the same film with the LUT layer instead of the two layers
    const viaLut = write('lut-rt.json', film({ clipGrade: [{ type: 'lut', src: 'luts/rt65.cube' }] }));
    hashes(srcFile, '45f', [], 'lut-grade');
    hashes(viaLut, '45f', [], 'lut-viaLut');
    const one = (name: string) => path.join(dir, `${name}.png`); // a single frame: exactly -o
    const d = pxDiff(rawRgb(one('lut-grade')), rawRgb(one('lut-viaLut')));
    lines.push(`rendered frame 45 (1280×720, dithered): grade vs its 65³ LUT: ${d.n} px differ (${((d.n / (1280 * 720)) * 100).toFixed(2)} %), by up to ${d.max} codes`);
    // an identity LUT is a no-op on 8-bit material
    fs.writeFileSync(path.join(dir, 'luts', 'identity.cube'), writeCube(identity3d(33)));
    const plain = write('plain.json', film());
    const ident = write('lut-identity.json', film({ clipGrade: [{ type: 'lut', src: 'luts/identity.cube' }] }));
    const [hp] = hashes(plain, '45f', [], 'lut-plain');
    const [hi] = hashes(ident, '45f', [], 'lut-ident');
    // a grade (any non-neutral layer) takes the picture through float ACEScct and back: exact, except
    // that 32-bit floats cannot keep a channel at 1 code next to a channel at full scale (pure colors)
    const di = hp === hi ? { n: 0, max: 0 } : pxDiff(rawRgb(one('lut-plain')), rawRgb(one('lut-ident')));
    assert(di.max <= 1 && di.n <= 1280 * 720 * 0.001, `identity LUT changed pixels: ${JSON.stringify(di)}`);
    lines.push(`identity 33³ LUT layer vs the film without it, frame 45: ${di.n ? `${di.n} px (${((di.n / (1280 * 720)) * 100).toFixed(3)} %) one code apart — 1-code channels next to full-scale ones (32-bit float)` : 'pixel-identical'}`);
    const info = JSON.parse(ave('lut', 'info', path.join(dir, 'luts', 'rt65.cube'), '--json').stdout);
    assert(info.size3D === 65 && info.maxDistanceFromIdentity > 0.01, JSON.stringify(info));
    lines.push(`ave lut info: ${info.description}, largest change of a color ${info.maxDistanceFromIdentity.toFixed(3)}`);
    // a spatial part is refused (midtone detail) unless --skip-spatial
    const sp = write('lut-spatial.json', film({ clipGrade: [{ type: 'primary', midtoneDetail: 0.4 }] }));
    const bad = sh(process.execPath, ['ave.mjs', 'lut', 'export', sp, '--clip', 'shot', '-o', path.join(dir, 'luts', 'x.cube')], { allowFail: true });
    assert(bad.code !== 0 && /midtoneDetail/.test(bad.stderr + bad.stdout), `spatial: ${bad.code} ${bad.stderr}`);
    lines.push(`midtone detail: refused ("${(bad.stderr + bad.stdout).trim().split('\n')[0].slice(0, 90)}…"), --skip-spatial leaves it out`);
    return lines.join('\n');
  });

  await step('color page: curves (a point on the luma curve, a hue bump picked on the color bar, Delete, undo, a hue picked on the picture with Ctrl+click) and a LUT layer from a .cube file — all file edits', async () => {
    const lines: string[] = [];
    const f = write('page-b.json', film({ clipGrade: [{ type: 'curves', name: 'c' }] }));
    fs.rmSync(path.join(dir, 'luts', 'pick.cube'), { force: true });
    const cube = path.join(dir, 'pick-src.cube');
    const { identity3d, writeCube } = await import('../src/core/grade/cube.ts');
    fs.writeFileSync(cube, writeCube(identity3d(9)));
    const { launchBrowser } = await import('../src/server/browser.ts');
    await withPreview(f, async (url) => {
      const browser = await launchBrowser({ gpu: true });
      try {
        const page = await (await browser.newContext({ viewport: { width: 1600, height: 1100 } })).newPage();
        await page.goto(`${url}/#f=45`);
        await page.waitForFunction(() => (window as any).__avePreview?.lastExact >= 0, null, { timeout: 30000 });
        await page.click('[data-cmd="mode-color"]');
        await page.evaluate(() => (window as any).__aveColor.selectClip('shot', 0));
        await page.waitForSelector('[data-curve="luma"] .cg-ccv');
        const read = () => JSON.parse(fs.readFileSync(f, 'utf8')).tracks[0].clips[0].grade[0];
        const settle = async () => {
          await page.waitForFunction(() => !(window as any).__aveEditor.busy);
          await new Promise((r) => setTimeout(r, 400));
        };
        // the luma curve: press ON the (identity) curve at x 0.75 and drag up 21 px → one new point
        const tone = (await (await page.$('[data-curve="luma"] .cg-ccv'))!.boundingBox())!;
        const x = tone.x + tone.width * 0.75;
        const y = tone.y + tone.height * 0.25;
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let i = 1; i <= 7; i++) await page.mouse.move(x, y - i * 3);
        await page.mouse.up();
        await settle();
        const luma = read().luma;
        assert(Array.isArray(luma) && luma.length === 3 && Math.abs(luma[1][0] - 0.75) < 0.01 && luma[1][1] > 0.8, `luma after a drag on the curve: ${JSON.stringify(luma)}`);
        lines.push(`press on the luma curve at x 0.75, drag up 21 px → "luma": ${JSON.stringify(luma)}`);
        // a press off the curve adds nothing
        await page.mouse.click(tone.x + tone.width * 0.25, tone.y + tone.height * 0.15);
        await settle();
        assert(read().luma.length === 3, 'a click away from the curve added a point');
        // the hue bar: press red (103°) and drag up → a bump with neutral points on both sides
        await page.click('.cg-chip[data-param="hueSat"]');
        await page.waitForSelector('[data-curve="hueSat"] .cg-hbar');
        const bar = (await (await page.$('[data-curve="hueSat"] .cg-hbar'))!.boundingBox())!;
        const bx = bar.x + (bar.width * 103) / 360;
        const by = bar.y + bar.height / 2;
        await page.mouse.move(bx, by);
        await page.mouse.down();
        for (let i = 1; i <= 8; i++) await page.mouse.move(bx, by - i * 3);
        await page.mouse.up();
        await settle();
        const hs = read().hueSat;
        assert(Array.isArray(hs) && hs.length === 3 && Math.abs(hs[1][0] - 103) < 1.5 && hs[1][1] > 1.1 && hs[0][1] === 1 && hs[2][1] === 1, `hueSat after the color bar: ${JSON.stringify(hs)}`);
        lines.push(`press red on the color bar, drag up → "hueSat": ${JSON.stringify(hs)}`);
        // select the bump's point (press without moving) and Delete it; the clip stays
        const hue = (await (await page.$('[data-curve="hueSat"] .cg-ccv'))!.boundingBox())!;
        await page.mouse.click(hue.x + (hue.width * hs[1][0]) / 360, hue.y + hue.height * (1 - hs[1][1] / 2));
        await page.keyboard.press('Delete');
        await settle();
        const after = read();
        assert(after.hueSat.length === 2 && JSON.parse(fs.readFileSync(f, 'utf8')).tracks[0].clips.length === 1, `Delete: ${JSON.stringify(after.hueSat)}`);
        lines.push(`select the point, Delete → "hueSat": ${JSON.stringify(after.hueSat)} (the clip is still there)`);
        await page.keyboard.press('Control+z');
        await settle();
        assert(read().hueSat.length === 3, 'undo did not bring the point back');
        lines.push('Ctrl+Z: the point is back');
        // Ctrl+click on the picture (the green bar of the test clip): a point at that color's hue
        const pic = (await (await page.$('#canvas'))!.boundingBox())!;
        await page.keyboard.down('Control');
        await page.mouse.click(pic.x + (pic.width * 300) / 1280, pic.y + (pic.height * 150) / 720);
        await page.keyboard.up('Control');
        await settle();
        const picked = read().hueSat as number[][];
        // green is at about 230° on the vectorscope
        const greenHue = picked.find((q) => q[0] > 215 && q[0] < 245);
        assert(picked.length === 6 && greenHue, `Ctrl+click on green: ${JSON.stringify(picked)}`);
        lines.push(`Ctrl+click on the green bar of the picture → a point at ${greenHue![0]}° (+ neutral points at ±30°)`);
        // + LUT: a .cube picked in the browser → copied into luts/, a LUT layer added
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-cmd="add-lut"]')]);
        await chooser.setFiles(cube);
        await page.waitForFunction(() => document.querySelector('[data-layer="lut"] [data-param="interpolation"]'), null, { timeout: 15000 });
        await settle();
        const layers = JSON.parse(fs.readFileSync(f, 'utf8')).tracks[0].clips[0].grade;
        const lut = layers[1];
        assert(lut?.type === 'lut' && lut.src === 'luts/pick-src.cube' && fs.existsSync(path.join(dir, 'luts', 'pick-src.cube')), `LUT layer: ${JSON.stringify(layers)}`);
        lines.push(`+ LUT, choose pick-src.cube → copied to luts/, layer ${JSON.stringify(lut)}`);
        await page.selectOption('[data-layer="lut"] select[data-param="interpolation"]', 'trilinear');
        await settle();
        assert(JSON.parse(fs.readFileSync(f, 'utf8')).tracks[0].clips[0].grade[1].interpolation === 'trilinear', 'interpolation not written');
        lines.push('interpolation → trilinear written to the file');
        await page.screenshot({ path: path.join(dir, 'color-page-b.png') });
      } finally {
        await browser.close();
      }
    });
    fs.rmSync(path.join(dir, 'luts', 'pick-src.cube'), { force: true });
    return lines.join('\n');
  });

  await step('grades on the newer clip kinds: an HTML clip, a built-in title component and a lyric motion clip with "grade" — valid, graded on their layer (saturation 0 → gray), a neutral grade changes no pixel, warm daemon vs fresh Chrome', () => {
    const lines: string[] = [];
    fs.mkdirSync(path.join(dir, 'kinds', 'html'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'kinds', 'lyrics'), { recursive: true });
    fs.copyFileSync(path.join(root, 'examples', 'html', 'title.html'), path.join(dir, 'kinds', 'html', 'title.html'));
    fs.cpSync(path.join(root, 'presets', 'titles', 'lt-bar'), path.join(dir, 'kinds', 'components', 'lt-bar'), { recursive: true });
    fs.copyFileSync(path.join(root, 'examples', 'lyric-motion', 'lyrics', 'ja-plain.lrc'), path.join(dir, 'kinds', 'lyrics', 'ja-plain.lrc'));
    const cases: Array<{ id: string; what: string; clip: Record<string, unknown>; t: string }> = [
      { id: 'html', what: 'HTML clip (examples/html/title.html)', clip: { type: 'html', src: 'html/title.html', start: 0, duration: 4 }, t: '2' },
      { id: 'title', what: 'title component lt-bar', clip: { type: 'html', src: 'components/lt-bar/clip.html', start: 0, duration: 5, vars: { name: 'Guest', role: 'Role', accent: '#22c55e', place: 'left' } }, t: '2.5' },
      { id: 'lyric', what: 'lyric motion clip (look mint)', clip: { type: 'lyricMotion', lyricsFile: 'lyrics/ja-plain.lrc', look: 'mint', seed: 2, start: 0, duration: 5 }, t: '2.5' },
    ];
    // colored pixels of a frame (max − min of R, G, B ≥ 6 codes)
    const colored = (png: string) => {
      const b = rawRgb(png);
      let n = 0;
      for (let i = 0; i < b.length; i += 3) if (Math.max(b[i], b[i + 1], b[i + 2]) - Math.min(b[i], b[i + 1], b[i + 2]) >= 6) n++;
      return n;
    };
    for (const c of cases) {
      const proj = (name: string, grade?: unknown[]) => {
        const f = path.join(dir, 'kinds', `${c.id}-${name}.json`);
        fs.writeFileSync(f, JSON.stringify({ schemaVersion: 1, canvas: { width: 1280, height: 720, fps: 30, background: '#000000' }, tracks: [{ id: 'v', type: 'visual', clips: [{ id: c.id, ...c.clip, ...(grade ? { grade } : {}) }] }] }, null, 1));
        return f;
      };
      const plain = proj('plain');
      const v = sh(process.execPath, ['ave.mjs', 'validate', plain], { allowFail: true });
      if (c.id === 'lyric' && v.code !== 0 && /engine/i.test(v.stdout + v.stderr)) {
        lines.push(`${c.what}: skipped — no lyric engine on this machine (${(v.stdout + v.stderr).trim().split('\n')[0].slice(0, 100)})`);
        continue;
      }
      assert(v.code === 0, `${c.what}: ${v.stdout}${v.stderr}`);
      const gray = proj('gray', [{ type: 'primary', saturation: 0 }]);
      const neutral = proj('neutral', [{ type: 'primary' }, { type: 'curves', luma: [[0, 0], [1, 1]] }]);
      const warm = proj('warm', [{ type: 'primary', temperature: 25, contrast: 1.2 }, { type: 'curves', hueSat: [[200, 1], [230, 1.6], [260, 1]] }]);
      assert(sh(process.execPath, ['ave.mjs', 'validate', warm], { allowFail: true }).code === 0, `${c.what} with a grade does not validate`);
      const hp = hashes(plain, `${c.t}`, [], `kinds-${c.id}-plain`)[0];
      const hn = hashes(neutral, `${c.t}`, [], `kinds-${c.id}-neutral`)[0];
      const hg = hashes(gray, `${c.t}`, [], `kinds-${c.id}-gray`)[0];
      assert(hn === hp, `${c.what}: a neutral grade changed pixels`);
      assert(hg !== hp, `${c.what}: saturation 0 changed nothing`);
      const s0 = colored(path.join(dir, `kinds-${c.id}-plain.png`));
      const s1 = colored(path.join(dir, `kinds-${c.id}-gray.png`));
      assert(s0 > 200 && s1 <= s0 * 0.01, `${c.what}: colored pixels ${s0} → ${s1}`);
      // a real grade: the warm daemon and a fresh Chrome agree (one code on a few pixels at most, docs/color.md)
      const w1 = hashes(warm, `${c.t}`, [], `kinds-${c.id}-warm-w`)[0];
      const w2 = hashes(warm, `${c.t}`, ['--no-daemon'], `kinds-${c.id}-warm-f`)[0];
      const same = w1 === w2 ? 'identical' : sameGraded(`${c.what}, warm vs fresh`, rawRgb(path.join(dir, `kinds-${c.id}-warm-w.png`)), rawRgb(path.join(dir, `kinds-${c.id}-warm-f.png`)), 1280 * 720);
      lines.push(`${c.what}: validates with a grade; neutral grade = no change; saturation 0 → colored pixels ${s0} → ${s1}; warm grade, warm daemon vs fresh Chrome: ${same}`);
    }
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

  // qualifiers, windows and the key view (stage C): their own file
  await (await import('./acceptance-color-keys.ts')).colorKeySteps(step, H);
  // copy, presets, the clip strip (stage D)
  await (await import('./acceptance-color-presets.ts')).colorPresetSteps(step, H);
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
