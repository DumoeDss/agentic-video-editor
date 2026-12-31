// `ave qc`: adaptive per-shot video & audio defect QC with optional zero-dep anomaly contact sheet.
// Supports both project.json files and raw media files (video / audio). MIT clean-room.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { loadProject } from '../../server/project-loader.ts';
import { isMediaArg } from '../../server/media-project.ts';
import { probe } from '../../server/probe.ts';
import { FFMPEG } from '../../server/ffmpeg.ts';
import { analyzeAudio, SAMPLE_RATE } from '../../server/audio.ts';
import { openSession, prefetchVideoFrames } from '../session.ts';
import { allClips } from '../../core/resolve.ts';
import { analyzePictureQc, type HoldRange, type PictureQcReport } from '../../core/qc-picture.ts';
import { analyzeSoundQc, type SoundQcReport } from '../../core/qc-sound.ts';
import { drawQcSheetPng } from '../../render/qc-sheet.ts';
import { outputSizeFor } from '../../render/size.ts';
import { formatTime, parseTimeSpec } from '../../core/time.ts';
import type { RProject } from '../../core/types.ts';
import { EXIT, UsageError, err, ms, out, parse, parseBoundary, printIssues, printJson, splitIssues } from '../util.ts';

export const QC_USAGE =
  'ave qc <project.json | media> [--sheet out.png] [--from t] [--to t] [--width px] [--no-picture] [--no-sound] [--json] [--no-daemon]';

export const usage = QC_USAGE;

function spawnCapture(bin: string, args: string[], what: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true });
    const chunks: Buffer[] = [];
    let stderr = '';
    p.stdout.on('data', (c: Buffer) => chunks.push(c));
    p.stderr.on('data', (c) => (stderr += String(c)));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`${what} failed (exit ${code}): ${stderr.trim().slice(0, 300)}`));
    });
  });
}

function parseMediaTime(v: string, fps: number, duration: number, flag: string): number {
  const spec = parseTimeSpec(v);
  if (!spec) throw new UsageError(`${flag} "${v}": expected seconds ("2.5"), frames ("75f") or m:ss.xxx`);
  const sec = 'frame' in spec ? spec.frame / fps : spec.seconds;
  if (sec < 0 || sec > duration + 1e-6) {
    throw new UsageError(`${flag} "${v}" (${sec.toFixed(3)}s) is outside the media (0-${duration.toFixed(3)}s)`);
  }
  return sec;
}

async function decodeMediaFramesRgb(
  file: string,
  width: number,
  height: number,
  fromSec: number,
  durSec: number | null,
): Promise<Uint8Array[]> {
  const args = ['-v', 'error', '-nostdin'];
  if (fromSec > 0) args.push('-ss', fromSec.toFixed(6));
  if (durSec !== null) args.push('-t', durSec.toFixed(6));
  args.push('-i', file, '-map', '0:v:0', '-vf', `scale=${width}:${height}:flags=area,format=rgb24`, '-f', 'rawvideo', 'pipe:1');
  const raw = await spawnCapture(FFMPEG, args, `decoding video frames of ${path.basename(file)}`);
  const stride = width * height * 3;
  const frames: Uint8Array[] = [];
  for (let o = 0; o + stride <= raw.length; o += stride) {
    frames.push(new Uint8Array(raw.buffer, raw.byteOffset + o, stride));
  }
  return frames;
}

async function decodeMediaAudioFloat(file: string, fromSec: number, durSec: number | null): Promise<Float32Array> {
  const args = ['-v', 'error', '-nostdin'];
  if (fromSec > 0) args.push('-ss', fromSec.toFixed(6));
  if (durSec !== null) args.push('-t', durSec.toFixed(6));
  args.push('-i', file, '-map', '0:a:0', '-ac', '2', '-ar', String(SAMPLE_RATE), '-f', 'f32le', 'pipe:1');
  const raw = await spawnCapture(FFMPEG, args, `decoding audio of ${path.basename(file)}`);
  const usable = raw.byteLength - (raw.byteLength % 8);
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + usable));
}

