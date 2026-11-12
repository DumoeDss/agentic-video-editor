import fs from 'node:fs';
import path from 'node:path';
import { probe } from '../../server/probe.ts';
import { fmtSec } from '../../core/time.ts';
import { EXIT, UsageError, err, out, parse, printJson } from '../util.ts';

export const usage = 'ave probe <media...> [--json]';

export async function probeCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { json: { type: 'boolean' } }, usage);
  if (!positionals.length) throw new UsageError(`expected at least one media file\nusage: ${usage}`);
  const results: any[] = [];
  let failed = false;
  for (const f of positionals) {
    const abs = path.resolve(f);
    if (!fs.existsSync(abs)) {
      results.push({ file: abs, error: 'file not found' });
      failed = true;
      continue;
    }
    try {
      const p = await probe(abs);
      results.push({
        file: abs,
        kind: p.kind,
        width: p.width,
        height: p.height,
        fps: p.fps !== undefined ? Math.round(p.fps * 1000) / 1000 : undefined,
        duration: p.duration,
        hasVideo: p.hasVideo,
        hasAudio: p.hasAudio,
        videoCodec: p.codec,
        pixelFormat: p.pixFmt,
        hasAlpha: p.hasAlpha,
        rotation: p.rotation,
        audioCodec: p.audioCodec,
        sampleRate: p.sampleRate,
        channels: p.channels,
        sizeBytes: p.size,
      });
    } catch (e) {
      results.push({ file: abs, error: (e as Error).message });
      failed = true;
    }
  }
  if (values.json) printJson(positionals.length === 1 ? results[0] : results);
  else
    for (const r of results) {
      if (r.error) {
        err(`${r.file}: error: ${r.error}`);
        continue;
      }
      const parts = [r.kind];
      if (r.width) parts.push(`${r.width}x${r.height}`);
      if (r.fps) parts.push(`${r.fps} fps`);
      if (r.duration !== undefined) parts.push(`${fmtSec(r.duration)}s`);
      if (r.videoCodec && r.kind !== 'image') parts.push(`video ${r.videoCodec}${r.pixelFormat ? ' ' + r.pixelFormat : ''}${r.hasAlpha ? ' (alpha)' : ''}`);
      if (r.kind === 'image' && r.hasAlpha) parts.push('alpha');
      if (r.rotation) parts.push(`rotation ${r.rotation}`);
      parts.push(r.hasAudio ? `audio ${r.audioCodec} ${r.sampleRate}Hz ${r.channels}ch` : 'no audio');
      out(`${r.file}: ${parts.join(', ')}`);
    }
  return failed ? EXIT.INVALID : EXIT.OK;
}
