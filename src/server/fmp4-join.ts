// Clean-room ISO/IEC 14496-12 (ISOBMFF) fragmented MP4 box parser & zero-reencode joiner.
//
// Concatenates video-only fMP4 chunks produced with:
//   -bf 0 -movflags +empty_moov+default_base_moof+frag_keyframe
//
// For compatible chunks (matching codec fourcc, avcC/codec config bytes, dimensions, timescale,
// and default-base-is-moof addressing), streams `ftyp` + `moov` from chunk 0 followed by each
// chunk's `moof` + `mdat` with monotonically rewritten `mfhd.sequence_number` and
// `tfdt.baseMediaDecodeTime` while skipping `mfra`/`sidx`/`styp` boxes. Zero video re-encoding!
//
// If stream parameters or box layouts differ, safely falls back to the ffmpeg concat demuxer.
import fs from 'node:fs';
import path from 'node:path';
import { FFMPEG, runOk } from './ffmpeg.ts';
import { TMP_DIR } from './paths.ts';

export interface Mp4Box {
  type: string;
  /** Byte offset of the box header within its buffer. */
  offset: number;
  /** Box header length (8 or 16 for largesize, +16 for uuid). */
  headerSize: number;
  /** Total box size in bytes (including header). */
  size: number;
  /** Byte offset where box payload starts (= offset + headerSize). */
  dataOffset: number;
  /** Box payload length (= size - headerSize). */
  dataSize: number;
}

export interface Fmp4TrackInfo {
  trackId: number;
  timescale: number;
  codec: string;
  width: number;
  height: number;
  /** Exact H.264 AVCDecoderConfigurationRecord box payload (avcC), if H.264. */
  avcC: Buffer | null;
  /** Exact codec config box payload (avcC / hvcC / vpcC / av1C). */
  codecConfig: Buffer | null;
  /** Default sample duration from mvex/trex (0 if not set). */
  defaultSampleDuration: number;
}

export interface Fmp4ChunkMeta {
  ftyp: Mp4Box;
  moov: Mp4Box;
  track: Fmp4TrackInfo;
  fragmentCount: number;
}

export interface Fmp4JoinResult {
  method: 'fmp4-box' | 'ffmpeg-concat';
  outFile: string;
  chunksJoined: number;
  fragmentsJoined: number;
  totalDurationTicks: bigint;
  timescale: number;
  fallbackReason?: string;
}

const SKIPPED_TOP_BOXES = new Set(['mfra', 'sidx', 'styp', 'free', 'skip']);
const CODEC_CONFIG_BOXES = new Set(['avcC', 'hvcC', 'vpcC', 'av1C', 'esds']);

/** Parse direct child ISOBMFF boxes in `[start, end)`. */
export function parseBoxes(buf: Buffer, start = 0, end = buf.length): Mp4Box[] {
  const boxes: Mp4Box[] = [];
  let off = start;
  while (off + 8 <= end) {
    let size = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    let headerSize = 8;
    if (size === 1) {
      if (off + 16 > end) throw new Error(`truncated 64-bit box header "${type}" at offset ${off}`);
      const big = buf.readBigUInt64BE(off + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`box "${type}" exceeds JS safe integer size`);
      size = Number(big);
      headerSize = 16;
    } else if (size === 0) {
      size = end - off;
    }
    if (type === 'uuid') {
      headerSize += 16;
    }
    if (size < headerSize || off + size > end) {
      throw new Error(`invalid box "${type}" size=${size} (header=${headerSize}) at offset ${off}, end=${end}`);
    }
    boxes.push({
      type,
      offset: off,
      headerSize,
      size,
      dataOffset: off + headerSize,
      dataSize: size - headerSize,
    });
    off += size;
  }
  return boxes;
}

/** Find the first direct child box with `type` inside `[start, end)`. */
export function findBox(buf: Buffer, type: string, start = 0, end = buf.length): Mp4Box | null {
  const boxes = parseBoxes(buf, start, end);
  return boxes.find((b) => b.type === type) ?? null;
}

