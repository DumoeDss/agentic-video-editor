#!/usr/bin/env node
// Measures a lyric motion clip outside a project: determinism (frame hashes in several orders and
// pages) and cost (time per frame, a CPU profile). Uses the same engine module, adapter and module
// contract as `ave` (src/server/lyric-engine.ts, src/web/lyric-adapter.ts, src/web/modules.ts) in a
// headless Chrome started with ave's flags.
//
//   node scripts/lyric-bench.ts [--style noir] [--lyrics file.lrc] [--size 1920x1080] [--fps 30] [--duration 8.2]
//        [--project '{"unify":true}'] [--layer|--full] [--flags '{"fresh":"off"}'] [--gpu]
//        [--orders seq,shuffle,page2,workers] [--save 160,200] [--profile] [--out out/lyric-bench/run]
//
// orders: seq = every frame in order (the reference); shuffle = the same page again in a fixed shuffled
// order; page2 = a fresh page, every 7th frame from the end backwards; workers = a fresh page per
// worker of a 4-worker render (batches of 8 frames, round robin); fresh = a fresh engine instance for
// each of a few frames. Every order is compared with seq. Requests to anything but the local server are
// recorded (there must be none).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { redirectTempDir } from '../src/server/paths.ts';
import { browserArgs } from '../src/server/browser.ts';
import { bundleModule } from '../src/server/modules.ts';
import { engineEntry, locateEngine } from '../src/server/lyric-engine.ts';

redirectTempDir();
const { values: a } = parseArgs({
  options: {
    style: { type: 'string', default: 'noir' },
    seed: { type: 'string', default: '4242' },
    lyrics: { type: 'string' },
    size: { type: 'string', default: '1920x1080' },
    fps: { type: 'string', default: '30' },
    duration: { type: 'string' },
    project: { type: 'string', default: '{}' },
    full: { type: 'boolean', default: false },
    flags: { type: 'string', default: '{}' },
    gpu: { type: 'boolean', default: false },
    orders: { type: 'string', default: 'seq,shuffle,page2,workers' },
    save: { type: 'string', default: '' },
    profile: { type: 'boolean', default: false },
    out: { type: 'string', default: 'out/lyric-bench/run' },
    frames: { type: 'string' },
    dump: { type: 'string' },
    'glyph-res': { type: 'string', default: '768' },
  },
});

