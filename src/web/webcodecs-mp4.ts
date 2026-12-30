// Clean, original pure-JS ISO-BMFF (MP4) muxer for WebCodecs VideoEncoder (H.264/HEVC) +
// AudioEncoder (AAC/Opus) output. Produces a standard playable .mp4 with ftyp + mdat + moov.

export interface Mp4VideoConfig {
  codec: 'avc' | 'hevc';
  width: number;
  height: number;
  fps?: number;
  /** Decoder configuration record bytes (avcC for H.264, hvcC for HEVC) from WebCodecs metadata. */
  description?: Uint8Array;
}

export interface Mp4AudioConfig {
  codec: 'aac' | 'opus';
  sampleRate: number;
  numberOfChannels: number;
  /** AudioSpecificConfig (for AAC) or OpusHead (for Opus) from WebCodecs metadata. */
  description?: Uint8Array;
}

export interface Mp4WriterOptions {
  video: Mp4VideoConfig;
  audio?: Mp4AudioConfig;
}

interface Sample {
  data: Uint8Array;
  timestampUs: number;
  durationUs: number;
  isKey: boolean;
  offset: number;
}

const VIDEO_TIMESCALE = 90000;
const MOVIE_TIMESCALE = 1000;

function u16(v: number): Uint8Array {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, v & 0xffff, false);
  return b;
}

function u32(v: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, false);
  return b;
}

function u64(v: number): Uint8Array {
  const b = new Uint8Array(8);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, Math.floor(v / 0x100000000) >>> 0, false);
  dv.setUint32(4, v >>> 0, false);
  return b;
}

function fourcc(s: string): Uint8Array {
  return new Uint8Array([s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3)]);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(...payload);
  return concat(u32(8 + body.byteLength), fourcc(type), body);
}

function fullBox(type: string, version: number, flags: number, ...payload: Uint8Array[]): Uint8Array {
  const vf = new Uint8Array([version & 0xff, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff]);
  return box(type, vf, ...payload);
}

/** Build minimal default AudioSpecificConfig (2 bytes, AAC-LC) when WebCodecs omits description. */
function defaultAacConfig(sampleRate: number, channels: number): Uint8Array {
  const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  let idx = rates.indexOf(sampleRate);
  if (idx < 0) idx = 3; // 48000
  const audioObjectType = 2; // AAC-LC
  const ch = Math.max(1, Math.min(7, channels));
  const b0 = ((audioObjectType << 3) | (idx >>> 1)) & 0xff;
  const b1 = (((idx & 1) << 7) | (ch << 3)) & 0xff;
  return new Uint8Array([b0, b1]);
}

/** Build MPEG-4 Elementary Stream Descriptor (esds) box for AAC. */
function buildEsdsBox(asc: Uint8Array, bitrate = 128000): Uint8Array {
  const dsi = concat(new Uint8Array([0x05, asc.byteLength]), asc);
  const decCfgBody = concat(
    new Uint8Array([0x40, 0x15, 0x00, 0x00, 0x00]), // MPEG-4 audio, audioStream, bufferSizeDB
    u32(bitrate), // maxBitrate
    u32(bitrate), // avgBitrate
    dsi,
  );
  const decCfg = concat(new Uint8Array([0x04, decCfgBody.byteLength]), decCfgBody);
  const slCfg = new Uint8Array([0x06, 0x01, 0x02]);
  const esBody = concat(new Uint8Array([0x00, 0x01, 0x00]), decCfg, slCfg);
  const esDesc = concat(new Uint8Array([0x03, esBody.byteLength]), esBody);
  return fullBox('esds', 0, 0, esDesc);
}

/** Build OpusSpecificBox (dOps) for Opus in MP4. */
function buildDopsBox(sampleRate: number, channels: number): Uint8Array {
  return box(
    'dOps',
    new Uint8Array([0, channels & 0xff]),
    u16(3840), // preSkip (80 ms at 48 kHz)
    u32(sampleRate),
    u16(0), // outputGain
    new Uint8Array([0]), // channelMappingFamily
  );
}

const UNITY_MATRIX = concat(
  u32(0x00010000), u32(0), u32(0),
  u32(0), u32(0x00010000), u32(0),
  u32(0), u32(0), u32(0x40000000),
);

