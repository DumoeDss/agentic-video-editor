// ave doctor: the optional tools outside ave are reported, never a failure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { onPath } from '../src/server/external-tools.ts';

test('doctor: Python, Blender and an image-generator CLI are optional (info, never fail), with a feature line each', () => {
  assert.equal(onPath('surely-no-such-tool-xyz'), null);
  assert.ok(onPath('node'), 'node itself is on PATH');
  const r = spawnSync(process.execPath, [path.resolve('ave.mjs'), 'doctor', '--json', '--no-browser'], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  const j = JSON.parse(r.stdout);
  for (const id of ['python', 'blender', 'image-generator']) {
    const c = j.checks.find((x: { id: string }) => x.id === id);
    assert.ok(c, `check ${id}`);
    assert.equal(c.status, 'info');
    assert.match(c.detail, /^optional: /);
  }
  assert.ok('optional: 3D image sequences (Blender)' in j.features);
  assert.ok('optional: Python + faster-whisper (speech-to-text for scripts of your own; no ave command uses it)' in j.features);
});