function parseMdhdTimescale(buf: Buffer, mdhd: Mp4Box): number {
  const off = mdhd.dataOffset;
  if (mdhd.dataSize < 20) throw new Error('mdhd box too short');
  const version = buf[off];
  if (version === 1) {
    // version(1)+flags(3)+creation(8)+modification(8)+timescale(4)
    if (mdhd.dataSize < 28) throw new Error('mdhd v1 box too short');
    return buf.readUInt32BE(off + 20);
  }
  // version(1)+flags(3)+creation(4)+modification(4)+timescale(4)
  return buf.readUInt32BE(off + 12);
}

function parseTkhdTrackId(buf: Buffer, tkhd: Mp4Box): number {
  const off = tkhd.dataOffset;
  if (tkhd.dataSize < 20) throw new Error('tkhd box too short');
  const version = buf[off];
  if (version === 1) {
    // version(1)+flags(3)+creation(8)+modification(8)+track_ID(4)
    if (tkhd.dataSize < 28) throw new Error('tkhd v1 box too short');
    return buf.readUInt32BE(off + 20);
  }
  // version(1)+flags(3)+creation(4)+modification(4)+track_ID(4)
  return buf.readUInt32BE(off + 12);
}

function parseTrex(buf: Buffer, mvex: Mp4Box, trackId: number): number {
  for (const box of parseBoxes(buf, mvex.dataOffset, mvex.offset + mvex.size)) {
    if (box.type !== 'trex' || box.dataSize < 24) continue;
    // FullBox: version(1)+flags(3) + track_ID(4) + default_sample_description_index(4) + default_sample_duration(4)
    const tid = buf.readUInt32BE(box.dataOffset + 4);
    if (tid === trackId) {
      return buf.readUInt32BE(box.dataOffset + 12);
    }
  }
  return 0;
}

function parseStsdVideoEntry(buf: Buffer, stsd: Mp4Box): { codec: string; width: number; height: number; avcC: Buffer | null; codecConfig: Buffer | null } {
  if (stsd.dataSize < 16) throw new Error('stsd box too short');
  const entryCount = buf.readUInt32BE(stsd.dataOffset + 4);
  if (entryCount < 1) throw new Error('stsd has no sample entries');
  const entries = parseBoxes(buf, stsd.dataOffset + 8, stsd.offset + stsd.size);
  if (entries.length < 1) throw new Error('stsd missing sample entry box');
  const entry = entries[0];
  // VisualSampleEntry fixed fields after box header: 78 bytes
  if (entry.dataSize < 78) throw new Error(`visual sample entry "${entry.type}" too short (${entry.dataSize})`);
  const width = buf.readUInt16BE(entry.dataOffset + 24);
  const height = buf.readUInt16BE(entry.dataOffset + 26);

  let avcC: Buffer | null = null;
  let codecConfig: Buffer | null = null;
  const subBoxes = parseBoxes(buf, entry.dataOffset + 78, entry.offset + entry.size);
  for (const sub of subBoxes) {
    if (sub.type === 'avcC') {
      avcC = Buffer.from(buf.subarray(sub.dataOffset, sub.offset + sub.size));
      codecConfig = avcC;
    } else if (CODEC_CONFIG_BOXES.has(sub.type) && !codecConfig) {
      codecConfig = Buffer.from(buf.subarray(sub.dataOffset, sub.offset + sub.size));
    }
  }
  return { codec: entry.type, width, height, avcC, codecConfig };
}

