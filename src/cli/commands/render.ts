import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { loadProject, type LoadResult } from '../../server/project-loader.ts';
import { loadProjectVariant, VARIANT_CLI_OPTIONS } from './info.ts';
import { listVariants } from '../../core/variants.ts';
import { parseJsonc } from '../../core/jsonc.ts';
import { mixToWavFile, wavFromFloat, SAMPLE_RATE } from '../../server/audio.ts';
import { FFMPEG } from '../../server/ffmpeg.ts';
import { TMP_DIR, cacheSubdir } from '../../server/paths.ts';
import { outputSizeFor } from '../../render/size.ts';
import { formatTime } from '../../core/time.ts';
import type { RClip, RProject } from '../../core/types.ts';
import { openSession, prefetchVideoFrames, type Session } from '../session.ts';
import { defaultRenderWorkers } from '../../server/browser.ts';
import { EXIT, UsageError, err, ms, out, parse, parseBoundary, printIssues, printJson, splitIssues } from '../util.ts';
import { DEFAULT_MAX_CHUNK_SEC, planChunks } from '../../core/chunk-plan.ts';
import {
  muxJoinedVideoWithAudio,
  resolveChunkPlanWithCache,
  spawnFmp4ChunkEncoder,
  storeChunkAtomic,
  tempChunkPath,
} from '../../server/chunk-cache.ts';
import { joinFmp4Chunks } from '../../server/fmp4-join.ts';
import { sourceFingerprint } from '../../server/fingerprint.ts';
import { versionInfo } from '../version.ts';

export const usage =
  'ave render <project.json> -o <out.mp4> [--preview] [--scale s] [--from t] [--to t] [--crf n] [--preset p] [--no-audio] [--parallel n] [--no-daemon] [--chunk-cache | --no-chunk-cache] [--chunk-sec s] [--variant name] [--all-variants] [--set k=v] [--stall s] [--json]\n' +
  '  --stall s: stop with an error when no frame reaches the encoder for s seconds (default 180; 300 before the first frame)\n' +
  '  --chunk-cache: enable cut-aligned content-addressed fMP4 chunk cache and zero-reencode joining (--no-chunk-cache disables)';

export interface RenderOptions {
  outFile: string;
  preview: boolean;
  scale: number;
  from: number;
  to: number;
  crf: string;
  preset: string;
  noAudio: boolean;
  parallel: number;
  noDaemon: boolean;
  stall: number;
  quiet: boolean;
  chunkCache: boolean;
  maxChunkSec: number;
  /** Optional override directory for chunk cache (tests / isolated runs). */
  chunkCacheDir?: string;
}

export interface RenderResult {
  ok: true;
  file: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  from: number;
  to: number;
  duration: number;
  audio: boolean;
  sizeBytes: number;
  elapsedMs: number;
  renderFps: number;
  secondsPerVideoSecond: number;
  warmBrowsers: number;
  audioLevels: unknown;
  retries: string[];
  warnings: unknown[];
  chunkCache?: boolean;
  chunksTotal?: number;
  chunksHit?: number;
  chunksRendered?: number;
  chunksUncacheable?: number;
  joinMethod?: 'fmp4-box' | 'ffmpeg-concat';
  variant?: string;
}

