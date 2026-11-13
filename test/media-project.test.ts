// frame / audio / scope take a media file in place of a project: it is wrapped in a project of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isMediaArg, mediaProject } from '../src/server/media-project.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { TMP_DIR } from '../src/server/paths.ts';

test('a media file as a project: a video at its own size, fps and length; a sound with a frame as long as it', async () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'media-')));
  const mp4 = path.join(dir, 'clip.mp4');
  const wav = path.join(dir, 'song.wav');
  const ff = (args: string[]) => assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { windowsHide: true }).status, 0);
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=2', '-pix_fmt', 'yuv420p', mp4]);
  ff(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1.5', wav]);
  assert.ok(isMediaArg(mp4) && isMediaArg(wav));
  assert.ok(!isMediaArg('film.json') && !isMediaArg(path.join(dir, 'missing.mp4')));
  const v = await mediaProject(mp4);
  const pv = await loadProject(v.file);
  assert.ok(pv.ok, JSON.stringify(pv.issues));
  assert.deepEqual([v.kind, pv.project!.width, pv.project!.height, pv.project!.fps, pv.project!.frameCount], ['video', 320, 180, 25, 50]);
  const a = await mediaProject(wav);
  const pa = await loadProject(a.file);
  assert.ok(pa.ok, JSON.stringify(pa.issues));
  assert.equal(a.kind, 'audio');
  assert.ok(Math.abs(pa.project!.duration - 1.5) < 0.05, `the project is as long as the sound: ${pa.project!.duration}`);
});
