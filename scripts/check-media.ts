#!/usr/bin/env node
// Robustness checks for real-world media shapes (assets from scripts/make-edge-assets.mjs):
// frames are identified by the bar code in each picture, so "the right frame at the right time" is
// checked exactly, through the CLI (`ave frame`), like an agent would use it.
//   node scripts/check-media.ts            (exit 1 on failure)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const edge = path.join(root, 'examples', 'assets', 'edge');
const work = path.join(root, 'out', 'media-check');

function run(cmd: string, args: string[]) {
  const r = spawnSync(cmd, args, { encoding: 'buffer', maxBuffer: 1 << 28, windowsHide: true, cwd: root });
  return { code: r.status ?? -1, stdout: r.stdout, stderr: r.stderr?.toString('utf8') ?? '' };
}
const ave = (...a: string[]) => run(process.execPath, ['ave.mjs', ...a]);

function pixels(png: string): { w: number; h: number; data: Buffer } {
  const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', png]).stdout.toString('utf8')).streams[0];
  const r = run('ffmpeg', ['-v', 'error', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  return { w: probe.width, h: probe.height, data: r.stdout };
}
const px = (img: { w: number; data: Buffer }, x: number, y: number) => {
  const i = (Math.round(y) * img.w + Math.round(x)) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]];
};
/** frame number from the 8-bar code (bar b white = bit b) */
function barCode(img: { w: number; h: number; data: Buffer }): number {
  let n = 0;
  for (let b = 0; b < 8; b++) if (px(img, (b + 0.5) * (img.w / 8), img.h / 2)[0] > 128) n |= 1 << b;
  return n;
}

function project(name: string, clip: object, w = 320, h = 180, extra: object = {}): string {
  const f = path.join(work, `${name}.json`);
  fs.writeFileSync(
    f,
    JSON.stringify({ schemaVersion: 1, canvas: { width: w, height: h, fps: 30, background: '#00ff00' }, tracks: [{ id: 'v', type: 'visual', clips: [clip] }], ...extra }, null, 2),
  );
  return f;
}
const rel = (f: string) => path.relative(work, path.join(edge, f)).replace(/\\/g, '/');

function frameAt(proj: string, times: number[]): Array<{ t: number; img: ReturnType<typeof pixels> }> {
  const outPat = path.join(work, `${path.basename(proj, '.json')}_{frame}.png`);
  const r = ave('frame', proj, '--time', times.join(','), '-o', outPat, '--json');
  if (r.code !== 0) throw new Error(`ave frame ${path.basename(proj)} failed (exit ${r.code}): ${r.stderr.slice(0, 600)}`);
  const j = JSON.parse(r.stdout.toString('utf8'));
  return j.files.map((f: any, i: number) => ({ t: times[i], img: pixels(f.file) }));
}

function probe(file: string): any {
  const r = ave('probe', path.join(edge, file), '--json');
  return JSON.parse(r.stdout.toString('utf8'));
}

function psnr(a: string, b: string): number {
  const r = run('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', '[0][1]psnr', '-f', 'null', '-']);
  const m = /average:([\d.]+|inf)/.exec(r.stderr);
  return m ? (m[1] === 'inf' ? Infinity : parseFloat(m[1])) : NaN;
}

