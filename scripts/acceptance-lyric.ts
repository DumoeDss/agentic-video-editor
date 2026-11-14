#!/usr/bin/env node
// Acceptance checks of lyric motion clips (docs/lyric-motion.md). Called by scripts/acceptance.ts (one
// line), or on its own: node scripts/acceptance-lyric.ts   (artifacts in out/acceptance/lyric*/).
// Skipped, with the reason, when no local copy of the JIZURA engine is found (it is not part of the tool).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.ts';

type Step = (name: string, fn: () => Promise<string> | string) => Promise<void>;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'out', 'acceptance');
process.env.TEMP = process.env.TMP = path.join(root, '.cache', 'tmp');

function sh(cmd: string, args: string[], opts: { allowFail?: boolean } = {}) {
  const t = Date.now();
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, windowsHide: true });
  const res = { code: r.status ?? -1, stdout: r.stdout ?? '', stderr: r.stderr ?? '', ms: Date.now() - t };
  if (!opts.allowFail && res.code !== 0) throw new Error(`${cmd} ${args.join(' ')} -> exit ${res.code}\n${res.stderr.slice(-1500)}`);
  return res;
}
const ave = (...args: string[]) => sh(process.execPath, ['ave.mjs', ...args]);
const aveMayFail = (...args: string[]) => sh(process.execPath, ['ave.mjs', ...args], { allowFail: true });
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}
/** the lines of b (a CRLF file) that differ from a */
const changedLines = (a: string, b: string) => {
  const A = a.split('\r\n');
  const B = b.split('\r\n');
  const out: string[] = [];
  for (let i = 0; i < Math.max(A.length, B.length); i++) if (A[i] !== B[i]) out.push(`${i + 1}: ${B[i] ?? '(gone)'}`);
  return out;
};
/** the lines of b between the lines a and b share at the start and at the end (an inserted line counts once) */
const editedLines = (a: string, b: string) => {
  const A = a.split(/\r?\n/);
  const B = b.split(/\r?\n/);
  let p = 0;
  while (p < A.length && p < B.length && A[p] === B[p]) p++;
  let q = 0;
  while (q < A.length - p && q < B.length - p && A[A.length - 1 - q] === B[B.length - 1 - q]) q++;
  return B.slice(p, B.length - q);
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

const LYRIC_EXAMPLES = ['examples/lyric-motion/project.json', 'examples/lyric-motion/portrait-zh.json', 'examples/lyric-motion/full.json', 'examples/lyric-motion/composite.json'];

export async function lyricSteps(step: Step): Promise<void> {
  const lyricEngine = (await import('../src/server/lyric-engine.ts')).locateEngine();
  const lyricSkipped = () => `skipped: no local JIZURA engine — ${lyricEngine.error}`;

  await step('lyric motion: examples validate; errors name the lyric line, list the styles with a suggestion, say how to point to the engine; missing fonts name the face drawn instead', () => {
    if (!lyricEngine.engine) return lyricSkipped();
    const lines: string[] = [`engine: JIZURA ${lyricEngine.engine.version} in ${lyricEngine.engine.root} (${lyricEngine.engine.via})`];
    for (const f of LYRIC_EXAMPLES) {
      const j = JSON.parse(ave('validate', f, '--json', '--no-audio-check').stdout);
      assert(j.ok, `${f}: ${JSON.stringify(j.errors)}`);
      const fontWarn = j.warnings.find((w: any) => /uses fonts that are not available here/.test(w.message));
      if (fontWarn) assert(/→ drawn with "[^"]+"/.test(fontWarn.message) && /"fontMap"/.test(fontWarn.message), `font warning without fallback / fix: ${fontWarn.message}`);
      lines.push(`${f}: ok, ${j.summary.duration}s, ${j.warnings.length} warning(s)${fontWarn ? ` — fonts: ${fontWarn.message.match(/"[^"]+" \([^)]+\) → drawn with "[^"]+"/)?.[0]} …` : ''}`);
    }
    const r = aveMayFail('validate', 'examples/errors/lyric-motion.json');
    assert(r.code === 1, `broken lyric project: exit ${r.code}`);
    for (const p of [
      /clips\[0\]\.lyrics: line 2: malformed time stamp "\[00:2\.5x\]"/,
      /clips\[0\]\.lyrics: line 3: unclosed emphasis/,
      /clips\[1\]\.look: unknown look \(engine style\) "noire" \(did you mean "noir"\?\); the engine \(JIZURA [\d.]+\) has: noir \(/,
      /clips\[2\]\.lyricsFile: lyrics file not found: .*ja-markd\.lrc; did you mean "\.\.\/lyric-motion\/lyrics\/ja-marked\.lrc"\?/,
    ])
      assert(p.test(r.stderr), `message not matched ${p}\n${r.stderr}`);
    lines.push(`examples/errors/lyric-motion.json: exit 1 — ${r.stderr.split('\n').slice(0, 4).map((l) => l.slice(0, 110)).join(' | ')}`);
    // engine not found: every command says how to point to it
    const missing = spawnSync(process.execPath, ['ave.mjs', 'validate', LYRIC_EXAMPLES[0]], { encoding: 'utf8', env: { ...process.env, AVE_LYRIC_ENGINE: path.join(outDir, 'no-such-engine') } });
    assert(missing.status === 1 && /need a local copy of the JIZURA text-motion engine, which is not part of this tool/.test(missing.stderr) && /AVE_LYRIC_ENGINE=<folder>/.test(missing.stderr), `engine missing: exit ${missing.status} ${missing.stderr}`);
    lines.push(`AVE_LYRIC_ENGINE=<missing folder>: exit 1 — ${missing.stderr.split('\n')[0].slice(0, 160)}…`);
    const looks = JSON.parse(ave('list', 'lyric-looks', '--json').stdout);
    assert(looks['lyric-looks'].length >= 20, `ave list lyric-looks: ${looks['lyric-looks'].length}`);
    lines.push(`ave list lyric-looks: ${looks['lyric-looks'].length} styles (${looks['lyric-looks'].slice(0, 6).map((s: any) => s.key).join(', ')}, …)`);
    return lines.join('\n');
  });

  await step('lyric motion determinism: every frame with 4 workers == 1 worker; shuffled == in order in two browsers (ave check); the same frame twice; warm daemon == fresh Chrome == preview', async () => {
    if (!lyricEngine.engine) return lyricSkipped();
    const lines: string[] = [];
    const dir = path.join(outDir, 'lyric');
    fs.mkdirSync(dir, { recursive: true });
    const h4 = path.join(dir, 'hashes-p4.json');
    const r4 = sh(process.execPath, ['scripts/frame-hashes.ts', ...LYRIC_EXAMPLES, '--parallel', '4', '--out', h4]);
    const r1 = sh(process.execPath, ['scripts/frame-hashes.ts', ...LYRIC_EXAMPLES, '--parallel', '1', '--compare', h4], { allowFail: true });
    assert(r1.code === 0, `4 workers vs 1 worker:\n${r1.stdout}${r1.stderr}`);
    const frames = Object.values(JSON.parse(fs.readFileSync(h4, 'utf8')) as Record<string, { frames: number }>).reduce((n, x) => n + x.frames, 0);
    lines.push(`frame-hashes, 4 workers (frames dealt round robin) vs 1 worker: ${frames} frames of ${LYRIC_EXAMPLES.length} projects identical (${(r4.ms / 1000).toFixed(0)} s + ${(r1.ms / 1000).toFixed(0)} s)`);
    for (const f of LYRIC_EXAMPLES) {
      const c = aveMayFail('check', f, '--frames', '40', '--json');
      const j = JSON.parse(c.stdout);
      assert(c.code === 0 && j.ok, `ave check ${f}: ${c.stdout.slice(0, 800)}`);
      lines.push(`ave check ${path.basename(f)}: ${j.frames?.length ?? j.frames ?? '?'} frames in time order vs shuffled, two separate browsers — identical (clips: ${(j.codeClips ?? []).map((x: any) => x.id).join(', ')})`);
    }
    // the same frame exported twice (fresh Chrome both times), and through the warm daemon
    const t = '7.4';
    const a = JSON.parse(ave('frame', LYRIC_EXAMPLES[0], '--time', t, '-o', path.join(dir, 'twice-a.png'), '--hash', '--json', '--no-daemon').stdout).files[0].hash;
    const b = JSON.parse(ave('frame', LYRIC_EXAMPLES[0], '--time', t, '-o', path.join(dir, 'twice-b.png'), '--hash', '--json', '--no-daemon').stdout).files[0].hash;
    const d = JSON.parse(ave('frame', LYRIC_EXAMPLES[0], '--time', t, '-o', path.join(dir, 'twice-d.png'), '--hash', '--json').stdout).files[0].hash;
    assert(a === b && b === d, `same frame: ${a} / ${b} / daemon ${d}`);
    lines.push(`frame at ${t}s twice in a fresh Chrome and once via the warm daemon: ${a.slice(0, 16)}… (all equal)`);
    // the preview page (a Chrome page with the GPU on, paused): same pixels as `frame`
    const { launchBrowser } = await import('../src/server/browser.ts');
    await withPreview(LYRIC_EXAMPLES[0], async (url) => {
      const browser = await launchBrowser({ gpu: true });
      try {
        const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
        await page.goto(`${url}/#t=${t}`);
        let ph = '';
        for (let i = 0; i < 90 && ph !== a; i++) {
          await page.waitForTimeout(500);
          ph = await page.evaluate(() => (window as any).__avePreview?.hash?.()).catch(() => '');
        }
        assert(ph === a, `preview hash ${ph} != frame ${a}`);
        lines.push(`preview page (Chrome with GPU, paused at ${t}s): ${String(ph).slice(0, 16)}… == frame`);
      } finally {
        await browser.close();
      }
    });
    return lines.join('\n');
  });

  await step('lyric motion: render (ffprobe), nothing leaves the machine (requests recorded; also with "network": "offline"), CPU only (no GPU browser, 4 workers); warm render browsers of the daemon == a fresh Chrome', async () => {
    if (!lyricEngine.engine) return lyricSkipped();
    const dir = path.join(outDir, 'lyric');
    fs.mkdirSync(dir, { recursive: true });
    const lines: string[] = [];
    const out = path.join(dir, 'lyric-motion.mp4');
    const r = sh(process.execPath, ['ave.mjs', 'render', LYRIC_EXAMPLES[0], '-o', out, '--json']);
    const j = JSON.parse(r.stdout);
    assert(!/network:/.test(r.stderr) && !(j.warnings ?? []).some((w: string) => /network:/.test(w)), `network warnings: ${r.stderr}`);
    const v = JSON.parse(sh('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', out]).stdout).streams.find((s: any) => s.codec_type === 'video');
    assert(v.width === 1920 && v.height === 1080 && parseInt(v.nb_frames, 10) === 525, `video ${v.width}x${v.height} ${v.nb_frames}`);
    lines.push(`render ${path.basename(out)}: ${j.frames} frames 1080p in ${(j.elapsedMs / 1000).toFixed(1)} s (${j.secondsPerVideoSecond} s per video second), no network warning (${j.warmBrowsers} warm browser(s))`);
    // the same frames with warm browsers of the render daemon (leased: the daemon runs since the frame job above) and with a fresh Chrome
    const part = (o: string, ...extra: string[]) => JSON.parse(sh(process.execPath, ['ave.mjs', 'render', LYRIC_EXAMPLES[0], '-o', path.join(dir, o), '--from', '9', '--to', '10.5', '--no-audio', '--json', ...extra]).stdout);
    const pw = part('part-warm.mp4');
    const pf = part('part-fresh.mp4', '--no-daemon');
    assert(pw.warmBrowsers > 0 && pf.warmBrowsers === 0, `warm browsers: ${pw.warmBrowsers} / --no-daemon ${pf.warmBrowsers}`);
    const md5 = (o: string) => sh('ffmpeg', ['-v', 'error', '-i', path.join(dir, o), '-f', 'framemd5', '-']).stdout.split('\n').filter((l) => l && !l.startsWith('#')).join('\n');
    assert(md5('part-warm.mp4') === md5('part-fresh.mp4'), 'warm daemon browsers and a fresh Chrome rendered different frames');
    lines.push(`render 9–10.5 s (${pw.frames} frames) with ${pw.warmBrowsers} warm daemon browser(s) and with --no-daemon (fresh Chrome): identical frames (framemd5)`);
    // CPU only: the engine module is a CPU module, so the project keeps the GPU off and the default worker count
    const { loadProject } = await import('../src/server/project-loader.ts');
    const { needsGpu, launchBrowser } = await import('../src/server/browser.ts');
    const lp = await loadProject(LYRIC_EXAMPLES[0]);
    assert(lp.ok && !needsGpu(lp.project), 'lyric project needs the GPU?');
    lines.push('the project runs in a Chrome without GPU (needsGpu: false), like projects without module clips');
    // "network": "offline": every host but the local server is blocked; frames still render, nothing is reported
    const off = path.join(dir, 'offline.json');
    const rel = path.relative(dir, path.resolve('examples/lyric-motion/lyrics/ja-marked.lrc')).replace(/\\/g, '/');
    fs.writeFileSync(off, fs.readFileSync(LYRIC_EXAMPLES[0], 'utf8').replace('"schemaVersion": 1,', '"schemaVersion": 1, "network": "offline",').replace('"lyrics/ja-marked.lrc"', JSON.stringify(rel)));
    const fo = aveMayFail('frame', off, '--time', '2,9.5,14.8', '-o', path.join(dir, 'offline.png'), '--no-daemon');
    assert(fo.code === 0 && !/network:/.test(fo.stderr), `offline frame: ${fo.code} ${fo.stderr}`);
    lines.push('"network": "offline" (every host but the local server blocked): frames render, nothing reported');
    // every request of the preview page (the editor, the clip, the style thumbnails) goes to the local server
    await withPreview(LYRIC_EXAMPLES[0], async (url) => {
      const browser = await launchBrowser({ gpu: true });
      try {
        const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
        const reqs: string[] = [];
        page.on('request', (q) => reqs.push(q.url()));
        await page.goto(`${url}/#t=3.6`);
        await page.waitForFunction(() => (window as any).__aveEditor && document.querySelectorAll('#rows .row').length >= 2, null, { timeout: 60000 });
        await page.waitForTimeout(3000);
        const outside = reqs.filter((u) => !/^(data|blob|about):/.test(u) && !u.startsWith(url));
        assert(outside.length === 0, `requests to other hosts: ${outside.join(', ')}`);
        lines.push(`preview page: ${reqs.length} requests, all to ${url}`);
      } finally {
        await browser.close();
      }
    });
    return lines.join('\n');
  });

  await step('lyric motion editor: inspector section, style picker with engine-drawn thumbnails, pick a style / drag a line marker → minimal file edits, undo byte-exact', async () => {
    if (!lyricEngine.engine) return lyricSkipped();
    const dir = path.join(outDir, 'lyric-editor');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'p.json');
    const lyrics = fs.readFileSync('examples/lyric-motion/lyrics/ja-marked.lrc', 'utf8').replace(/\r\n/g, '\n');
    const orig = [
      '{',
      '  // lyric editor test (acceptance)',
      '  "schemaVersion": 1,',
      '  "canvas": { "width": 1280, "height": 720, "fps": 30 },',
      '  "tracks": [',
      '    { "id": "bg", "type": "visual", "clips": [ { "id": "bg", "type": "color", "color": "#1d2340", "start": 0, "duration": 17 } ] },',
      '    { "id": "lyrics", "type": "visual", "clips": [',
      `      { "id": "lyric", "type": "lyricMotion", "start": 0, "duration": 17, "lyrics": ${JSON.stringify(lyrics)}, "look": "noir", "seed": 7 }`,
      '    ] }',
      '  ]',
      '}',
    ].join('\r\n');
    fs.writeFileSync(file, orig);
    const lyricsOf = (text: string) => JSON.parse(text.replace(/^\s*\/\/.*$/gm, '')).tracks[1].clips[0].lyrics as string;
    const { launchBrowser } = await import('../src/server/browser.ts');
    return withPreview(file, async (url) => {
      const browser = await launchBrowser({ gpu: true });
      const lines: string[] = [];
      try {
        const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
        await page.goto(`${url}/#t=3.6`);
        await page.waitForFunction(() => (window as any).__aveEditor && document.querySelectorAll('#rows .row').length === 2, null, { timeout: 60000 });
        const ed = <T>(fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as any).__aveEditor[f as string](...(a as unknown[])), [fn, args] as const) as Promise<T>;
        const settle = async () => {
          await page.waitForTimeout(400);
          await page.waitForFunction(() => !(window as any).__aveEditor.busy, null, { timeout: 30000 });
          await page.waitForTimeout(400);
        };
        const rc = (await ed<any>('clipRect', 'lyric'))!;
        await page.mouse.click(rc.left + (rc.right - rc.left) * 0.62, rc.top + 4);
        await page.waitForSelector('.lyr-look', { timeout: 10000 });
        const section = await page.evaluate(() => document.querySelector('#insp')!.textContent ?? '');
        // (in the page's interface language: the browser's, English or 简体中文 — docs/i18n.md)
        assert(/Lyric motion|歌词动效/.test(section) && /JIZURA/.test(section) && /not part of ave|不属于 ave/.test(section), `inspector: ${section.slice(0, 300)}`);
        lines.push(`inspector section (${/歌词动效/.test(section) ? '简体中文' : 'English'}): ${section.slice(section.search(/Lyric motion|歌词动效/), section.search(/Lyric motion|歌词动效/) + 60).replace(/\s+/g, ' ')}…`);
        // the style picker: a card per style, thumbnails drawn by the engine from the clip's lyrics
        await page.click('.lyr-look');
        await page.waitForSelector('.lyr-card');
        const cards = await page.evaluate(() => document.querySelectorAll('.lyr-card').length);
        await page.waitForFunction(() => document.querySelectorAll('.lyr-card .th:not(.wait)').length >= 6, null, { timeout: 90000 });
        const drawn = await page.evaluate(() => document.querySelectorAll('.lyr-card .th:not(.wait)').length);
        await page.screenshot({ path: path.join(outDir, 'editor-lyric-styles.png') });
        lines.push(`style picker: ${cards} styles, ${drawn}+ thumbnails drawn by the engine (screenshot editor-lyric-styles.png)`);
        await page.click('.lyr-card:nth-child(4)');
        await settle();
        const afterLook = fs.readFileSync(file, 'utf8');
        const changed = changedLines(orig, afterLook);
        assert(changed.length === 1 && /"look": "magenta"/.test(changed[0]) && afterLook.replace('"magenta"', '"noir"') === orig, `style edit: ${changed.join(' / ')}`);
        lines.push(`picked "magenta": one value changed in the file`);
        await page.keyboard.press('Control+z');
        await settle();
        assert(fs.readFileSync(file, 'utf8') === orig, 'undo of the style: bytes differ');
        lines.push('undo: the file is byte-identical to before');
        // drag the marker of lyric line 4 ([00:03.40]) half a second later: its stamp is rewritten, nothing else
        const rc2 = (await ed<any>('clipRect', 'lyric'))!;
        const pps = (rc2.right - rc2.left) / 17;
        const y = rc2.top + (rc2.bottom - rc2.top) * 0.7;
        const x = rc2.left + 3.4 * pps;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 0.25 * pps, y, { steps: 3 });
        await page.mouse.move(x + 0.5 * pps, y, { steps: 3 });
        await page.mouse.up();
        await settle();
        const afterDrag = fs.readFileSync(file, 'utf8');
        const row4 = lyricsOf(afterDrag).split('\n')[3];
        assert(/^\[00:03\.(8|9)\d\]\*名前\*/.test(row4), `dragged line: ${row4}`);
        assert(changedLines(orig, afterDrag).length === 1 && lyricsOf(afterDrag).split('\n').filter((l, i) => l !== lyrics.split('\n')[i]).length === 1, 'the drag changed more than that time stamp');
        lines.push(`dragged the marker of line 4 by ~0.5 s: "${row4.slice(0, 12)}…" (only that time stamp changed)`);
        await page.keyboard.press('Control+z');
        await settle();
        assert(fs.readFileSync(file, 'utf8') === orig, 'undo of the drag: bytes differ');
        lines.push('undo: byte-identical');
        await page.screenshot({ path: path.join(outDir, 'editor-lyric.png') });
      } finally {
        await browser.close();
      }
      return lines.join('\n');
    });
  });
}

