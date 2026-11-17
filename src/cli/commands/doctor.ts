// ave doctor: is this machine ready, and which features work here? Node, the npm packages, ffmpeg and
// ffprobe, a headless Chrome/Edge and its WebGL (hardware or software), the disks the cache and temp
// files go to (and the system drive), the optional parts (GSAP, the lyric motion engine, CJK fonts),
// the preview port and the render daemon. Every problem comes with what to do.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { CACHE_DIR, TMP_DIR, TOOL_ROOT } from '../../server/paths.ts';
import { FFMPEG, FFPROBE } from '../../server/ffmpeg.ts';
import { versionInfo, versionLine } from '../version.ts';
import { EXIT, out, parse, printJson } from '../util.ts';

export const usage = 'ave doctor [--json] [--no-browser]   (--no-browser: skip starting Chrome; faster, but cannot say whether frames render)';

type Status = 'ok' | 'warn' | 'fail' | 'info';
interface Check {
  id: string;
  status: Status;
  /** what was found */
  detail: string;
  /** what to do (warn / fail) */
  fix?: string;
}

const MIN_NODE = [22, 18];
const GB = 1024 ** 3;

function freeBytes(dir: string): { free: number; total: number; root: string } | null {
  let d = path.resolve(dir);
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  try {
    const s = fs.statfsSync(d);
    // (tests: AVE_TEST_DISK_FREE_GB pretends every drive has that much free)
    const fake = process.env.AVE_TEST_DISK_FREE_GB;
    return { free: fake ? Number(fake) * GB : s.bavail * s.bsize, total: s.blocks * s.bsize, root: path.parse(d).root };
  } catch {
    return null;
  }
}
const gb = (n: number) => `${(n / GB).toFixed(n < 10 * GB ? 1 : 0)} GB`;

function toolVersion(bin: string): { ok: boolean; line: string; error?: string } {
  const r = spawnSync(bin, ['-version'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  if (r.error) return { ok: false, line: '', error: (r.error as NodeJS.ErrnoException).code === 'ENOENT' ? 'not found' : r.error.message };
  return { ok: r.status === 0, line: (r.stdout || '').split('\n')[0].trim(), error: r.status === 0 ? undefined : r.stderr.split('\n')[0] };
}

function portFree(port: number): Promise<boolean> {
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => res(false));
    s.listen(port, '127.0.0.1', () => s.close(() => res(true)));
  });
}