function isAnimatedProp(v: unknown): boolean {
  return typeof v === 'object' && v !== null && 'kf' in v && Array.isArray((v as { kf: unknown }).kf) && (v as { kf: unknown[] }).kf.length > 1;
}

/** Extract visual/audio cut frames and static hold ranges from a resolved project. */
function projectTimelineHints(p: RProject, fromFrame: number, toFrame: number): {
  visualCuts: number[];
  audioCutTimes: number[];
  holdRanges: HoldRange[];
} {
  const vCutSet = new Set<number>();
  const aCutSet = new Set<number>();
  const movingFlags = new Uint8Array(Math.max(0, toFrame - fromFrame));

  for (const { clip, track } of allClips(p)) {
    if (track.type === 'visual' && !track.hidden) {
      if (clip.startFrame > fromFrame && clip.startFrame < toFrame) vCutSet.add(clip.startFrame);
      if (clip.endFrame > fromFrame && clip.endFrame < toFrame) vCutSet.add(clip.endFrame);
      const isDynamic =
        clip.type === 'video' ||
        clip.type === 'module' ||
        clip.type === 'html' ||
        clip.type === 'comp' ||
        clip.type === 'particles' ||
        Boolean(clip.transitionIn) ||
        Boolean(clip.transitionOut) ||
        Object.values(clip.props ?? {}).some(isAnimatedProp);
      if (isDynamic) {
        const a = Math.max(fromFrame, clip.startFrame);
        const b = Math.min(toFrame, clip.endFrame);
        for (let f = a; f < b; f++) movingFlags[f - fromFrame] = 1;
      }
    }
    if (clip.type === 'audio' || clip.type === 'video') {
      if (clip.startFrame > fromFrame && clip.startFrame < toFrame) aCutSet.add(clip.startFrame);
      if (clip.endFrame > fromFrame && clip.endFrame < toFrame) aCutSet.add(clip.endFrame);
    }
  }

  // Build intentional hold ranges where no dynamic visual clip is active
  const holdRanges: HoldRange[] = [];
  let i = 0;
  while (i < movingFlags.length) {
    if (movingFlags[i] !== 0) {
      i++;
      continue;
    }
    const start = i;
    while (i < movingFlags.length && movingFlags[i] === 0) i++;
    if (i - start >= 2) {
      holdRanges.push({ startFrame: fromFrame + start, endFrame: fromFrame + i, reason: 'static project clips' });
    }
  }

  const allCuts = new Set([...vCutSet, ...aCutSet]);
  const visualCuts = [...vCutSet].sort((a, b) => a - b);
  const audioCutTimes = [...allCuts].sort((a, b) => a - b).map((f) => f / p.fps);
  return { visualCuts, audioCutTimes, holdRanges };
}

function printTextReport(
  file: string,
  fromSec: number,
  toSec: number,
  picture: PictureQcReport | null,
  sound: SoundQcReport | null,
  sheetFile: string | null,
  elapsedMs: number,
): void {
  const ok = (picture?.ok ?? true) && (sound?.ok ?? true);
  out(`qc       ${file}  ${formatTime(fromSec)}-${formatTime(toSec)}  [${ok ? 'PASS' : 'FAIL'}]`);
  if (picture) {
    out(
      `picture  ${picture.frameCount} frame(s) @ ${picture.fps} fps (${picture.width}x${picture.height}, ${picture.shots.length} shot(s)) · ${picture.defects.length} defect(s)`,
    );
    for (const d of picture.defects) {
      out(
        `  [${d.severity.toUpperCase()}] ${d.kind.padEnd(15)} f${d.frame}${d.endFrame > d.frame ? `-f${d.endFrame}` : ''} (${formatTime(d.time)}) shot ${d.shot}  ${d.message}`,
      );
    }
  }
  if (sound) {
    const lufsStr = sound.integratedLufs !== null ? `${sound.integratedLufs} LUFS` : '-inf LUFS';
    const tpStr = sound.truePeakDb !== null ? `${sound.truePeakDb} dBTP` : '-inf dBTP';
    out(`sound    ${sound.duration.toFixed(2)}s · ${lufsStr} · true peak ${tpStr} · ${sound.defects.length} defect(s)`);
    for (const d of sound.defects) {
      out(`  [${d.severity.toUpperCase()}] ${d.kind.padEnd(15)} ${formatTime(d.time)}-${formatTime(d.endTime)}  ${d.message}`);
    }
  }
  if (sheetFile) out(`sheet    ${sheetFile}`);
  err(`done in ${ms(elapsedMs)}`);
}

