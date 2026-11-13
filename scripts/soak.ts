#!/usr/bin/env node
// Long-running stability check: the editor open on a project while 200 edits arrive (text, positions,
// audio levels — each one rewrites the file, the editor reloads it, the server re-mixes) and renders run
// in between; the memory of the editor's server, the render daemon, the headless browsers and the page's
// JS heap is sampled every 20 edits. Then the extracted-frame cache is filled past a small limit and a
// render's end-of-run maintenance must bring it back under the limit (least recently used first).
//   node scripts/soak.ts [--edits 200] [--out out/soak]
// Everything (cache, temp files, browsers, the render daemon) lives in <out>/cache; nothing else is touched.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name: string, def: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const EDITS = Number(arg('edits', '200'));
const out = path.resolve(root, arg('out', 'out/soak'));
const cache = path.join(out, 'cache');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(cache, { recursive: true });
// before anything reads the paths: this run's own cache, temp folder and render daemon
process.env.AVE_CACHE_DIR = cache;
process.env.AVE_CACHE_LIMIT = '25MB';
process.env.AVE_PRERENDER = 'off';
const env = { ...process.env };

const { freePort } = await import('./free-port.ts');
const { parseJsonc } = await import('../src/core/jsonc.ts');
const { launchBrowser } = await import('../src/server/browser.ts');

// the demo project with absolute media paths
const demo: any = parseJsonc(fs.readFileSync(path.join(root, 'examples', 'demo.json'), 'utf8'));
const abs = (v: any): void => {
  if (Array.isArray(v)) v.forEach(abs);
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) (k === 'src' && typeof v[k] === 'string' ? (v[k] = path.resolve(root, 'examples', v[k])) : abs(v[k]));
};
abs(demo);
const file = path.join(out, 'film.json');
fs.writeFileSync(file, JSON.stringify(demo, null, 1));

const ave = (...a: string[]) => spawnSync(process.execPath, [path.join(root, 'ave.mjs'), ...a], { encoding: 'utf8', windowsHide: true, env, maxBuffer: 1 << 26 });