function buildStts(samples: Sample[], timescale: number, defaultDurTicks: number): Uint8Array {
  const entries: Array<{ count: number; delta: number }> = [];
  for (let i = 0; i < samples.length; i++) {
    let durUs = samples[i].durationUs;
    if (durUs <= 0 && i + 1 < samples.length) durUs = samples[i + 1].timestampUs - samples[i].timestampUs;
    const delta = durUs > 0 ? Math.max(1, Math.round((durUs * timescale) / 1_000_000)) : defaultDurTicks;
    const last = entries[entries.length - 1];
    if (last && last.delta === delta) last.count++;
    else entries.push({ count: 1, delta });
  }
  const parts: Uint8Array[] = [u32(entries.length)];
  for (const e of entries) parts.push(u32(e.count), u32(e.delta));
  return fullBox('stts', 0, 0, ...parts);
}

function buildStss(samples: Sample[]): Uint8Array | null {
  const keys: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].isKey) keys.push(i + 1);
  }
  if (keys.length === 0 || keys.length === samples.length) return null;
  const parts: Uint8Array[] = [u32(keys.length)];
  for (const k of keys) parts.push(u32(k));
  return fullBox('stss', 0, 0, ...parts);
}

function buildStsc(): Uint8Array {
  // 1 sample per chunk for simplicity and exact per-sample offset addressing
  return fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));
}

function buildStsz(samples: Sample[]): Uint8Array {
  const parts: Uint8Array[] = [u32(0), u32(samples.length)];
  for (const s of samples) parts.push(u32(s.data.byteLength));
  return fullBox('stsz', 0, 0, ...parts);
}

function buildChunkOffsets(samples: Sample[]): Uint8Array {
  const needs64 = samples.some((s) => s.offset > 0xffffffff);
  if (needs64) {
    const parts: Uint8Array[] = [u32(samples.length)];
    for (const s of samples) parts.push(u64(s.offset));
    return fullBox('co64', 0, 0, ...parts);
  }
  const parts: Uint8Array[] = [u32(samples.length)];
  for (const s of samples) parts.push(u32(s.offset));
  return fullBox('stco', 0, 0, ...parts);
}

function buildDinf(): Uint8Array {
  const url = fullBox('url ', 0, 1);
  const dref = fullBox('dref', 0, 0, u32(1), url);
  return box('dinf', dref);
}

function totalDurationUs(samples: Sample[], fallbackStepUs: number): number {
  if (samples.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < samples.length; i++) {
    let d = samples[i].durationUs;
    if (d <= 0 && i + 1 < samples.length) d = samples[i + 1].timestampUs - samples[i].timestampUs;
    total += d > 0 ? d : fallbackStepUs;
  }
  return total;
}

export class Mp4Writer {
  private readonly videoCfg: Mp4VideoConfig;
  private readonly audioCfg?: Mp4AudioConfig;
  private videoDesc?: Uint8Array;
  private audioDesc?: Uint8Array;
  private readonly videoSamples: Sample[] = [];
  private readonly audioSamples: Sample[] = [];

  constructor(opts: Mp4WriterOptions) {
    this.videoCfg = { ...opts.video };
    this.videoDesc = opts.video.description ? new Uint8Array(opts.video.description) : undefined;
    if (opts.audio) {
      this.audioCfg = { ...opts.audio };
      this.audioDesc = opts.audio.description ? new Uint8Array(opts.audio.description) : undefined;
    }
  }

  addVideoSample(data: Uint8Array, timestampUs: number, durationUs: number, isKey: boolean, description?: Uint8Array): void {
    if (description && description.byteLength > 0 && !this.videoDesc) {
      this.videoDesc = new Uint8Array(description);
    }
    this.videoSamples.push({
      data: new Uint8Array(data),
      timestampUs,
      durationUs,
      isKey,
      offset: 0,
    });
  }

  addAudioSample(data: Uint8Array, timestampUs: number, durationUs: number, description?: Uint8Array): void {
    if (description && description.byteLength > 0 && !this.audioDesc) {
      this.audioDesc = new Uint8Array(description);
    }
    this.audioSamples.push({
      data: new Uint8Array(data),
      timestampUs,
      durationUs,
      isKey: true,
      offset: 0,
    });
  }