export async function qcCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    {
      sheet: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      width: { type: 'string' },
      'no-picture': { type: 'boolean' },
      'no-sound': { type: 'boolean' },
      json: { type: 'boolean' },
      'no-daemon': { type: 'boolean' },
    },
    QC_USAGE,
  );
  if (positionals.length !== 1) throw new UsageError(`expected one project file or media file\nusage: ${QC_USAGE}`);
  if (values['no-picture'] && values['no-sound']) throw new UsageError('cannot disable both --no-picture and --no-sound');

  const analysisMaxDim = values.width ? parseInt(values.width, 10) : 320;
  if (!(analysisMaxDim >= 64 && analysisMaxDim <= 1920)) throw new UsageError('--width must be 64-1920 px');

  let sheetFile: string | null = null;
  if (values.sheet) {
    sheetFile = path.resolve(values.sheet);
    if (!/\.png$/i.test(sheetFile)) throw new UsageError('--sheet output must be a .png file');
  }

  const t0 = Date.now();
  const target = positionals[0];
  let displayFile = path.resolve(target);
  let fromSec = 0;
  let toSec = 0;
  let picture: PictureQcReport | null = null;
  let sound: SoundQcReport | null = null;
  let framesForSheet: Uint8Array[] = [];
  let frameW = 0;
  let frameH = 0;
  let frameCh: 3 | 4 = 3;

  if (isMediaArg(target)) {
    const abs = path.resolve(target);
    displayFile = abs;
    const info = await probe(abs);
    if (info.kind === 'font') throw new UsageError(`${target} is a font, not a video or audio file`);
    const fps = info.fps ?? 30;
    const totalDur = Math.max(0, info.duration ?? 0);
    fromSec = values.from ? parseMediaTime(values.from, fps, totalDur, '--from') : 0;
    toSec = values.to ? parseMediaTime(values.to, fps, totalDur, '--to') : totalDur;
    if (totalDur > 0 && toSec <= fromSec) throw new UsageError('--to must be after --from');
    const segDur = totalDur > 0 ? toSec - fromSec : null;

    if (!values['no-picture'] && info.hasVideo) {
      const srcW = info.width ?? 640;
      const srcH = info.height ?? 360;
      const scale = Math.min(1, analysisMaxDim / Math.max(srcW, srcH));
      frameW = Math.max(16, Math.round((srcW * scale) / 2) * 2);
      frameH = Math.max(16, Math.round((srcH * scale) / 2) * 2);
      frameCh = 3;
      const firstFrame = Math.round(fromSec * fps);
      framesForSheet = await decodeMediaFramesRgb(abs, frameW, frameH, fromSec, segDur);
      picture = analyzePictureQc({
        width: frameW,
        height: frameH,
        fps,
        frames: framesForSheet,
        channels: 3,
        firstFrame,
      });
    }

    if (!values['no-sound']) {
      const expectedVideoDur = info.hasVideo ? (picture ? picture.frameCount / fps : segDur ?? totalDur) : undefined;
      if (info.hasAudio) {
        const samples = await decodeMediaAudioFloat(abs, fromSec, segDur);
        sound = analyzeSoundQc({
          samples,
          sampleRate: SAMPLE_RATE,
          channels: 2,
          startTime: fromSec,
          videoDurationSec: expectedVideoDur,
        });
      } else {
        sound = analyzeSoundQc({
          samples: null,
          sampleRate: SAMPLE_RATE,
          startTime: fromSec,
          videoDurationSec: expectedVideoDur,
        });
      }
    }
  } else {
    const load = await loadProject(target);
    if (!load.ok || !load.project) {
      if (values.json) printJson({ ok: false, file: load.file, ...splitIssues(load.issues) });
      else {
        printIssues(load.issues);
        err('project is invalid; fix the errors above (see: ave validate)');
      }
      return EXIT.INVALID;
    }
    const p = load.project;
    displayFile = load.file;
    const fromFrame = values.from ? parseBoundary(values.from, p, '--from') : 0;
    const toFrame = values.to ? parseBoundary(values.to, p, '--to') : p.frameCount;
    if (toFrame <= fromFrame) throw new UsageError('--to must be after --from');
    fromSec = fromFrame / p.fps;
    toSec = toFrame / p.fps;
    const hints = projectTimelineHints(p, fromFrame, toFrame);

    if (!values['no-picture']) {
      const scale = Math.min(1, analysisMaxDim / Math.max(p.width, p.height));
      const sz = outputSizeFor(p, scale);
      frameW = sz.width;
      frameH = sz.height;
      frameCh = 4;
      const frameList = Array.from({ length: toFrame - fromFrame }, (_, i) => fromFrame + i);
      const captured = new Map<number, Uint8Array>();
      const prefetch = prefetchVideoFrames(p, frameList);
      const session = await openSession(load, 1);
      try {
        await prefetch;
        session.server.addSink('qc', (key, body) => {
          const idx = parseInt(key ?? '0', 10);
          captured.set(idx, new Uint8Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)));
        });
        await session.pages[0].evaluate((o) => (window as any).__ave.renderFrames(o), {
          frames: frameList,
          names: frameList.map((_, i) => String(i)),
          scale,
          sink: '/api/sink/qc',
          format: 'rgba',
          hash: false,
        });
      } finally {
        await session.closeFast();
      }
      framesForSheet = frameList.map((_, i) => captured.get(i) ?? new Uint8Array(frameW * frameH * 4));
      picture = analyzePictureQc({
        width: frameW,
        height: frameH,
        fps: p.fps,
        frames: framesForSheet,
        channels: 4,
        firstFrame: fromFrame,
        shotCuts: hints.visualCuts,
        holdRanges: hints.holdRanges,
      });
    }

    if (!values['no-sound']) {
      const a = await analyzeAudio(p, fromFrame, toFrame);
      sound = analyzeSoundQc({
        samples: a ? a.samples : null,
        sampleRate: SAMPLE_RATE,
        channels: 2,
        startTime: fromSec,
        videoDurationSec: toSec - fromSec,
        cuts: hints.audioCutTimes,
      });
    }
  }

  if (sheetFile) {
    const png = drawQcSheetPng({
      title: `QC  ${path.basename(displayFile)}  ${formatTime(fromSec)}-${formatTime(toSec)}`,
      picture,
      sound,
      frames: framesForSheet,
      frameWidth: frameW || picture?.width || 320,
      frameHeight: frameH || picture?.height || 180,
      channels: frameCh,
    });
    fs.mkdirSync(path.dirname(sheetFile), { recursive: true });
    fs.writeFileSync(sheetFile, png);
  }

  const ok = (picture?.ok ?? true) && (sound?.ok ?? true);
  const elapsedMs = Date.now() - t0;
  if (values.json) {
    printJson({
      ok,
      file: displayFile,
      from: fromSec,
      to: toSec,
      picture,
      sound: sound
        ? {
            ok: sound.ok,
            sampleRate: sound.sampleRate,
            duration: sound.duration,
            videoDuration: sound.videoDuration,
            integratedLufs: sound.integratedLufs,
            samplePeakDb: sound.samplePeakDb,
            truePeakDb: sound.truePeakDb,
            truePeakAt: sound.truePeakAt,
            defects: sound.defects,
            counts: sound.counts,
          }
        : null,
      ...(sheetFile ? { sheet: sheetFile } : {}),
      elapsedMs,
    });
  } else {
    printTextReport(displayFile, fromSec, toSec, picture, sound, sheetFile, elapsedMs);
  }
  return ok ? EXIT.OK : EXIT.INVALID;
}
