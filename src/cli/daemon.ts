// Warm render daemon for `ave frame`.
//
// Starting headless Chrome and shutting it down costs ~3 s per command on Windows, which dominates
// the edit -> look loop. The first `ave frame` starts this daemon in the background (detached); it
// keeps one Chrome with a render page per project and serves frame jobs over localhost HTTP.
// Later `ave frame` calls take well under a second. The daemon exits after 10 idle minutes, and is
// replaced automatically when the tool's sources change. Disable with --no-daemon or AVE_NO_DAEMON=1.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Browser, Page } from 'playwright-core';
import { CACHE_DIR } from '../server/paths.ts';
import { daemonFingerprint } from '../server/fingerprint.ts';
import { loadProject } from '../server/project-loader.ts';
import { startServer, type AveServer } from '../server/server.ts';
import { browserNeeds, launchBrowser, openRenderPage } from '../server/browser.ts';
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
import { logFile, readState, stateFile, type DaemonResult, type DaemonState } from './daemon-client.ts';

const IDLE_MS = 10 * 60 * 1000;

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
  // warm up Chrome before announcing, so the first job does not pay for it
  await getBrowser(browserNeeds(undefined)).catch((e) => log(`browser launch failed: ${e.message}`));
  fs.writeFileSync(stateFile(), JSON.stringify({ pid: process.pid, port, fingerprint } satisfies DaemonState));
  log(`listening on ${port} (cache ${CACHE_DIR})`);
  setInterval(() => {
    if (Date.now() - lastActivity > IDLE_MS) void stop('idle');
    const st = readState();
    if (st && st.pid !== process.pid) void stop('replaced by another daemon');
  }, 5000).unref();
  await new Promise(() => {}); // run until stop()
  return 0;
}
