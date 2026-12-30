// Verification tests for clean MIT OSS deliverables:
//   1. Bundled vendor/jizura auto-detection
//   2. Prebuilt standalone browser ESM dist/lyric-engine.browser.mjs
//   3. --tool-host embed mode (/health, Bearer/query/path token routing, no X-Frame-Options)
//   4. Pure-JS Mp4Writer ISO-BMFF binary box structure & HTML-clip export guard
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TOOL_ROOT } from '../src/server/paths.ts';
import { locateEngine } from '../src/server/lyric-engine.ts';
import { startServer } from '../src/server/server.ts';
import { Mp4Writer } from '../src/web/webcodecs-mp4.ts';
import { projectHasHtmlClips, HTML_CLIP_EXPORT_NOTICE } from '../src/web/webcodecs-export.ts';

function readBoxes(buf: Uint8Array, start = 0, end = buf.byteLength): Array<{ type: string; offset: number; size: number; dataStart: number; dataEnd: number }> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out: Array<{ type: string; offset: number; size: number; dataStart: number; dataEnd: number }> = [];
  let pos = start;
  while (pos + 8 <= end) {
    const size = dv.getUint32(pos, false);
    const type = String.fromCharCode(buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]);
    assert.ok(size >= 8 && pos + size <= end, `invalid box "${type}" size=${size} at ${pos} (end=${end})`);
    out.push({ type, offset: pos, size, dataStart: pos + 8, dataEnd: pos + size });
    pos += size;
  }
  assert.equal(pos, end, `trailing bytes in container: pos=${pos}, end=${end}`);
  return out;
}

test('vendor/jizura is auto-detected as the built-in lyric engine default', () => {
  const prevEnv = process.env.AVE_LYRIC_ENGINE;
  delete process.env.AVE_LYRIC_ENGINE;
  try {
    const res = locateEngine({ file: '(none)', problems: [] });
    assert.equal(res.error, undefined, res.error ?? '');
    assert.ok(res.engine, 'engine located');
    assert.equal(path.resolve(res.engine.root), path.resolve(TOOL_ROOT, 'vendor', 'jizura'));
    assert.match(res.engine.via, /vendor\/jizura/);
    assert.ok(res.engine.files.length >= 60, `expected >=60 engine files, got ${res.engine.files.length}`);
    assert.ok(!res.engine.files.some((f) => /(^|_)ui\.js$/.test(path.basename(f))), 'no *_ui.js included');
    assert.ok(res.engine.version && res.engine.version !== 'unknown', `version=${res.engine.version}`);
  } finally {
    if (prevEnv !== undefined) process.env.AVE_LYRIC_ENGINE = prevEnv;
  }
});

test('dist/lyric-engine.browser.mjs exists, has MIT license banner, and exports clean browser API', async () => {
  const distFile = path.join(TOOL_ROOT, 'dist', 'lyric-engine.browser.mjs');
  assert.ok(fs.existsSync(distFile), `expected ${distFile} to exist`);
  const head = fs.readFileSync(distFile, 'utf8').slice(0, 1200);
  assert.match(head, /MIT License/);
  assert.match(head, /hakoniwa/);
  assert.match(head, /JIZURA/);

  const mod = await import(pathToFileURL(distFile).href);
  assert.equal(typeof mod.createLyricRenderer, 'function');
  assert.equal(typeof mod.listLyricStyles, 'function');
  assert.equal(typeof mod.parseLyricText, 'function');
  assert.equal(typeof mod.JIZURA_VERSION, 'string');
  assert.ok(mod.JIZURA_VERSION.length > 0);

  const styles = mod.listLyricStyles();
  assert.ok(Array.isArray(styles) && styles.length >= 10, `expected >=10 styles, got ${styles.length}`);
  assert.ok(styles[0].key && styles[0].name);

  const parsed = mod.parseLyricText('[00:01.00]Hello\n[00:03.50]World');
  assert.ok(parsed && (Array.isArray(parsed) ? parsed.length === 2 : parsed.lines?.length === 2));

  const renderer = mod.createLyricRenderer({ lyrics: '[00:01.00]Hello\n[00:03.50]World', style: styles[0].key });
  assert.equal(typeof renderer.renderFrame, 'function');
  assert.equal(typeof renderer.dispose, 'function');
  assert.ok(renderer.duration > 0, `expected positive duration, got ${renderer.duration}`);
  assert.ok(Array.isArray(renderer.styles) && renderer.styles.length === styles.length);
  renderer.dispose();
});

