import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { check, fakeHtml } from './helpers.ts';
import { planChunks } from '../src/core/chunk-plan.ts';
import {
  checkFmp4Compatibility,
  inspectFmp4Buffer,
  joinFmp4Chunks,
  parseBoxes,
} from '../src/server/fmp4-join.ts';
import {
  hasChunk,
  lookupChunk,
  muxJoinedVideoWithAudio,
  resolveChunkPlanWithCache,
  spawnFmp4ChunkEncoder,
  storeChunkAtomic,
  tempChunkPath,
} from '../src/server/chunk-cache.ts';
import { KINDS, cacheStatus, maintainChunksCache } from '../src/server/cache.ts';
import { FFMPEG, FFPROBE, runOk } from '../src/server/ffmpeg.ts';
import { rgbaToI420 } from '../src/render/yuv.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { renderLoadedProject } from '../src/cli/commands/render.ts';

function mkTmp(prefix = 'ave-chunk-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function solidI420Frame(w: number, h: number, r: number, g: number, b: number): Buffer {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = 255;
  }
  return Buffer.from(rgbaToI420(rgba, w, h));
}

async function encodeSolidChunk(opts: {
  outFile: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  rgb: [number, number, number];
  crf?: string;
  preset?: string;
}): Promise<void> {
  const frameBuf = solidI420Frame(opts.width, opts.height, opts.rgb[0], opts.rgb[1], opts.rgb[2]);
  const enc = spawnFmp4ChunkEncoder({
    width: opts.width,
    height: opts.height,
    fps: opts.fps,
    crf: opts.crf ?? '24',
    preset: opts.preset ?? 'ultrafast',
    outFile: opts.outFile,
  });
  for (let i = 0; i < opts.frames; i++) {
    if (!enc.stdin.write(frameBuf)) {
      await new Promise<void>((r) => enc.stdin.once('drain', () => r()));
    }
  }
  enc.stdin.end();
  const code = await enc.done;
  assert.equal(code, 0, `ffmpeg chunk encode failed: ${enc.getStderr()}`);
}

const defaultPlanOpts = {
  width: 1920,
  height: 1080,
  scale: 1,
  crf: '18',
  preset: 'medium',
  engineVersion: '2.0.0:test',
  assetFingerprint: (a: { id: string; version: string; kind: string }) => ({ id: a.id, version: a.version, kind: a.kind }),
};

// ------------------------------------------------------------------ 1. Chunk Planner

test('chunk planner: splits at cut boundaries and enforces maxChunkSec', () => {
  const { project, errors } = check({
    schemaVersion: 1,
    canvas: { width: 1920, height: 1080, fps: 30 },
    duration: 7,
    tracks: [
      {
        id: 'bg',
        type: 'visual',
        clips: [
          { id: 'c1', type: 'color', color: '#112233', start: 0, end: 5 },
          { id: 'c2', type: 'color', color: '#332211', start: 5, end: 7 },
        ],
      },
      {
        id: 'overlay',
        type: 'visual',
        clips: [{ id: 't1', type: 'text', text: 'hello', start: 1, end: 3.5, fontSize: 48, color: '#ffffff' }],
      },
    ],
  });
  assert.deepEqual(errors, []);
  assert.ok(project);

  const plan = planChunks(project, { ...defaultPlanOpts, maxChunkSec: 2.0 });
  // Cut boundaries inside (0, 210): 30 (t1 start), 105 (t1 end), 150 (c1 end / c2 start)
  assert.deepEqual(plan.cutFrames, [30, 105, 150]);
  // Segments:
  // [0, 30) -> 30f
  // [30, 105) -> 75f -> split at max 60f -> [30, 90), [90, 105)
  // [105, 150) -> 45f
  // [150, 210) -> 60f
  assert.deepEqual(
    plan.chunks.map((c) => [c.startFrame, c.endFrame]),
    [
      [0, 30],
      [30, 90],
      [90, 105],
      [105, 150],
      [150, 210],
    ],
  );
  assert.equal(plan.chunks.every((c) => c.frameCount <= 60), true);
  assert.equal(plan.chunks.every((c) => c.cacheable), true);
  assert.equal(plan.chunks.every((c) => /^[0-9a-f]{64}$/.test(c.hash)), true);
});

