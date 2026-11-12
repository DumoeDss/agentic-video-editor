// Media probing (ffprobe), cached on disk by path + size + mtime.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { FFPROBE, runOk } from './ffmpeg.ts';
import { cacheSubdir } from './paths.ts';
import type { AssetInfo } from '../core/types.ts';

export interface ProbeInfo {
  path: string;
  kind: 'video' | 'image' | 'audio' | 'font';
  size: number;
  mtimeMs: number;
  width?: number;
  height?: number;
  duration?: number;
  fps?: number;
  hasVideo: boolean;
  hasAudio: boolean;
  hasAlpha?: boolean;
  isSvg?: boolean;
  videoStart?: number;
  formatStart?: number;
  codec?: string;
  pixFmt?: string;
  audioCodec?: string;
  sampleRate?: number;
  channels?: number;
  rotation?: number;
  format?: string;
  /** "pq" (HDR10 / SMPTE 2084) or "hlg" (ARIB STD-B67): HDR video, tone-mapped to SDR on extraction */
  hdr?: 'pq' | 'hlg';
  colorTransfer?: string;
  colorPrimaries?: string;
  bitDepth?: number;
  /** VP8/VP9 with an alpha channel (WebM alpha_mode=1): needs the libvpx decoder to keep alpha */
  alphaDecoder?: string;
  /** r_frame_rate differs from avg_frame_rate: likely variable frame rate */
  variableFrameRate?: boolean;
  /** stream / container start time (s) when not 0 */
  startTime?: number;
}