export async function doctorCmd(argv: string[]): Promise<number> {
  const { values } = parse(argv, { json: { type: 'boolean' }, 'no-browser': { type: 'boolean' } }, usage);
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);
  const v = versionInfo();

  // ---- Node and the npm packages
  const [maj, min] = process.versions.node.split('.').map(Number);
  const nodeOk = maj > MIN_NODE[0] || (maj === MIN_NODE[0] && min >= MIN_NODE[1]);
  add({ id: 'node', status: nodeOk ? 'ok' : 'fail', detail: `Node ${process.versions.node} (${process.execPath})`, fix: nodeOk ? undefined : `install Node.js ${MIN_NODE.join('.')} or newer (it runs the TypeScript sources directly)` });
  const req = createRequire(path.join(TOOL_ROOT, 'package.json'));
  for (const name of ['zod', 'playwright-core', 'esbuild']) {
    try {
      const pj = JSON.parse(fs.readFileSync(req.resolve(`${name}/package.json`), 'utf8'));
      add({ id: `npm:${name}`, status: 'ok', detail: `${name} ${pj.version}` });
    } catch {
      add({ id: `npm:${name}`, status: 'fail', detail: `${name} is not installed`, fix: `run "npm install" in ${TOOL_ROOT}` });
    }
  }

  // ---- ffmpeg / ffprobe (and the encoders render needs)
  const ff = toolVersion(FFMPEG);
  const fp = toolVersion(FFPROBE);
  add({ id: 'ffmpeg', status: ff.ok ? 'ok' : 'fail', detail: ff.ok ? ff.line : `${FFMPEG}: ${ff.error}`, fix: ff.ok ? undefined : 'install ffmpeg (with ffprobe) and put it on PATH, or set AVE_FFMPEG / AVE_FFPROBE to the executables' });
  add({ id: 'ffprobe', status: fp.ok ? 'ok' : 'fail', detail: fp.ok ? fp.line : `${FFPROBE}: ${fp.error}`, fix: fp.ok ? undefined : 'install ffmpeg (ffprobe comes with it), or set AVE_FFPROBE' });
  let encoders = { x264: false, aac: false };
  if (ff.ok) {
    const e = spawnSync(FFMPEG, ['-hide_banner', '-encoders'], { encoding: 'utf8', windowsHide: true, timeout: 15000 }).stdout ?? '';
    encoders = { x264: /\blibx264\b/.test(e), aac: /\baac\b/.test(e) };
    add({
      id: 'encoders',
      status: encoders.x264 && encoders.aac ? 'ok' : 'fail',
      detail: `H.264 (libx264) ${encoders.x264 ? 'yes' : 'NO'}, AAC ${encoders.aac ? 'yes' : 'NO'}`,
      fix: encoders.x264 && encoders.aac ? undefined : 'ave render writes H.264 + AAC: use an ffmpeg build with libx264 (the "full" / "gpl" builds)',
    });
  }

  // ---- disks: where the cache and the temp files go, the drive of this folder, the system drive
  const places: Array<[string, string, number, number]> = [
    ['cache', CACHE_DIR, 5 * GB, GB / 2],
    ['temp', TMP_DIR, 2 * GB, GB / 2],
  ];
  const sysRoot = process.platform === 'win32' ? `${process.env.SystemDrive ?? 'C:'}\\` : '/';
  const seen = new Map<string, string[]>();
  for (const [what, dir, warnAt, failAt] of places) {
    const f = freeBytes(dir);
    if (!f) {
      add({ id: `disk:${what}`, status: 'warn', detail: `${what}: ${dir} — free space unknown` });
      continue;
    }
    seen.set(f.root.toLowerCase(), [...(seen.get(f.root.toLowerCase()) ?? []), what]);
    const status: Status = f.free < failAt ? 'fail' : f.free < warnAt ? 'warn' : 'ok';
    add({
      id: `disk:${what}`,
      status,
      detail: `${what}: ${dir} — ${gb(f.free)} free on ${f.root}`,
      fix:
        status === 'ok'
          ? undefined
          : `LOW DISK SPACE: extracted video frames (up to the frame cache limit, 5 GB by default), audio mixes and the mp4 being written need room. ` +
            `Free space on ${f.root}, or move the ${what === 'cache' ? 'cache with AVE_CACHE_DIR=<folder on another drive>' : 'temp files with AVE_TMP_DIR=<folder>'}${what === 'cache' ? ' (or lower the frame cache: ave cache limit 2GB)' : ''}`,
    });
  }
  const sys = freeBytes(sysRoot);
  if (sys) {
    const ours = seen.get(sys.root.toLowerCase());
    const status: Status = sys.free < GB ? (ours ? 'fail' : 'warn') : sys.free < 3 * GB ? 'warn' : 'ok';
    add({
      id: 'disk:system',
      status,
      detail: `system drive ${sys.root} — ${gb(sys.free)} free${ours ? ` (ave's ${ours.join(' and ')} files are on it)` : ' (ave writes nothing there: its cache and temp files are elsewhere)'}`,
      fix:
        status === 'ok'
          ? undefined
          : `LOW DISK SPACE on the system drive: Chrome (its GPU shader cache, crash reports) and npm still write there and fail when it is full. ` +
            `Free space on ${sys.root}${ours ? `, and move ave's files: AVE_CACHE_DIR / AVE_TMP_DIR` : ''}; npm's cache: the .npmrc in ${TOOL_ROOT} keeps it in .cache/npm`,
    });
  }

  // ---- the browser: start it, read its version and WebGL renderer
  let browserOk: boolean | null = null;
  let gpuHardware: boolean | null = null;
  let hicOk: boolean | null = null;
  if (!values['no-browser']) {
    try {
      const { launchBrowser, webglRenderer, gpuMode } = await import('../../server/browser.ts');
      const t0 = Date.now();
      const b = await launchBrowser({ gpu: true });
      try {
        const page = await (await b.newContext()).newPage();
        const ua: string = await page.evaluate(() => navigator.userAgent);
        // HTML-in-Canvas without the flag (Chrome 157 has it; earlier ones do not): ave uses it only when a project asks
        const hicDefault: boolean = await page.evaluate(() => 'drawElementImage' in CanvasRenderingContext2D.prototype);
        const renderer = await webglRenderer(page);
        const name = /Edg\//.test(ua) ? 'Microsoft Edge' : 'Chrome';
        gpuHardware = !/swiftshader|llvmpipe|software|unavailable/i.test(renderer);
        browserOk = true;
        add({ id: 'browser', status: 'ok', detail: `${name} ${b.version()} headless, started in ${((Date.now() - t0) / 1000).toFixed(1)} s${process.env.AVE_BROWSER ? ` (AVE_BROWSER=${process.env.AVE_BROWSER})` : ''}` });
        add({
          id: 'gpu',
          status: gpuHardware ? 'ok' : 'warn',
          detail: `WebGL for GPU effects, transitions and module clips: ${gpuHardware ? 'HARDWARE' : 'software'} — ${renderer} (AVE_GPU=${gpuMode()})`,
          fix: gpuHardware ? undefined : 'GPU effects and module clips work, but slowly (~0.5–1 s per 1080p frame with heavy shaders); a GPU driver or AVE_GPU=hardware makes them fast',
        });
        // HTML-in-Canvas as a project with "browser": {"features": ["html-in-canvas"]} gets it: the browser started
        // with that feature, the markup ave's HTML clips use (src/web/html-in-canvas.ts, picked by what the browser
        // has), a red element drawn with drawElementImage and read back
        const hb = await launchBrowser({ gpu: false, features: ['html-in-canvas'] });
        try {
          const hp = await (await hb.newContext()).newPage();
          await hp.setContent('<!doctype html><html><body style="margin:0"></body></html>');
          const { markForHtmlInCanvas, markupLabel } = await import('../../web/html-in-canvas.ts');
          const r: { ok: boolean; markup: string; detail: string } = await hp.evaluate(async (src: string) => {
            if (!('drawElementImage' in CanvasRenderingContext2D.prototype) || !('requestPaint' in HTMLCanvasElement.prototype)) return { ok: false, markup: '', detail: 'no drawElementImage / requestPaint' };
            const mark = (0, eval)(`(${src})`);
            const c = document.createElement('canvas');
            c.width = 40;
            c.height = 20;
            const child = document.createElement('div');
            child.style.cssText = 'width:40px;height:20px;background:rgb(255,0,0)';
            const markup = mark(c, child);
            c.appendChild(child);
            document.body.appendChild(c);
            return await new Promise((resolve) => {
              const timer = setTimeout(() => resolve({ ok: false, markup, detail: 'no "paint" event in 5 s' }), 5000);
              (c as any).onpaint = () => {
                clearTimeout(timer);
                try {
                  const g = c.getContext('2d', { willReadFrequently: true }) as any;
                  g.drawElementImage(child, 0, 0, 40, 20);
                  const px = g.getImageData(20, 10, 1, 1).data;
                  resolve({ ok: px[0] > 200 && px[1] < 60 && px[2] < 60, markup, detail: `pixel ${px[0]},${px[1]},${px[2]}` });
                } catch (e) {
                  resolve({ ok: false, markup, detail: String((e as Error).message) });
                }
              };
              (c as any).requestPaint();
            });
          }, markForHtmlInCanvas.toString());
          hicOk = r.ok;
          const how = r.markup ? markupLabel(r.markup as 'content' | 'layoutsubtree') : '';
          add({
            id: 'html-in-canvas',
            status: r.ok ? 'ok' : 'info',
            detail: r.ok
              ? `HTML-in-Canvas for HTML clips of projects that enable it: works (${how}; this Chrome has it ${hicDefault ? 'without the flag too' : 'only with the CanvasDrawElement flag, which ave sets for such projects'})`
              : `HTML-in-Canvas: not available — ${r.detail}${how ? ` (${how})` : ''}`,
            fix: r.ok ? undefined : 'HTML clips with "raster": "htmlInCanvas" draw with foreignObject instead (a warning says so); everything else works',
          });
        } finally {
          await hb.close();
        }
      } finally {
        await b.close();
      }
    } catch (e) {
      browserOk = false;
      add({ id: 'browser', status: 'fail', detail: String((e as Error).message).split('\n')[0], fix: 'install Google Chrome or Microsoft Edge, or set AVE_BROWSER to its executable (chrome.exe / msedge.exe)' });
    }
  } else add({ id: 'browser', status: 'info', detail: 'not started (--no-browser)' });

  // ---- optional parts
  const { vendorStatus, vendorVersion } = await import('../../server/vendor.ts');
  const gsapWhy = vendorStatus('gsap');
  add({
    id: 'gsap',
    status: gsapWhy ? 'info' : 'ok',
    detail: gsapWhy ? `GSAP driver of HTML clips: off — ${gsapWhy}` : `GSAP driver of HTML clips: on (gsap ${vendorVersion('gsap')}; a proprietary "no charge" license: see THIRD_PARTY_NOTICES.md)`,
    fix: gsapWhy ? 'HTML clips that use GSAP fail validation; the others work (CSS animations, Web Animations, your own seek)' : undefined,
  });
  const { locateEngine, engineMeta } = await import('../../server/lyric-engine.ts');
  const le = locateEngine();
  add(
    le.engine
      ? { id: 'lyric-engine', status: 'ok', detail: `lyric motion engine: JIZURA ${engineMeta(le.engine).version} at ${le.engine.root} (not part of ave)` }
      : { id: 'lyric-engine', status: 'info', detail: `lyric motion clips: no engine — ${String(le.error ?? '').split('\n')[0]}`, fix: 'lyricMotion clips need your local copy of the JIZURA engine: AVE_LYRIC_ENGINE=<folder> or "lyricEngine" in ave.config.json (docs/lyric-motion.md); everything else works' },
  );
  const { installedFonts } = await import('../../server/system-fonts.ts');
  const { DEFAULT_FONT_FALLBACK } = await import('../../render/text-layout.ts');
  const fonts = installedFonts();
  const have = DEFAULT_FONT_FALLBACK.filter((f) => f !== 'sans-serif' && fonts.has(f.toLowerCase()));
  const cjk = have.filter((f) => f !== 'Segoe UI');
  add({
    id: 'fonts',
    status: cjk.length ? 'ok' : 'warn',
    detail: `${fonts.size} installed font families; default text fonts here: ${have.length ? have.join(', ') : 'none of ' + DEFAULT_FONT_FALLBACK.join(', ')}`,
    fix: cjk.length ? undefined : 'no CJK font of the default list: Chinese/Japanese text without "fontFamily" uses the browser\'s fallback. Install Noto Sans SC (or list a font file in the project\'s "fonts")',
  });
  {
    const fst = await import('../../server/font-store.ts');
    const s = fst.fontSettings();
    const n = fst.storeFamilies().length;
    add({
      id: 'font-fetch',
      status: 'info',
      detail: s.download
        ? `missing fonts: open fonts (OFL / Apache) are fetched from Google Fonts when a project needs them and renders (${n} in the store ${fst.storeDir()})${s.install ? `, and installed for this user${fst.userFontDir() ? ` (${fst.userFontDir()})` : ' (not on this platform)'}` : ', not installed (store only)'}`
        : `missing fonts are not fetched (off: AVE_FONT_DOWNLOAD / ave.config.json "fonts"); ${n} in the store`,
      fix: s.download ? undefined : 'a fallback face is drawn for a missing family; ave fonts install <family> fetches one on purpose (docs/fonts.md)',
    });
  }

  // ---- tools outside ave that some workflows can use (never needed: everything above works without them)
  const ext = await import('../../server/external-tools.ts');
  const py = ext.findPython(['librosa', 'faster_whisper', 'numpy']);
  add(
    py
      ? {
          id: 'python',
          status: 'info',
          detail: `optional: Python ${py.version} (${py.exe}) — librosa ${py.modules.librosa ? 'yes' : 'no'}, faster-whisper ${py.modules.faster_whisper ? 'yes' : 'no'}`,
        }
      : { id: 'python', status: 'info', detail: 'optional: no Python 3 found (AVE_PYTHON, or python on PATH)', fix: 'only for scripts of your own (no ave command runs Python: ave beats and ave lrc need none)' },
  );
  const blender = ext.findBlender();
  add(
    blender
      ? { id: 'blender', status: 'info', detail: `optional: Blender ${blender.version} (${blender.exe}) — 3D image sequences for video clips` }
      : { id: 'blender', status: 'info', detail: 'optional: no Blender found (AVE_BLENDER, blender on PATH, or the usual install folder)', fix: 'only needed to render 3D shots as image sequences; without it, 2.5D (layers, 3D tilt, module clips) does the job' },
  );
  const gen = ext.onPath('codex');
  add({
    id: 'image-generator',
    status: 'info',
    detail: gen ? `optional: an image-generator CLI is on PATH (codex: ${gen}); ave never runs it — a workflow may, only with your consent (it sends prompts to an online service)` : 'optional: no image-generator CLI on PATH (codex); pictures come from you, or are drawn by code (SVG / module clips)',
  });

  // ---- the example media (made by a script, not in the repository)
  const demoMedia = fs.existsSync(path.join(TOOL_ROOT, 'examples', 'assets', 'clip-720p30.mp4'));
  add({ id: 'examples', status: demoMedia ? 'ok' : 'info', detail: `example media (examples/assets): ${demoMedia ? 'generated' : 'not generated yet'}`, fix: demoMedia ? undefined : 'the examples and the acceptance need them: npm run assets (ffmpeg, ~20 s)' });

  // ---- the preview port, the render daemon, the cache
  const free4870 = await portFree(4870);
  add({ id: 'port', status: free4870 ? 'ok' : 'info', detail: `preview port 4870: ${free4870 ? 'free' : 'in use (another ave preview? http://127.0.0.1:4870/)'}`, fix: free4870 ? undefined : 'ave preview <project> --port <another>' });
  const { readState, alive } = await import('../daemon-client.ts');
  const st = readState();
  add({ id: 'daemon', status: 'info', detail: st && alive(st.pid) ? `render daemon running (pid ${st.pid}; keeps warm browsers, exits after 10 idle minutes; ave daemon stop)` : 'render daemon not running (the first ave frame / render starts it)' });
  const { getLimit, fmtBytes } = await import('../../server/cache.ts');
  const lim = getLimit();
  add({ id: 'cache', status: 'info', detail: `cache ${CACHE_DIR}; video frame cache limit ${fmtBytes(lim.bytes)} (${lim.source}); ave cache for sizes` });

  // ---- what works here
  const ok = (id: string) => checks.find((c) => c.id === id)?.status !== 'fail';
  const base = ok('node') && ok('npm:zod');
  const media = base && ok('ffmpeg') && ok('ffprobe');
  const pictures = media && browserOk !== false && ok('npm:playwright-core') && ok('npm:esbuild');
  const features: Record<string, boolean | null> = {
    'validate, info, list, guide, init, fonts': base,
    'probe, audio, beats (ffmpeg)': media,
    'frame, layout, scope, check, preview (browser + ffmpeg)': browserOk === null ? null : pictures,
    'render to mp4 (+ H.264/AAC encoders)': browserOk === null ? null : pictures && encoders.x264 && encoders.aac,
    'GPU effects, transitions, module clips (fast)': gpuHardware,
    'HTML clips with GSAP': base && !gsapWhy,
    'HTML clips with HTML-in-Canvas ("browser": {"features": ["html-in-canvas"]})': hicOk,
    'lyric motion clips': !!le.engine,
    'optional: Python + faster-whisper (speech-to-text for scripts of your own; no ave command uses it)': !!py?.modules.faster_whisper,
    'optional: 3D image sequences (Blender)': !!blender,
  };
  const fails = checks.filter((c) => c.status === 'fail').length;
  const warns = checks.filter((c) => c.status === 'warn').length;
  if (values.json) {
    printJson({ ok: fails === 0, ...v, checks, features });
    return fails ? EXIT.INVALID : EXIT.OK;
  }
  out(versionLine(v));
  out(`${os.type()} ${os.release()} ${os.arch()}, ${os.cpus().length} threads, ${gb(os.totalmem())} RAM · ave folder ${TOOL_ROOT}`);
  out('');
  const tag: Record<Status, string> = { ok: 'ok  ', warn: 'WARN', fail: 'FAIL', info: '·   ' };
  for (const c of checks) {
    out(`${tag[c.status]} ${c.detail}`);
    if (c.fix && c.status !== 'ok') out(`     ${c.status === 'fail' || c.status === 'warn' ? '→ ' : ''}${c.fix}`);
  }
  out('');
  out('works here:');
  for (const [k, yes] of Object.entries(features)) out(`  ${yes === null ? '?  ' : yes ? 'yes' : 'NO '}  ${k}`);
  out('');
  out(fails ? `${fails} problem(s) to fix (FAIL above)${warns ? `, ${warns} warning(s)` : ''}.` : warns ? `ready, with ${warns} warning(s).` : 'ready.');
  return fails ? EXIT.INVALID : EXIT.OK;
}