/** Parse and validate top-level structure and video track parameters of an fMP4 buffer. */
export function inspectFmp4Buffer(buf: Buffer): Fmp4ChunkMeta {
  const top = parseBoxes(buf, 0, buf.length);
  const ftyp = top.find((b) => b.type === 'ftyp');
  const moov = top.find((b) => b.type === 'moov');
  if (!ftyp || !moov) {
    throw new Error(`missing required ${!ftyp ? 'ftyp' : 'moov'} box in fMP4 chunk`);
  }

  const moovChildren = parseBoxes(buf, moov.dataOffset, moov.offset + moov.size);
  const traks = moovChildren.filter((b) => b.type === 'trak');
  if (traks.length !== 1) {
    throw new Error(`expected single video track in fMP4 chunk, found ${traks.length}`);
  }
  const trak = traks[0];
  const tkhd = findBox(buf, 'tkhd', trak.dataOffset, trak.offset + trak.size);
  const mdia = findBox(buf, 'mdia', trak.dataOffset, trak.offset + trak.size);
  if (!tkhd || !mdia) throw new Error('trak missing tkhd or mdia');

  const trackId = parseTkhdTrackId(buf, tkhd);
  const mdhd = findBox(buf, 'mdhd', mdia.dataOffset, mdia.offset + mdia.size);
  const minf = findBox(buf, 'minf', mdia.dataOffset, mdia.offset + mdia.size);
  if (!mdhd || !minf) throw new Error('mdia missing mdhd or minf');

  const timescale = parseMdhdTimescale(buf, mdhd);
  const stbl = findBox(buf, 'stbl', minf.dataOffset, minf.offset + minf.size);
  if (!stbl) throw new Error('minf missing stbl');
  const stsd = findBox(buf, 'stsd', stbl.dataOffset, stbl.offset + stbl.size);
  if (!stsd) throw new Error('stbl missing stsd');

  const { codec, width, height, avcC, codecConfig } = parseStsdVideoEntry(buf, stsd);
  const mvex = moovChildren.find((b) => b.type === 'mvex');
  const defaultSampleDuration = mvex ? parseTrex(buf, mvex, trackId) : 0;

  const fragmentCount = top.filter((b) => b.type === 'moof').length;
  if (fragmentCount < 1) {
    throw new Error('fMP4 chunk contains no moof fragments');
  }

  return {
    ftyp,
    moov,
    track: { trackId, timescale, codec, width, height, avcC, codecConfig, defaultSampleDuration },
    fragmentCount,
  };
}

/** Verify all chunk headers have identical stream/codec config (including avcC bytes). */
export function checkFmp4Compatibility(metas: Fmp4ChunkMeta[]): { compatible: boolean; reason?: string } {
  if (metas.length === 0) return { compatible: false, reason: 'no chunks to join' };
  const ref = metas[0].track;
  for (let i = 1; i < metas.length; i++) {
    const cur = metas[i].track;
    if (cur.codec !== ref.codec) {
      return { compatible: false, reason: `chunk ${i} codec "${cur.codec}" differs from chunk 0 "${ref.codec}"` };
    }
    if (cur.width !== ref.width || cur.height !== ref.height) {
      return { compatible: false, reason: `chunk ${i} dimensions ${cur.width}x${cur.height} differ from chunk 0 ${ref.width}x${ref.height}` };
    }
    if (cur.timescale !== ref.timescale) {
      return { compatible: false, reason: `chunk ${i} timescale ${cur.timescale} differs from chunk 0 ${ref.timescale}` };
    }
    if (cur.trackId !== ref.trackId) {
      return { compatible: false, reason: `chunk ${i} trackId ${cur.trackId} differs from chunk 0 ${ref.trackId}` };
    }
    if (ref.avcC || cur.avcC) {
      if (!ref.avcC || !cur.avcC || !ref.avcC.equals(cur.avcC)) {
        return { compatible: false, reason: `chunk ${i} avcC decoder config differs from chunk 0` };
      }
    } else if (ref.codecConfig || cur.codecConfig) {
      if (!ref.codecConfig || !cur.codecConfig || !ref.codecConfig.equals(cur.codecConfig)) {
        return { compatible: false, reason: `chunk ${i} codec config differs from chunk 0` };
      }
    }
  }
  return { compatible: true };
}

interface ParsedTfhd {
  trackId: number;
  flags: number;
  defaultSampleDuration?: number;
}

