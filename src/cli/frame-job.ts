// Jobs run on an initialized render page: still frames, contact sheets, layout boxes, waveform images.
// Shared by the in-process path and the warm render daemon (src/cli/daemon.ts).
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import type { AveServer } from '../server/server.ts';
import type { RProject } from '../core/types.ts';
import type { LayoutItem } from '../core/layout-check.ts';
import type { WaveImageOpts, WaveLane } from '../render/wave-draw.ts';

export interface FrameJob {
  mode: 'frames' | 'sheet' | 'layout' | 'waveform' | 'call';
  frames: number[];
  /** output file per frame (frames mode) */
  files?: string[];
  scale: number;
  format: 'png' | 'jpeg';
  hash: boolean;
  /** draw clip boxes and ids over the frames (frames / sheet) */
  boxes?: boolean;
  /** draw a pixel grid with coordinates every `grid` canvas px (frames) */
  grid?: number;
  /** frames: HTML clips without their texts (`ave layout`'s readability check) */
  hideText?: boolean;
  sheet?: {
    file: string;
    thumbWidth: number;
    cols: number;
    title: string;
    labels?: string[];
    wave?: { from: number; to: number; lane: WaveLane };
  };
  waveform?: { file: string; image: WaveImageOpts };
  /**
   * mode "call": run window.__ave[fn](arg) (e.g. the color grading API: scope, colorSample,
   * compareFrames). The page may POST files to `arg.sink + "/" + key`; `files` maps keys ("" for
   * the sink itself) to output paths.
   */
  call?: { fn: string; arg: Record<string, unknown>; files?: Record<string, string> };
}

export interface Written {
  file: string;
  frame: number;
  time: number;
  hash?: string;
}

export interface JobResult {
  written: Written[];
  /** layout mode: visible items per frame */
  layout?: Record<string, LayoutItem[]>;
  /** call mode: what the page function returned */
  value?: unknown;
}

let jobCounter = 0;

export async function runFrameJob(server: AveServer, page: Page, p: RProject, job: FrameJob): Promise<JobResult> {
  const id = `job${process.pid}x${++jobCounter}`;
  try {
    if (job.mode === 'call') {
      const c = job.call!;
      const files = c.files ?? {};
      if (job.frames.length) await (await import('./session.ts')).prefetchVideoFrames(p, job.frames);
      server.addSink(id, async (key, body) => {
        const file = files[key ?? ''] ?? files[''];
        if (!file) throw new Error(`unexpected output key ${key}`);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, body);
      });
      const value = await page.evaluate((o) => (window as any).__ave[o.fn](o.arg), { fn: c.fn, arg: { ...c.arg, sink: `/api/sink/${id}` } });
      return { written: Object.values(files).map((file, i) => ({ file, frame: job.frames[i] ?? job.frames[0] ?? 0, time: (job.frames[i] ?? job.frames[0] ?? 0) / p.fps })), value };
    }
    if (job.mode === 'layout') {
      const layout: Record<string, LayoutItem[]> = await page.evaluate((o) => (window as any).__ave.layout(o), { frames: job.frames });
      return { written: [], layout };
    }
    if (job.mode === 'waveform') {
      const w = job.waveform!;
      server.addSink(id, async (_k, body) => {
        fs.mkdirSync(path.dirname(w.file), { recursive: true });
        fs.writeFileSync(w.file, body);
      });
      await page.evaluate((o) => (window as any).__ave.waveform(o), { sink: `/api/sink/${id}`, image: w.image });
      return { written: [{ file: w.file, frame: 0, time: 0 }] };
    }
    if (job.mode === 'sheet') {
      const s = job.sheet!;
      server.addSink(id, async (_k, body) => {
        fs.mkdirSync(path.dirname(s.file), { recursive: true });
        fs.writeFileSync(s.file, body);
      });
      await page.evaluate((o) => (window as any).__ave.contactSheet(o), {
        frames: job.frames,
        thumbWidth: s.thumbWidth,
        cols: s.cols,
        sink: `/api/sink/${id}`,
        title: s.title,
        labels: s.labels,
        boxes: job.boxes,
        wave: s.wave,
      });
      return { written: [{ file: s.file, frame: job.frames[0], time: job.frames[0] / p.fps }] };
    }
    const files = job.files!;
    server.addSink(id, async (key, body) => {
      const file = files[parseInt(key, 10)];
      if (!file) throw new Error(`unexpected frame key ${key}`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, body);
    });
    const hashes: Record<string, string> = await page.evaluate((o) => (window as any).__ave.renderFrames(o), {
      frames: job.frames,
      names: job.frames.map((_, i) => String(i)),
      scale: job.scale,
      sink: `/api/sink/${id}`,
      format: job.format,
      quality: 0.92,
      hash: job.hash,
      boxes: job.boxes,
      grid: job.grid,
      hideText: job.hideText,
    });
    return { written: files.map((file, i) => ({ file, frame: job.frames[i], time: job.frames[i] / p.fps, hash: hashes[String(i)] })) };
  } finally {
    server.removeSink(id);
  }
}

/** Run a job: in the warm daemon when possible, otherwise in-process with a fresh Chrome. */
export async function runJob(
  load: import('../server/project-loader.ts').LoadResult,
  job: FrameJob,
  opts: { noDaemon?: boolean } = {},
): Promise<{ result?: JobResult; invalid?: import('../core/errors.ts').Issue[]; pageErrors: string[]; daemonError?: string }> {
  const { daemonFrameJob } = await import('./daemon-client.ts');
  const useDaemon = !opts.noDaemon && !process.env.AVE_NO_DAEMON;
  let daemonError: string | undefined;
  if (useDaemon) {
    const r = await daemonFrameJob(load.file, job);
    if (r?.invalid) return { invalid: r.invalid, pageErrors: [] };
    if (r?.error) daemonError = r.error;
    if (r?.result) return { result: r.result, pageErrors: r.pageErrors ?? [] };
  }
  const { openSession, prefetchVideoFrames } = await import('./session.ts');
  const p = load.project!;
  const pre = job.mode === 'frames' || job.mode === 'sheet' ? prefetchVideoFrames(p, job.frames) : Promise.resolve();
  const session = await openSession(load, 1);
  try {
    await pre;
    const result = await runFrameJob(session.server, session.pages[0], p, job);
    return { result, pageErrors: session.pageErrors, daemonError };
  } finally {
    await session.closeFast();
  }
}