test('chunk planner: local-time normalization yields identical hash when untouched scene shifts in time', () => {
  const sceneB = { id: 'sceneB', type: 'text', text: 'Stable Scene', fontSize: 64, color: '#ffffff', position: [{ t: 0, v: [100, 100] }, { t: 2, v: [500, 100] }] };

  const p1 = check({
    schemaVersion: 1,
    canvas: { width: 1280, height: 720, fps: 30 },
    duration: 4,
    tracks: [
      {
        id: 'main',
        type: 'visual',
        clips: [
          { id: 'intro', type: 'color', color: '#111111', start: 0, end: 2 },
          { ...sceneB, start: 2, end: 4 },
        ],
      },
    ],
  }).project!;

  // Insert a 3s intro instead of 2s, shifting sceneB from [2, 4) to [3, 5)
  const p2 = check({
    schemaVersion: 1,
    canvas: { width: 1280, height: 720, fps: 30 },
    duration: 5,
    tracks: [
      {
        id: 'main',
        type: 'visual',
        clips: [
          { id: 'intro', type: 'color', color: '#222222', start: 0, end: 3 },
          { ...sceneB, start: 3, end: 5 },
        ],
      },
    ],
  }).project!;

  const plan1 = planChunks(p1, { ...defaultPlanOpts, width: 1280, height: 720 });
  const plan2 = planChunks(p2, { ...defaultPlanOpts, width: 1280, height: 720 });

  const chunkB1 = plan1.chunks.find((c) => c.activeClipIds.includes('sceneB'))!;
  const chunkB2 = plan2.chunks.find((c) => c.activeClipIds.includes('sceneB'))!;
  assert.ok(chunkB1 && chunkB2);
  assert.equal(chunkB1.startFrame, 60);
  assert.equal(chunkB2.startFrame, 90);
  assert.equal(chunkB1.hash, chunkB2.hash, 'shifted scene with identical local timeline must hit cache');
});

test('chunk planner: invalidates only edited chunks and reacts to crf/preset/engineVersion/media fingerprint', () => {
  const mk = (textB: string) =>
    check({
      schemaVersion: 1,
      canvas: { width: 1280, height: 720, fps: 30 },
      duration: 4,
      tracks: [
        {
          id: 'main',
          type: 'visual',
          clips: [
            { id: 'a', type: 'video', src: 'clip.mp4', start: 0, end: 2 },
            { id: 'b', type: 'text', text: textB, start: 2, end: 4, fontSize: 48, color: '#ffffff' },
          ],
        },
      ],
    }).project!;

  const plan1 = planChunks(mk('v1'), { ...defaultPlanOpts, width: 1280, height: 720 });
  const plan2 = planChunks(mk('v2'), { ...defaultPlanOpts, width: 1280, height: 720 });
  assert.equal(plan1.chunks[0].hash, plan2.chunks[0].hash, 'untouched chunk 0 keeps hash');
  assert.notEqual(plan1.chunks[1].hash, plan2.chunks[1].hash, 'edited chunk 1 hash changes');

  const planCrf = planChunks(mk('v1'), { ...defaultPlanOpts, width: 1280, height: 720, crf: '24' });
  assert.notEqual(plan1.chunks[0].hash, planCrf.chunks[0].hash, 'CRF change invalidates hash');

  const planEng = planChunks(mk('v1'), { ...defaultPlanOpts, width: 1280, height: 720, engineVersion: '2.0.1:other' });
  assert.notEqual(plan1.chunks[0].hash, planEng.chunks[0].hash, 'engineVersion change invalidates hash');

  const planAsset = planChunks(mk('v1'), {
    ...defaultPlanOpts,
    width: 1280,
    height: 720,
    assetFingerprint: (a) => ({ id: a.id, version: 'v2-changed', kind: a.kind }),
  });
  assert.notEqual(plan1.chunks[0].hash, planAsset.chunks[0].hash, 'media fingerprint change invalidates video chunk');
  assert.equal(plan1.chunks[1].hash, planAsset.chunks[1].hash, 'text chunk without media stays cached');
});

