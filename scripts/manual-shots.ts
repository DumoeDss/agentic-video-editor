// Screenshots for the Chinese manual (docs/i18n/zh/manual/), taken from the running editor in 简体中文, so they follow the
// interface. The acceptance runs it into out/acceptance/manual-shots and says which ones changed;
// `node scripts/manual-shots.ts docs/i18n/zh/manual/img` (or AVE_UPDATE_MANUAL=1 in the acceptance) updates the manual.
//   node scripts/manual-shots.ts [outDir]          (default out/manual-shots)
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The screenshots, in the order the manual uses them. */
export const SHOTS = [
  'editor-overview',
  'timeline',
  'inspector-text',
  'inspector-html',
  'mixer',
  'library-effects',
  'library-titles',
  'library-text',
  'color-page',
  'new-project',
  'lyric-inspector',
  'sheet',
] as const;

export async function takeManualShots(outDir: string): Promise<{ made: string[]; skipped: string[] }> {
  fs.mkdirSync(outDir, { recursive: true });
  const work = path.join(root, 'out', 'manual-work');
  fs.rmSync(work, { recursive: true, force: true });
  const ave = (...a: string[]) => {
    const r = spawnSync(process.execPath, [path.join(root, 'ave.mjs'), ...a], { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26 });
    if (r.status !== 0) throw new Error(`ave ${a.join(' ')}: ${r.stderr}`);
    return r.stdout;
  };
  // the project of the pictures: the promo template (and the lyric template when the engine is here)
  const film = path.join(work, '宣传片', '宣传片.json');
  ave('init', film, '--template', 'promo');
  const { locateEngine } = await import('../src/server/lyric-engine.ts');
  const lyric = locateEngine().engine ? path.join(work, '歌词', '歌词.json') : '';
  if (lyric) ave('init', lyric, '--template', 'lyric-mv');
  const made: string[] = [];
  const skipped: string[] = [];
  const out = (n: string) => {
    const f = path.join(outDir, `${n}.jpg`);
    made.push(f);
    return f;
  };
  // a contact sheet as the command line makes it
  ave('frame', film, '--sheet', 'auto', '--width', '300', '--cols', '5', '-o', path.join(work, 'sheet.png'));
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', path.join(work, 'sheet.png'), '-q:v', '4', out('sheet')], { windowsHide: true });

  const { launchBrowser } = await import('../src/server/browser.ts');
  const browser = await launchBrowser();
  const serve = async (file: string, fn: (url: string) => Promise<void>) => {
    const port = await freePort();
    const srv = spawn(process.execPath, [path.join(root, 'ave.mjs'), 'preview', file, '--port', String(port)], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, AVE_PRERENDER: 'on' },
    });
    let log = '';
    srv.stdout!.on('data', (d) => (log += d));
    srv.stderr!.on('data', (d) => (log += d));
    try {
      for (let i = 0; i < 200 && !log.includes('preview:'); i++) await new Promise((r) => setTimeout(r, 100));
      await fn(`http://127.0.0.1:${port}`);
    } finally {
      srv.kill();
    }
  };
  try {
    await serve(film, async (url) => {
      const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', deviceScaleFactor: 1 })).newPage();
      await page.goto(url);
      await page.waitForFunction(() => (window as any).__aveEditor && document.querySelectorAll('#rows .row').length >= 4, null, { timeout: 60000 });
      const settle = async () => {
        await page.waitForTimeout(400);
        await page.waitForFunction(() => !(window as any).__aveEditor.busy && !(window as any).__avePreview.loadingShown, null, { timeout: 60000 });
      };
      const seek = (f: number) => page.evaluate((x) => (window as any).__avePreview.seekExact(x), f);
      const shot = async (n: string, sel?: string) => {
        await settle();
        // the project path in the top bar: the same in every checkout (the manual shows a user's folder)
        await page.evaluate(() => {
          const e = document.getElementById('pfile');
          if (e?.textContent) e.textContent = e.textContent.replace(/^.*?([^\\/]+[\\/][^\\/]+)$/, 'D:\\我的视频\\$1');
        });
        if (sel) await page.locator(sel).screenshot({ path: out(n), type: 'jpeg', quality: 82 });
        else await page.screenshot({ path: out(n), type: 'jpeg', quality: 82 });
      };
      // the whole editor, a caption on screen
      await seek(162);
      await page.evaluate(() => (window as any).__aveEditor.selectClips(['cap1-main']));
      await shot('editor-overview');
      await shot('timeline', '#edmain');
      // inspector: a text clip, then a title component (HTML clip vars)
      await page.click('#tabinsp');
      await page.evaluate(() => (window as any).__aveEditor.selectClips(['title-main']));
      await seek(60);
      // a tall window for the panel shots: the whole inspector in one picture
      await page.setViewportSize({ width: 1440, height: 1700 });
      await shot('inspector-text', '#side');
      // mixer: the music track, the master
      // (the promo template's tracks: scenes, grade, titles, music)
      await page.evaluate(() => (window as any).__aveEditor.selectTrack(3));
      await shot('mixer', '#side');
      await page.setViewportSize({ width: 1440, height: 900 });
      // library: effects (wide), title components, text animations
      await page.click('#tablib');
      await page.evaluate(() => (window as any).__aveEditor.setLibraryWide?.(true));
      await page.click('.libkinds .chip[data-kind="effect"]');
      await page.waitForTimeout(1500);
      await shot('library-effects', '#editor');
      await page.click('.libkinds .chip[data-kind="title"]');
      await page.waitForFunction(() => [...document.querySelectorAll('.fxitem[data-kind="title"] img')].slice(0, 5).every((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0), null, { timeout: 180000 });
      await shot('library-titles', '#editor');
      await page.click('.libkinds .chip[data-kind="textAnim"]');
      await page.waitForTimeout(1500);
      await shot('library-text', '#editor');
      await page.evaluate(() => (window as any).__aveEditor.setLibraryWide?.(false));
      await page.click('#tabinsp');
      // the color page
      await page.evaluate(() => (window as any).__aveColor.setMode(true));
      // the film's grade: the adjustment layer "look" (a primary layer and a look)
      await page.evaluate(() => (window as any).__aveEditor.selectClips(['look']));
      await seek(200);
      await page.waitForTimeout(1500);
      await shot('color-page');
      await page.evaluate(() => (window as any).__aveColor.setMode(false));
      // New…
      await page.click('#bnew');
      await page.waitForSelector('.tpl[data-id="promo"]');
      await shot('new-project');
      await page.click('#newcancel');
    });
    // a title component's inspector: a project with one
    const comp = path.join(work, '人名条', '人名条.json');
    fs.mkdirSync(path.join(path.dirname(comp), 'components'), { recursive: true });
    fs.cpSync(path.join(root, 'presets', 'titles', 'lt-bar'), path.join(path.dirname(comp), 'components', 'lt-bar'), { recursive: true });
    fs.writeFileSync(
      comp,
      JSON.stringify({ schemaVersion: 1, canvas: { width: 1920, height: 1080, fps: 30, background: '#334155' }, tracks: [{ id: 'titles', type: 'visual', clips: [{ id: 'guest', type: 'html', src: 'components/lt-bar/clip.html', start: 0, duration: 5, vars: { name: '嘉宾姓名', role: '职位 · Organization' } }] }] }),
    );
    await serve(comp, async (url) => {
      const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })).newPage();
      await page.goto(url);
      await page.waitForFunction(() => (window as any).__aveEditor && document.querySelectorAll('#rows .row').length === 1, null, { timeout: 60000 });
      await page.evaluate(() => (window as any).__avePreview.seekExact(75));
      await page.evaluate(() => (window as any).__aveEditor.selectClips(['guest']));
      await page.click('#tabinsp');
      await page.waitForSelector('[data-fkey="var:guest:name"]');
      await page.setViewportSize({ width: 1440, height: 1500 });
      await page.waitForTimeout(800);
      await page.locator('#side').screenshot({ path: out('inspector-html'), type: 'jpeg', quality: 82 });
    });
    if (lyric)
      await serve(lyric, async (url) => {
        const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })).newPage();
        await page.goto(url);
        await page.waitForFunction(() => (window as any).__aveEditor && document.querySelectorAll('#rows .row').length >= 3, null, { timeout: 60000 });
        await page.evaluate(() => (window as any).__avePreview.seekExact(250));
        await page.evaluate(() => (window as any).__aveEditor.selectClips(['lyric']));
        await page.click('#tabinsp');
        await page.setViewportSize({ width: 1440, height: 1800 });
        await page.waitForTimeout(3000);
        await page.locator('#side').screenshot({ path: out('lyric-inspector'), type: 'jpeg', quality: 82 });
      });
    else skipped.push('lyric-inspector (no local lyric-motion engine)');
  } finally {
    await browser.close();
  }
  return { made: [...new Set(made)], skipped };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(process.argv[2] ?? path.join(root, 'out', 'manual-shots'));
  takeManualShots(dir).then(
    (r) => {
      for (const f of r.made) console.log(f);
      for (const s of r.skipped) console.log(`skipped: ${s}`);
    },
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );
}