const SAMPLE = '[00:00.40]まだ見ぬ朝へ\n[00:02.20]ひかりを/*ひとつ*描いて\n[00:04.20]声を重ねて!\n[00:06.00]この街が目を覚ます';
const lyrics = a.lyrics ? fs.readFileSync(a.lyrics, 'utf8') : SAMPLE;
const [W, H] = a.size!.split('x').map(Number);
const fps = Number(a.fps);
const out = path.resolve(a.out!);
fs.mkdirSync(out, { recursive: true });
const { engine, error } = locateEngine();
if (!engine) {
  console.error(error);
  process.exit(1);
}
const entry = engineEntry(engine);
const bundle = await bundleModule(entry);
const aspect = W > H * 1.9 ? '21:9' : W > H * 1.5 ? '16:9' : W > H * 1.1 ? '4:3' : W * 1.9 < H ? '9:16' : W * 1.2 < H ? (W * 1.3 < H ? '9:16' : '4:5') : '1:1';
const params = {
  lyrics,
  project: { style: a.style, seed: Number(a.seed), fps, aspect, typeset: true, unify: true, timing: { tail: 0.9, snap: false }, ...JSON.parse(a.project!) },
  transparent: !a.full,
  offset: 0,
  glyphRes: Number(a['glyph-res']),
  debug: JSON.parse(a.flags!),
};

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"></head><body><script type="module">
const sha = async (buf) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
let rc;
function readback(src) {
  const c = (rc ??= document.createElement('canvas'));
  if (c.width !== src.width || c.height !== src.height) { c.width = src.width; c.height = src.height; }
  const g = c.getContext('2d', { willReadFrequently: true, alpha: true, colorSpace: 'srgb' });
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'copy'; g.drawImage(src, 0, 0); g.globalCompositeOperation = 'source-over';
  return g.getImageData(0, 0, c.width, c.height);
}
window.run = async (o) => {
  const out = { hashes: {}, ms: [], read: [], png: {} };
  let mod = null, canvas, state, ctxOf;
  const fresh = async (inst) => {
    mod = await import('/module.js?i=' + inst);
    // the host's module option canvas2d = 'cpu' (src/web/modules.ts forceCpuCanvas2d)
    if (mod.canvas2d === 'cpu' && !window.__cpu2d) {
      window.__cpu2d = true;
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, attrs) { return orig.call(this, type, type === '2d' ? { ...(attrs ?? {}), willReadFrequently: true } : attrs); };
    }
    canvas = document.createElement('canvas'); canvas.width = o.w; canvas.height = o.h;
    state = {};
    ctxOf = (f) => ({ canvas, width: o.w, height: o.h, scale: 1, boxWidth: o.w, boxHeight: o.h, frame: f, time: f / o.fps, duration: o.frames / o.fps,
      durationFrames: o.frames, fps: o.fps, projectFrame: f, projectTime: f / o.fps, params: o.params, state, random: () => Math.random, hash: () => 0,
      url: (r) => r, getContext: (t, at = {}) => canvas.getContext(t, { willReadFrequently: true, alpha: true, colorSpace: 'srgb', ...at }), exact: true, clipId: 'bench' });
    const t0 = performance.now();
    Object.assign(state, (await mod.init(ctxOf(0))) ?? {});
    out.initMs = (out.initMs ?? 0) + performance.now() - t0;
    out.info = { lines: state.lines, cuts: state.cuts, fonts: state.fonts };
  };
  let n = 0;
  for (const f of o.order) {
    if (!mod || (o.freshEach)) await fresh(o.inst + '-' + (n++));
    const t0 = performance.now();
    await mod.render(ctxOf(f));
    const t1 = performance.now();
    const img = readback(canvas);
    out.read.push(performance.now() - t1);
    out.ms.push(t1 - t0);
    out.hashes[f] = await sha(img.data.buffer);
    if (o.dump.includes(f)) {
      // raw RGBA for pixel diffs (base64)
      let s = ''; const u = new Uint8Array(img.data.buffer);
      for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
      (out.raw ??= {})[f] = btoa(s);
    }
    if (o.save.includes(f)) {
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      c.getContext('2d').putImageData(img, 0, 0);
      out.png[f] = c.toDataURL('image/png');
    }
  }
  out.stats = state.stats;
  return out;
};
window.ready = true;
</script></body></html>`;

const server = http.createServer((req, res) => {
  const u = new URL(req.url ?? '/', 'http://x');
  if (u.pathname === '/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
  if (u.pathname === '/module.js') return res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }).end(bundle.code.replace(/\/\/# sourceMappingURL=.*$/m, '//# sourceMappingURL=/module.js.map'));
  if (u.pathname === '/module.js.map') return res.writeHead(200, { 'content-type': 'application/json' }).end(bundle.map);
  res.writeHead(404).end();
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
const base = `http://127.0.0.1:${(server.address() as any).port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: browserArgs(a.gpu!) });
const external = new Set<string>();
const pageErrors: string[] = [];
async function newPage() {
  const page = await (await browser.newContext({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 })).newPage();
  page.on('request', (r) => {
    if (!r.url().startsWith(base) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) external.add(r.url());
  });
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(m.text()));
  await page.goto(base + '/');
  await page.waitForFunction(() => (window as any).ready === true);
  return page;
}

