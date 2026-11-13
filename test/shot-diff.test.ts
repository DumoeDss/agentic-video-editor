// The manual's screenshot check (scripts/shot-diff.ts): a small new button is a change, the same
// interface encoded again is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { shotDiff } from '../scripts/shot-diff.ts';
import { TMP_DIR } from '../src/server/paths.ts';

test('shot diff: a 48×24 px button on a 1600×900 screenshot is found; re-encoding the same picture is not a change', () => {
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'shotdiff-')));
  const ff = (args: string[]) => assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { windowsHide: true }).status, 0);
  const ui = 'color=c=0x1c212b:s=1600x900,drawbox=x=40:y=40:w=600:h=300:color=0x2a3140:t=fill,drawbox=x=700:y=500:w=500:h=200:color=0x334155:t=fill';
  ff(['-f', 'lavfi', '-i', ui, '-frames:v', '1', '-q:v', '4', path.join(dir, 'a.jpg')]);
  ff(['-f', 'lavfi', '-i', ui, '-frames:v', '1', '-q:v', '5', path.join(dir, 'a2.jpg')]);
  ff(['-f', 'lavfi', '-i', `${ui},drawbox=x=1300:y=120:w=48:h=24:color=0x94a3b8:t=fill`, '-frames:v', '1', '-q:v', '4', path.join(dir, 'b.jpg')]);
  ff(['-f', 'lavfi', '-i', ui.replace('1600x900', '1600x1000'), '-frames:v', '1', '-q:v', '4', path.join(dir, 'c.jpg')]);
  const same = shotDiff(path.join(dir, 'a.jpg'), path.join(dir, 'a2.jpg'));
  assert.equal(same.changed, false, JSON.stringify(same));
  const button = shotDiff(path.join(dir, 'a.jpg'), path.join(dir, 'b.jpg'));
  assert.ok(button.changed && button.tiles >= 1 && button.mean < 0.5, JSON.stringify(button));
  assert.ok(Math.abs(button.at[0] - 0.82) < 0.03 && Math.abs(button.at[1] - 0.15) < 0.03, `found at ${button.at}`);
  assert.equal(shotDiff(path.join(dir, 'a.jpg'), path.join(dir, 'c.jpg')).resized, true);
  fs.rmSync(dir, { recursive: true, force: true });
});
