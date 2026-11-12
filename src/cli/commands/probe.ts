import fs from 'node:fs';
import path from 'node:path';
import { probe, type ProbeInfo } from '../../server/probe.ts';
import { fmtSec } from '../../core/time.ts';
import { EXIT, UsageError, err, out, parse, printJson } from '../util.ts';

export const usage = 'ave probe <media...> [--json]';

/** How the tool handles the special properties of a file (one line each). */
export function probeNotes(p: ProbeInfo): string[] {
  const n: string[] = [];
  if (p.kind === 'audio' && /mp4|mov|matroska|webm/.test(p.format ?? '')) n.push('audio only (no video stream): use it in an "audio" clip, not a "video" clip');
  if (p.variableFrameRate) n.push(`variable frame rate (avg ${p.fps?.toFixed(3)} fps): frames are picked by their real timestamps, not by frame number`);
  if (p.rotation) n.push(`rotation metadata ${p.rotation}°: frames are rotated upright; size above is the displayed size`);
  if (p.hdr) n.push(`HDR (${p.hdr === 'pq' ? 'PQ / HDR10' : 'HLG'}, ${p.colorPrimaries ?? '?'}): frames are tone-mapped to SDR BT.709 (Hable curve); colors will not match an HDR display`);
  else if ((p.bitDepth ?? 8) > 8 && p.kind === 'video') n.push(`${p.bitDepth}-bit video: converted to 8 bits per channel`);
  if (p.alphaDecoder) n.push(`alpha channel (WebM ${p.codec}): decoded with ${p.alphaDecoder} to keep transparency`);
  else if (p.hasAlpha && p.kind === 'video') n.push('alpha channel: kept (frames extracted as PNG)');
  if (p.startTime && p.kind === 'video') n.push(`timestamps start at ${p.startTime}s: clip time 0 = the first frame`);
  return n;
}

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
        alphaDecoder: p.alphaDecoder,
        bitDepth: p.bitDepth,
        hdr: p.hdr,
        colorTransfer: p.colorTransfer,
        colorPrimaries: p.colorPrimaries,
        variableFrameRate: p.variableFrameRate,
        startTime: p.startTime,
        rotation: p.rotation,
        notes: probeNotes(p),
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
      for (const n of r.notes ?? []) out(`  note: ${n}`);
    }
  return failed ? EXIT.INVALID : EXIT.OK;
}