/** Parts of lyric lines (docs/lyric-motion.md, "Parts of a line"): the catalog, `ave lyric`, the editor. */
export async function lyricPartsSteps(step: Step): Promise<void> {
  const lyricEngine = (await import('../src/server/lyric-engine.ts')).locateEngine();
  const lyricSkipped = () => `skipped: no local JIZURA engine — ${lyricEngine.error}`;
  const dir = path.join(outDir, 'lyric-parts');

  await step('lyric parts: ave list lyric-parts (overview, a category, search, JSON); ave lyric show / --time / pin / unpin on a copy of the example — minimal edits, the pinned parts shown, frames of other lines unchanged, unpin byte-exact', () => {
    if (!lyricEngine.engine) return lyricSkipped();
    fs.mkdirSync(dir, { recursive: true });
    const lines: string[] = [];
    const ov = ave('list', 'lyric-parts').stdout;
    assert(/^lyric-parts: [\d,]+ parts of the local JIZURA/.test(ov) && ov.split('\n').length < 40, `overview: ${ov.slice(0, 300)}`);
    const all = JSON.parse(ave('list', 'lyric-parts', '--json').stdout)['lyric-parts'];
    const cats = JSON.parse(ave('list', 'lyric-parts', '--json').stdout).categories;
    lines.push(`ave list lyric-parts: ${all.length} parts — ${cats.map((c: any) => `${c.key} ${c.count}`).join(', ')}`);
    const s = ave('list', 'lyric-parts', '--search', 'petal', '--names').stdout.trim();
    lines.push(`--search petal: ${s.replace(/\n/g, ' | ')}`);
    // a copy of the example (its lyrics file next to it)
    const f = path.join(dir, 'p.json');
    fs.mkdirSync(path.join(dir, 'lyrics'), { recursive: true });
    fs.copyFileSync('examples/lyric-motion/lyrics/ja-marked.lrc', path.join(dir, 'lyrics', 'ja-marked.lrc'));
    fs.copyFileSync(LYRIC_EXAMPLES[0], f);
    const orig = fs.readFileSync(f, 'utf8');
    const show = JSON.parse(ave('lyric', 'show', f, '--json').stdout).clips[0].lines;
    const target = show.find((l: any) => !l.interlude && l.shots.length === 1) ?? show[3];
    const at = JSON.parse(ave('lyric', 'show', f, '--time', String(target.start + 0.5), '--json').stdout).times[0].clips[0];
    assert(at.line.n === target.n, `--time: line ${at.line.n}, want ${target.n}`);
    lines.push(`ave lyric show: ${show.length} lines; --time ${(target.start + 0.5).toFixed(2)} → line #${at.line.n} shot ${at.shot.k + 1}: layout ${at.shot.layout}, enter ${at.shot.enter}`);
    const lay = target.shots[0].layout === 'huge' ? 'center' : 'huge';
    ave('lyric', 'pin', f, '--line', String(target.n), `layout=${lay}`, 'hold=jitter');
    const pinned = fs.readFileSync(f, 'utf8');
    const changed = editedLines(orig, pinned);
    assert(changed.length <= 2 &&/"lines": \[\{ "text": /.test(pinned), `pin edit: ${changed.join(' / ')}`);
    const after = JSON.parse(ave('lyric', 'show', f, '--line', String(target.n), '--json').stdout).clips[0].lines[0];
    assert(after.shots[0].layout === lay && after.shots[0].hold === 'jitter', `shown: ${JSON.stringify(after.shots[0])}`);
    lines.push(`ave lyric pin --line ${target.n} layout=${lay} hold=jitter: ${changed.length} line(s) of the file changed; show: layout ${after.shots[0].layout}*, hold ${after.shots[0].hold}*`);
    // frames: one in this line differs, one in the line two before and one two after do not
    const other = show.filter((l: any) => !l.interlude && Math.abs(l.n - target.n) >= 2);
    const times = [target.start + 0.6, ...other.slice(0, 2).map((l: any) => l.start + 0.6)];
    const h = (file: string) => JSON.parse(ave('frame', file, '--time', times.map((t) => t.toFixed(3)).join(','), '-o', path.join(dir, `f-${path.basename(file, '.json')}.png`), '--hash', '--json').stdout).files.map((x: any) => x.hash);
    const base = path.join(dir, 'base.json');
    fs.writeFileSync(base, orig);
    const [a, b] = [h(base), h(f)];
    assert(a[0] !== b[0] && a.slice(1).join() === b.slice(1).join(), `frames: base ${a.map((x: string) => x.slice(0, 8))} pinned ${b.map((x: string) => x.slice(0, 8))}`);
    lines.push(`frames: line #${target.n} at ${times[0].toFixed(2)} s differs; lines ${other.slice(0, 2).map((l: any) => `#${l.n}`).join(', ')} identical`);
    ave('lyric', 'unpin', f, '--all');
    assert(fs.readFileSync(f, 'utf8') === orig, 'unpin --all: bytes differ');
    lines.push('ave lyric unpin --all: the file is byte-identical to the original');
    return lines.join('\n');
  });

  await step('lyric parts editor: Inspector → Parts per line (pin an entrance with the picker → one entry written; undo / redo byte-exact); Library → Lyric parts (every part, pictures drawn by the engine, a click pins on the selected line)', async () => {
    if (!lyricEngine.engine) return lyricSkipped();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'editor.json');
    const lyrics = '[00:00.50]把画面写成文字\n[00:02.60]让每一帧都*听话*\n[00:04.70]时间线 在指尖生长\n[00:06.80]我们按下 渲染!';
    const orig = ['{', '  // lyric parts editor test (acceptance)', '  "schemaVersion": 1,', '  "canvas": { "width": 1280, "height": 720, "fps": 30 },', '  "tracks": [', '    { "id": "bg", "type": "visual", "clips": [ { "id": "bg", "type": "color", "color": "#1d2340", "start": 0, "duration": 9 } ] },', '    { "id": "words", "type": "visual", "clips": [', `      { "id": "lyric", "type": "lyricMotion", "start": 0, "duration": 9, "lyrics": ${JSON.stringify(lyrics)}, "look": "noir" }`, '    ] }', '  ]', '}'].join('\n');
    fs.writeFileSync(file, orig);
    const { launchBrowser } = await import('../src/server/browser.ts');
    return withPreview(file, async (url) => {
      const browser = await launchBrowser({ gpu: true });
      const lines: string[] = [];
      try {
        const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
        await page.goto(`${url}/#t=3.6`);
        await page.waitForFunction(() => (window as any).__aveEditor && document.querySelectorAll('#rows .row').length >= 2, null, { timeout: 60000 });
        const settle = async () => {
          await page.waitForTimeout(400);
          await page.waitForFunction(() => !(window as any).__aveEditor.busy, null, { timeout: 30000 });
          await page.waitForTimeout(400);
        };
        await page.evaluate(() => (window as any).__aveEditor.selectClips(['lyric']));
        await page.waitForSelector('section[data-lyric-parts] .lyp-line', { timeout: 30000 });
        await page.click('.lyp-line[data-line="2"]');
        await page.waitForSelector('.lyp-row[data-cat="enter"]');
        await page.click('.lyp-row[data-cat="enter"] button:has-text("▾")');
        await page.fill('.lyp-pop input', 'slideL');
        await page.locator('.lyp-pop button', { hasText: /^slideL/ }).first().click();
        await settle();
        const after = fs.readFileSync(file, 'utf8');
        assert(/"lines": \[\{ "text": "让每一帧都听话", "enter": "slideL" \}\]/.test(after) && editedLines(orig, after).length <= 2, `picker edit: ${editedLines(orig, after).join(' / ')}`);
        await page.waitForSelector('.lyp-row[data-cat="enter"] .v.pinned', { timeout: 30000 });
        lines.push('inspector: line #2 → entrance slideL with the picker; "lines": [{ "text": "让每一帧都听话", "enter": "slideL" }] written; shown as pinned');
        await page.locator('section[data-lyric-parts]').screenshot({ path: path.join(outDir, 'editor-lyric-parts-inspector.png') });
        await page.keyboard.press('Control+z');
        await settle();
        assert(fs.readFileSync(file, 'utf8') === orig, 'undo of the pin: bytes differ');
        await page.keyboard.press('Control+y');
        await settle();
        assert(fs.readFileSync(file, 'utf8') === after, 'redo of the pin: bytes differ');
        await page.keyboard.press('Control+z');
        await settle();
        lines.push('undo: byte-identical; redo: the pin again; undo');
        // the library
        await page.click('#tablib');
        await page.click('.libkinds .chip[data-kind="lyricPart"]');
        await page.waitForSelector('.fxitem[data-kind="lyricPart"]', { timeout: 30000 });
        const n = await page.$$eval('.fxitem[data-kind="lyricPart"]', (e) => e.length);
        const want = JSON.parse(ave('list', 'lyric-parts', '--json').stdout)['lyric-parts'].length;
        assert(n === want, `library: ${n} parts, the engine has ${want}`);
        const drawn = () =>
          page.$$eval('.fxitem[data-kind="lyricPart"] canvas', (cs) =>
            cs.slice(0, 4).filter((c) => {
              const d = (c as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, (c as HTMLCanvasElement).width, (c as HTMLCanvasElement).height).data;
              for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 0) return true;
              return false;
            }).length,
          );
        const t0 = Date.now();
        while ((await drawn()) < 2 && Date.now() - t0 < 60000) await page.waitForTimeout(400);
        const k = await drawn();
        assert(k >= 2, `part pictures drawn: ${k}`);
        const card = page.locator('.fxitem[data-kind="lyricPart"]').nth(1);
        await card.hover();
        await page.waitForTimeout(2500);
        await page.screenshot({ path: path.join(outDir, 'editor-lyric-parts-library.png') });
        const id = await card.getAttribute('data-type');
        await card.click();
        await settle();
        const after2 = fs.readFileSync(file, 'utf8');
        assert(new RegExp(`"lines": \\[\\{ "text": "让每一帧都听话", "\\w+": "${id}" \\}\\]`).test(after2), `library click: ${after2.slice(-300)}`);
        lines.push(`library: ${n} lyric parts (the engine's); ${k} of the first pictures drawn by the engine; hover loop; click on "${id}" pinned it on line #2 (screenshots editor-lyric-parts-*.png)`);
        await page.keyboard.press('Control+z');
        await settle();
        assert(fs.readFileSync(file, 'utf8') === orig, 'undo of the library pin: bytes differ');
      } finally {
        await browser.close();
      }
      return lines.join('\n');
    });
  });
}

// on its own: the same report lines as scripts/acceptance.ts
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.chdir(root);
  fs.mkdirSync(process.env.TEMP!, { recursive: true });
  let failed = 0;
  const run: Step = async (name, fn) => {
    const t = Date.now();
    try {
      const detail = await fn();
      console.log(`PASS  ${name}  (${Date.now() - t} ms)\n      ${detail.replace(/\n/g, '\n      ')}`);
    } catch (e) {
      failed++;
      console.log(`FAIL  ${name}\n      ${(e as Error).message.replace(/\n/g, '\n      ')}`);
    }
  };
  // --parts: only the steps of the parts of lyric lines
  if (!process.argv.includes('--parts')) await lyricSteps(run);
  await lyricPartsSteps(run);
  process.exit(failed ? 1 : 0);
}