  finalize(): Uint8Array {
    const majorBrand = this.videoCfg.codec === 'hevc' ? 'hvc1' : 'avc1';
    const ftyp = box('ftyp', fourcc('isom'), u32(512), fourcc('isom'), fourcc('iso2'), fourcc(majorBrand), fourcc('mp41'));

    // Calculate total mdat payload size
    let mdatPayloadSize = 0;
    for (const s of this.videoSamples) mdatPayloadSize += s.data.byteLength;
    for (const s of this.audioSamples) mdatPayloadSize += s.data.byteLength;

    const useLargeMdat = mdatPayloadSize + 8 > 0xffffffff;
    const mdatHeaderSize = useLargeMdat ? 16 : 8;
    let cursor = ftyp.byteLength + mdatHeaderSize;

    // Assign exact byte offsets for every sample inside mdat
    const mdatChunks: Uint8Array[] = [];
    for (const s of this.videoSamples) {
      s.offset = cursor;
      cursor += s.data.byteLength;
      mdatChunks.push(s.data);
    }
    for (const s of this.audioSamples) {
      s.offset = cursor;
      cursor += s.data.byteLength;
      mdatChunks.push(s.data);
    }

    const mdatHeader = useLargeMdat
      ? concat(u32(1), fourcc('mdat'), u64(mdatPayloadSize + 16))
      : concat(u32(mdatPayloadSize + 8), fourcc('mdat'));

    const fps = this.videoCfg.fps && this.videoCfg.fps > 0 ? this.videoCfg.fps : 30;
    const videoDurUs = totalDurationUs(this.videoSamples, Math.round(1_000_000 / fps));
    const audioDurUs = this.audioCfg ? totalDurationUs(this.audioSamples, Math.round((1024 * 1_000_000) / this.audioCfg.sampleRate)) : 0;
    const movieDurMs = Math.max(1, Math.round((Math.max(videoDurUs, audioDurUs) * MOVIE_TIMESCALE) / 1_000_000));

    const traks: Uint8Array[] = [this.buildVideoTrack(1, videoDurUs, movieDurMs, fps)];
    const hasAudio = Boolean(this.audioCfg && this.audioSamples.length > 0);
    if (hasAudio) {
      traks.push(this.buildAudioTrack(2, audioDurUs, movieDurMs));
    }

    const mvhd = fullBox(
      'mvhd',
      0,
      0,
      u32(0), // creation_time
      u32(0), // modification_time
      u32(MOVIE_TIMESCALE),
      u32(movieDurMs),
      u32(0x00010000), // rate 1.0
      u16(0x0100), // volume 1.0
      new Uint8Array(10), // reserved
      UNITY_MATRIX,
      new Uint8Array(24), // pre_defined
      u32(hasAudio ? 3 : 2), // next_track_ID
    );

    const moov = box('moov', mvhd, ...traks);
    return concat(ftyp, mdatHeader, ...mdatChunks, moov);
  }

