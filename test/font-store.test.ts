// Missing open fonts fetched into the font store (src/server/font-store.ts) — here from a local stand-in for the
// Google Fonts repository (no network in the tests), never installed for the user (AVE_FONT_INSTALL=0): only
// families its METADATA.pb names under an open license, the license text kept, the pages load the store file,
// two renders give the same frame, and a render without it draws a fallback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TMP_DIR } from '../src/server/paths.ts';
import { parseMetadata, folderOf } from '../src/server/font-store.ts';
import { installedFonts } from '../src/server/system-fonts.ts';

test('METADATA.pb: family, license, files and weights; a variable font covers its weight axis', () => {
  const m = parseMetadata(
    [
      'name: "Noto Sans JP"',
      'designer: "Google"',
      'license: "OFL"',
      'fonts {',
      '  name: "Noto Sans JP"',
      '  style: "normal"',
      '  weight: 400',
      '  filename: "NotoSansJP[wght].ttf"',
      '  post_script_name: "NotoSansJP-Thin"',
      '  full_name: "Noto Sans JP Thin"',
      '}',
      'axes {',
      '  tag: "wght"',
      '  min_value: 100.0',
      '  max_value: 900.0',
      '}',
      'source {',
      '  repository_url: "https://example.org"',
      '  files {',
      '    source_file: "a"',
      '  }',
      '}',
    ].join('\n'),
  );
  assert.equal(m.name, 'Noto Sans JP');
  assert.equal(m.license, 'OFL');
  assert.deepEqual(m.fonts.map((f) => [f.filename, f.weight, f.style]), [['NotoSansJP[wght].ttf', 400, 'normal']]);
  assert.deepEqual(m.axes, [{ tag: 'wght', min: 100, max: 900 }]);
  assert.equal(folderOf('Shippori Mincho B1'), 'shipporiminchob1');
});

const sample = [...installedFonts().values()].flatMap((f) => f.files).find((f) => /\.ttf$/i.test(f) && fs.statSync(f).size < 2e6);
const skip = !sample && 'no small .ttf installed to stand in for a fetched font';

test('a missing open font: validate says it will be fetched; a render fetches it into the store and uses it; two renders are the same; off: a fallback', { skip, timeout: 300000 }, () => {
  const root = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'font-store-')));
  // the stand-in repository: ofl/avetestsans (open) and ofl/avelockedsans (a license that is not open)
  const fam = path.join(root, 'source', 'ofl', 'avetestsans');
  fs.mkdirSync(fam, { recursive: true });
  fs.copyFileSync(sample!, path.join(fam, 'AveTestSans-Regular.ttf'));
  fs.writeFileSync(path.join(fam, 'OFL.txt'), 'Copyright … SIL Open Font License, Version 1.1');
  fs.writeFileSync(path.join(fam, 'METADATA.pb'), 'name: "Ave Test Sans"\nlicense: "OFL"\nfonts {\n  name: "Ave Test Sans"\n  style: "normal"\n  weight: 400\n  filename: "AveTestSans-Regular.ttf"\n  full_name: "Ave Test Sans Regular"\n}\n');
  const locked = path.join(root, 'source', 'ofl', 'avelockedsans');
  fs.mkdirSync(locked, { recursive: true });
  fs.writeFileSync(path.join(locked, 'METADATA.pb'), 'name: "Ave Locked Sans"\nlicense: "PROPRIETARY"\nfonts {\n  name: "Ave Locked Sans"\n  weight: 400\n  filename: "x.ttf"\n}\n');
  const proj = path.join(root, 'film.json');
  fs.writeFileSync(
    proj,
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 320, height: 180, fps: 12, background: '#000' },
      tracks: [{ id: 't', type: 'visual', clips: [{ id: 'w', type: 'text', text: 'WAVE font 字', fontFamily: 'Ave Test Sans', fontSize: 64, color: '#fff', start: 0, duration: 2 }] }],
    }),
  );
  const env = (store: string, extra: Record<string, string> = {}) => ({ ...process.env, AVE_FONT_SOURCE: path.join(root, 'source'), AVE_FONT_STORE: path.join(root, store), AVE_FONT_INSTALL: '0', AVE_NO_DAEMON: '1', ...extra });
  const ave = (e: NodeJS.ProcessEnv, ...a: string[]) => spawnSync(process.execPath, [path.resolve('ave.mjs'), ...a], { encoding: 'utf8', windowsHide: true, env: e });

  const v = ave(env('store'), 'validate', proj);
  assert.match(v.stderr + v.stdout, /"Ave Test Sans".*it is fetched from Google Fonts \(open fonts only\) when the film is rendered or previewed/s);
  assert.ok(!fs.existsSync(path.join(root, 'store', 'avetestsans')), 'validate fetches nothing');

  const one = ave(env('store'), 'frame', proj, '--time', '1', '--hash', '--json', '-o', path.join(root, 'a.png'));
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stderr, /font "Ave Test Sans" fetched from .*avetestsans\/ \(OFL, 1 file, /);
  assert.ok(fs.existsSync(path.join(root, 'store', 'avetestsans', 'OFL.txt')), 'the license text is kept');
  const two = ave(env('store'), 'frame', proj, '--time', '1', '--hash', '--json', '-o', path.join(root, 'b.png'));
  const h1 = JSON.parse(one.stdout).files[0].hash;
  assert.equal(JSON.parse(two.stdout).files[0].hash, h1, 'the same frame twice');
  assert.doesNotMatch(two.stderr, /fetched/, 'fetched once');
  const offR = ave(env('empty', { AVE_FONT_DOWNLOAD: '0' }), 'frame', proj, '--time', '1', '--hash', '--json', '-o', path.join(root, 'c.png'));
  assert.notEqual(JSON.parse(offR.stdout).files[0].hash, h1, 'without the fetched font: a fallback font');
  assert.ok(!fs.existsSync(path.join(root, 'empty', 'avetestsans')));

  const st = JSON.parse(ave(env('store'), 'fonts', 'store', '--json').stdout);
  assert.deepEqual(st.families.map((f: any) => [f.family, f.license]), [['Ave Test Sans', 'OFL']]);
  const bad = ave(env('store'), 'fonts', 'install', 'Ave Locked Sans', 'Nope Sans', '--json');
  const rows = JSON.parse(bad.stdout).families;
  assert.match(rows[0].reason, /licensed PROPRIETARY, not OFL \/ Apache: not fetched/);
  assert.match(rows[1].reason, /not an open font of Google Fonts \(no ofl\/nopesans\/ or apache\/nopesans\//);
  assert.equal(bad.status, 1);
});
