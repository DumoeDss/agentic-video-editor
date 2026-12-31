#!/usr/bin/env node
// Backward-compatibility proof: sha256 of the raw RGBA pixels of EVERY frame of each project, plus a
// sha256 of the float audio mix. Run it before and after a change and compare.
//
//   node scripts/frame-hashes.ts <project.json>... --out hashes.json [--step n] [--compare baseline.json] [--tolerance]
//
// In --tolerance mode, exact SHA-256 matches pass immediately; differing frames are compared against
// baseline reference PNGs using src/core/visual-diff.ts (5-metric cross-GPU tolerance regression).
// Exit code 1 when --compare finds a difference (or exceeds tolerance in --tolerance mode).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { redirectTempDir } from '../src/server/paths.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { openSession, prefetchVideoFrames } from '../src/cli/session.ts';
import { mixAudio } from '../src/server/audio.ts';
import {
  compareFrameRgb,
  evaluateVisualTolerance,
  resolveThresholds,
  type VisualDiffMetrics,
  type VisualToleranceThresholds,
} from '../src/core/visual-diff.ts';
import { encodePngRgba } from '../src/render/spectrogram-draw.ts';

export interface ProjectHashRecord {
  frames: number;
  width?: number;
  height?: number;
  audio: string | null;
  hashes: Record<string, string>;
  /** Relative folder storing reference PNG frames for --tolerance comparisons */
  framesDir?: string;
}

export interface ToleranceCompareSummary {
  exact: number;
  withinTolerance: number;
  failed: number;
  missingRef: number;
  audioSame: boolean;
  worst: VisualDiffMetrics;
  failedFrames: Array<{ frame: string; metrics: VisualDiffMetrics; violations: Array<{ metric: string; value: number; limit: number }> }>;
}

function projectSlug(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'project';
}

function decodePngToRgba(file: string, width: number, height: number): Uint8Array {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], {
    windowsHide: true,
    maxBuffer: 1 << 27,
  });
  if (r.status !== 0) throw new Error(`ffmpeg failed to decode ${file}: ${String(r.stderr)}`);
  const out = r.stdout as Buffer;
  const need = width * height * 4;
  if (out.length < need) throw new Error(`decoded RGBA too small for ${file}: got ${out.length}, expected ${need}`);
  return new Uint8Array(out.buffer, out.byteOffset, need);
}

/**
 * Compare current RGBA frames + hashes against a baseline record using exact SHA-256 fast-path
 * and five-metric visual tolerance fallback for frames that differ across GPUs.
 */
export function compareProjectTolerance(
  base: ProjectHashRecord,
  curr: { hashes: Record<string, string>; audio: string | null; width: number; height: number; rgbaFrames: Map<string, Uint8Array> },
  opts: {
    baseDir: string;
    thresholds?: Partial<VisualToleranceThresholds>;
    heatmapDir?: string;
    projectKey?: string;
  },
): ToleranceCompareSummary {
  const thresholds = resolveThresholds(opts.thresholds);
  const frameKeys = Object.keys(curr.hashes).sort((a, b) => Number(a) - Number(b));
  const worst: VisualDiffMetrics = { largest_block: 0, mean_block: 0, mean_pixel: 0, far_pixels: 0, flicker: 0 };
  const failedFrames: ToleranceCompareSummary['failedFrames'] = [];
  let exact = 0;
  let withinTolerance = 0;
  let failed = 0;
  let missingRef = 0;
  let prevSigned: Float32Array | null = null;
  const refRoot = base.framesDir ? path.resolve(opts.baseDir, base.framesDir) : null;
  const cols = Math.ceil(curr.width / thresholds.blockSize);
  const rows = Math.ceil(curr.height / thresholds.blockSize);
  const zeroSigned = new Float32Array(cols * rows * 3);

  for (const f of frameKeys) {
    if (base.hashes[f] === curr.hashes[f]) {
      exact++;
      prevSigned = zeroSigned;
      continue;
    }
    const currRgba = curr.rgbaFrames.get(f);
    const refFile = refRoot ? path.join(refRoot, `f${f}.png`) : null;
    if (!currRgba || !refFile || !fs.existsSync(refFile)) {
      missingRef++;
      failed++;
      prevSigned = null;
      continue;
    }
    const refRgba = decodePngToRgba(refFile, curr.width, curr.height);
    const cmp = compareFrameRgb(refRgba, currRgba, curr.width, curr.height, {
      channels: 4,
      blockSize: thresholds.blockSize,
      farPixelChannelDelta: thresholds.farPixelChannelDelta,
      prevSignedBlocks: prevSigned,
      includeHeatmap: Boolean(opts.heatmapDir),
    });
    prevSigned = cmp.signedBlockDiffs;
    for (const k of ['largest_block', 'mean_block', 'mean_pixel', 'far_pixels', 'flicker'] as const) {
      if (cmp.metrics[k] > worst[k]) worst[k] = cmp.metrics[k];
    }
    const ev = evaluateVisualTolerance(cmp.metrics, thresholds);
    if (ev.passed) {
      withinTolerance++;
    } else {
      failed++;
      failedFrames.push({ frame: f, metrics: cmp.metrics, violations: ev.violations });
      if (opts.heatmapDir && cmp.heatmap) {
        const dir = path.join(path.resolve(opts.heatmapDir), projectSlug(opts.projectKey ?? 'project'));
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `f${f}-diff.png`), encodePngRgba(cmp.heatmap, curr.width, curr.height));
      }
    }
  }

  return {
    exact,
    withinTolerance,
    failed,
    missingRef,
    audioSame: base.audio === curr.audio,
    worst,
    failedFrames,
  };
}