test('--tool-host server mode: /health, Bearer/query/prefix token auth, and iframe-safe headers', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ave-toolhost-'));
  const projPath = path.join(tmpDir, 'proj.json');
  fs.writeFileSync(
    projPath,
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 640, height: 360, fps: 30, background: '#000000' },
      duration: 2,
      tracks: [{ id: 'v', type: 'visual', clips: [{ id: 'c', type: 'color', color: '#112233', start: 0, duration: 2 }] }],
    }),
    'utf8',
  );
  const token = 'test-secret-token-123456';
  const srv = await startServer({ projectFile: projPath, port: 0, host: '127.0.0.1', watch: false, token, toolHost: true });
  try {
    // 1. Unauthenticated -> 401
    const unauth = await fetch(`${srv.url}/health`);
    assert.equal(unauth.status, 401);

    // 2. Bearer header -> 200
    const bearerRes = await fetch(`${srv.url}/health`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(bearerRes.status, 200);
    assert.deepEqual(await bearerRes.json(), { ok: true, tool: 'ave', port: srv.port });

    // 3. Query param -> 200
    const queryRes = await fetch(`${srv.url}/health?token=${token}`);
    assert.equal(queryRes.status, 200);
    assert.deepEqual(await queryRes.json(), { ok: true, tool: 'ave', port: srv.port });

    // 4. Path prefix /<token>/health -> 200
    const prefixRes = await fetch(`${srv.url}/${token}/health`);
    assert.equal(prefixRes.status, 200);
    assert.deepEqual(await prefixRes.json(), { ok: true, tool: 'ave', port: srv.port });

    // 5. Path prefix /<token>/api/project -> 200
    const apiRes = await fetch(`${srv.url}/${token}/api/project`);
    assert.equal(apiRes.status, 200);
    const apiJson = (await apiRes.json()) as any;
    assert.equal(apiJson.ok, true);
    assert.equal(apiJson.project.width, 640);

    // 6. Path prefix /<token>/ -> 200 HTML, no X-Frame-Options, token-prefixed bundle script
    const uiRes = await fetch(`${srv.url}/${token}/`);
    assert.equal(uiRes.status, 200);
    assert.equal(uiRes.headers.get('x-frame-options'), null);
    const html = await uiRes.text();
    assert.ok(html.includes(`/${token}/bundle/preview.`), 'preview script URL carries token prefix');
    assert.ok(html.includes('id="bexport"'), 'Export MP4 button present');
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Mp4Writer produces valid ISO-BMFF ftyp/mdat/moov box structure for H.264+AAC and HEVC+Opus', () => {
  const avcDesc = new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x28, 0x01, 0x00, 0x02, 0x68, 0xee]);
  const aacDesc = new Uint8Array([0x11, 0x90]); // AAC-LC 48kHz stereo
  const writer = new Mp4Writer({
    video: { codec: 'avc', width: 1280, height: 720, fps: 30, description: avcDesc },
    audio: { codec: 'aac', sampleRate: 48000, numberOfChannels: 2, description: aacDesc },
  });
  const v0 = new Uint8Array([0x00, 0x00, 0x00, 0x04, 0x65, 0xaa, 0xbb, 0xcc]);
  const v1 = new Uint8Array([0x00, 0x00, 0x00, 0x03, 0x41, 0x11, 0x22]);
  const a0 = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02]);
  writer.addVideoSample(v0, 0, 33333, true);
  writer.addVideoSample(v1, 33333, 33333, false);
  writer.addAudioSample(a0, 0, 21333);

  const mp4 = writer.finalize();
  const top = readBoxes(mp4);
  assert.deepEqual(top.map((b) => b.type), ['ftyp', 'mdat', 'moov']);

  const mdat = top[1];
  assert.equal(mdat.dataEnd - mdat.dataStart, v0.byteLength + v1.byteLength + a0.byteLength);
  // First bytes of mdat payload match v0
  assert.deepEqual(mp4.slice(mdat.dataStart, mdat.dataStart + v0.byteLength), v0);

  const moov = top[2];
  const moovChildren = readBoxes(mp4, moov.dataStart, moov.dataEnd);
  assert.deepEqual(moovChildren.map((b) => b.type), ['mvhd', 'trak', 'trak']);

  // Verify video trak stbl children & stco offset points to exact start of v0 in mdat
  const vTrak = readBoxes(mp4, moovChildren[1].dataStart, moovChildren[1].dataEnd);
  const vMdia = readBoxes(mp4, vTrak.find((b) => b.type === 'mdia')!.dataStart, vTrak.find((b) => b.type === 'mdia')!.dataEnd);
  const vMinf = readBoxes(mp4, vMdia.find((b) => b.type === 'minf')!.dataStart, vMdia.find((b) => b.type === 'minf')!.dataEnd);
  const vStbl = readBoxes(mp4, vMinf.find((b) => b.type === 'stbl')!.dataStart, vMinf.find((b) => b.type === 'stbl')!.dataEnd);
  assert.deepEqual(vStbl.map((b) => b.type), ['stsd', 'stts', 'stss', 'stsc', 'stsz', 'stco']);
  const vStco = vStbl.find((b) => b.type === 'stco')!;
  const dv = new DataView(mp4.buffer, mp4.byteOffset, mp4.byteLength);
  assert.equal(dv.getUint32(vStco.dataStart + 4, false), 2, '2 video chunk offsets');
  assert.equal(dv.getUint32(vStco.dataStart + 8, false), mdat.dataStart, 'v0 offset matches mdat start');
  assert.equal(dv.getUint32(vStco.dataStart + 12, false), mdat.dataStart + v0.byteLength, 'v1 offset matches');

  // Verify HEVC + Opus variant also produces clean valid boxes
  const hevcWriter = new Mp4Writer({
    video: { codec: 'hevc', width: 1920, height: 1080, fps: 24 },
    audio: { codec: 'opus', sampleRate: 48000, numberOfChannels: 2 },
  });
  hevcWriter.addVideoSample(v0, 0, 41667, true);
  hevcWriter.addAudioSample(a0, 0, 20000);
  const hevcMp4 = hevcWriter.finalize();
  assert.deepEqual(readBoxes(hevcMp4).map((b) => b.type), ['ftyp', 'mdat', 'moov']);
});

test('projectHasHtmlClips detects HTML iframe clips (including inside groups)', () => {
  const cleanProj = { tracks: [{ clips: [{ type: 'text' }, { type: 'lyricMotion' }] }] } as any;
  const htmlProj = { tracks: [{ clips: [{ type: 'group', children: [{ type: 'html' }] }] }] } as any;
  assert.equal(projectHasHtmlClips(cleanProj), false);
  assert.equal(projectHasHtmlClips(htmlProj), true);
  assert.match(HTML_CLIP_EXPORT_NOTICE, /ave render/);
});