const FONT_EXT = new Set(['.ttf', '.otf', '.woff', '.woff2', '.ttc']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif']);
const memo = new Map<string, ProbeInfo>();

export function sha1(s: string): string {
  return crypto.createHash('sha1').update(s).digest('hex');
}

function parseRate(r: string | undefined): number | undefined {
  if (!r) return undefined;
  const [a, b] = r.split('/').map(Number);
  if (!a || !b) return undefined;
  return a / b;
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** width/height of an SVG from its root element attributes or viewBox. */
export function svgSize(text: string): { width: number; height: number } | null {
  const m = /<svg\b[^>]*>/i.exec(text);
  if (!m) return null;
  const tag = m[0];
  const attr = (name: string) => {
    const r = new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag);
    return r ? r[1] : undefined;
  };
  const px = (v: string | undefined) => (v && /^\s*[\d.]+\s*(px)?\s*$/.test(v) ? parseFloat(v) : undefined);
  const vb = attr('viewBox')?.trim().split(/[\s,]+/).map(Number);
  let w = px(attr('width'));
  let h = px(attr('height'));
  if (vb && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    if (w === undefined && h === undefined) {
      w = vb[2];
      h = vb[3];
    } else if (w === undefined) w = (h! * vb[2]) / vb[3];
    else if (h === undefined) h = (w * vb[3]) / vb[2];
  }
  if (!w || !h) return null;
  return { width: w, height: h };
}

export async function probe(absPath: string): Promise<ProbeInfo> {
  const st = fs.statSync(absPath);
  if (!st.isFile()) throw new Error(`not a file: ${absPath}`);
  const key = `p2|${absPath}|${st.size}|${st.mtimeMs}`;
  const m = memo.get(key);
  if (m) return m;
  const cacheFile = path.join(cacheSubdir('probe'), sha1(key) + '.json');
  if (fs.existsSync(cacheFile)) {
    try {
      const info = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as ProbeInfo;
      memo.set(key, info);
      return info;
    } catch {
      /* re-probe */
    }
  }
  const info = await probeUncached(absPath, st);
  fs.writeFileSync(cacheFile, JSON.stringify(info));
  memo.set(key, info);
  return info;
}

async function probeUncached(absPath: string, st: fs.Stats): Promise<ProbeInfo> {
  const ext = path.extname(absPath).toLowerCase();
  const base = { path: absPath, size: st.size, mtimeMs: st.mtimeMs };
  if (FONT_EXT.has(ext)) return { ...base, kind: 'font', hasVideo: false, hasAudio: false };
  if (ext === '.svg') {
    const s = svgSize(fs.readFileSync(absPath, 'utf8'));
    if (!s) throw new Error(`cannot determine SVG size (add width/height or viewBox to the <svg> element): ${absPath}`);
    return { ...base, kind: 'image', isSvg: true, width: s.width, height: s.height, hasVideo: false, hasAudio: false, hasAlpha: true };
  }
  let r;
  try {
    r = await runOk(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', absPath], 'ffprobe');
  } catch (e) {
    throw new Error(`not a readable media file (${(e as Error).message.slice(0, 200)}): ${absPath}`);
  }
  const j = JSON.parse(r.stdout.toString('utf8'));
  const streams: any[] = j.streams ?? [];
  const fmt = j.format ?? {};
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const a = streams.find((s) => s.codec_type === 'audio');
  const formatName: string = fmt.format_name ?? '';
  const isImage =
    !!v &&
    (IMAGE_EXT.has(ext) || /_pipe$|^image2$|^gif$|^webp/.test(formatName)) &&
    !(num(v.nb_frames) !== undefined && num(v.nb_frames)! > 1 && !IMAGE_EXT.has(ext));
  let rotation = 0;
  if (v) {
    const sd = (v.side_data_list ?? []).find((d: any) => d.rotation !== undefined);
    rotation = num(sd?.rotation) ?? num(v.tags?.rotate) ?? 0;
  }
  let width = num(v?.width);
  let height = num(v?.height);
  if (Math.abs(rotation) % 180 === 90 && width && height) [width, height] = [height, width];
  const pixFmt: string | undefined = v?.pix_fmt;
  const tags: Record<string, string> = Object.fromEntries(Object.entries(v?.tags ?? {}).map(([k, x]) => [k.toLowerCase(), String(x)]));
  // VP8/VP9 in WebM store alpha separately (alpha_mode=1); ffprobe reports a plain yuv420p
  const vpxAlpha = !!v && /^vp[89]$/.test(v.codec_name ?? '') && tags.alpha_mode === '1';
  const hasAlpha = vpxAlpha || (pixFmt ? /^(rgba|bgra|argb|abgr|yuva|ya8|ya16|gbrap|pal8|rgba64|bgra64)/.test(pixFmt) : undefined);
  if (!v && !a) throw new Error(`no audio or video streams: ${absPath}`);
  const vDur = num(v?.duration);
  const fDur = num(fmt.duration);
  const aDur = num(a?.duration);
  const trc: string | undefined = v?.color_transfer;
  const hdr = trc === 'smpte2084' ? 'pq' : trc === 'arib-std-b67' ? 'hlg' : undefined;
  const bitDepth = num(v?.bits_per_raw_sample) ?? (pixFmt ? (/p(9|10|12|14|16)(le|be)$/.exec(pixFmt) ? parseInt(/p(9|10|12|14|16)(le|be)$/.exec(pixFmt)![1], 10) : 8) : undefined);
  const rRate = parseRate(v?.r_frame_rate);
  const aRate = parseRate(v?.avg_frame_rate);
  const start = num(v?.start_time) ?? num(fmt.start_time) ?? 0;
  return {
    ...base,
    kind: isImage ? 'image' : v ? 'video' : 'audio',
    width,
    height,
    duration: isImage ? undefined : (v ? (vDur ?? fDur) : (aDur ?? fDur)),
    fps: v && !isImage ? (parseRate(v.avg_frame_rate) ?? parseRate(v.r_frame_rate)) : undefined,
    hasVideo: !!v && !isImage,
    hasAudio: !!a,
    hasAlpha,
    videoStart: num(v?.start_time) ?? 0,
    formatStart: num(fmt.start_time) ?? 0,
    codec: v?.codec_name,
    pixFmt,
    audioCodec: a?.codec_name,
    sampleRate: num(a?.sample_rate),
    channels: num(a?.channels),
    rotation: rotation || undefined,
    format: formatName,
    hdr: isImage ? undefined : hdr,
    colorTransfer: trc,
    colorPrimaries: v?.color_primaries,
    bitDepth,
    alphaDecoder: vpxAlpha ? (v.codec_name === 'vp8' ? 'libvpx' : 'libvpx-vp9') : undefined,
    variableFrameRate: !!v && !isImage && !!rRate && !!aRate && Math.abs(rRate - aRate) / rRate > 0.01 ? true : undefined,
    startTime: !isImage && Math.abs(start) > 1e-6 ? start : undefined,
  };
}

export function assetFromProbe(p: ProbeInfo): AssetInfo {
  const id = sha1(p.path).slice(0, 12);
  const version = `${p.size.toString(36)}-${Math.round(p.mtimeMs).toString(36)}`;
  return {
    id,
    path: p.path,
    url: `/media/${id}?v=${version}`,
    kind: p.kind,
    version,
    width: p.width,
    height: p.height,
    duration: p.duration,
    fps: p.fps,
    hasVideo: p.hasVideo,
    hasAudio: p.hasAudio,
    hasAlpha: p.hasAlpha,
    isSvg: p.isSvg,
    videoStart: p.videoStart,
    formatStart: p.formatStart,
    codec: p.codec,
    hdr: p.hdr,
    alphaDecoder: p.alphaDecoder,
  };
}
