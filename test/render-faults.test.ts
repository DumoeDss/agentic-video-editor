// A render page that crashes or stops responding never leaves `ave render` waiting for ever: a crashed page is opened
// again and its batch rendered again; a page whose batch does not come back in time is replaced by a new browser; a
// batch that never renders ends the render with an error that names the frame, within the stall limit. The faults are
// made in the real pages (src/cli/commands/render.ts, AVE_TEST_RENDER_FAULT: Chrome's own Page.crash, a main thread
// that never returns). A page whose script never returns leaves no renderer process behind (on Windows such a renderer
// outlived its browser and kept a CPU core busy for hours: src/server/browser.ts, killBrowsers).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { TMP_DIR } from '../src/server/paths.ts';
import { classifyPageError } from '../src/cli/commands/render.ts';

const dir = () => (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'faults-')));

/**
 * Windows: the headless Chrome processes of this tool (a throw-away profile in its temp folder) whose browser is gone —
 * a renderer left running. Other tests' browsers are alive (their processes have a parent), so they do not count.
 */
function orphanRenderers(): string[] {
  if (process.platform !== 'win32') return [];
  const ps =
    "$all = @{}; Get-CimInstance Win32_Process | ForEach-Object { $all[[int]$_.ProcessId] = $_ }; " +
    "$all.Values | Where-Object { $_.Name -eq 'chrome.exe' -and $_.CommandLine -match 'playwright_chromiumdev_profile' -and $_.CommandLine -match '--type=renderer' -and -not $all.ContainsKey([int]$_.ParentProcessId) } | " +
    "ForEach-Object { '' + $_.ProcessId + ' ' + $_.CreationDate }";
  const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', windowsHide: true });
  return (r.stdout ?? '').split(/\r?\n/).filter(Boolean);
}
/** the orphaned renderers that were not there before (after a moment for processes to go) */
async function newOrphans(before: string[]): Promise<string[]> {
  await new Promise((r) => setTimeout(r, 3000));
  return orphanRenderers().filter((x) => !before.includes(x));
}

/** a small animated project: 4 s, 320×180 */
function project(d: string): string {
  const file = path.join(d, 'p.json');
  fs.writeFileSync(
    file,
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 320, height: 180, fps: 30 },
      duration: 4,
      tracks: [
        { id: 'bg', type: 'visual', clips: [{ id: 'bg', type: 'color', color: '#203040', start: 0, end: 4 }] },
        { id: 't', type: 'visual', clips: [{ id: 't', type: 'text', text: 'frame', fontSize: 40, color: '#ffffff', start: 0, end: 4, position: [{ t: 0, v: [80, 90] }, { t: 4, v: [240, 90] }] }] },
      ],
    }),
  );
  return file;
}

/** ave render with a fault; resolves with the exit code, the output and the seconds it took */
function render(file: string, out: string, fault: string, extra: string[] = []): Promise<{ code: number | null; text: string; secs: number }> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.resolve('ave.mjs'), 'render', file, '-o', out, '--no-audio', '--parallel', '2', ...extra], { env: { ...process.env, AVE_TEST_RENDER_FAULT: fault }, windowsHide: true });
    let text = '';
    p.stdout.on('data', (d) => (text += d));
    p.stderr.on('data', (d) => (text += d));
    // a render that hangs is the failure this test is about: never wait for it longer than this (a crash test renders
    // its 120 frames at 1–4 fps when the machine is busy with other renders: 240 s was not enough there)
    const kill = setTimeout(() => p.kill(), 420_000);
    p.on('close', (code) => {
      clearTimeout(kill);
      resolve({ code, text, secs: (Date.now() - t0) / 1000 });
    });
  });
}

test('the CLI\'s own batch timeout is a retriable "hang"; a crashed page a retriable "crash"', () => {
  assert.deepEqual(classifyPageError(new Error('[ave:hang] the render page did not deliver frame 41 of frames 40–47 in 10 s: it stopped responding')), { kind: 'hang', retriable: true, message: 'the render page did not deliver frame 41 of frames 40–47 in 10 s: it stopped responding' });
  assert.equal(classifyPageError(new Error('page.evaluate: Target crashed')).kind, 'crash');
});

test('render: a render page that crashes is opened again and its frames rendered again', { timeout: 480_000 }, async () => {
  const d = dir();
  const r = await render(project(d), path.join(d, 'crash.mp4'), 'crash@40');
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /test: crash in worker/);
  assert.match(r.text, /crashed or was closed: .* rendering the batch again \(attempt 2 of 3\)/);
  assert.ok(fs.statSync(path.join(d, 'crash.mp4')).size > 1000);
});

test('render: a render page that stops responding is replaced (a new browser) and its frames rendered again', { timeout: 480_000 }, async () => {
  const d = dir();
  const before = orphanRenderers();
  const r = await render(project(d), path.join(d, 'hang.mp4'), 'hang@40', ['--stall', '30']);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /did not deliver frame \d+ of frames \d+–\d+ in 15 s: it stopped responding — rendering the batch again/);
  assert.ok(fs.statSync(path.join(d, 'hang.mp4')).size > 1000);
  assert.deepEqual(await newOrphans(before), [], 'the frozen page\'s renderer is ended with its browser');
});

test('render: a batch that never renders ends the render with an error naming the frame — no hang, no half-written file', { timeout: 480_000 }, async () => {
  const d = dir();
  const out = path.join(d, 'stuck.mp4');
  const before = orphanRenderers();
  const r = await render(project(d), out, 'stuck@40', ['--stall', '20']);
  assert.notEqual(r.code, 0, r.text);
  assert.ok(r.code !== null, `the render had to be killed after ${r.secs} s:\n${r.text}`);
  // whichever comes first, each names the frame that never came: its third attempt fails, no frame for 20 s (the stall
  // limit), or a frame of the other worker waited 20 s for it
  assert.match(r.text, /error: render (failed in worker \d of 2, frame \d+ \(batch 40–47\), after 2 retries: the render page did not deliver frame 4\d|stopped: no frame reached the encoder for \d+ s — waiting for frame 4\d|failed in worker \d of 2, .*waited 20 s for frame 4\d, which never arrived)/);
  // (the time it takes is three attempts, each with a new browser: 60–160 s, the longer when the whole test suite runs
  // beside it; that it ended by itself, before the 420 s kill above, is the point)
  assert.equal(fs.existsSync(out), false, 'no half-written mp4');
  assert.deepEqual(await newOrphans(before), [], 'no renderer of the frozen pages is left running');
});