test('chunk planner: conservatively marks html, module, and motionTrail chunks uncacheable', () => {
  fakeHtml.set('card.html', '<!doctype html><html><body><div>hi</div></body></html>');
  const { project, errors } = check({
    schemaVersion: 1,
    canvas: { width: 1280, height: 720, fps: 30 },
    duration: 8,
    tracks: [
      {
        id: 'main',
        type: 'visual',
        clips: [
          { id: 'safe', type: 'color', color: '#102030', start: 0, end: 2 },
          { id: 'htmlClip', type: 'html', src: 'card.html', start: 2, end: 4 },
          { id: 'modClip', type: 'module', src: 'fx.mjs', start: 4, end: 6 },
          {
            id: 'trailClip',
            type: 'shape',
            shape: 'ellipse',
            size: [120, 120],
            fill: '#ff0000',
            start: 6,
            end: 8,
            filters: [{ type: 'motionTrail', count: 5, interval: 0.04, decay: 0.5 }],
          },
        ],
      },
    ],
  });
  assert.deepEqual(errors, []);
  assert.ok(project);

  const plan = planChunks(project, { ...defaultPlanOpts, width: 1280, height: 720 });
  assert.equal(plan.chunks.length, 4);
  assert.equal(plan.chunks[0].cacheable, true);
  assert.equal(plan.chunks[1].cacheable, false);
  assert.match(plan.chunks[1].uncacheableReasons.join(';'), /html/);
  assert.equal(plan.chunks[2].cacheable, false);
  assert.match(plan.chunks[2].uncacheableReasons.join(';'), /module/);
  assert.equal(plan.chunks[3].cacheable, false);
  assert.match(plan.chunks[3].uncacheableReasons.join(';'), /motionTrail/);
});

test('chunk planner: absolute-frame grain effect binds startFrame so time shift invalidates', () => {
  const mk = (offset: number) =>
    check({
      schemaVersion: 1,
      canvas: { width: 640, height: 360, fps: 30 },
      duration: offset + 2,
      tracks: [
        {
          id: 'main',
          type: 'visual',
          clips: [
            {
              id: 'grainy',
              type: 'color',
              color: '#445566',
              start: offset,
              end: offset + 2,
              filters: [{ type: 'grain', amount: 0.2 }],
            },
          ],
        },
      ],
    }).project!;

  const p0 = planChunks(mk(0), { ...defaultPlanOpts, width: 640, height: 360 });
  const p1 = planChunks(mk(1), { ...defaultPlanOpts, width: 640, height: 360 });
  const c0 = p0.chunks.find((c) => c.activeClipIds.includes('grainy'))!;
  const c1 = p1.chunks.find((c) => c.activeClipIds.includes('grainy'))!;
  assert.equal(c0.cacheable, true);
  assert.equal(c1.cacheable, true);
  assert.notEqual(c0.hash, c1.hash, 'grain uses absolute frame so shifted chunk must not collide');
});

// ------------------------------------------------------------------ 2. Binary fMP4 Joiner

