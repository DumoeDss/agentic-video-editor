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
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('daemon request timed out')));
    req.on('error', reject);
    req.end(data);
  });
}

async function ensureDaemon(debug: (m: string) => void): Promise<DaemonState | null> {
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
        env: process.env,
      });
      child.unref();
      debug(`spawned render daemon pid ${child.pid}`);
    }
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

/** Run a frame job in the warm daemon. Returns null when it is unavailable (the caller renders in-process). */
export async function daemonFrameJob(file: string, job: FrameJob): Promise<DaemonResult | null> {
  const debug = (m: string) => {
    if (process.env.AVE_DEBUG) process.stderr.write(`[daemon] ${m}\n`);
  };
  try {
    const st = await ensureDaemon(debug);
    if (!st) return null;
    return await post(st.port, '/job', { file, job }, 10 * 60 * 1000);
  } catch (e) {
    debug(`unavailable: ${(e as Error).message}`);
    return null;
  }
}