export async function checkMedia(): Promise<{ ok: boolean; lines: string[] }> {
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  if (!fs.existsSync(path.join(edge, 'hdr10.mp4'))) {
    const g = run(process.execPath, ['scripts/make-edge-assets.mjs']);
    if (g.code !== 0) throw new Error(`make-edge-assets failed: ${g.stderr}`);
  }
  const lines: string[] = [];
  let ok = true;
  const check = (name: string, cond: boolean, detail: string) => {
    lines.push(`${cond ? 'ok  ' : 'FAIL'} ${name}: ${detail}`);
    if (!cond) ok = false;
  };
  const video = (src: string, extra: object = {}) => ({ type: 'video', src: rel(src), start: 0, fit: 'fill', ...extra });

  // ---- constant frame rate reference
  {
    const fr = frameAt(project('cfr', video('bars-cfr.mp4')), [0, 0.5, 1.0, 1.9]);
    const got = fr.map((f) => barCode(f.img));
    check('bars-cfr.mp4', got.join() === '0,15,30,57', `times 0/0.5/1/1.9 s -> frames ${got.join(', ')} (expected 0, 15, 30, 57)`);
  }
  // ---- variable frame rate
  {
    const p = probe('vfr.mp4');
    const fr = frameAt(project('vfr', video('vfr.mp4')), [0.5, 1.0, 1.5, 2.0, 2.85]);
    const got = fr.map((f) => barCode(f.img));
    // frames 0-29 at k/30, frames 30-59 at (30 + 2(k-30))/30: the frame shown at t is the last with pts <= t
    const expect = [15, 30, 37, 45, 57];
    check('vfr.mp4', got.join() === expect.join() && p.duration > 2.85 && p.duration < 3, `times 0.5/1/1.5/2/2.85 s -> frames ${got.join(', ')} (expected ${expect.join(', ')}); probe: ${p.duration}s, variable frame rate=${p.variableFrameRate}`);
  }
  // ---- non-zero start timestamps
  for (const f of ['offset.mp4', 'stream.ts']) {
    const p = probe(f);
    const fr = frameAt(project(f.replace('.', '-'), video(f)), [0, 1.0, 1.95]);
    const got = fr.map((x) => barCode(x.img));
    check(f, got.join() === '0,30,58' && Math.abs(p.duration - 2) < 0.05, `start ${p.startTime}s; times 0/1/1.95 -> frames ${got.join(', ')} (expected 0, 30, 58); duration ${p.duration}s`);
  }
  // ---- rotation
  {
    const p = probe('rotated.mp4');
    const fr = frameAt(project('rotated', video('rotated.mp4'), 180, 320), [0.5]);
    const top = px(fr[0].img, 90, 30);
    const bottom = px(fr[0].img, 90, 290);
    const red = (c: number[]) => c[0] > 180 && c[2] < 80;
    const blue = (c: number[]) => c[2] > 180 && c[0] < 80;
    check('rotated.mp4', p.width === 180 && p.height === 320 && red(top) && blue(bottom), `probe ${p.width}x${p.height} rotation ${p.rotation}; top pixel rgb(${top.slice(0, 3)}) bottom rgb(${bottom.slice(0, 3)}) (expected red over blue, upright)`);
  }
  // ---- alpha
  for (const f of ['alpha-vp9.webm', 'alpha-prores4444.mov']) {
    const p = probe(f);
    const fr = frameAt(project(f.replace('.', '-'), video(f)), [0.5]);
    const corner = px(fr[0].img, 10, 10);
    const box = px(fr[0].img, 160, 90);
    const green = corner[1] > 200 && corner[0] < 60;
    const red = box[0] > 200 && box[1] < 60;
    check(f, !!p.hasAlpha && green && red, `hasAlpha=${p.hasAlpha}${p.alphaDecoder ? ` (decoder ${p.alphaDecoder})` : ''}; transparent corner shows the green background: rgb(${corner.slice(0, 3)}); box rgb(${box.slice(0, 3)})`);
  }
  // ---- 10-bit SDR == 8-bit pattern; HDR10 tone-mapped to a sane SDR picture
  {
    const ref = path.join(edge, 'pattern-sdr.png');
    frameAt(project('sdr10', video('sdr-10bit.mp4')), [0]);
    const sdrFile = path.join(work, 'sdr10_00000.png');
    // reference: ffmpeg's own decode of the same 10-bit file to 8-bit RGB
    const ref10 = path.join(work, 'sdr10-ffmpeg.png');
    run('ffmpeg', ['-v', 'error', '-y', '-i', path.join(edge, 'sdr-10bit.mp4'), '-frames:v', '1', '-vf', 'scale=out_range=pc:flags=accurate_rnd+full_chroma_int,format=rgb24', ref10]);
    const ps = psnr(sdrFile, ref10);
    check('sdr-10bit.mp4', ps > 38, `10-bit BT.709 frame vs ffmpeg's own 8-bit decode of the file: PSNR ${ps.toFixed(1)} dB (> 38 dB)`);
    const p = probe('hdr10.mp4');
    frameAt(project('hdr10', video('hdr10.mp4')), [0]);
    const hdrFile = path.join(work, 'hdr10_00000.png');
    const ph = psnr(hdrFile, ref);
    // the same picture extracted WITHOUT tone mapping (what a plain conversion gives): much further away
    const naive = path.join(work, 'hdr10-naive.png');
    run('ffmpeg', ['-v', 'error', '-y', '-i', path.join(edge, 'hdr10.mp4'), '-frames:v', '1', '-vf', 'scale=out_color_matrix=bt709:out_range=pc,format=rgb24', naive]);
    const pn = psnr(naive, ref);
    const v = ave('validate', project('hdr10', video('hdr10.mp4')), '--json');
    const warned = /tone-mapped/.test(v.stdout.toString('utf8'));
    check('hdr10.mp4', p.hdr === 'pq' && ph > pn + 3 && warned, `probe hdr=${p.hdr} ${p.bitDepth}-bit ${p.colorPrimaries}; tone-mapped frame vs SDR source PSNR ${ph.toFixed(1)} dB (plain 8-bit conversion: ${pn.toFixed(1)} dB); validate warns: ${warned}`);
  }
  // ---- audio-only mp4
  {
    const p = probe('audio-only.mp4');
    const bad = ave('validate', project('audio-only-as-video', video('audio-only.mp4', { duration: 1 })));
    const good = ave('validate', project('audio-only-as-audio', { type: 'color', color: '#000', start: 0, duration: 2 }, 320, 180, {}));
    // audio track version
    const af = path.join(work, 'audio-only-audio.json');
    fs.writeFileSync(
      af,
      JSON.stringify({
        schemaVersion: 1,
        canvas: { width: 320, height: 180, fps: 30 },
        tracks: [
          { id: 'v', type: 'visual', clips: [{ type: 'color', color: '#000', start: 0, duration: 2 }] },
          { id: 'a', type: 'audio', clips: [{ type: 'audio', src: rel('audio-only.mp4'), start: 0 }] },
        ],
      }),
    );
    const a = ave('audio', af, '--json');
    const aj = a.code === 0 ? JSON.parse(a.stdout.toString('utf8')) : {};
    const msg = bad.stderr.split('\n').find((l) => /no video stream/.test(l)) ?? '';
    check(
      'audio-only.mp4',
      p.kind === 'audio' && bad.code === 1 && /use an audio clip/.test(msg) && good.code === 0 && a.code === 0 && aj.output?.integrated !== null,
      `probe kind=${p.kind} duration ${p.duration}s; as a video clip: exit ${bad.code} "${msg.replace(/^error: /, '').slice(0, 110)}"; as an audio clip: ${aj.output?.integrated} LUFS`,
    );
  }
  return { ok, lines };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await checkMedia();
  for (const l of r.lines) console.log(l);
  process.exit(r.ok ? 0 : 1);
}