/** Private memory (MB) of processes: by pid, or every Chrome whose command line names this run's cache. */
function memory(pids: number[]): { node: Record<number, number>; chrome: number; chromeProcs: number } {
  const esc = cache.replace(/'/g, "''");
  const ps =
    `$ErrorActionPreference='Stop'; ` +
    `$n = Get-CimInstance Win32_Process -Filter "ProcessId=${pids.join(' OR ProcessId=') || 0}" | ForEach-Object { "n $($_.ProcessId) $([int]($_.PrivatePageCount/1MB))" }; ` +
    `$c = Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${esc}*' } | ForEach-Object { [int]($_.PrivatePageCount/1MB) }; ` +
    `$n; "c $(($c | Measure-Object -Sum).Sum) $(@($c).Count)"; 'end'`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    const lines = (r.stdout ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (r.status !== 0 || lines[lines.length - 1] !== 'end') continue;
    const node: Record<number, number> = {};
    let chrome = 0;
    let chromeProcs = 0;
    for (const l of lines) {
      const m = /^n (\d+) (\d+)$/.exec(l);
      if (m) node[Number(m[1])] = Number(m[2]);
      const c = /^c (\d*) (\d+)$/.exec(l);
      if (c) (chrome = Number(c[1] || 0)), (chromeProcs = Number(c[2]));
    }
    return { node, chrome, chromeProcs };
  }
  throw new Error('memory query failed three times');
}

const daemonPid = (): number | null => {
  try {
    return JSON.parse(fs.readFileSync(path.join(cache, 'daemon', 'daemon.json'), 'utf8')).pid ?? null;
  } catch {
    return null;
  }
};

let server: ChildProcess | null = null;
let browser: Awaited<ReturnType<typeof launchBrowser>> | null = null;
const rows: Array<{ edits: number; serverMB: number; daemonMB: number | null; chromeMB: number; chromeProcs: number; heapMB: number; nodes: number; editMs: number }> = [];
const renders: Array<{ after: number; ms: number }> = [];
try {
  const port = await freePort();
  server = spawn(process.execPath, [path.join(root, 'ave.mjs'), 'preview', file, '--port', String(port)], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stderr!.on('data', (d) => (log += d));
  const url = await new Promise<string>((res, rej) => {
    let buf = '';
    const t = setTimeout(() => rej(new Error(`the editor did not start:\n${log}`)), 60000);
    server!.stdout!.on('data', (d) => {
      buf += d;
      const m = /preview: (http:\/\/\S+)/.exec(buf);
      if (m) (clearTimeout(t), res(m[1]));
    });
  });
  browser = await launchBrowser();
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
  await page.goto(url);
  await page.waitForFunction(() => (window as any).__aveEditor && (window as any).__avePreview?.rev > 0, null, { timeout: 60000 });
  const post = async (ops: unknown[], label: string) => {
    const r = await fetch(`${url}api/edit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ops, label }) });
    if (!r.ok) throw new Error(`edit ${label}: HTTP ${r.status} ${await r.text()}`);
    return (await r.json()) as { changed: boolean; rev?: number };
  };
  const sample = async (edits: number, editMs: number) => {
    const d = daemonPid();
    const m = memory([server!.pid!, ...(d ? [d] : [])]);
    const page_ = await page.evaluate(() => ({ heap: ((performance as any).memory?.usedJSHeapSize ?? 0) / 1048576, nodes: document.getElementsByTagName('*').length }));
    rows.push({ edits, serverMB: m.node[server!.pid!] ?? 0, daemonMB: d ? (m.node[d] ?? null) : null, chromeMB: m.chrome, chromeProcs: m.chromeProcs, heapMB: Math.round(page_.heap * 10) / 10, nodes: page_.nodes, editMs });
  };
  await sample(0, 0);
  let spent = 0;
  for (let i = 1; i <= EDITS; i++) {
    const t0 = Date.now();
    // text, a position, an audio level, a keyframed opacity — every kind of reload (picture, layout, mix)
    const kind = i % 4;
    const ops =
      kind === 0
        ? [{ op: 'set', path: ['tracks', 3, 'clips', 0, 'text'], value: `Agent Video Editor ${i}` }]
        : kind === 1
          ? [{ op: 'set', path: ['tracks', 1, 'clips', 0, 'position'], value: [1560 - (i % 7) * 10, 540] }]
          : kind === 2
            ? [{ op: 'set', path: ['tracks', 4, 'clips', 0, 'volume'], value: 0.5 + (i % 5) * 0.05 }]
            : [{ op: 'set', path: ['tracks', 3, 'clips', 1, 'opacity'], value: [{ t: 0, v: 0 }, { t: 0.4 + (i % 3) * 0.1, v: 1 }] }];
    const r = await post(ops, `soak ${i}`);
    if (r.changed && r.rev) await page.waitForFunction((rev) => (window as any).__avePreview.rev >= rev, r.rev, { timeout: 30000 });
    spent += Date.now() - t0;
    if (i % 50 === 0) {
      const tr = Date.now();
      const rr = ave('render', file, '--from', '2', '--to', '4', '-o', path.join(out, `render-${i}.mp4`));
      if (rr.status !== 0) throw new Error(`render after edit ${i}: ${rr.stderr}`);
      renders.push({ after: i, ms: Date.now() - tr });
    }
    if (i % 20 === 0) {
      await page.waitForFunction(() => !(window as any).__aveEditor.busy, null, { timeout: 30000 });
      await sample(i, Math.round(spent / 20));
      spent = 0;
    }
  }
  // ---- the frame cache at its limit: the whole film rendered (every video's frames extracted, past the
  // 25 MB limit), every folder made an hour old, then a short render — its maintenance at the end must
  // evict the least recently used folders until the cache is under the limit (folders in use stay)
  const tf = Date.now();
  const full = ave('render', file, '-o', path.join(out, 'render-full.mp4'));
  if (full.status !== 0) throw new Error(`full render: ${full.stderr}`);
  renders.push({ after: EDITS, ms: Date.now() - tf });
  const vf = path.join(cache, 'vframes');
  const sizeOf = (d: string): number => fs.readdirSync(d).reduce((s, n) => s + fs.statSync(path.join(d, n)).size, 0);
  const folders = () => fs.readdirSync(vf).filter((n) => fs.statSync(path.join(vf, n)).isDirectory() && !n.endsWith('.del'));
  const before = folders().map((n) => ({ n, bytes: sizeOf(path.join(vf, n)) }));
  const old = Date.now() / 1000 - 3600;
  for (const { n } of before) {
    const used = path.join(vf, n, '.used');
    if (!fs.existsSync(used)) fs.writeFileSync(used, '');
    fs.utimesSync(used, old, old);
    fs.utimesSync(path.join(vf, n), old, old);
  }
  const rr = ave('render', file, '--from', '0', '--to', '1', '-o', path.join(out, 'render-cache.mp4'));
  if (rr.status !== 0) throw new Error(`cache render: ${rr.stderr}`);
  const after = folders().map((n) => ({ n, bytes: sizeOf(path.join(vf, n)) }));
  const total = (xs: Array<{ bytes: number }>) => xs.reduce((s, x) => s + x.bytes, 0);
  const limit = 25 * 1024 * 1024;
  const report = {
    edits: EDITS,
    rows,
    renders,
    cache: { limitMB: 25, beforeMB: +(total(before) / 1048576).toFixed(1), folders: before.length, afterMB: +(total(after) / 1048576).toFixed(1), kept: after.length, underLimit: total(after) <= limit },
  };
  fs.writeFileSync(path.join(out, 'soak.json'), JSON.stringify(report, null, 1));
  console.log(`edits  server MB  daemon MB  chrome MB (procs)  page heap MB  DOM nodes  ms/edit`);
  for (const r of rows) console.log(`${String(r.edits).padStart(5)}  ${String(r.serverMB).padStart(9)}  ${String(r.daemonMB ?? '-').padStart(9)}  ${String(r.chromeMB).padStart(9)} (${r.chromeProcs})  ${String(r.heapMB).padStart(12)}  ${String(r.nodes).padStart(9)}  ${String(r.editMs).padStart(7)}`);
  console.log(`renders (warm browsers; 2 s of 1080p every 50 edits, then the whole 15 s film): ${renders.map((r) => `after ${r.after}: ${(r.ms / 1000).toFixed(1)} s`).join(', ')}`);
  console.log(`frame cache: ${report.cache.beforeMB} MB in ${report.cache.folders} folders, limit 25 MB → after a render ${report.cache.afterMB} MB in ${report.cache.kept} (${report.cache.underLimit ? 'under' : 'OVER'} the limit)`);
} finally {
  await browser?.close().catch(() => {});
  server?.kill();
  ave('daemon', 'stop');
}
