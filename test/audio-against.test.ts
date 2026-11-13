// ave audio: a short clip's loudest moment against the rest of the mix (how loud an effect sits over the
// music), and the per-track maximum momentary / short-term loudness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { analyzeAudio, wavFromFloat, SAMPLE_RATE } from '../src/server/audio.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { TMP_DIR } from '../src/server/paths.ts';

function tone(seconds: number, amp: number, freq = 997): Float32Array {
  const n = Math.round(seconds * SAMPLE_RATE);
  const x = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) x[2 * i] = x[2 * i + 1] = amp * Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE);
  return x;
}

test('audio: an effect 3 dB under the music measures -3 LU against the rest; a voice line alone has no rest', async () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'against-')));
  fs.writeFileSync(path.join(dir, 'music.wav'), wavFromFloat(tone(6, 0.2)));
  fs.writeFileSync(path.join(dir, 'hit.wav'), wavFromFloat(tone(1, 0.2 * Math.pow(10, -3 / 20))));
  fs.writeFileSync(
    path.join(dir, 'p.json'),
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 320, height: 180, fps: 30 },
      tracks: [
        { id: 'music', type: 'audio', clips: [{ id: 'bed', type: 'audio', src: 'music.wav', start: 0, duration: 4 }] },
        {
          id: 'sfx',
          type: 'audio',
          clips: [
            { id: 'hit', type: 'audio', src: 'hit.wav', start: 2, duration: 1 },
            { id: 'late', type: 'audio', src: 'hit.wav', start: 4.5, duration: 1 },
          ],
        },
      ],
    }),
  );
  const load = await loadProject(path.join(dir, 'p.json'));
  assert.ok(load.ok, JSON.stringify(load.issues));
  const a = await analyzeAudio(load.project!);
  const r = a!.report;
  const hit = r.clips.find((c) => c.id === 'hit')!.against!;
  assert.ok(hit && Math.abs(hit.relative! - -3) < 0.3, JSON.stringify(hit));
  assert.ok(hit.at > 2 && hit.at < 3, `at ${hit.at}`);
  // after the music ends: nothing to compare with
  const late = r.clips.find((c) => c.id === 'late')!.against!;
  assert.equal(late.rest, null);
  assert.equal(late.relative, null);
  // the 4 s bed is short enough to be measured too; per-track maxima are there
  const music = r.tracks.find((t) => t.id === 'music')!;
  assert.ok(music.momentaryMax !== null && music.shortTermMax !== null && Math.abs(music.momentaryMax - music.shortTermMax) < 0.5, JSON.stringify(music));
  fs.rmSync(dir, { recursive: true, force: true });
});