  private buildVideoTrack(trackId: number, durationUs: number, movieDurMs: number, fps: number): Uint8Array {
    const w = this.videoCfg.width;
    const h = this.videoCfg.height;
    const mdhdDur = Math.max(1, Math.round((durationUs * VIDEO_TIMESCALE) / 1_000_000));

    const tkhd = fullBox(
      'tkhd',
      0,
      0x000003, // enabled | in_movie
      u32(0),
      u32(0),
      u32(trackId),
      u32(0),
      u32(movieDurMs),
      new Uint8Array(8),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      UNITY_MATRIX,
      u32((w << 16) >>> 0),
      u32((h << 16) >>> 0),
    );

    const mdhd = fullBox(
      'mdhd',
      0,
      0,
      u32(0),
      u32(0),
      u32(VIDEO_TIMESCALE),
      u32(mdhdDur),
      u16(0x55c4), // 'und'
      u16(0),
    );

    const hdlr = fullBox(
      'hdlr',
      0,
      0,
      u32(0),
      fourcc('vide'),
      new Uint8Array(12),
      new TextEncoder().encode('VideoHandler\0'),
    );

    const vmhd = fullBox('vmhd', 0, 1, new Uint8Array(8));

    const codecBoxName = this.videoCfg.codec === 'hevc' ? 'hvc1' : 'avc1';
    const cfgBoxName = this.videoCfg.codec === 'hevc' ? 'hvcC' : 'avcC';
    const descBytes = this.videoDesc ?? new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x00, 0x01, 0x00, 0x00]);
    const cfgBox = box(cfgBoxName, descBytes);

    const visualSampleEntry = box(
      codecBoxName,
      new Uint8Array(6), // reserved
      u16(1), // data_reference_index
      new Uint8Array(16), // pre_defined + reserved
      u16(w),
      u16(h),
      u32(0x00480000), // horizresolution 72 dpi
      u32(0x00480000), // vertresolution 72 dpi
      u32(0),
      u16(1), // frame_count
      new Uint8Array(32), // compressorname
      u16(0x0018), // depth 24
      u16(0xffff), // pre_defined -1
      cfgBox,
    );

    const stsd = fullBox('stsd', 0, 0, u32(1), visualSampleEntry);
    const stts = buildStts(this.videoSamples, VIDEO_TIMESCALE, Math.max(1, Math.round(VIDEO_TIMESCALE / fps)));
    const stss = buildStss(this.videoSamples);
    const stsc = buildStsc();
    const stsz = buildStsz(this.videoSamples);
    const stco = buildChunkOffsets(this.videoSamples);

    const stblChildren = [stsd, stts, ...(stss ? [stss] : []), stsc, stsz, stco];
    const stbl = box('stbl', ...stblChildren);
    const minf = box('minf', vmhd, buildDinf(), stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    return box('trak', tkhd, mdia);
  }

  private buildAudioTrack(trackId: number, durationUs: number, movieDurMs: number): Uint8Array {
    const cfg = this.audioCfg!;
    const sr = cfg.sampleRate;
    const ch = cfg.numberOfChannels;
    const mdhdDur = Math.max(1, Math.round((durationUs * sr) / 1_000_000));

    const tkhd = fullBox(
      'tkhd',
      0,
      0x000003,
      u32(0),
      u32(0),
      u32(trackId),
      u32(0),
      u32(movieDurMs),
      new Uint8Array(8),
      u16(0),
      u16(0),
      u16(0x0100), // audio volume 1.0
      u16(0),
      UNITY_MATRIX,
      u32(0),
      u32(0),
    );

    const mdhd = fullBox(
      'mdhd',
      0,
      0,
      u32(0),
      u32(0),
      u32(sr),
      u32(mdhdDur),
      u16(0x55c4),
      u16(0),
    );

    const hdlr = fullBox(
      'hdlr',
      0,
      0,
      u32(0),
      fourcc('soun'),
      new Uint8Array(12),
      new TextEncoder().encode('SoundHandler\0'),
    );

    const smhd = fullBox('smhd', 0, 0, new Uint8Array(4));

    const sampleEntryName = cfg.codec === 'opus' ? 'Opus' : 'mp4a';
    const extraBox =
      cfg.codec === 'opus'
        ? buildDopsBox(sr, ch)
        : buildEsdsBox(this.audioDesc && this.audioDesc.byteLength > 0 ? this.audioDesc : defaultAacConfig(sr, ch));

    const audioSampleEntry = box(
      sampleEntryName,
      new Uint8Array(6),
      u16(1), // data_reference_index
      new Uint8Array(8), // reserved
      u16(ch),
      u16(16), // sampleSize
      u32(0), // pre_defined + reserved
      u32((sr << 16) >>> 0),
      extraBox,
    );

    const stsd = fullBox('stsd', 0, 0, u32(1), audioSampleEntry);
    const stts = buildStts(this.audioSamples, sr, cfg.codec === 'opus' ? 960 : 1024);
    const stsc = buildStsc();
    const stsz = buildStsz(this.audioSamples);
    const stco = buildChunkOffsets(this.audioSamples);

    const stbl = box('stbl', stsd, stts, stsc, stsz, stco);
    const minf = box('minf', smhd, buildDinf(), stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    return box('trak', tkhd, mdia);
  }
}
