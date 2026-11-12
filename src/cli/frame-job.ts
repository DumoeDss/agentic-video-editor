// Rendering of still frames / contact sheets on an initialized render page.
// Shared by the in-process path and the warm render daemon (src/cli/daemon.ts).
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import type { AveServer } from '../server/server.ts';
import type { RProject } from '../core/types.ts';

export interface FrameJob {
  mode: 'frames' | 'sheet';
  frames: number[];
  /** output file per frame (frames mode) */
  files?: string[];
  scale: number;
  format: 'png' | 'jpeg';
  hash: boolean;
  sheet?: { file: string; thumbWidth: number; cols: number; title: string };
}

export interface Written {
  file: string;
  frame: number;
  time: number;
  hash?: string;
}

let jobCounter = 0;

export async function runFrameJob(server: AveServer, page: Page, p: RProject, job: FrameJob): Promise<Written[]> {
  const id = `job${process.pid}x${++jobCounter}`;
  try {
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
      });
      return [{ file: s.file, frame: job.frames[0], time: job.frames[0] / p.fps }];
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
    });
    return files.map((file, i) => ({ file, frame: job.frames[i], time: job.frames[i] / p.fps, hash: hashes[String(i)] }));
  } finally {
    server.removeSink(id);
  }
}