function variantOutFile(outSpec: string, variantName: string): string {
  const safe = variantName.replace(/[^a-zA-Z0-9._-]+/g, '_');
  if (outSpec.includes('{variant}')) return path.resolve(outSpec.replaceAll('{variant}', safe));
  const resolved = path.resolve(outSpec);
  if (!/\.(mp4|mov|m4v|mkv)$/i.test(resolved)) return path.join(resolved, `${safe}.mp4`);
  const ext = path.extname(resolved);
  return path.join(path.dirname(resolved), `${path.basename(resolved, ext)}.${safe}${ext}`);
}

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
      'chunk-cache': { type: 'boolean' },
      'no-chunk-cache': { type: 'boolean' },
      'chunk-sec': { type: 'string' },
      ...VARIANT_CLI_OPTIONS,
      'all-variants': { type: 'boolean' },
      stall: { type: 'string' },
      json: { type: 'boolean' },
      quiet: { type: 'boolean', short: 'q' },
    },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file\nusage: ${usage}`);
  if (!values.out) throw new UsageError(`missing -o <output.mp4>\nusage: ${usage}`);
  if (values['all-variants'] && values.variant) throw new UsageError('use either --variant <name> or --all-variants, not both');

  const preview = !!values.preview;
  const scale = values.scale ? parseFloat(values.scale) : preview ? 0.5 : 1;
  if (!(scale > 0 && scale <= 4)) throw new UsageError('--scale must be in (0, 4]');
  const crf = values.crf ?? (preview ? '28' : '18');
  const preset = values.preset ?? (preview ? 'ultrafast' : 'medium');
  const stall = values.stall ? parseFloat(values.stall) : process.env.AVE_RENDER_STALL ? parseFloat(process.env.AVE_RENDER_STALL) : 180;
  if (!(stall >= 5)) throw new UsageError('--stall is seconds, at least 5');
  const maxChunkSec = values['chunk-sec'] ? parseFloat(values['chunk-sec']) : DEFAULT_MAX_CHUNK_SEC;
  if (!(maxChunkSec > 0 && maxChunkSec <= 60)) throw new UsageError('--chunk-sec must be in (0, 60]');
  const chunkCache = !values['no-chunk-cache'] && (!!values['chunk-cache'] || process.env.AVE_CHUNK_CACHE === '1');
  const quiet = quietFlag(values);

  const renderOne = async (variantName: string | undefined, targetOut: string): Promise<{ code: number; result?: RenderResult }> => {
    const load =
      variantName || (values.set && values.set.length > 0)
        ? await loadProjectVariant(positionals[0], { variant: variantName, set: values.set })
        : await loadProject(positionals[0]);
    if (!load.ok || !load.project) {
      if (values.json) printJson({ ok: false, file: load.file, ...(variantName ? { variant: variantName } : {}), ...splitIssues(load.issues) });
      else {
        printIssues(load.issues);
        err(`project${variantName ? ` (variant "${variantName}")` : ''} is invalid; nothing rendered`);
      }
      return { code: EXIT.INVALID };
    }
    const p = load.project;
    if (!/\.(mp4|mov|m4v|mkv)$/i.test(targetOut)) throw new UsageError(`output should be .mp4 (or .mov/.mkv), got "${path.basename(targetOut)}"`);
    const from = values.from ? parseBoundary(values.from, p, '--from') : 0;
    const to = values.to ? parseBoundary(values.to, p, '--to') : p.frameCount;
    if (to <= from) throw new UsageError(`--to (frame ${to}) must be after --from (frame ${from})`);
    const defaultParallel = defaultRenderWorkers(p);
    const parallel = values.parallel ? Math.max(1, parseInt(values.parallel, 10)) : defaultParallel;
    const result = await renderLoadedProject(load, {
      outFile: targetOut,
      preview,
      scale,
      from,
      to,
      crf,
      preset,
      noAudio: !!values['no-audio'],
      parallel,
      noDaemon: !!values['no-daemon'],
      stall,
      quiet,
      chunkCache,
      maxChunkSec,
    });
    if (variantName) result.variant = variantName;
    return { code: EXIT.OK, result };
  };

  if (values['all-variants']) {
    const abs = path.resolve(positionals[0]);
    if (!fs.existsSync(abs)) {
      const load = await loadProject(positionals[0]);
      if (values.json) printJson({ ok: false, file: load.file, ...splitIssues(load.issues) });
      else printIssues(load.issues);
      return EXIT.INVALID;
    }
    const variants = listVariants(parseJsonc(fs.readFileSync(abs, 'utf8')));
    if (variants.length === 0) throw new UsageError(`project "${path.basename(abs)}" defines no "variants" for --all-variants`);
    const results: RenderResult[] = [];
    for (const v of variants) {
      const targetOut = variantOutFile(values.out, v.name);
      const r = await renderOne(v.name, targetOut);
      if (r.code !== EXIT.OK || !r.result) return r.code;
      results.push(r.result);
      if (!values.json) {
        const chunkInfo = r.result.chunkCache
          ? `  [chunks: ${r.result.chunksHit}/${r.result.chunksTotal} hit, ${r.result.chunksRendered} rendered${r.result.joinMethod ? `, ${r.result.joinMethod}` : ''}]`
          : '';
        out(`[${v.name}] ${r.result.file}  ${r.result.width}x${r.result.height} ${r.result.fps}fps ${formatTime(r.result.duration)}  ${(r.result.sizeBytes / 1e6).toFixed(2)} MB  in ${ms(r.result.elapsedMs)}${chunkInfo}`);
      }
    }
    if (values.json) printJson({ ok: true, variants: results });
    return EXIT.OK;
  }

  const outFile = path.resolve(values.out);
  const single = await renderOne(values.variant, outFile);
  if (single.code !== EXIT.OK || !single.result) return single.code;
  const result = single.result;

  if (values.json) printJson(result);
  else {
    const chunkInfo = result.chunkCache
      ? `  [chunks: ${result.chunksHit}/${result.chunksTotal} hit, ${result.chunksRendered} rendered${result.joinMethod ? `, ${result.joinMethod}` : ''}]`
      : '';
    const variantPrefix = result.variant ? `[${result.variant}] ` : '';
    out(
      `${variantPrefix}${result.file}  ${result.width}x${result.height} ${result.fps}fps ${formatTime(result.duration)} (${result.frames} frames${result.from ? `, from ${formatTime(result.from)}` : ''})  ${(result.sizeBytes / 1e6).toFixed(2)} MB  in ${ms(result.elapsedMs)} (${result.secondsPerVideoSecond}s per video second)` +
        chunkInfo +
        (result.retries.length ? `; ${result.retries.length} batch${result.retries.length > 1 ? 'es' : ''} rendered again after a failure` : ''),
    );
  }
  return EXIT.OK;
}

/**
 * Render an already-loaded (and optionally variant-resolved) project to `opts.outFile`.
 * Exported as a clean hook for multi-variant rendering (`--variant` / `--all-variants`) and tests.
 */
export async function renderLoadedProject(load: LoadResult, opts: RenderOptions): Promise<RenderResult> {
  if (!load.ok || !load.project) throw new Error('renderLoadedProject requires a valid loaded project');
  const t0 = Date.now();
  const p = load.project;
  const { outFile, preview, scale, from, to, crf, preset, noAudio, parallel, noDaemon, stall, quiet, chunkCache, maxChunkSec, chunkCacheDir } = opts;
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  if (hasSequentialClips(p) && !quiet) {
    err('note: the project has sequential clips: each worker renders one contiguous part of the film (it pre-rolls once, at its start)');
  }
  const { width, height } = outputSizeFor(p, scale);
  const frameBytes = (width * height * 3) / 2; // I420
  const total = to - from;
  const mark = (what: string) => process.env.AVE_PROFILE && err(`[profile] ${what} at ${Date.now() - t0}ms`);

  let lastProgress = 0;
  const progress = (msg: string, final = false) => {
    if (quiet) return;
    if (process.stderr.isTTY) process.stderr.write(`\r${msg}\x1b[K`);
    else if (final || Date.now() - lastProgress > 5000) {
      lastProgress = Date.now();
      err(msg);
    }
  };

  const audioP = noAudio
    ? Promise.resolve(null)
    : mixToWavFile(p, from, to).then((r) => {
        if (r.file) return r.file;
        // silent project: still add a silent track so players/platforms see audio
        const f = path.join(cacheSubdir('audio'), `silence-${total}-${p.fps}.wav`);
        if (!fs.existsSync(f)) fs.writeFileSync(f, wavFromFloat(new Float32Array(Math.round((total / p.fps) * SAMPLE_RATE) * 2)));
        return f;
      });
  // loudness / clipping check of the whole program (cached), reported with the result
  const audioCheck = noAudio
    ? Promise.resolve(null)
    : import('./validate.ts')
        .then((m) => m.audioIssues(p))
        .catch((e) => ({
          issues: [{ severity: 'warning' as const, path: 'audio', message: `audio check failed: ${(e as Error).message}` }],
          summary: null,
        }));
  mark('loaded');

  const retriedLog: string[] = [];
  let warmBrowsers = 0;
  let pageErrors: string[] = [];
  let chunkStats: {
    chunksTotal: number;
    chunksHit: number;
    chunksRendered: number;
    chunksUncacheable: number;
    joinMethod: 'fmp4-box' | 'ffmpeg-concat';
  } | null = null;

  if (chunkCache) {
    const engineVersion = `${versionInfo().version}:${sourceFingerprint()}`;
    const plan = planChunks(p, {
      fromFrame: from,
      toFrame: to,
      maxChunkSec,
      width,
      height,
      scale,
      crf,
      preset,
      engineVersion,
    });
    const lookup = resolveChunkPlanWithCache(plan, chunkCacheDir);
    let chunksHit = lookup.chunksHit;
    let chunksRendered = 0;
    const chunksTotal = lookup.chunksTotal;
    const chunksUncacheable = lookup.chunksUncacheable;

    // Identify unique miss chunks (deduplicating identical cacheable hashes within the same render)
    const missEntries: typeof lookup.entries = [];
    const plannedRenderHash = new Set<string>();
    for (const entry of lookup.entries) {
      if (entry.hit) continue;
      if (entry.chunk.cacheable && plannedRenderHash.has(entry.chunk.hash)) continue;
      if (entry.chunk.cacheable) plannedRenderHash.add(entry.chunk.hash);
      missEntries.push(entry);
    }

    const missFrames: number[] = [];
    for (const entry of missEntries) {
      for (let f = entry.chunk.startFrame; f < entry.chunk.endFrame; f++) missFrames.push(f);
    }

    const ephemeralFiles: string[] = [];
    const renderedByHash = new Map<string, string>();
    let session: Session | null = null;
    let activeEnc: ChildProcess | null = null;
    let activeTmpFile: string | null = null;

    try {
      if (missFrames.length > 0) {
        const prefetch = prefetchVideoFrames(p, missFrames);
        session = await openSession(load, Math.min(parallel, missFrames.length), { pool: !noDaemon && !process.env.AVE_NO_DAEMON });
        warmBrowsers = session.warm;
        mark(`browsers ready (${session.warm} of ${session.browsers.length} warm)`);
        prefetch.catch(() => {});

        let renderedFramesSoFar = 0;
        const totalMissFrames = missFrames.length;
        const tStart = Date.now();
        let tFirst = 0;

        for (const entry of lookup.entries) {
          if (entry.hit) continue;
          const chunk = entry.chunk;
          if (chunk.cacheable && renderedByHash.has(chunk.hash)) {
            entry.file = renderedByHash.get(chunk.hash)!;
            chunksHit++;
            continue;
          }

          const tmpFile = tempChunkPath(chunk.hash, chunkCacheDir);
          activeTmpFile = tmpFile;
          const encHandle = spawnFmp4ChunkEncoder({
            width,
            height,
            fps: p.fps,
            crf,
            preset,
            outFile: tmpFile,
          });
          activeEnc = encHandle.process;

          await renderFrameRangeToEncoder({
            session,
            project: p,
            fromFrame: chunk.startFrame,
            toFrame: chunk.endFrame,
            scale,
            frameBytes,
            stall,
            encoderStdin: encHandle.stdin,
            getEncoderError: encHandle.getError,
            retriedLog,
            onFrameWritten: () => {
              renderedFramesSoFar++;
              if (renderedFramesSoFar === 1) tFirst = Date.now();
              if (renderedFramesSoFar % 5 === 0 || renderedFramesSoFar === totalMissFrames) {
                const warm = (Date.now() - tFirst) / 1000;
                if (renderedFramesSoFar < totalMissFrames && (renderedFramesSoFar < 15 || warm < 1.5)) {
                  progress(
                    `render chunks ${renderedFramesSoFar}/${totalMissFrames} miss frames (${chunksHit}/${chunksTotal} cached, ${((Date.now() - tStart) / 1000).toFixed(0)}s)`,
                  );
                } else {
                  const fpsNow = renderedFramesSoFar === totalMissFrames ? renderedFramesSoFar / Math.max(0.001, (Date.now() - tStart) / 1000) : (renderedFramesSoFar - 1) / Math.max(0.001, warm);
                  progress(
                    `render chunks ${renderedFramesSoFar}/${totalMissFrames} miss frames  ${fpsNow.toFixed(1)} fps  (${chunksHit}/${chunksTotal} cached)`,
                    renderedFramesSoFar === totalMissFrames,
                  );
                }
              }
            },
          });

          encHandle.stdin.end();
          const code = await encHandle.done;
          activeEnc = null;
          activeTmpFile = null;
          const encErr = encHandle.getError();
          if (encErr) throw encErr;
          if (code !== 0) throw new Error(`ffmpeg chunk encoder exited with ${code}: ${encHandle.getStderr().trim().slice(-600)}`);

          if (chunk.cacheable) {
            const committed = storeChunkAtomic(chunk.hash, tmpFile, chunkCacheDir);
            entry.file = committed;
            renderedByHash.set(chunk.hash, committed);
          } else {
            entry.file = tmpFile;
            ephemeralFiles.push(tmpFile);
          }
          chunksRendered++;
        }
        if (!quiet && process.stderr.isTTY) process.stderr.write('\n');
      } else {
        mark(`chunk cache 100% hit (${chunksHit}/${chunksTotal} chunks)`);
      }

      const audioFile = await audioP;
      mark('audio ready');

      // Join all chunks in timeline order via clean-room fMP4 box concatenation (zero video re-encoding)
      fs.mkdirSync(TMP_DIR, { recursive: true });
      const joinedVideoFile = path.join(TMP_DIR, `ave-joined-${process.pid}-${Date.now()}.mp4`);
      ephemeralFiles.push(joinedVideoFile);
      const chunkFiles = lookup.entries.map((e) => {
        if (!e.file) throw new Error(`internal: missing chunk file for chunk ${e.chunk.index}`);
        return e.file;
      });
      const joinRes = await joinFmp4Chunks(chunkFiles, joinedVideoFile);
      mark(`chunks joined (${joinRes.method})`);

      // Final mux with audio + faststart (-c:v copy, zero video re-encoding)
      await muxJoinedVideoWithAudio({
        joinedVideoFile,
        audioFile,
        outFile,
        preview,
      });
      mark('mux done');

      chunkStats = {
        chunksTotal,
        chunksHit,
        chunksRendered,
        chunksUncacheable,
        joinMethod: joinRes.method,
      };
    } catch (e) {
      if (activeEnc && activeEnc.exitCode === null && activeEnc.signalCode === null) {
        const closed = new Promise((r) => activeEnc!.once('close', r));
        activeEnc.kill();
        await closed;
      }
      if (activeTmpFile) fs.rmSync(activeTmpFile, { force: true });
      fs.rmSync(outFile, { force: true });
      throw e;
    } finally {
      if (session) {
        pageErrors = session.pageErrors;
        const tc = Date.now();
        await withTimeout(session.closeFast(), 20_000, 'closing the render browsers took over 20 s').catch((e) => err(`warning: ${(e as Error).message}`));
        mark(`closed (${Date.now() - tc}ms)`);
      }
      for (const f of ephemeralFiles) fs.rmSync(f, { force: true });
    }
  } else {
    // ---- Standard direct streaming pipeline (unchanged behavior for non-chunk-cache renders)
    const prefetch = prefetchVideoFrames(p, Array.from({ length: total }, (_, i) => from + i));
    const session = await openSession(load, Math.min(parallel, total), { pool: !noDaemon && !process.env.AVE_NO_DAEMON });
    warmBrowsers = session.warm;
    mark(`browsers ready (${session.warm} of ${session.browsers.length} warm)`);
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

      const tStart = Date.now();
      let tFirst = 0;
      progress(`render 0/${total} frames  (starting: browsers and video frames)`);
      mark('render start');
      await renderFrameRangeToEncoder({
        session,
        project: p,
        fromFrame: from,
        toFrame: to,
        scale,
        frameBytes,
        stall,
        encoderStdin: enc.stdin!,
        getEncoderError: () => encFailed,
        retriedLog,
        onFrameWritten: (done) => {
          if (done === 1) tFirst = Date.now();
          if (done % 5 === 0 || done === total) {
            const warm = (Date.now() - tFirst) / 1000;
            if (done < total && (done < 15 || warm < 1.5)) {
              progress(`render ${done}/${total} frames  (starting: browsers and video frames, ${((Date.now() - tStart) / 1000).toFixed(0)}s)`);
            } else {
              const fpsNow = done === total ? done / ((Date.now() - tStart) / 1000) : (done - 1) / warm;
              progress(`render ${done}/${total} frames  ${fpsNow.toFixed(1)} fps  eta ${Math.max(0, (total - done) / fpsNow).toFixed(0)}s`, done === total);
            }
          }
        },
      });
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
      pageErrors = session.pageErrors;
      const tc = Date.now();
      // bounded: closing a browser whose page stopped responding must not keep the command from ending
      await withTimeout(session.closeFast(), 20_000, 'closing the render browsers took over 20 s').catch((e) => err(`warning: ${(e as Error).message}`));
      mark(`closed (${Date.now() - tc}ms)`);
    }
  }

  for (const e of pageErrors) err(`warning: ${e}`);
  const audioResult = await audioCheck;
  for (const i of audioResult?.issues ?? []) err(`warning: audio: ${i.message}`);
  const tm = Date.now();
  await import('../../server/cache.ts').then((m) => m.maintainCache()).catch(() => {});
  mark(`cache maintenance (${Date.now() - tm}ms)`);

  const elapsed = Date.now() - t0;
  const size = fs.statSync(outFile).size;
  const seconds = total / p.fps;
  const result: RenderResult = {
    ok: true,
    file: outFile,
    width,
    height,
    fps: p.fps,
    frames: total,
    from: from / p.fps,
    to: to / p.fps,
    duration: seconds,
    audio: !noAudio,
    sizeBytes: size,
    elapsedMs: elapsed,
    renderFps: Math.round((total / Math.max(0.001, elapsed / 1000)) * 10) / 10,
    secondsPerVideoSecond: Math.round((elapsed / 1000 / seconds) * 100) / 100,
    warmBrowsers,
    audioLevels: audioResult?.summary ?? null,
    retries: retriedLog,
    warnings: [...splitIssues(load.issues).warnings, ...(audioResult?.issues ?? [])],
    ...(chunkStats ? { chunkCache: true, ...chunkStats } : {}),
  };
  return result;
}

interface RenderRangeArgs {
  session: Session;
  project: RProject;
  fromFrame: number;
  toFrame: number;
  scale: number;
  frameBytes: number;
  stall: number;
  encoderStdin: NodeJS.WritableStream;
  getEncoderError: () => Error | null;
  retriedLog: string[];
  onFrameWritten?: (doneInRange: number) => void;
}

/**
 * Render `[fromFrame, toFrame)` using the session's parallel browser pages and write ordered I420
 * frames into `encoderStdin`, with watchdog, crash/hang recovery and batch retries.
 */
async function renderFrameRangeToEncoder(args: RenderRangeArgs): Promise<void> {
  const { session, project: p, fromFrame: from, toFrame: to, scale, frameBytes, stall, encoderStdin, getEncoderError, retriedLog, onFrameWritten } = args;
  const total = to - from;
  const workers = session.pages.length;
  const BATCH = 8;
  const queue: Job[] = [];
  for (let f = from, id = 0; f < to; f += BATCH, id++) {
    queue.push({ id, frames: Array.from({ length: Math.min(BATCH, to - f) }, (_, i) => f + i), attempts: 0 });
  }
  const seq = hasSequentialClips(p);
  const queues: Job[][] = Array.from({ length: workers }, () => []);
  if (seq) {
    const per = Math.ceil(queue.length / workers);
    queue.forEach((j, i) => queues[Math.min(workers - 1, Math.floor(i / per))].push(j));
    queue.length = 0;
  }

  const WINDOW = workers * BATCH * 2 + BATCH;
  const pending = new Map<number, Buffer>();
  let next = from;
  let lastAdvance = Date.now();
  let waiters: Array<() => void> = [];
  let chain = Promise.resolve();

  const flush = () =>
    (chain = chain.then(async () => {
      while (pending.has(next)) {
        const ef = getEncoderError();
        if (ef) throw ef;
        const buf = pending.get(next)!;
        pending.delete(next);
        if (!encoderStdin.write(buf)) await new Promise<void>((r) => encoderStdin.once('drain', () => r()));
        next++;
        lastAdvance = Date.now();
        onFrameWritten?.(next - from);
      }
      const w = waiters;
      waiters = [];
      w.forEach((f) => f());
    }));

  let fatal = null as Error | null;
  let stalled: (e: Error) => void = () => {};
  const failed = new Promise<never>((_, reject) => (stalled = reject));
  failed.catch(() => {});
  const abort = (e: Error) => {
    fatal ??= e;
    const w = waiters;
    waiters = [];
    w.forEach((f) => f());
    stalled(fatal);
  };

  session.server.addSink('video', async (key, body) => {
    const f = parseInt(key, 10);
    if (body.length !== frameBytes) throw new Error(`frame ${f}: got ${body.length} bytes, expected ${frameBytes}`);
    if (f < next || f >= to || pending.has(f)) return;
    while (f >= next + WINDOW && !fatal) {
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, 10_000);
      });
    }
    if (fatal) throw new Error('render aborted (another worker failed)');
    const ef = getEncoderError();
    if (ef) throw ef;
    pending.set(f, body);
    await flush();
  });

  const doing = session.pages.map(() => 'starting');
  const since = session.pages.map(() => Date.now());
  const setDoing = (w: number, what: string) => {
    doing[w] = what;
    since[w] = Date.now();
  };
  let lastRecovery = 0;
  let reopening = 0;
  const dog = setInterval(() => {
    if (reopening) return;
    const idle = Date.now() - Math.max(lastAdvance, lastRecovery);
    const limit = (next === from ? Math.max(stall, 300) : stall) * 1000;
    if (idle < limit) return;
    const ws = doing.map((d, w) => `worker ${w + 1}: ${d} (${((Date.now() - since[w]) / 1000).toFixed(0)} s)`).join('; ');
    const e = new Error(
      `render stopped: no frame reached the encoder for ${((Date.now() - lastAdvance) / 1000).toFixed(0)} s — waiting for frame ${next} (${formatTime(next / p.fps)}) at ${next - from}/${total}; ${ws}. ` +
        'A render page stopped responding, or did not come back after it crashed (memory?). Run the render again; if it stops at the same frame, render that part alone (--from / --to) to see its error. --stall sets the limit',
    );
    abort(e);
  }, 1000);

  const fault = testFault();
  const runWorker = async (w: number) => {
    const q = seq ? queues[w] : queue;
    while (!fatal) {
      const job = q.shift();
      if (!job) {
        setDoing(w, 'done');
        return;
      }
      if (fault && job.frames.includes(fault.frame) && (fault.kind === 'stuck' || (!fault.done && job.attempts === 0))) {
        fault.done = true;
        void injectFault(session, fault.kind === 'stuck' ? 'hang' : fault.kind, w);
      }
      setDoing(w, `rendering frames ${job.frames[0]}–${job.frames[job.frames.length - 1]}${job.attempts ? ` (attempt ${job.attempts + 1})` : ''}`);
      try {
        const ev = session.pages[w].evaluate((o) => (window as any).__ave.renderFrames(o), {
          frames: job.frames,
          scale,
          sink: '/api/sink/video',
          format: 'yuv420',
        });
        ev.catch(() => {});
        const late = Math.max(10, stall / 2) * 1000;
        for (;;) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const done = await Promise.race([ev.then(() => true), new Promise<false>((r) => (timer = setTimeout(() => r(false), late)))]).finally(() =>
            clearTimeout(timer),
          );
          if (done) break;
          const missing = job.frames.filter((f) => f >= next && f < next + WINDOW && !pending.has(f));
          if (missing.length)
            throw new Error(
              `${HANG}the render page did not deliver frame ${missing[0]} of frames ${job.frames[0]}–${job.frames[job.frames.length - 1]} in ${late / 1000} s: it stopped responding`,
            );
        }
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
        retriedLog.push(`${where}: ${short}`);
        err(`warning: ${where}: ${short} — rendering the batch again (attempt ${job.attempts + 1} of 3)`);
        try {
          if (why.kind === 'crash' || why.kind === 'hang' || session.pages[w].isClosed()) {
            setDoing(w, `opening a new render page after "${why.message.slice(0, 60)}"`);
            reopening++;
            try {
              try {
                session.pages[w] = await withTimeout(
                  session.reopenPage(w, { newBrowser: why.kind === 'hang' }),
                  120_000,
                  'opening a new render page did not finish in 120 s',
                );
              } catch (first) {
                if (fatal) return;
                err(`warning: ${where}: opening a new render page failed (${(first as Error).message.split(/\r?\n/)[0]}) — trying a new browser`);
                session.pages[w] = await withTimeout(session.reopenPage(w, { newBrowser: true }), 120_000, 'opening a new render page did not finish in 120 s');
              }
            } finally {
              reopening--;
              lastRecovery = Date.now();
            }
          }
        } catch (re) {
          abort(new Error(`render failed in ${where}: ${why.message}; reopening the page failed: ${(re as Error).message}`));
          return;
        }
        q.unshift(job);
      }
    }
  };

  try {
    for (let round = 0; ; round++) {
      await Promise.race([Promise.all(session.pages.map((_, w) => runWorker(w))), failed]);
      if (fatal) throw fatal;
      await Promise.race([chain, failed]);
      if (next >= to) break;
      const missing: number[] = [];
      for (let f = next; f < to; f++) if (!pending.has(f)) missing.push(f);
      const desc = frameRanges(missing);
      const seen = session.server.sinkEvents.filter((s) => missing.includes(parseInt(s.key, 10))).map((s) => `frame ${s.key}: ${s.message}`);
      if (round >= 2)
        throw new Error(
          `render failed: ${missing.length} frame(s) never reached the encoder (${desc}) although the render pages reported them as sent${seen.length ? `; server side: ${seen.slice(-3).join('; ')}` : ''}`,
        );
      err(`warning: ${missing.length} frame(s) never reached the encoder (${desc}) — rendering them again`);
      retriedLog.push(`frames ${desc}: never reached the encoder`);
      for (let i = 0; i < missing.length; i += BATCH) (seq ? queues[0] : queue).push({ id: -1, frames: missing.slice(i, i + BATCH), attempts: 1 });
    }
  } finally {
    clearInterval(dog);
    session.server.removeSink('video');
  }
}

interface Job {
  id: number;
  frames: number[];
  attempts: number;
}

/** The start of the message of a batch the render page did not finish in time (see classifyPageError). */
const HANG = '[ave:hang] ';

/** `p`, or a rejection with `message` after `ms` (the promise itself is left to settle on its own). */
function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, reject) => (t = setTimeout(() => reject(new Error(message)), ms)))]).finally(() => clearTimeout(t));
}

/**
 * Test hook (test/render-faults.test.ts): AVE_TEST_RENDER_FAULT="<kind>@<frame>" makes a render page fail while the
 * batch with that frame renders, the way a real one can — "crash": its renderer crashes (Chrome's "Target crashed");
 * "crash-all": every page's renderer at once; "hang": its main thread never returns; "stuck": "hang" at every attempt
 * of that batch (it never renders); "browser": its whole browser process crashes. Not for use outside the tests.
 */
function testFault(): { kind: string; frame: number; done: boolean } | null {
  const m = /^(crash|crash-all|hang|stuck|browser)@(\d+)$/.exec(process.env.AVE_TEST_RENDER_FAULT ?? '');
  return m ? { kind: m[1], frame: parseInt(m[2], 10), done: false } : null;
}

async function injectFault(session: Awaited<ReturnType<typeof openSession>>, kind: string, w: number): Promise<void> {
  const targets = kind === 'crash-all' ? session.pages.map((_, i) => i) : [w];
  err(`test: ${kind} in worker ${targets.map((i) => i + 1).join(', ')}`);
  for (const i of targets) {
    const page = session.pages[i];
    try {
      if (kind === 'browser') {
        const cdp = await page.context().browser()!.newBrowserCDPSession();
        void cdp.send('Browser.crash' as any).catch(() => {});
        continue;
      }
      const cdp = await page.context().newCDPSession(page);
      if (kind === 'hang') void cdp.send('Runtime.evaluate', { expression: 'setTimeout(() => { for (;;) {} }, 0)' }).catch(() => {});
      else void cdp.send('Page.crash').catch(() => {});
    } catch {
      /* the page went already */
    }
  }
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
  // a batch the page did not finish in time (the CLI's own timeout): rendered again in a new browser
  if (raw.startsWith(HANG)) return { kind: 'hang', retriable: true, message: raw.slice(HANG.length) };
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