function parseTfhd(buf: Buffer, tfhd: Mp4Box): ParsedTfhd {
  const off = tfhd.dataOffset;
  if (tfhd.dataSize < 8) throw new Error('tfhd box too short');
  const flags = (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3];
  if ((flags & 0x000001) !== 0) {
    throw new Error('tfhd uses explicit base_data_offset (not default_base_moof)');
  }
  if ((flags & 0x020000) === 0) {
    throw new Error('tfhd missing default-base-is-moof flag');
  }
  let cur = off + 4;
  const trackId = buf.readUInt32BE(cur);
  cur += 4;
  if (flags & 0x000002) cur += 4; // sample_description_index
  let defaultSampleDuration: number | undefined;
  if (flags & 0x000008) {
    if (cur + 4 > tfhd.offset + tfhd.size) throw new Error('truncated tfhd default_sample_duration');
    defaultSampleDuration = buf.readUInt32BE(cur);
    cur += 4;
  }
  return { trackId, flags, defaultSampleDuration };
}

function trunDuration(buf: Buffer, trun: Mp4Box, fallbackSampleDur: number): bigint {
  const off = trun.dataOffset;
  if (trun.dataSize < 8) throw new Error('trun box too short');
  const flags = (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3];
  const sampleCount = buf.readUInt32BE(off + 4);
  const hasDataOffset = (flags & 0x000001) !== 0;
  const hasFirstFlags = (flags & 0x000004) !== 0;
  const hasDur = (flags & 0x000100) !== 0;
  const hasSize = (flags & 0x000200) !== 0;
  const hasFlags = (flags & 0x000400) !== 0;
  const hasCto = (flags & 0x000800) !== 0;

  if (!hasDur) {
    if (fallbackSampleDur <= 0 && sampleCount > 0) {
      throw new Error('cannot determine sample duration (neither trun, tfhd, nor trex provides one)');
    }
    return BigInt(sampleCount) * BigInt(fallbackSampleDur);
  }

  let cur = off + 8;
  if (hasDataOffset) cur += 4;
  if (hasFirstFlags) cur += 4;
  const stride = (hasDur ? 4 : 0) + (hasSize ? 4 : 0) + (hasFlags ? 4 : 0) + (hasCto ? 4 : 0);
  if (cur + sampleCount * stride > trun.offset + trun.size) {
    throw new Error('truncated trun sample table');
  }
  let total = 0n;
  for (let i = 0; i < sampleCount; i++) {
    total += BigInt(buf.readUInt32BE(cur + i * stride));
  }
  return total;
}

/**
 * Clone a `moof` box, rewriting `mfhd.sequence_number` and `tfdt.baseMediaDecodeTime`,
 * and return the rewritten `moof` bytes plus original decode time and fragment duration.
 */