// the clip length: the engine's own plan duration unless given
const probe = await newPage();
const info = await probe.evaluate(async (o) => {
  const m = await import('/module.js?i=probe');
  const c = document.createElement('canvas');
  c.width = o.w;
  c.height = o.h;
  const st = await m.init({ canvas: c, width: o.w, height: o.h, params: o.params, state: { quiet: true }, clipId: 'probe', time: 0, getContext: (t: string) => c.getContext(t as any) });
  return st;
}, { w: W, h: H, params });
await probe.context().close();
const lastEnd = Math.max(...info.lines.map((l: any) => l.end), ...info.cuts.map((c: any) => c[1]));
const duration = a.duration ? Number(a.duration) : Math.ceil((lastEnd + 0.3) * fps) / fps;
const frames = Math.round(duration * fps);
const all = a.frames ? a.frames.split(',').map(Number) : Array.from({ length: frames }, (_, i) => i);
const save = a.save!.split(',').filter(Boolean).map(Number);
const dump = (a.dump ?? '').split(',').filter(Boolean).map(Number);
const dumps = new Map<number, { inst: string; buf: Buffer }>();
const diffs: string[] = [];
const orders = new Set(a.orders!.split(','));

async function run(order: number[], inst: string, opts: { profile?: boolean; freshEach?: boolean } = {}) {
  const page = await newPage();
  let cdp: any = null;
  if (opts.profile) {
    cdp = await page.context().newCDPSession(page);
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
  }
  const r = await page.evaluate((o) => (window as any).run(o), { w: W, h: H, fps, frames, params, order, inst, save, dump, freshEach: !!opts.freshEach });
  for (const [f, b64] of Object.entries((r.raw ?? {}) as Record<string, string>)) {
    const buf = Buffer.from(b64, 'base64');
    const prev = dumps.get(Number(f));
    if (!prev) dumps.set(Number(f), { inst, buf });
    else if (!prev.buf.equals(buf)) {
      // where do they differ?
      let nd = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, md = 0;
      for (let i = 0; i < buf.length; i += 4) {
        const d = Math.max(Math.abs(buf[i] - prev.buf[i]), Math.abs(buf[i + 1] - prev.buf[i + 1]), Math.abs(buf[i + 2] - prev.buf[i + 2]), Math.abs(buf[i + 3] - prev.buf[i + 3]));
        if (!d) continue;
        nd++;
        md = Math.max(md, d);
        const x = (i / 4) % W, y = Math.floor(i / 4 / W);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      diffs.push(`frame ${f}: ${prev.inst} vs ${inst}: ${nd} px differ (max delta ${md}) in x ${x0}–${x1}, y ${y0}–${y1}`);
      for (const [nm, b] of [[prev.inst, prev.buf], [inst, buf]] as const) {
        const raw = path.join(out, `dump_${nm}_f${f}.rgba`);
        fs.writeFileSync(raw, b);
        spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${W}x${H}`, '-i', raw, path.join(out, `dump_${nm}_f${f}.png`)]);
        fs.rmSync(raw);
      }
    }
  }
  let profile = null;
  if (cdp) profile = (await cdp.send('Profiler.stop')).profile;
  await page.context().close();
  return { ...r, profile };
}

const avg = (x: number[]) => x.reduce((s, v) => s + v, 0) / Math.max(1, x.length);
const pct = (x: number[], p: number) => [...x].sort((u, v) => u - v)[Math.min(x.length - 1, Math.floor(x.length * p))];
const shuffled = [...all].sort((x, y) => ((x * 7919) % 101) - ((y * 7919) % 101) || x - y);
const t0 = Date.now();
const seq = await run([...all, ...(orders.has('shuffle') ? shuffled : [])], 'seq', { profile: a.profile });
const n = all.length;
const ref: Record<number, string> = {};
const summary: Record<string, unknown> = {
  engine: `${engine.version} (${engine.root})`,
  style: a.style,
  size: `${W}x${H}`,
  fps,
  frames: n,
  mode: params.transparent ? 'layer' : 'full',
  flags: params.debug,
  gpu: a.gpu,
  initMs: Math.round(seq.initMs),
  renderMsAvg: +avg(seq.ms.slice(0, n)).toFixed(1),
  renderMsP50: +pct(seq.ms.slice(0, n), 0.5).toFixed(1),
  renderMsP95: +pct(seq.ms.slice(0, n), 0.95).toFixed(1),
  renderMsMax: +Math.max(...seq.ms.slice(0, n)).toFixed(1),
  readbackMsAvg: +avg(seq.read).toFixed(1),
  stats: seq.stats,
  fonts: info.fonts,
};
// hashes of pass 1 (the in-order reference); shuffle pass hashes overwrite the map, so read them from the ms order
const pass1 = await run(all, 'seq-ref');
Object.assign(ref, pass1.hashes);
const compare = (name: string, hashes: Record<number, string>) => {
  const bad = Object.keys(hashes)
    .map(Number)
    .filter((f) => ref[f] !== undefined && hashes[f] !== ref[f]);
  summary[name] = bad.length ? `MISMATCH ${bad.length}/${Object.keys(hashes).length}: ${bad.slice(0, 30).join(',')}` : `same ${Object.keys(hashes).length}/${Object.keys(hashes).length}`;
  return bad;
};
compare('seqTwoPages', seq.hashes); // seq page (which also ran the shuffled pass; its map holds the LAST hash per frame)
if (orders.has('page2')) {
  const sample = all.filter((_, i) => i % 7 === 3).reverse();
  compare('page2', (await run(sample, 'p2')).hashes);
}
if (orders.has('workers')) {
  const merged: Record<number, string> = {};
  for (let w = 0; w < 4; w++) {
    const order = all.filter((f) => Math.floor(f / 8) % 4 === w);
    Object.assign(merged, (await run(order, `w${w}`)).hashes);
  }
  compare('workers4', merged);
}
if (orders.has('fresh')) {
  const sample = all.filter((_, i) => i % 23 === 11);
  compare('freshInstancePerFrame', (await run(sample, 'fr', { freshEach: true })).hashes);
}
for (const [f, d] of Object.entries(pass1.png as Record<string, string>)) fs.writeFileSync(path.join(out, `f${String(f).padStart(4, '0')}.png`), Buffer.from(d.split(',')[1], 'base64'));
if (diffs.length) summary.diffs = diffs;
summary.externalRequests = [...external];
summary.pageErrors = pageErrors.slice(0, 10);
summary.wallSeconds = (Date.now() - t0) / 1000;
if (seq.profile) {
  // self time per function (bundle positions mapped back to files through the bundle's source map)
  const nodes = new Map<number, any>((seq.profile.nodes as any[]).map((nd) => [nd.id, nd]));
  const self = new Map<number, number>();
  const dt = seq.profile.timeDeltas as number[];
  (seq.profile.samples as number[]).forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (dt[i] ?? 0)));
  const byFn = new Map<string, number>();
  let total = 0;
  for (const [id, us] of self) {
    const nd = nodes.get(id);
    const cf = nd.callFrame;
    const key = `${cf.functionName || '(anon)'} ${cf.url.includes('module.js') ? `bundle:${cf.lineNumber + 1}` : cf.url ? path.basename(cf.url) : ''}`;
    byFn.set(key, (byFn.get(key) ?? 0) + us);
    total += us;
  }
  const top = [...byFn].sort((x, y) => y[1] - x[1]).slice(0, 40);
  const prof = top.map(([k, us]) => `${((us / total) * 100).toFixed(1).padStart(5)}%  ${(us / 1000).toFixed(0).padStart(6)} ms  ${k}`).join('\n');
  fs.writeFileSync(path.join(out, 'profile.txt'), prof + '\n');
  fs.writeFileSync(path.join(out, 'profile.cpuprofile'), JSON.stringify(seq.profile));
  summary.profileTop = top.slice(0, 12).map(([k, us]) => `${((us / total) * 100).toFixed(1)}% ${k}`);
}
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ ...summary, msPerFrame: seq.ms.slice(0, n).map((x: number) => +x.toFixed(1)), hashes: ref }, null, 1));
console.log(JSON.stringify(summary, null, 1));
await browser.close();
server.close();
