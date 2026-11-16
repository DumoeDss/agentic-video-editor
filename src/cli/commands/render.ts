import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadProject } from '../../server/project-loader.ts';
import { mixToWavFile, wavFromFloat, SAMPLE_RATE } from '../../server/audio.ts';
import { FFMPEG } from '../../server/ffmpeg.ts';
import { cacheSubdir } from '../../server/paths.ts';
import { outputSizeFor } from '../../render/size.ts';
import { formatTime } from '../../core/time.ts';
import type { RClip, RProject } from '../../core/types.ts';
import { openSession, prefetchVideoFrames } from '../session.ts';
import { defaultRenderWorkers, needsGpu } from '../../server/browser.ts';
import { EXIT, UsageError, err, ms, out, parse, parseBoundary, printIssues, printJson, splitIssues } from '../util.ts';

export const usage =
  'ave render <project.json> -o <out.mp4> [--preview] [--scale s] [--from t] [--to t] [--crf n] [--preset p] [--no-audio] [--parallel n] [--no-daemon] [--json]';

export async function renderCmd(argv: string[]): Promise<number> {
  // a command that draws fetches the open fonts a project asks for and this machine lacks (docs/fonts.md)
  (await import('../../server/font-store.ts')).allowFontFetch();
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
      'no-daemon': { type: 'boolean' },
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
  if (hasSequentialClips(p) && !quietFlag(values)) err('note: the project has sequential clips: each worker renders one contiguous part of the film (it pre-rolls once, at its start)');
  // (2 workers with WebGL module clips, else 4: see defaultRenderWorkers)
  const defaultParallel = defaultRenderWorkers(p);
  const parallel = values.parallel ? Math.max(1, parseInt(values.parallel, 10)) : defaultParallel;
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
  // warm browsers of the render daemon when it runs (src/cli/daemon.ts); otherwise our own, and the
  // daemon is asked to have warm ones ready for the next render
  const session = await openSession(load, Math.min(parallel, total), { pool: !values['no-daemon'] && !process.env.AVE_NO_DAEMON });
  mark(`browsers ready (${session.warm} of ${session.browsers.length} warm)`);
  prefetch.catch(() => {});
  let ffErr = '';
  let encoder: ReturnType<typeof spawn> | null = null;
  const retriedLog: string[] = [];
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

    // ---- work queue: batches of consecutive frames; a worker takes the next batch when it is free.
    // A batch that fails in a way that may not repeat (upload cut, page crash) is rendered again.
    const workers = session.pages.length;
    const BATCH = 8;
    const queue: Job[] = [];
    for (let f = from, id = 0; f < to; f += BATCH, id++) queue.push({ id, frames: Array.from({ length: Math.min(BATCH, to - f) }, (_, i) => f + i), attempts: 0 });
    // sequential clips (rendered in time order, skipped frames pre-rolled): every worker gets one
    // contiguous span instead of interleaved batches, so it pre-rolls at most once
    const seq = hasSequentialClips(p);
    const queues: Job[][] = Array.from({ length: workers }, () => []);
    if (seq) {
      const per = Math.ceil(queue.length / workers);
      queue.forEach((j, i) => queues[Math.min(workers - 1, Math.floor(i / per))].push(j));
      queue.length = 0;
    }

    // ---- ordered sink: pages POST frames in any order; we write them to ffmpeg in order
    const WINDOW = workers * BATCH * 2 + BATCH;
    const pending = new Map<number, Buffer>();
    let next = from;
    let lastAdvance = Date.now();
    let waiters: Array<() => void> = [];
    let chain = Promise.resolve();
    const tStart = Date.now();
    // the rate is measured from the first frame on (before it: browsers starting, frames being extracted)
    let tFirst = 0;
    progress(`render 0/${total} frames  (starting: browsers and video frames)`);
    const flush = () =>
      (chain = chain.then(async () => {
        while (pending.has(next)) {
          if (encFailed) throw encFailed;
          const buf = pending.get(next)!;
          pending.delete(next);
          if (!enc.stdin!.write(buf)) await new Promise<void>((r) => enc.stdin!.once('drain', () => r()));
          next++;
          lastAdvance = Date.now();
          const done = next - from;
          if (done === 1) tFirst = Date.now();
          if (done % 5 === 0 || done === total) {
            const warm = (Date.now() - tFirst) / 1000;
            if (done < total && (done < 15 || warm < 1.5)) progress(`render ${done}/${total} frames  (starting: browsers and video frames, ${((Date.now() - tStart) / 1000).toFixed(0)}s)`);
            else {
              const fps = done === total ? done / ((Date.now() - tStart) / 1000) : (done - 1) / warm;
              progress(`render ${done}/${total} frames  ${fps.toFixed(1)} fps  eta ${Math.max(0, (total - done) / fps).toFixed(0)}s`, done === total);
            }
          }
        }
        const w = waiters;
        waiters = [];
        w.forEach((f) => f());
      }));
    const retried = retriedLog;
    let fatal = null as Error | null;
    // one worker failed for good: stop the others (their uploads may be waiting for its frames)
    const abort = (e: Error) => {
      fatal ??= e;
      const w = waiters;
      waiters = [];
      w.forEach((f) => f());
    };
    session.server.addSink('video', async (key, body) => {
      const f = parseInt(key, 10);
      if (body.length !== frameBytes) throw new Error(`frame ${f}: got ${body.length} bytes, expected ${frameBytes}`);
      // a batch rendered again after a failure re-sends frames that already arrived: ignore those
      if (f < next || pending.has(f)) return;
      while (f >= next + WINDOW && !fatal) {
        // a frame that never arrives must not hang the render: give up after 5 minutes without progress
        if (Date.now() - lastAdvance > 300_000) throw new Error(`frame ${f} waited 5 minutes for frame ${next}, which never arrived from its worker`);
        await new Promise<void>((r) => {
          waiters.push(r);
          setTimeout(r, 10_000);
        });
      }
      if (fatal) throw new Error('render aborted (another worker failed)');
      if (encFailed) throw encFailed;
      pending.set(f, body);
      await flush();
    });
    mark('render start');
    const runWorker = async (w: number) => {
      const q = seq ? queues[w] : queue;
      while (!fatal) {
        const job = q.shift();
        if (!job) return;
        try {
          await session.pages[w].evaluate((o) => (window as any).__ave.renderFrames(o), { frames: job.frames, scale, sink: '/api/sink/video', format: 'yuv420' });
        } catch (e) {
          if (fatal) return;
          const why = classifyPageError(e, session.server.sinkEvents);
          const where = `worker ${w + 1} of ${workers}, frame ${why.frame ?? job.frames[0]} (batch ${job.frames[0]}–${job.frames[job.frames.length - 1]})`;
          if (!why.retriable || job.attempts >= 2) {
            abort(new Error(`render failed in ${where}${job.attempts ? `, after ${job.attempts} retr${job.attempts > 1 ? 'ies' : 'y'}` : ''}: ${why.message}`));
            return;
          }
          job.attempts++;
          const short = why.message
            .split('\n')
            .filter((l) => !/^\s+at /.test(l))
            .map((l) => l.trim())
            .join('; ');
          retried.push(`${where}: ${short}`);
          err(`warning: ${where}: ${short} — rendering the batch again (attempt ${job.attempts + 1} of 3)`);
          try {
            if (why.kind === 'crash' || session.pages[w].isClosed()) session.pages[w] = await session.reopenPage(w);
          } catch (re) {
            abort(new Error(`render failed in ${where}: ${why.message}; reopening the page failed: ${(re as Error).message}`));
            return;
          }
          q.unshift(job);
        }
      }
    };
    // every page said its frames were delivered; check that the encoder really got all of them
    for (let round = 0; ; round++) {
      await Promise.all(session.pages.map((_, w) => runWorker(w)));
      if (fatal) throw fatal;
      await chain;
      if (next >= to) break;
      const missing: number[] = [];
      for (let f = next; f < to; f++) if (!pending.has(f)) missing.push(f);
      const desc = frameRanges(missing);
      const seen = session.server.sinkEvents.filter((s) => missing.includes(parseInt(s.key, 10))).map((s) => `frame ${s.key}: ${s.message}`);
      if (round >= 2) throw new Error(`render failed: ${missing.length} frame(s) never reached the encoder (${desc}) although the render pages reported them as sent${seen.length ? `; server side: ${seen.slice(-3).join('; ')}` : ''}`);
      err(`warning: ${missing.length} frame(s) never reached the encoder (${desc}) — rendering them again`);
      retried.push(`frames ${desc}: never reached the encoder`);
      for (let i = 0; i < missing.length; i += BATCH) (seq ? queues[0] : queue).push({ id: -1, frames: missing.slice(i, i + BATCH), attempts: 1 });
    }
    mark('all frames written');
    if (process.env.AVE_PROFILE) {
      for (const page of session.pages) {
        err(`page profile (ms): ${JSON.stringify(await page.evaluate(() => (window as any).__ave.lastProfile))}`);
        const gs = await page.evaluate(() => (window as any).__ave.gpuStats?.());
        if (gs) err(`page GPU (ms): ${JSON.stringify(gs)}`);
        const hs = await page.evaluate(() => (window as any).__ave.htmlStats?.());
        if (hs && Object.keys(hs).length) err(`page HTML clips (ms): ${JSON.stringify(hs)}`);
      }
    }
    enc.stdin!.end();
    const code = await encDone;
    mark('encoder done');
    if (!quiet && process.stderr.isTTY) process.stderr.write('\n');
    if (encFailed) throw encFailed;
    if (code !== 0) throw new Error(`ffmpeg exited with ${code}: ${ffErr.trim().slice(-600)}`);
  } catch (e) {
    if (encoder) {
      // no half-written mp4 left behind (ffmpeg is killed before it writes the index)
      const enc = encoder;
      if (enc.exitCode === null && enc.signalCode === null) {
        const closed = new Promise((r) => enc.once('close', r));
        enc.kill();
        await closed;
      }
      fs.rmSync(outFile, { force: true });
    }
    throw e;
  } finally {
    const tc = Date.now();
    await session.closeFast();
    mark(`closed (${Date.now() - tc}ms)`);
  }
  for (const e of session.pageErrors) err(`warning: ${e}`);
  const retriedBatches = retriedLog;
  const audioResult = await audioCheck;
  for (const i of audioResult?.issues ?? []) err(`warning: audio: ${i.message}`);
  const tm = Date.now();
  await import('../../server/cache.ts').then((m) => m.maintainCache()).catch(() => {});
  mark(`cache maintenance (${Date.now() - tm}ms)`);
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
    warmBrowsers: session.warm,
    audioLevels: audioResult?.summary ?? null,
    retries: retriedBatches,
    warnings: [...splitIssues(load.issues).warnings, ...(audioResult?.issues ?? [])],
  };
  if (values.json) printJson(result);
  else
    out(
      `${outFile}  ${width}x${height} ${p.fps}fps ${formatTime(seconds)} (${total} frames${from ? `, from ${formatTime(from / p.fps)}` : ''})  ${(size / 1e6).toFixed(2)} MB  in ${ms(elapsed)} (${result.secondsPerVideoSecond}s per video second)` +
        (retriedBatches.length ? `; ${retriedBatches.length} batch${retriedBatches.length > 1 ? 'es' : ''} rendered again after a failure` : ''),
    );
  return EXIT.OK;
}

