// Thin wrappers around the ffmpeg / ffprobe executables (from PATH, or AVE_FFMPEG / AVE_FFPROBE).
import { spawn, type ChildProcess } from 'node:child_process';
import os from 'node:os';

export const FFMPEG = process.env.AVE_FFMPEG || 'ffmpeg';
export const FFPROBE = process.env.AVE_FFPROBE || 'ffprobe';

export class ToolError extends Error {
  stderr: string;
  constructor(message: string, stderr = '') {
    super(message);
    this.stderr = stderr;
  }
}

export interface RunResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

export function run(bin: string, args: string[], opts: { input?: Buffer } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(bin, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      reject(new ToolError(`cannot start ${bin}: ${(e as Error).message}`));
      return;
    }
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout!.on('data', (d: Buffer) => out.push(d));
    child.stderr!.on('data', (d: Buffer) => err.push(d));
    child.on('error', (e: NodeJS.ErrnoException) => {
      reject(
        new ToolError(
          e.code === 'ENOENT' ? `${bin} not found on PATH (install ffmpeg or set ${bin === FFPROBE ? 'AVE_FFPROBE' : 'AVE_FFMPEG'})` : `${bin} failed: ${e.message}`,
        ),
      );
    });
    child.on('close', (code) => resolve({ code: code ?? -1, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') }));
    if (opts.input) child.stdin!.end(opts.input);
    else child.stdin!.end();
  });
}

export async function runOk(bin: string, args: string[], what: string): Promise<RunResult> {
  const r = await run(bin, args);
  if (r.code !== 0) {
    const tail = r.stderr.trim().split(/\r?\n/).slice(-4).join(' | ');
    throw new ToolError(`${what} failed (${bin} exit ${r.code}): ${tail}`, r.stderr);
  }
  return r;
}

/** Simple async semaphore for limiting concurrent ffmpeg processes. */
export class Limiter {
  private active = 0;
  private queue: Array<() => void> = [];
  max: number;
  constructor(max: number) {
    this.max = max;
  }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

export const ffmpegLimiter = new Limiter(Math.max(2, Math.min(8, Math.floor(os.cpus().length / 3))));