test('fmp4-join: concatenates 3 fMP4 chunks with zero re-encoding, monotonic tfdt, no mfra, and exact frames', async () => {
  const dir = mkTmp('ave-fmp4-join-');
  try {
    const c1 = path.join(dir, 'c1.m4s');
    const c2 = path.join(dir, 'c2.m4s');
    const c3 = path.join(dir, 'c3.m4s');
    const joined = path.join(dir, 'joined.mp4');

    // 15f red + 30f green + 15f blue = 60 frames (2.0s @ 30fps)
    await encodeSolidChunk({ outFile: c1, width: 160, height: 90, fps: 30, frames: 15, rgb: [220, 20, 20] });
    await encodeSolidChunk({ outFile: c2, width: 160, height: 90, fps: 30, frames: 30, rgb: [20, 210, 20] });
    await encodeSolidChunk({ outFile: c3, width: 160, height: 90, fps: 30, frames: 15, rgb: [20, 40, 220] });

    const metas = [c1, c2, c3].map((f) => inspectFmp4Buffer(fs.readFileSync(f)));
    assert.equal(metas[0].track.codec, 'avc1');
    assert.equal(metas[0].track.width, 160);
    assert.equal(metas[0].track.height, 90);
    assert.ok(metas[0].track.avcC && metas[0].track.avcC.length > 8);
    assert.deepEqual(checkFmp4Compatibility(metas), { compatible: true });

    const res = await joinFmp4Chunks([c1, c2, c3], joined, { allowFallback: false });
    assert.equal(res.method, 'fmp4-box');
    assert.equal(res.chunksJoined, 3);
    assert.ok(res.fragmentsJoined >= 3);
    assert.ok(res.totalDurationTicks > 0n);

    // Inspect joined binary box structure directly
    const outBuf = fs.readFileSync(joined);
    const topBoxes = parseBoxes(outBuf);
    assert.equal(topBoxes[0].type, 'ftyp');
    assert.equal(topBoxes[1].type, 'moov');
    assert.equal(topBoxes.some((b) => b.type === 'mfra'), false, 'mfra must be stripped');

    const moofs = topBoxes.filter((b) => b.type === 'moof');
    assert.equal(moofs.length, res.fragmentsJoined);

    let prevSeq = 0;
    let prevDts = -1n;
    for (const moof of moofs) {
      const children = parseBoxes(outBuf, moof.dataOffset, moof.offset + moof.size);
      const mfhd = children.find((b) => b.type === 'mfhd')!;
      const seq = outBuf.readUInt32BE(mfhd.dataOffset + 4);
      assert.equal(seq, prevSeq + 1, 'mfhd sequence_number must be strictly monotonic');
      prevSeq = seq;

      const traf = children.find((b) => b.type === 'traf')!;
      const tfdt = parseBoxes(outBuf, traf.dataOffset, traf.offset + traf.size).find((b) => b.type === 'tfdt')!;
      const ver = outBuf[tfdt.dataOffset];
      const dts = ver === 1 ? outBuf.readBigUInt64BE(tfdt.dataOffset + 4) : BigInt(outBuf.readUInt32BE(tfdt.dataOffset + 4));
      assert.ok(dts > prevDts, `tfdt baseMediaDecodeTime (${dts}) must strictly increase after ${prevDts}`);
      prevDts = dts;
    }

    // Verify with ffprobe: exact 60 frames, 160x90, h264
    const probe = await runOk(
      FFPROBE,
      ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height,nb_read_frames', '-of', 'json', joined],
      'ffprobe joined fmp4',
    );
    const info = JSON.parse(probe.stdout.toString('utf8')).streams[0];
    assert.equal(info.codec_name, 'h264');
    assert.equal(info.width, 160);
    assert.equal(info.height, 90);
    assert.equal(Number(info.nb_read_frames), 60);

    // Decode all 60 frames as raw RGB24 and verify color of frame 2 (red), frame 25 (green), frame 55 (blue)
    const dec = await runOk(
      FFMPEG,
      ['-v', 'error', '-i', joined, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
      'decode joined fmp4',
    );
    const frameSize = 160 * 90 * 3;
    assert.equal(dec.stdout.length, 60 * frameSize);
    const sampleCenter = (frameIdx: number) => {
      const off = frameIdx * frameSize + (45 * 160 + 80) * 3;
      return [dec.stdout[off], dec.stdout[off + 1], dec.stdout[off + 2]];
    };
    const [r0, g0, b0] = sampleCenter(2);
    assert.ok(r0 > 180 && g0 < 60 && b0 < 60, `frame 2 should be red, got [${r0},${g0},${b0}]`);
    const [r1, g1, b1] = sampleCenter(25);
    assert.ok(g1 > 170 && r1 < 60 && b1 < 60, `frame 25 should be green, got [${r1},${g1},${b1}]`);
    const [r2, g2, b2] = sampleCenter(55);
    assert.ok(b2 > 180 && r2 < 60 && g2 < 80, `frame 55 should be blue, got [${r2},${g2},${b2}]`);

    // Verify faststart remux with -c:v copy succeeds cleanly
    const finalMp4 = path.join(dir, 'final.mp4');
    await muxJoinedVideoWithAudio({ joinedVideoFile: joined, audioFile: null, outFile: finalMp4, preview: true });
    assert.ok(fs.statSync(finalMp4).size > 500);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fmp4-join: detects incompatible avcC/dimensions and falls back to ffmpeg concat safely', async () => {
  const dir = mkTmp('ave-fmp4-fallback-');
  try {
    const a = path.join(dir, 'a.m4s');
    const b = path.join(dir, 'b.m4s');
    const out = path.join(dir, 'fallback.mp4');

    await encodeSolidChunk({ outFile: a, width: 160, height: 90, fps: 30, frames: 10, rgb: [200, 30, 30] });
    await encodeSolidChunk({ outFile: b, width: 320, height: 180, fps: 30, frames: 10, rgb: [30, 30, 200] });

    const compat = checkFmp4Compatibility([
      inspectFmp4Buffer(fs.readFileSync(a)),
      inspectFmp4Buffer(fs.readFileSync(b)),
    ]);
    assert.equal(compat.compatible, false);
    assert.match(compat.reason ?? '', /dimensions/);

    await assert.rejects(() => joinFmp4Chunks([a, b], out, { allowFallback: false }), /dimensions/);

    const res = await joinFmp4Chunks([a, b], out, { allowFallback: true });
    assert.equal(res.method, 'ffmpeg-concat');
    assert.ok(res.fallbackReason && res.fallbackReason.includes('dimensions'));
    assert.ok(fs.statSync(out).size > 500);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fmp4-join: handles multi-fragment chunks (multiple moof+mdat per chunk) with exact frame count', async () => {
  const dir = mkTmp('ave-fmp4-multifrag-');
  try {
    const c1 = path.join(dir, 'm1.m4s');
    const c2 = path.join(dir, 'm2.m4s');
    const joined = path.join(dir, 'joined-multi.mp4');

    // Force GOP=10 so each 25-frame chunk contains 3 moof fragments
    for (const [outFile, color] of [[c1, 'red'], [c2, 'blue']] as const) {
      await runOk(
        FFMPEG,
        [
          '-v', 'error', '-y',
          '-f', 'lavfi', '-i', `color=c=${color}:s=160x90:r=30`,
          '-frames:v', '25',
          '-pix_fmt', 'yuv420p',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-bf', '0', '-g', '10',
          '-movflags', '+empty_moov+default_base_moof+frag_keyframe',
          '-f', 'mp4', outFile,
        ],
        'encode multi-fragment chunk',
      );
    }

    const m1 = inspectFmp4Buffer(fs.readFileSync(c1));
    const m2 = inspectFmp4Buffer(fs.readFileSync(c2));
    assert.ok(m1.fragmentCount >= 2, `expected >=2 fragments in c1, got ${m1.fragmentCount}`);
    assert.ok(m2.fragmentCount >= 2, `expected >=2 fragments in c2, got ${m2.fragmentCount}`);

    const res = await joinFmp4Chunks([c1, c2], joined, { allowFallback: false });
    assert.equal(res.method, 'fmp4-box');
    assert.equal(res.fragmentsJoined, m1.fragmentCount + m2.fragmentCount);

    const probe = await runOk(
      FFPROBE,
      ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'json', joined],
      'ffprobe multi-frag joined',
    );
    assert.equal(Number(JSON.parse(probe.stdout.toString('utf8')).streams[0].nb_read_frames), 50);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ 3. Cache Storage & LRU Eviction

test('chunk-cache & cache.ts: atomic store, LRU touch-on-hit, eviction, and cacheStatus integration', async () => {
  assert.ok(KINDS.includes('chunks'), 'KINDS must include chunks');
  const status = cacheStatus();
  assert.ok(status.kinds.some((k) => k.kind === 'chunks'));
  assert.ok(status.chunks && typeof status.chunks.limit === 'number');

  const dir = mkTmp('ave-chunk-lru-');
  try {
    const mk = (hash: string, size: number, ageSec: number) => {
      const tmp = tempChunkPath(hash, dir);
      fs.writeFileSync(tmp, Buffer.alloc(size, 0x42));
      const committed = storeChunkAtomic(hash, tmp, dir);
      const t = new Date(Date.now() - ageSec * 1000);
      fs.utimesSync(committed, t, t);
      return committed;
    };

    const h1 = 'a'.repeat(64);
    const h2 = 'b'.repeat(64);
    const h3 = 'c'.repeat(64);
    mk(h1, 1000, 600); // oldest initially
    mk(h2, 1000, 400);
    mk(h3, 1000, 200);

    // Touch h1 via lookupChunk so h2 becomes the least-recently-used chunk!
    assert.equal(hasChunk(h1, dir), true);
    assert.ok(lookupChunk(h1, dir));

    // Prune with limit = 2000 bytes (target 90% = 1800 -> must evict h2 and h3, keeping freshly touched h1)
    const ev = await maintainChunksCache(2000, { dir, recentMs: 0 });
    assert.equal(ev.before, 3000);
    assert.ok(ev.after <= 1800, `expected after <= 1800, got ${ev.after}`);
    assert.equal(hasChunk(h1, dir), true, 'recently hit chunk h1 must survive LRU eviction');
    assert.equal(hasChunk(h2, dir), false, 'oldest unused chunk h2 must be evicted');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ 4. End-to-End Render with Chunk Cache

test('renderLoadedProject --chunk-cache: cold -> warm 100% hit -> partial edit incremental hit', { timeout: 180_000 }, async () => {
  const dir = mkTmp('ave-chunk-e2e-');
  const cacheDir = path.join(dir, 'chunks');
  try {
    const projFile = path.join(dir, 'project.json');
    const writeProj = (colorB: string) => {
      fs.writeFileSync(
        projFile,
        JSON.stringify({
          schemaVersion: 1,
          canvas: { width: 320, height: 180, fps: 15 },
          duration: 3,
          tracks: [
            {
              id: 'bg',
              type: 'visual',
              clips: [
                { id: 'sceneA', type: 'color', color: '#aa2222', start: 0, end: 1.5 },
                { id: 'sceneB', type: 'color', color: colorB, start: 1.5, end: 3 },
              ],
            },
          ],
        }),
      );
    };

    const baseOpts = {
      preview: true,
      scale: 1,
      from: 0,
      to: 45,
      crf: '28',
      preset: 'ultrafast',
      noAudio: true,
      parallel: 1,
      noDaemon: true,
      stall: 60,
      quiet: true,
      chunkCache: true,
      maxChunkSec: 2.0,
      chunkCacheDir: cacheDir,
    };

    // Run 1: cold cache -> 2 chunks rendered, 0 hit
    writeProj('#2222aa');
    const load1 = await loadProject(projFile);
    assert.equal(load1.ok, true);
    const out1 = path.join(dir, 'out1.mp4');
    const r1 = await renderLoadedProject(load1, { ...baseOpts, outFile: out1 });
    assert.equal(r1.chunkCache, true);
    assert.equal(r1.chunksTotal, 2);
    assert.equal(r1.chunksHit, 0);
    assert.equal(r1.chunksRendered, 2);
    assert.equal(r1.joinMethod, 'fmp4-box');
    assert.ok(fs.statSync(out1).size > 500);

    // Run 2: identical project -> 2/2 hit, 0 rendered, 0 browsers launched
    const out2 = path.join(dir, 'out2.mp4');
    const r2 = await renderLoadedProject(load1, { ...baseOpts, outFile: out2 });
    assert.equal(r2.chunksTotal, 2);
    assert.equal(r2.chunksHit, 2);
    assert.equal(r2.chunksRendered, 0);
    assert.equal(r2.warmBrowsers, 0);
    assert.equal(r2.joinMethod, 'fmp4-box');

    // Run 3: edit ONLY sceneB -> 1/2 hit (sceneA reused), 1 rendered (sceneB)
    writeProj('#22aa22');
    const load3 = await loadProject(projFile);
    assert.equal(load3.ok, true);
    const out3 = path.join(dir, 'out3.mp4');
    const r3 = await renderLoadedProject(load3, { ...baseOpts, outFile: out3 });
    assert.equal(r3.chunksTotal, 2);
    assert.equal(r3.chunksHit, 1);
    assert.equal(r3.chunksRendered, 1);
    assert.equal(r3.joinMethod, 'fmp4-box');

    // Verify final MP4 frame count via ffprobe
    const probe = await runOk(
      FFPROBE,
      ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,width,height', '-of', 'json', out3],
      'ffprobe rendered mp4',
    );
    const st = JSON.parse(probe.stdout.toString('utf8')).streams[0];
    assert.equal(Number(st.nb_read_frames), 45);
    assert.equal(st.width, 320);
    assert.equal(st.height, 180);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