function rewriteMoof(
  srcBuf: Buffer,
  moofBox: Mp4Box,
  seqNumber: number,
  newDecodeTime: bigint,
  trexDefaultSampleDuration: number,
): { moof: Buffer; origDecodeTime: bigint; duration: bigint } {
  const moof = Buffer.from(srcBuf.subarray(moofBox.offset, moofBox.offset + moofBox.size));
  const localHeaderSize = moofBox.headerSize;
  const children = parseBoxes(moof, localHeaderSize, moof.length);

  const mfhd = children.find((b) => b.type === 'mfhd');
  if (!mfhd || mfhd.dataSize < 8) throw new Error('moof missing mfhd');
  moof.writeUInt32BE(seqNumber >>> 0, mfhd.dataOffset + 4);

  const trafs = children.filter((b) => b.type === 'traf');
  if (trafs.length !== 1) throw new Error(`expected 1 traf in moof, found ${trafs.length}`);
  const traf = trafs[0];
  const trafChildren = parseBoxes(moof, traf.dataOffset, traf.offset + traf.size);

  const tfhdBox = trafChildren.find((b) => b.type === 'tfhd');
  if (!tfhdBox) throw new Error('traf missing tfhd');
  const tfhd = parseTfhd(moof, tfhdBox);
  const fallbackDur = tfhd.defaultSampleDuration ?? trexDefaultSampleDuration;

  const tfdtBox = trafChildren.find((b) => b.type === 'tfdt');
  if (!tfdtBox || tfdtBox.dataSize < 8) throw new Error('traf missing tfdt');
  const tfdtVer = moof[tfdtBox.dataOffset];
  let origDecodeTime: bigint;
  if (tfdtVer === 1) {
    if (tfdtBox.dataSize < 12) throw new Error('tfdt v1 box too short');
    origDecodeTime = moof.readBigUInt64BE(tfdtBox.dataOffset + 4);
  } else if (tfdtVer === 0) {
    origDecodeTime = BigInt(moof.readUInt32BE(tfdtBox.dataOffset + 4));
  } else {
    throw new Error(`unsupported tfdt version ${tfdtVer}`);
  }

  let duration = 0n;
  const truns = trafChildren.filter((b) => b.type === 'trun');
  if (truns.length === 0) throw new Error('traf missing trun');
  for (const trun of truns) {
    duration += trunDuration(moof, trun, fallbackDur);
  }

  // Write new baseMediaDecodeTime
  if (tfdtVer === 1) {
    moof.writeBigUInt64BE(newDecodeTime, tfdtBox.dataOffset + 4);
    return { moof, origDecodeTime, duration };
  }

  if (newDecodeTime <= 0xffffffffn) {
    moof.writeUInt32BE(Number(newDecodeTime), tfdtBox.dataOffset + 4);
    return { moof, origDecodeTime, duration };
  }

  // Upgrade tfdt v0 -> v1 (+4 bytes) and shift traf/moof sizes and trun data_offsets by +4.
  const upgraded = Buffer.allocUnsafe(moof.length + 4);
  const splitAt = tfdtBox.dataOffset + 4;
  moof.copy(upgraded, 0, 0, splitAt);
  upgraded[tfdtBox.dataOffset] = 1; // version = 1
  upgraded.writeUInt32BE(tfdtBox.size + 4, tfdtBox.offset);
  upgraded.writeBigUInt64BE(newDecodeTime, splitAt);
  moof.copy(upgraded, splitAt + 8, splitAt + 4);

  // Update traf size (+4) and moof size (+4)
  upgraded.writeUInt32BE(traf.size + 4, traf.offset);
  if (localHeaderSize === 8) {
    upgraded.writeUInt32BE(moof.length + 4, 0);
  } else {
    upgraded.writeBigUInt64BE(BigInt(moof.length + 4), 8);
  }

  // Update data_offset inside every trun that has data-offset-present (0x000001)
  for (const trun of truns) {
    const trunShift = trun.offset > tfdtBox.offset ? 4 : 0;
    const tDataOff = trun.dataOffset + trunShift;
    const tFlags = (upgraded[tDataOff + 1] << 16) | (upgraded[tDataOff + 2] << 8) | upgraded[tDataOff + 3];
    if ((tFlags & 0x000001) !== 0) {
      const prev = upgraded.readInt32BE(tDataOff + 8);
      upgraded.writeInt32BE(prev + 4, tDataOff + 8);
    }
  }
  return { moof: upgraded, origDecodeTime, duration };
}

/**
 * Extract ordered (moof, mdat) fragment pairs from a single fMP4 buffer, skipping mfra/sidx/styp.
 */
function extractFragmentPairs(buf: Buffer): Array<{ moof: Mp4Box; mdat: Mp4Box }> {
  const top = parseBoxes(buf, 0, buf.length);
  const pairs: Array<{ moof: Mp4Box; mdat: Mp4Box }> = [];
  for (let i = 0; i < top.length; i++) {
    const box = top[i];
    if (box.type === 'ftyp' || box.type === 'moov' || SKIPPED_TOP_BOXES.has(box.type)) continue;
    if (box.type === 'moof') {
      const next = top[i + 1];
      if (!next || next.type !== 'mdat') {
        throw new Error(`moof at offset ${box.offset} is not immediately followed by mdat`);
      }
      pairs.push({ moof: box, mdat: next });
      i++;
      continue;
    }
    throw new Error(`unexpected top-level box "${box.type}" at offset ${box.offset}`);
  }
  if (pairs.length === 0) throw new Error('chunk contains no moof+mdat fragment pairs');
  return pairs;
}

