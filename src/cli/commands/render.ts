import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadProject } from '../../server/project-loader.ts';
import { mixToWavFile, wavFromFloat, SAMPLE_RATE } from '../../server/audio.ts';
import { FFMPEG } from '../../server/ffmpeg.ts';
import { cacheSubdir } from '../../server/paths.ts';
import { outputSizeFor } from '../../render/size.ts';
import { formatTime } from '../../core/time.ts';
import { openSession, prefetchVideoFrames } from '../session.ts';
import { EXIT, UsageError, err, ms, out, parse, parseBoundary, printIssues, printJson, splitIssues } from '../util.ts';

export const usage =
  'ave render <project.json> -o <out.mp4> [--preview] [--scale s] [--from t] [--to t] [--crf n] [--preset p] [--no-audio] [--parallel n] [--json]';

export async function renderCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      out: { type: 'string', short: 'o' },
      preview: { type: 'boolean' },
      scale: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      crf: { type: 'string' },
      preset: { type: 'string' },
      'no-audio': { type: 'boolean' },
      parallel: { type: 'string' },
      json: { type: 'boolean' },
      quiet: { type: 'boolean', short: 'q' },
    },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  if (!values.out) throw new UsageError(`missing -o <output.mp4>\nusage: ${usage}`);
  const t0 = Date.now();
  const load = await loadProject(positionals[0]);
  if (!load.ok || !load.project) {
    if (values.json) printJson({ ok: false, file: load.file, ...splitIssues(load.issues) });
    else {
      printIssues(load.issues);
      err('project is invalid; nothing rendered');
    }
    return EXIT.INVALID;
  }
  const p = load.project;
  const outFile = path.resolve(values.out);
  if (!/\.(mp4|mov|m4v|mkv)$/i.test(outFile)) throw new UsageError(`output should be .mp4 (or .mov/.mkv), got "${path.basename(outFile)}"`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const from = values.from ? parseBoundary(values.from, p, '--from') : 0;
  const to = values.to ? parseBoundary(values.to, p, '--to') : p.frameCount;
  if (to <= from) throw new UsageError(`--to (frame ${to}) must be after --from (frame ${from})`);
  const preview = !!values.preview;
  const scale = values.scale ? parseFloat(values.scale) : preview ? 0.5 : 1;
  if (!(scale > 0 && scale <= 4)) throw new UsageError('--scale must be in (0, 4]');
  const crf = values.crf ?? (preview ? '28' : '18');
  const preset = values.preset ?? (preview ? 'ultrafast' : 'medium');
  const cpus = os.cpus().length;
  const parallel = values.parallel ? Math.max(1, parseInt(values.parallel, 10)) : Math.max(1, Math.min(4, Math.floor(cpus / 4)));
  const { width, height } = outputSizeFor(p, scale);
  const frameBytes = (width * height * 3) / 2; // I420
  const total = to - from;
  const quiet = values.quiet || values.json;
  // progress goes to stderr: rewritten in place on a terminal, otherwise one line every ~5 s
  let lastProgress = 0;
  const progress = (msg: string, final = false) => {
    if (quiet) return;
    if (process.stderr.isTTY) process.stderr.write(`\r${msg}\x1b[K`);
    else if (final || Date.now() - lastProgress > 5000) {
      lastProgress = Date.now();
      err(msg);
    }
  };

  // ---- start everything that can run in parallel: frame extraction, audio mix, browser
  const prefetch = prefetchVideoFrames(p, Array.from({ length: total }, (_, i) => from + i));
  const audioP = values['no-audio']
    ? Promise.resolve(null)
    : mixToWavFile(p, from, to).then((r) => {
        if (r.file) return r.file;
        // silent project: still add a silent track so players/platforms see audio
        const f = path.join(cacheSubdir('audio'), `silence-${total}-${p.fps}.wav`);
        if (!fs.existsSync(f)) fs.writeFileSync(f, wavFromFloat(new Float32Array(Math.round((total / p.fps) * SAMPLE_RATE) * 2)));
        return f;
      });
  // loudness / clipping check of the whole program (cached), reported with the result
  const audioCheck = values['no-audio']
    ? Promise.resolve(null)
    : import('./validate.ts').then((m) => m.audioIssues(p)).catch((e) => ({ issues: [{ severity: 'warning' as const, path: 'audio', message: `audio check failed: ${(e as Error).message}` }], summary: null }));
  const mark = (what: string) => process.env.AVE_PROFILE && err(`[profile] ${what} at ${Date.now() - t0}ms`);
  mark('loaded');
  const session = await openSession(load, Math.min(parallel, total));
  mark('browsers ready');
  prefetch.catch(() => {});
  let ffErr = '';
  let encoder: ReturnType<typeof spawn> | null = null;
  try {
    const audioFile = await audioP;
    mark('audio ready');
    // frames arrive as I420 BT.709 limited range (converted in the page, see src/render/yuv.ts)
    const args = [
      '-v', 'error', '-y',
      '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${width}x${height}`, '-framerate', String(p.fps),
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-i', 'pipe:0',
    ];
    if (audioFile) args.push('-i', audioFile);
    args.push(
      '-map', '0:v:0',
      ...(audioFile ? ['-map', '1:a:0'] : []),
      '-c:v', 'libx264', '-preset', preset, '-crf', crf,
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      ...(audioFile ? ['-c:a', 'aac', '-b:a', preview ? '128k' : '192k', '-ar', String(SAMPLE_RATE)] : []),
      '-movflags', '+faststart',
      outFile,
    );
    const enc = spawn(FFMPEG, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    encoder = enc;
    enc.stderr!.on('data', (d: Buffer) => (ffErr += d.toString()));
    const encDone = new Promise<number>((resolve, reject) => {
      enc.on('error', (e) => reject(new Error(`cannot start ffmpeg: ${e.message}`)));
      enc.on('close', (code) => resolve(code ?? -1));
    });
    let encFailed: Error | null = null;
    enc.stdin!.on('error', (e) => (encFailed = new Error(`ffmpeg stopped accepting frames (${e.message}): ${ffErr.trim().slice(-400)}`)));

    // ---- ordered sink: pages POST frames in any order; we write them to ffmpeg in order
    const WINDOW = parallel * 4 + 4;
    const pending = new Map<number, Buffer>();
    let next = from;
    let waiters: Array<() => void> = [];
    let chain = Promise.resolve();
    const tStart = Date.now();
    const flush = () =>
      (chain = chain.then(async () => {
        while (pending.has(next)) {
          if (encFailed) throw encFailed;
          const buf = pending.get(next)!;
          pending.delete(next);
          if (!enc.stdin!.write(buf)) await new Promise<void>((r) => enc.stdin!.once('drain', () => r()));
          next++;
          const done = next - from;
          if (done % 5 === 0 || done === total) {
            const el = (Date.now() - tStart) / 1000;
            const fps = done / el;
            progress(`render ${done}/${total} frames  ${fps.toFixed(1)} fps  eta ${Math.max(0, (total - done) / fps).toFixed(0)}s`, done === total);
          }
        }
        const w = waiters;
        waiters = [];
        w.forEach((f) => f());
      }));
    session.server.addSink('video', async (key, body) => {
      const f = parseInt(key, 10);
      if (body.length !== frameBytes) throw new Error(`frame ${f}: got ${body.length} bytes, expected ${frameBytes}`);
      while (f >= next + WINDOW) await new Promise<void>((r) => waiters.push(r));
      if (encFailed) throw encFailed;
      pending.set(f, body);
      await flush();
    });
    const all = Array.from({ length: total }, (_, i) => from + i);
    mark('render start');
    await Promise.all(
      session.pages.map((page, r) =>
        page.evaluate((o) => (window as any).__ave.renderFrames(o), {
          frames: all.filter((_, i) => i % session.pages.length === r),
          scale,
          sink: '/api/sink/video',
          format: 'yuv420',
        }),
      ),
    );
    await chain;
    mark('all frames written');
    if (process.env.AVE_PROFILE) {
      for (const page of session.pages) err(`page profile (ms): ${JSON.stringify(await page.evaluate(() => (window as any).__ave.lastProfile))}`);
    }
    enc.stdin!.end();
    const code = await encDone;
    mark('encoder done');
    if (!quiet && process.stderr.isTTY) process.stderr.write('\n');
    if (encFailed) throw encFailed;
    if (code !== 0) throw new Error(`ffmpeg exited with ${code}: ${ffErr.trim().slice(-600)}`);
  } catch (e) {
    encoder?.kill();
    throw e;
  } finally {
    const tc = Date.now();
    await session.closeFast();
    mark(`closed (${Date.now() - tc}ms)`);
  }
  for (const e of session.pageErrors) err(`warning: ${e}`);
  const audioResult = await audioCheck;
  for (const i of audioResult?.issues ?? []) err(`warning: audio: ${i.message}`);
  await import('../../server/cache.ts').then((m) => m.maintainCache()).catch(() => {});
  const elapsed = Date.now() - t0;
  const size = fs.statSync(outFile).size;
  const seconds = total / p.fps;
  const result = {
    ok: true,
    file: outFile,
    width,
    height,
    fps: p.fps,
    frames: total,
    from: from / p.fps,
    to: to / p.fps,
    duration: seconds,
    audio: !values['no-audio'],
    sizeBytes: size,
    elapsedMs: elapsed,
    renderFps: Math.round((total / (elapsed / 1000)) * 10) / 10,
    secondsPerVideoSecond: Math.round((elapsed / 1000 / seconds) * 100) / 100,
    audioLevels: audioResult?.summary ?? null,
    warnings: [...splitIssues(load.issues).warnings, ...(audioResult?.issues ?? [])],
  };
  if (values.json) printJson(result);
  else
    out(
      `${outFile}  ${width}x${height} ${p.fps}fps ${formatTime(seconds)} (${total} frames${from ? `, from ${formatTime(from / p.fps)}` : ''})  ${(size / 1e6).toFixed(2)} MB  in ${ms(elapsed)} (${result.secondsPerVideoSecond}s per video second)`,
    );
  return EXIT.OK;
}
