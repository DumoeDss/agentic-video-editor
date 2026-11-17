// Client side of the warm render daemon (see daemon.ts). Kept free of heavy imports
// (no Playwright, no esbuild) so `ave frame` starts fast when the daemon is warm.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { TOOL_ROOT, cacheSubdir } from '../server/paths.ts';
import { daemonFingerprint } from '../server/fingerprint.ts';
import type { FrameJob, JobResult } from './frame-job.ts';
import type { Issue } from '../core/errors.ts';
import type { browserNeeds } from '../server/browser.ts';

/** The kind of browser a project needs (GPU, features, network policy) and its key. */
export type BrowserNeed = ReturnType<typeof browserNeeds>;

export interface DaemonState {
  pid: number;
  port: number;
  fingerprint: string;
}

export interface DaemonResult {
  result?: JobResult;
  pageErrors?: string[];
  invalid?: Issue[];
  error?: string;
}

export const stateFile = () => path.join(cacheSubdir('daemon'), 'daemon.json');
export const logFile = () => path.join(cacheSubdir('daemon'), 'daemon.log');

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function readState(): DaemonState | null {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
  } catch {
    return null;
  }
}

export function post(port: number, route: string, body: unknown, timeoutMs: number): Promise<any> {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request(
      { host: '127.0.0.1', port, path: route, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length }, timeout: timeoutMs },
      (res) => {
        const chunks: Buffer[] = [];
        let ended = false;
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          ended = true;
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch (e) {
            reject(e);
          }
        });
        // the connection closed before the answer was complete (the daemon exited or crashed, the socket
        // was reset): without this the promise never settles — and with nothing else running, Node ends
        // the command silently with exit code 0
        const cut = () => {
          if (ended) return;
          ended = true;
          reject(new Error(`the render daemon closed the connection before its answer to ${route} was complete`));
        };
        res.on('aborted', cut);
        res.on('error', cut);
        res.on('close', cut);
      },
    );
    req.on('timeout', () => req.destroy(new Error('daemon request timed out')));
    req.on('error', reject);
    req.end(data);
  });
}

/** The running daemon, when it runs the current sources. */
function currentDaemon(): DaemonState | null {
  const st = readState();
  return st && alive(st.pid) && st.fingerprint === daemonFingerprint() ? st : null;
}

async function ensureDaemon(debug: (m: string) => void, env: NodeJS.ProcessEnv = process.env, wait = true): Promise<DaemonState | null> {
  const fp = daemonFingerprint();
  let st = readState();
  if (st && alive(st.pid)) {
    if (st.fingerprint === fp) return st;
    debug('daemon runs older sources; replacing it');
    await post(st.port, '/shutdown', {}, 2000).catch(() => {});
  }
  // only one process spawns a daemon at a time; the others wait for its state file
  const lock = path.join(cacheSubdir('daemon'), 'spawn.lock');
  let haveLock = false;
  const take = () => {
    fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
    haveLock = true;
  };
  try {
    take();
  } catch {
    try {
      if (Date.now() - fs.statSync(lock).mtimeMs > 20000) {
        fs.rmSync(lock, { force: true });
        take();
      }
    } catch {
      /* another process is spawning */
    }
  }
  try {
    if (haveLock) {
      fs.rmSync(stateFile(), { force: true });
      const child = spawn(process.execPath, [path.join(TOOL_ROOT, 'ave.mjs'), '__daemon'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        cwd: TOOL_ROOT,
        env,
      });
      child.unref();
      debug(`spawned render daemon pid ${child.pid}`);
    }
    if (!wait) return null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      st = readState();
      if (st && st.fingerprint === fp && alive(st.pid)) return st;
      await new Promise((r) => setTimeout(r, 50));
    }
    return null;
  } finally {
    if (haveLock) fs.rmSync(lock, { force: true });
  }
}

const debugLog = (m: string) => {
  if (process.env.AVE_DEBUG) process.stderr.write(`[daemon] ${m}
`);
};

/** Warm browsers leased from the daemon for a render. */
export interface BrowserLease {
  port: number;
  lease: string;
  endpoints: string[];
}

/**
 * Lease up to `n` warm browsers of this kind from the running daemon (it starts the missing ones).
 * Null when no daemon with the current sources runs (the caller starts its own browsers, and
 * prewarmBrowsers when it is done).
 */
export async function daemonBrowsers(need: BrowserNeed, n: number): Promise<BrowserLease | null> {
  try {
    const st = currentDaemon();
    if (!st) return null;
    const r = await post(st.port, '/browsers', { need, n, pid: process.pid }, 120_000);
    return r?.endpoints ? { port: st.port, lease: r.lease, endpoints: r.endpoints } : null;
  } catch (e) {
    debugLog(`no warm browsers: ${(e as Error).message}`);
    return null;
  }
}

/** A leased browser that stopped responding: the daemon ends its process and drops it from its pool. */
export async function discardBrowser(l: BrowserLease, endpoint: string): Promise<void> {
  await post(l.port, '/discard', { endpoint }, 5000).catch(() => {});
}

export async function releaseBrowsers(l: BrowserLease): Promise<void> {
  await post(l.port, '/release', { lease: l.lease }, 3000).catch(() => {});
}

/**
 * Have `n` browsers of this kind started in the daemon for the next render, without waiting: a
 * running daemon starts the missing ones (/prewarm); otherwise the daemon is started in the background
 * with them. Called by a render that found no daemon (when it is done) and by `ave preview`.
 */
export async function prewarmBrowsers(need: BrowserNeed, n: number): Promise<void> {
  try {
    const st = currentDaemon();
    if (st) await post(st.port, '/prewarm', { need, n }, 3000);
    else await ensureDaemon(debugLog, { ...process.env, AVE_DAEMON_PREWARM: JSON.stringify({ need, n }) }, false);
  } catch (e) {
    debugLog(`prewarm failed: ${(e as Error).message}`);
  }
}

/** Run a frame job in the warm daemon. Returns null when it is unavailable (the caller renders in-process). */
export async function daemonFrameJob(file: string, job: FrameJob): Promise<DaemonResult | null> {
  const debug = (m: string) => {
    if (process.env.AVE_DEBUG) process.stderr.write(`[daemon] ${m}\n`);
  };
  let st: DaemonState | null;
  try {
    st = await ensureDaemon(debug);
  } catch (e) {
    debug(`unavailable: ${(e as Error).message}`);
    return null;
  }
  if (!st) return null;
  try {
    return await post(st.port, '/job', { file, job }, 10 * 60 * 1000);
  } catch (e) {
    // it was there and dropped the job: say so (the caller renders in-process and warns)
    debug(`job failed: ${(e as Error).message}`);
    return { error: (e as Error).message } as DaemonResult;
  }
}