/**
 * Join in-memory fMP4 chunk buffers via binary ISOBMFF box concatenation with zero re-encoding.
 * Throws if chunks are incompatible or malformed.
 */
export function joinFmp4Buffers(buffers: Buffer[]): { buffer: Buffer; fragmentsJoined: number; totalDurationTicks: bigint; timescale: number } {
  if (buffers.length === 0) throw new Error('no fMP4 chunks provided');
  const metas = buffers.map((b) => inspectFmp4Buffer(b));
  const compat = checkFmp4Compatibility(metas);
  if (!compat.compatible) throw new Error(`incompatible fMP4 chunks: ${compat.reason}`);

  const outParts: Buffer[] = [];
  // Write ftyp + moov from chunk 0
  const m0 = metas[0];
  outParts.push(buffers[0].subarray(m0.ftyp.offset, m0.ftyp.offset + m0.ftyp.size));
  outParts.push(buffers[0].subarray(m0.moov.offset, m0.moov.offset + m0.moov.size));

  let seq = 1;
  let runningDecodeTime = 0n;
  let fragmentsJoined = 0;

  for (let c = 0; c < buffers.length; c++) {
    const buf = buffers[c];
    const trexDur = metas[c].track.defaultSampleDuration;
    const pairs = extractFragmentPairs(buf);
    let chunkOrigBase: bigint | null = null;
    const chunkStartDts = runningDecodeTime;
    let chunkEndDts = runningDecodeTime;

    for (const pair of pairs) {
      // First peek original tfdt via rewrite with tentative time, or compute directly:
      const peek = rewriteMoof(buf, pair.moof, seq, runningDecodeTime, trexDur);
      if (chunkOrigBase === null) chunkOrigBase = peek.origDecodeTime;
      const targetDts = chunkStartDts + (peek.origDecodeTime - chunkOrigBase);
      const finalMoof = targetDts === runningDecodeTime ? peek.moof : rewriteMoof(buf, pair.moof, seq, targetDts, trexDur).moof;
      outParts.push(finalMoof);
      outParts.push(buf.subarray(pair.mdat.offset, pair.mdat.offset + pair.mdat.size));
      seq++;
      fragmentsJoined++;
      const endOfFrag = targetDts + peek.duration;
      if (endOfFrag > chunkEndDts) chunkEndDts = endOfFrag;
      runningDecodeTime = endOfFrag;
    }
    runningDecodeTime = chunkEndDts;
  }

  return {
    buffer: Buffer.concat(outParts),
    fragmentsJoined,
    totalDurationTicks: runningDecodeTime,
    timescale: m0.track.timescale,
  };
}

/**
 * Join fMP4 chunk files on disk into `outFile` with zero video re-encoding.
 * Streams chunk-by-chunk through the clean-room binary box joiner; if stream parameters differ
 * (or box layout is unsupported) and `allowFallback` is true (default), falls back to the
 * ffmpeg concat demuxer (`-f concat -safe 0 -c copy`).
 */
