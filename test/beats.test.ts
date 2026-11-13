// ave beats: tempo, first downbeat, the strongest hit — on a generated beat track whose answers are known.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makePlaceholders } from '../src/server/placeholders.ts';
import { analyzeBeats, decodeMono } from '../src/server/beats.ts';
import { TMP_DIR } from '../src/server/paths.ts';

test('beats: a 128 BPM track with a hit on beat 16 — tempo, downbeat at 0, the hit, deterministic; noise has low confidence', async () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'beats-')));
  await makePlaceholders(dir, [{ file: 'm.mp3', kind: 'music', duration: 12, bpm: 128, hitAt: 7.5 }]);
  const x = await decodeMono(path.join(dir, 'm.mp3'));
  const a = analyzeBeats(x);
  assert.equal(a.bpm, 128);
  assert.ok(a.beatOffset < 0.02, `first downbeat ${a.beatOffset}`);
  assert.ok(a.confidence > 0.6, `confidence ${a.confidence}`);
  assert.ok(Math.abs(a.beats[16] - 7.5) < 0.03, `beat 16 at ${a.beats[16]}`);
  assert.ok(Math.abs(a.accents[0].time - 7.5) < 0.03 && a.accents[0].beat === 16, JSON.stringify(a.accents[0]));
  assert.deepEqual(a.project, { bpm: 128, beatOffset: a.beatOffset, markers: { ...a.project.markers, hit: '16b' } });
  assert.deepEqual(analyzeBeats(x), a, 'the same sound gives the same numbers');
  // noise: no beat to speak of
  const noise = path.join(dir, 'noise.wav');
  assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=6:c=pink:a=0.5:seed=3', noise], { windowsHide: true }).status, 0);
  assert.ok(analyzeBeats(await decodeMono(noise)).confidence < 0.35);
});

test('beats: the last strong hit and its tail (holds, 20 dB down, silent); --accents sets the count', () => {
  // kicks at 120 BPM over a quiet pad for 6 s, then a big hit on beat 12 (6.0 s) ringing out (τ 0.6 s)
  const R = 22050;
  const x = new Float32Array(10 * R);
  let seed = 7;
  const noise = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (let i = 0; i < 6 * R; i++) x[i] = 0.03 * Math.sin((2 * Math.PI * 220 * i) / R);
  for (let b = 0; b < 12; b++) {
    const s0 = Math.round(b * 0.5 * R);
    for (let i = 0; i < 0.3 * R; i++) x[s0 + i] += 0.5 * Math.exp(-i / R / 0.08) * Math.sin((2 * Math.PI * 60 * i) / R);
  }
  for (let i = 0; i < 4 * R; i++) {
    const t = i / R;
    const v = Math.sin(2 * Math.PI * 110 * t) + 0.6 * Math.sin(2 * Math.PI * 165 * t) + 0.4 * noise() * Math.exp(-t / 0.05);
    x[6 * R + i] = 0.45 * Math.exp(-t / 0.6) * v;
  }
  const a = analyzeBeats(x, { accents: 3 });
  assert.equal(a.accents.length, 3);
  const e = a.ending;
  assert.ok(e.lastHit && Math.abs(e.lastHit.time - 6) < 0.03 && e.lastHit.beat === 12, JSON.stringify(e));
  // an exponential ring-out loses 8.69 dB per τ: 3 dB after ~0.2 s, 20 dB after 1.38 s, 50 dB after 3.45 s
  assert.ok(e.decay > 6.1 && e.decay < 6.5, `decay ${e.decay}`);
  assert.ok(e.quiet !== null && e.quiet > 7.2 && e.quiet < 7.6, `quiet ${e.quiet}`);
  assert.ok(e.silence !== null && e.silence > 9.2 && e.silence < 9.7, `silence ${e.silence}`);
  assert.equal(a.project.markers.lastHit, '12b');
  // cut off while the hit still rings: no quiet, no silence
  const cut = analyzeBeats(x.subarray(0, Math.round(6.6 * R))).ending;
  assert.equal(cut.quiet, null);
  assert.equal(cut.silence, null);
});