interface Job {
  id: number;
  frames: number[];
  attempts: number;
}

/** "400–434, 440" for a sorted list of frame numbers. */
export function frameRanges(frames: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < frames.length; ) {
    let j = i;
    while (j + 1 < frames.length && frames[j + 1] === frames[j] + 1) j++;
    out.push(j > i ? `${frames[i]}–${frames[j]}` : String(frames[i]));
    i = j + 1;
  }
  return out.join(', ');
}

/**
 * What went wrong in a render page, from the error page.evaluate() threw. Pages tag their errors
 * "[ave:<kind>:<retry|fatal>:<frame>]" (src/web/render-entry.ts, src/web/modules.ts); a crashed or
 * closed page is retriable. For a failed upload the server's own record of that frame (if any) tells
 * which side cut the connection.
 */
export function classifyPageError(
  e: unknown,
  sinkEvents: ReadonlyArray<{ key: string; message: string }> = [],
): { kind: string; retriable: boolean; frame?: number; message: string } {
  const raw = String((e as Error)?.message ?? e).replace(/^(?:page|frame)\.evaluate: (?:Error: )?/, '');
  const m = /\[ave:(\w+):(retry|fatal):([^\]]*)\] ?/.exec(raw);
  if (m) {
    const frame = /^\d+$/.test(m[3]) ? parseInt(m[3], 10) : undefined;
    // keep a module's own (source-mapped) stack; drop the tool's page frames
    let message = raw
      .slice(m.index + m[0].length)
      .split('\n')
      .filter((l) => !/^\s+at .*(\/bundle\/(render|preview)(\.[0-9a-f]+)?\.js|<anonymous>)/.test(l))
      .join('\n');
    if (m[1] === 'upload' && frame !== undefined) {
      const seen = [...sinkEvents].reverse().find((s) => s.key === String(frame));
      if (seen) message += `\n  server side: ${seen.message}`;
      else if (m[2] === 'retry') message += '\n  server side: the local server never received this upload (it is running and accepted other frames)';
    }
    return { kind: m[1], retriable: m[2] === 'retry', frame, message: message.trim() };
  }
  if (/Target crashed|Page crashed|has been closed|Target closed|browser has disconnected/i.test(raw))
    return { kind: 'crash', retriable: true, message: `the render page (Chrome) crashed or was closed: ${raw.split('\n')[0]}` };
  return { kind: 'render', retriable: false, message: raw };
}

const quietFlag = (v: Record<string, unknown>) => !!(v.quiet || v.json);

/** Module clips whose module exports `sequential`, and clips with "sequential": true. */
export function hasSequentialClips(p: RProject): boolean {
  const walk = (list: RClip[]): boolean =>
    list.some((c) => c.props.sequential === true || (!!c.asset && c.type === 'module' && !!p.assets[c.asset]?.exports?.includes('sequential')) || (!!c.children && walk(c.children)));
  return p.tracks.some((t) => walk(t.clips)) || Object.values(p.comps ?? {}).some((cp) => hasSequentialClips(cp));
}
