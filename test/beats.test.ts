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