export async function joinFmp4Chunks(
  chunkFiles: string[],
  outFile: string,
  opts: { allowFallback?: boolean } = {},
): Promise<Fmp4JoinResult> {
  if (chunkFiles.length === 0) throw new Error('joinFmp4Chunks: chunkFiles must not be empty');
  const allowFallback = opts.allowFallback ?? true;
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  // Fast single-chunk copy? Still strip mfra and validate, or run normal box stream (identical & fast).
  let fallbackReason: string | undefined;
  let fd: number | null = null;
  const tempOut = `${outFile}.${process.pid}.${Date.now()}.tmp`;

  try {
    // Pass 1: inspect header & verify compatibility across all chunks
    const metas: Fmp4ChunkMeta[] = [];
    let firstBuf: Buffer | null = null;
    for (let i = 0; i < chunkFiles.length; i++) {
      const buf = fs.readFileSync(chunkFiles[i]);
      if (i === 0) firstBuf = buf;
      metas.push(inspectFmp4Buffer(buf));
    }
    const compat = checkFmp4Compatibility(metas);
    if (!compat.compatible) {
      throw new Error(compat.reason ?? 'incompatible fMP4 chunks');
    }

    // Pass 2: stream ftyp + moov from chunk 0, then rewrite & stream each chunk's moof+mdat
    fd = fs.openSync(tempOut, 'w');
    const m0 = metas[0];
    fs.writeSync(fd, firstBuf!.subarray(m0.ftyp.offset, m0.ftyp.offset + m0.ftyp.size));
    fs.writeSync(fd, firstBuf!.subarray(m0.moov.offset, m0.moov.offset + m0.moov.size));

    let seq = 1;
    let runningDecodeTime = 0n;
    let fragmentsJoined = 0;

    for (let c = 0; c < chunkFiles.length; c++) {
      const buf = c === 0 ? firstBuf! : fs.readFileSync(chunkFiles[c]);
      const trexDur = metas[c].track.defaultSampleDuration;
      const pairs = extractFragmentPairs(buf);
      let chunkOrigBase: bigint | null = null;
      const chunkStartDts = runningDecodeTime;
      let chunkEndDts = runningDecodeTime;

      for (const pair of pairs) {
        const peek = rewriteMoof(buf, pair.moof, seq, runningDecodeTime, trexDur);
        if (chunkOrigBase === null) chunkOrigBase = peek.origDecodeTime;
        const targetDts = chunkStartDts + (peek.origDecodeTime - chunkOrigBase);
        const finalMoof = targetDts === runningDecodeTime ? peek.moof : rewriteMoof(buf, pair.moof, seq, targetDts, trexDur).moof;
        fs.writeSync(fd, finalMoof);
        fs.writeSync(fd, buf.subarray(pair.mdat.offset, pair.mdat.offset + pair.mdat.size));
        seq++;
        fragmentsJoined++;
        const endOfFrag = targetDts + peek.duration;
        if (endOfFrag > chunkEndDts) chunkEndDts = endOfFrag;
        runningDecodeTime = endOfFrag;
      }
      runningDecodeTime = chunkEndDts;
      if (c === 0) firstBuf = null; // allow GC
    }

    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tempOut, outFile);

    return {
      method: 'fmp4-box',
      outFile,
      chunksJoined: chunkFiles.length,
      fragmentsJoined,
      totalDurationTicks: runningDecodeTime,
      timescale: m0.track.timescale,
    };
  } catch (e) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
    }
    fs.rmSync(tempOut, { force: true });
    fallbackReason = (e as Error).message;
    if (!allowFallback) throw e;
  }

  // Safe fallback: ffmpeg concat demuxer (-c copy)
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const listFile = path.join(TMP_DIR, `fmp4-concat-${process.pid}-${Date.now()}.txt`);
  try {
    const lines = chunkFiles.map((f) => `file '${path.resolve(f).replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n';
    fs.writeFileSync(listFile, lines, 'utf8');
    await runOk(
      FFMPEG,
      [
        '-v', 'error', '-y',
        '-f', 'concat', '-safe', '0',
        '-i', listFile,
        '-c', 'copy',
        '-movflags', '+faststart',
        outFile,
      ],
      'ffmpeg concat fallback',
    );
    return {
      method: 'ffmpeg-concat',
      outFile,
      chunksJoined: chunkFiles.length,
      fragmentsJoined: 0,
      totalDurationTicks: 0n,
      timescale: 0,
      fallbackReason,
    };
  } finally {
    fs.rmSync(listFile, { force: true });
  }
}
