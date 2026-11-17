// Warm render daemon for `ave frame`.
//
// Starting headless Chrome and shutting it down costs ~3 s per command on Windows, which dominates
// the edit -> look loop. The first `ave frame` starts this daemon in the background (detached); it
// keeps one Chrome with a render page per project and serves frame jobs over localhost HTTP.
// Later `ave frame` calls take well under a second. The daemon exits after 10 idle minutes, and is
// replaced automatically when the tool's sources change. Disable with --no-daemon or AVE_NO_DAEMON=1.
//
// It also keeps warm browsers for `ave render` (starting a headless Chrome costs 1-15 s depending on
// the machine): a render leases browsers of the kind its project needs (/browsers; the missing ones
// are started), connects to them, and gives them back when it is done (/release); they stay for the
// next render. A render that found no daemon starts its own browsers and, when it is done, starts the
// daemon with AVE_DAEMON_PREWARM: that kind of browser is started right away, for the next render.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Browser, BrowserServer, Page } from 'playwright-core';
import { CACHE_DIR } from '../server/paths.ts';
import { daemonFingerprint } from '../server/fingerprint.ts';
import { loadProject } from '../server/project-loader.ts';
import { startServer, type AveServer } from '../server/server.ts';
import { browserNeeds, launchBrowser, launchBrowserServer, openRenderPage } from '../server/browser.ts';
import { prefetchVideoFrames } from './session.ts';
import { runFrameJob, type FrameJob } from './frame-job.ts';
import { maintainCache } from '../server/cache.ts';

/** LRU eviction of extracted video frames, at most once a minute. */
let lastMaintenance = 0;
async function vcacheMaintenance(): Promise<void> {
  if (Date.now() - lastMaintenance < 60_000) return;
  lastMaintenance = Date.now();
  try {
    await maintainCache();
  } catch {
    /* best effort */
  }
}
import { alive, logFile, readState, stateFile, type BrowserNeed, type DaemonResult, type DaemonState } from './daemon-client.ts';

const IDLE_MS = 10 * 60 * 1000;
/** warm render browsers kept per kind (a render uses up to 4; two renders at once get their own) */
const POOL_PER_KIND = 8;

/** A warm render browser: the lease of the render using it (null: free). */
interface Pooled {
  kind: string;
  server: BrowserServer;
  lease: string | null;
  gone: boolean;
}

// ------------------------------------------------------------------ daemon process
interface ProjectSession {
  server: AveServer;
  page: Page;
  pageErrors: string[];
  lastUsed: number;
}