async function runCli(): Promise<void> {
  redirectTempDir();
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string' },
      step: { type: 'string' },
      compare: { type: 'string' },
      parallel: { type: 'string' },
      tolerance: { type: 'boolean' },
      'frames-dir': { type: 'string' },
      'heatmap-dir': { type: 'string' },
      'max-largest-block': { type: 'string' },
      'max-mean-block': { type: 'string' },
      'max-mean-pixel': { type: 'string' },
      'max-far-pixels': { type: 'string' },
      'max-flicker': { type: 'string' },
    },
  });
  const step = values.step ? parseInt(values.step, 10) : 1;
  const parallel = values.parallel ? parseInt(values.parallel, 10) : 4;
  const useTolerance = Boolean(values.tolerance);
  const saveFrames = Boolean(values['frames-dir']) || (useTolerance && Boolean(values.out));
  const captureRgba = useTolerance || saveFrames;
  const framesRoot = values['frames-dir']
    ? path.resolve(values['frames-dir'])
    : values.out
      ? path.resolve(values.out.replace(/\.json$/i, '') + '.frames')
      : null;

  const thresholdOverrides: Partial<VisualToleranceThresholds> = {};
  if (values['max-largest-block']) thresholdOverrides.largest_block = parseFloat(values['max-largest-block']);
  if (values['max-mean-block']) thresholdOverrides.mean_block = parseFloat(values['max-mean-block']);
  if (values['max-mean-pixel']) thresholdOverrides.mean_pixel = parseFloat(values['max-mean-pixel']);
  if (values['max-far-pixels']) thresholdOverrides.far_pixels = parseFloat(values['max-far-pixels']);
  if (values['max-flicker']) thresholdOverrides.flicker = parseFloat(values['max-flicker']);

  const result: Record<string, ProjectHashRecord> = {};
  const capturedRgba = new Map<string, { width: number; height: number; frames: Map<string, Uint8Array> }>();

  for (const file of positionals) {
    const t0 = Date.now();
    const load = await loadProject(file);
    if (!load.ok || !load.project) {
      console.error(`${file}: invalid\n${load.issues.map((i) => `  ${i.path}: ${i.message}`).join('\n')}`);
      process.exit(2);
    }
    const p = load.project;
    const key = path.relative(process.cwd(), path.resolve(file)).replace(/\\/g, '/');
    const frames = Array.from({ length: Math.ceil(p.frameCount / step) }, (_, i) => i * step);
    await prefetchVideoFrames(p, frames);
    const mix = await mixAudio(p);
    const audio = mix.sources
      ? crypto.createHash('sha256').update(Buffer.from(mix.samples.buffer, mix.samples.byteOffset, mix.samples.byteLength)).digest('hex')
      : null;
    const session = await openSession(load, parallel);
    const hashes: Record<string, string> = {};
    const rgbaMap = new Map<string, Uint8Array>();
    const projectFramesDir = saveFrames && framesRoot ? path.join(framesRoot, projectSlug(key)) : null;
    if (projectFramesDir) fs.mkdirSync(projectFramesDir, { recursive: true });

    try {
      session.server.addSink('frame', (fKey, body) => {
        if (!captureRgba || !fKey) return;
        const copy = new Uint8Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength));
        if (useTolerance) rgbaMap.set(fKey, copy);
        if (projectFramesDir) {
          fs.writeFileSync(path.join(projectFramesDir, `f${fKey}.png`), encodePngRgba(copy, p.width, p.height));
        }
      });
      const parts = await Promise.all(
        session.pages.map((page, r) =>
          page.evaluate((o) => (window as any).__ave.renderFrames(o), {
            frames: frames.filter((_, i) => i % session.pages.length === r),
            scale: 1,
            sink: '/api/sink/frame',
            // exact mode: hash over raw RGBA pixels and upload tiny JPEG to drop;
            // tolerance / save mode: upload raw RGBA bytes for 5-metric comparison / PNG archiving
            format: captureRgba ? 'rgba' : 'jpeg',
            quality: 0.3,
            hash: true,
          }),
        ),
      );
      for (const part of parts) Object.assign(hashes, part);
    } finally {
      await session.close();
    }

    const outDir = values.out ? path.dirname(path.resolve(values.out)) : process.cwd();
    const relFramesDir = projectFramesDir ? path.relative(outDir, projectFramesDir).replace(/\\/g, '/') : undefined;
    result[key] = {
      frames: frames.length,
      width: p.width,
      height: p.height,
      audio,
      hashes,
      ...(relFramesDir ? { framesDir: relFramesDir } : {}),
    };
    if (useTolerance) capturedRgba.set(key, { width: p.width, height: p.height, frames: rgbaMap });
    console.log(
      `${key}: ${frames.length} frames hashed${projectFramesDir ? ' + PNGs saved' : ''}, audio ${audio ? audio.slice(0, 16) + '…' : 'none'} (${((Date.now() - t0) / 1000).toFixed(1)} s)`,
    );
  }

  if (values.out) {
    fs.mkdirSync(path.dirname(path.resolve(values.out)), { recursive: true });
    fs.writeFileSync(values.out, JSON.stringify(result, null, 1));
  }

  if (values.compare) {
    const baseFile = path.resolve(values.compare);
    const baseDir = path.dirname(baseFile);
    const base = JSON.parse(fs.readFileSync(baseFile, 'utf8')) as Record<string, ProjectHashRecord>;
    let bad = 0;
    for (const [key, r] of Object.entries(result)) {
      const b = base[key];
      if (!b) {
        console.log(`${key}: not in baseline`);
        bad++;
        continue;
      }
      if (useTolerance) {
        const cap = capturedRgba.get(key)!;
        const sum = compareProjectTolerance(
          b,
          { hashes: r.hashes, audio: r.audio, width: cap.width, height: cap.height, rgbaFrames: cap.frames },
          { baseDir, thresholds: thresholdOverrides, heatmapDir: values['heatmap-dir'], projectKey: key },
        );
        const w = sum.worst;
        console.log(
          `${key}: ${sum.exact} exact, ${sum.withinTolerance} within tolerance, ${sum.failed} failed` +
            (sum.missingRef ? ` (${sum.missingRef} missing baseline PNGs)` : '') +
            ` | worst: largest_block=${w.largest_block} mean_block=${w.mean_block} mean_pixel=${w.mean_pixel} far_pixels=${w.far_pixels} flicker=${w.flicker}` +
            `; audio mix ${sum.audioSame ? 'identical' : 'DIFFERS'}`,
        );
        for (const ff of sum.failedFrames.slice(0, 10)) {
          console.log(`  frame ${ff.frame}: ${ff.violations.map((v) => `${v.metric}=${v.value} > ${v.limit}`).join(', ')}`);
        }
        if (sum.failed > 0 || !sum.audioSame) bad++;
      } else {
        const diff = Object.keys(r.hashes).filter((f) => b.hashes[f] !== r.hashes[f]);
        const audioSame = b.audio === r.audio;
        console.log(
          `${key}: ${Object.keys(r.hashes).length - diff.length}/${Object.keys(r.hashes).length} frames identical${diff.length ? ` (differ: ${diff.slice(0, 20).join(',')})` : ''}; audio mix ${audioSame ? 'identical' : 'DIFFERS'}`,
        );
        if (diff.length || !audioSame) bad++;
      }
    }
    process.exit(bad ? 1 : 0);
  }
  process.exit(0);
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('frame-hashes.ts')) {
  await runCli();
}