export async function daemonMain(): Promise<number> {
  const log = (m: string) => fs.appendFileSync(logFile(), `${new Date().toISOString()} [${process.pid}] ${m}\n`);
  const fingerprint = daemonFingerprint();
  // one browser without GPU (the default, pixel-stable) and, when a project has module clips, one with WebGL on the GPU
  // (and one per other combination of Chrome features / network policy a project asks for)
  const browsers = new Map<string, Promise<Browser>>();
  const sessions = new Map<string, ProjectSession>();
  let lastActivity = Date.now();
  let stopping = false;
  const pool: Pooled[] = [];
  /** browsers being started, by kind */
  const starting: Array<{ kind: string; done: Promise<unknown> }> = [];
  const leases = new Map<string, { pid: number; at: number }>();

  const startPooled = (need: BrowserNeed): Promise<unknown> => {
    const done = (async () => {
      try {
        const server = await launchBrowserServer({ gpu: need.gpu, ...need.options });
        const b: Pooled = { kind: need.key, server, lease: null, gone: false };
        server.on('close', () => {
          b.gone = true;
          const i = pool.indexOf(b);
          if (i >= 0) pool.splice(i, 1);
        });
        pool.push(b);
      } catch (e) {
        log(`render browser launch failed: ${(e as Error).message}`);
      }
    })();
    const s = { kind: need.key, done };
    starting.push(s);
    void done.finally(() => starting.splice(starting.indexOf(s), 1));
    return done;
  };

  /** Start browsers of this kind until `n` are free or being started (in parallel). */
  const prewarm = async (need: BrowserNeed, n: number) => {
    const free = pool.filter((b) => b.kind === need.key && !b.lease && !b.gone).length;
    const coming = starting.filter((s) => s.kind === need.key).length;
    const room = POOL_PER_KIND - pool.filter((b) => b.kind === need.key).length - coming;
    await Promise.all(Array.from({ length: Math.max(0, Math.min(n - free - coming, room)) }, () => startPooled(need)));
  };

  /** Lease up to `n` browsers of the kind (started when missing): their Playwright endpoints. */
  const lease = async (need: BrowserNeed, n: number, pid: number): Promise<{ lease: string; endpoints: string[] }> => {
    const id = `${pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    leases.set(id, { pid, at: Date.now() });
    const mine = () => pool.filter((b) => b.lease === id).length;
    const take = () => {
      for (const b of pool) if (b.kind === need.key && !b.lease && !b.gone && mine() < n) b.lease = id;
    };
    take();
    if (mine() < n) {
      // the ones being started (a daemon started for this render), then the missing ones
      await Promise.all(starting.filter((s) => s.kind === need.key).map((s) => s.done));
      take();
      if (mine() < n) {
        await prewarm(need, n - mine());
        take();
      }
    }
    return { lease: id, endpoints: pool.filter((b) => b.lease === id).map((b) => b.server.wsEndpoint()) };
  };

  const release = (id: string) => {
    leases.delete(id);
    for (const b of pool) if (b.lease === id) b.lease = null;
  };

  const getBrowser = (need: ReturnType<typeof browserNeeds>) => {
    let b = browsers.get(need.key);
    if (!b) {
      b = launchBrowser({ gpu: need.gpu, ...need.options });
      browsers.set(need.key, b);
      b.catch(() => browsers.delete(need.key));
    }
    return b;
  };

  async function sessionFor(file: string, load: Awaited<ReturnType<typeof loadProject>>): Promise<ProjectSession> {
    const need = browserNeeds(load.project);
    const key = `${file.toLowerCase()}|${need.key}`;
    let s = sessions.get(key);
    if (s && !s.page.isClosed()) {
      s.server.setLoad(load);
      s.pageErrors.length = 0;
      const init = await s.page.evaluate(() => (window as any).__ave.init());
      for (const e of init.fontErrors ?? []) s.pageErrors.push(e);
      return s;
    }
    if (sessions.size >= 4) {
      const oldest = [...sessions.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      await oldest[1].page.context().close().catch(() => {});
      await oldest[1].server.close().catch(() => {});
      sessions.delete(oldest[0]);
    }
    const server = await startServer({ projectFile: file, initial: load });
    const pageErrors: string[] = [];
    const page = await openRenderPage(await getBrowser(need), server.url, (m) => pageErrors.push(m));
    s = { server, page, pageErrors, lastUsed: Date.now() };
    sessions.set(key, s);
    return s;
  }

  const queues = new Map<string, Promise<unknown>>();

  async function handleJob(file: string, job: FrameJob): Promise<DaemonResult> {
    const key = file.toLowerCase();
    const prev = queues.get(key) ?? Promise.resolve();
    // jobs for one project run one after another (they share its render page)
    const run = prev.then(async (): Promise<DaemonResult> => {
      const load = await loadProject(file);
      if (!load.ok || !load.project) return { invalid: load.issues };
      const pre = job.mode === 'frames' || job.mode === 'sheet' ? prefetchVideoFrames(load.project!, job.frames) : Promise.resolve();
      const s = await sessionFor(file, load);
      await pre;
      s.lastUsed = Date.now();
      const result = await runFrameJob(s.server, s.page, load.project!, job);
      return { result, pageErrors: [...s.pageErrors] };
    });
    queues.set(key, run.catch(() => {}));
    return run;
  }

  async function stop(reason: string) {
    if (stopping) return;
    stopping = true;
    log(`stopping: ${reason}`);
    try {
      const st = readState();
      if (st?.pid === process.pid) fs.rmSync(stateFile(), { force: true });
    } catch {
      /* ignore */
    }
    for (const s of sessions.values()) await s.server.close().catch(() => {});
    for (const b of browsers.values()) await b.then((x) => x.close()).catch(() => {});
    // a render still using warm browsers keeps them (until it releases them or ends)
    const until = Date.now() + 60 * 60 * 1000;
    while (pool.some((b) => b.lease && leases.has(b.lease) && alive(leases.get(b.lease)!.pid)) && Date.now() < until) await new Promise((r) => setTimeout(r, 1000));
    await Promise.all(pool.map((b) => b.server.close().catch(() => {})));
    process.exit(0);
  }

  const http_ = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    await new Promise((r) => req.on('end', r));
    lastActivity = Date.now();
    const reply = (v: unknown) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(v));
    };
    try {
      if (req.url === '/shutdown') {
        reply({ ok: true });
        setTimeout(() => void stop('shutdown requested'), 10);
        return;
      }
      if (req.url === '/browsers') {
        const { need, n, pid } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const t = Date.now();
        const r = await lease(need, Math.max(1, Math.min(POOL_PER_KIND, n)), pid);
        log(`lease ${r.lease}: ${r.endpoints.length}/${n} render browser(s) [${need.key}] in ${Date.now() - t} ms`);
        lastActivity = Date.now();
        reply(r);
        return;
      }
      if (req.url === '/status') {
        reply({ browsers: pool.map((b) => ({ kind: b.kind, inUse: !!b.lease })), starting: starting.length });
        return;
      }
      if (req.url === '/prewarm') {
        const { need, n } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        reply({ ok: true });
        lastActivity = Date.now();
        void prewarm(need, Math.max(1, Math.min(POOL_PER_KIND, n))).then(() => log(`prewarmed ${n} render browser(s) [${need.key}]`));
        return;
      }
      if (req.url === '/discard') {
        // a render found this warm browser not responding (its page or the whole browser): its process is ended and
        // it leaves the pool, never handed out again
        const { endpoint } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const b = pool.find((x) => x.server.wsEndpoint() === endpoint);
        if (b) {
          b.gone = true;
          pool.splice(pool.indexOf(b), 1);
          void b.server.kill().catch(() => {});
          log(`discarded a render browser that stopped responding [${b.kind}]`);
        }
        lastActivity = Date.now();
        reply({ ok: true, discarded: !!b });
        return;
      }
      if (req.url === '/release') {
        const { lease: id } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        release(id);
        lastActivity = Date.now();
        reply({ ok: true });
        return;
      }
      if (req.url === '/job') {
        const { file, job } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const t = Date.now();
        const r = await handleJob(path.resolve(file), job);
        log(`job ${job.mode} ${job.frames.length} frame(s) of ${file}: ${r.invalid ? 'invalid project' : 'ok'} in ${Date.now() - t} ms`);
        void vcacheMaintenance();
        lastActivity = Date.now();
        reply(r);
        return;
      }
      res.writeHead(404);
      res.end();
    } catch (e) {
      log(`job failed: ${(e as Error).stack ?? e}`);
      reply({ error: (e as Error).message });
    }
  });
  await new Promise<void>((r) => http_.listen(0, '127.0.0.1', () => r()));
  const port = (http_.address() as { port: number }).port;
  // warm up Chrome before announcing, so the first job does not pay for it (a daemon started by a
  // render starts that render's kind of browsers instead, and announces itself right away)
  const pre = process.env.AVE_DAEMON_PREWARM ? (JSON.parse(process.env.AVE_DAEMON_PREWARM) as { need: BrowserNeed; n: number }) : null;
  if (pre) void prewarm(pre.need, pre.n).then(() => log(`prewarmed ${pre.n} render browser(s) [${pre.need.key}]`));
  else await getBrowser(browserNeeds(undefined)).catch((e) => log(`browser launch failed: ${e.message}`));
  fs.writeFileSync(stateFile(), JSON.stringify({ pid: process.pid, port, fingerprint } satisfies DaemonState));
  log(`listening on ${port} (cache ${CACHE_DIR})`);
  setInterval(() => {
    // leases of renders that ended without giving their browsers back
    for (const [id, l] of leases) if (!alive(l.pid)) release(id);
    if (Date.now() - lastActivity > IDLE_MS && !leases.size) void stop('idle');
    const st = readState();
    if (st && st.pid !== process.pid) void stop('replaced by another daemon');
  }, 5000).unref();
  await new Promise(() => {}); // run until stop()
  return 0;
}
