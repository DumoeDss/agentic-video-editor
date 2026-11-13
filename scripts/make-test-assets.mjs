#!/usr/bin/env node
// Generate synthetic test media into examples/assets/ with ffmpeg (videos, images, music, sfx).
// Usage: node scripts/make-test-assets.mjs [--force]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'examples', 'assets');
const force = process.argv.includes('--force');
fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });

const ff = process.env.AVE_FFMPEG || 'ffmpeg';
const tag709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];

function make(name, args) {
  const file = path.join(out, name);
  if (!force && fs.existsSync(file)) {
    console.log(`skip  ${name}`);
    return;
  }
  const t0 = Date.now();
  const r = spawnSync(ff, ['-v', 'error', '-y', ...args, file], { stdio: ['ignore', 'inherit', 'inherit'] });
  if (r.status !== 0) {
    console.error(`FAILED ${name}`);
    process.exit(1);
  }
  console.log(`made  ${name}  (${Date.now() - t0} ms)`);
}

// --- videos (different sizes / frame rates; testsrc shows a running counter)
make('clip-720p30.mp4', [
  '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=8',
  '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=8',
  '-vf', 'scale=out_color_matrix=bt709', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', ...tag709,
  '-c:a', 'aac', '-b:a', '128k', '-shortest',
]);
make('clip-1080p25.mp4', [
  '-f', 'lavfi', '-i', 'testsrc=size=1920x1080:rate=25:duration=6',
  '-vf', 'scale=out_color_matrix=bt709', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', ...tag709,
]);
make('clip-vertical-60.mp4', [
  '-f', 'lavfi', '-i', 'gradients=size=1080x1920:rate=60:duration=5:speed=0.03:n=4',
  '-vf', 'scale=out_color_matrix=bt709', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', ...tag709,
]);
make('clip-480p24.mp4', [
  '-f', 'lavfi', '-i', 'testsrc2=size=854x480:rate=24:duration=5',
  '-f', 'lavfi', '-i', 'sine=frequency=520:sample_rate=44100:duration=5',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '96k', '-shortest',
]);

// a dark, moody stand-in for live action (32 s, 1080p): slowly moving low-key light, grain and a
// vignette — the background of the effect / title overviews (scripts/fx-overview.ts, preset-overview.ts)
make('dark-plate.mp4', [
  '-f', 'lavfi', '-i', 'gradients=size=1920x1080:rate=30:duration=32:c0=0x04060a:c1=0x16202e:c2=0x3b2a1a:c3=0x0b1220:n=4:speed=0.006:type=radial:seed=11',
  '-vf', 'noise=alls=7:allf=t,vignette=angle=0.7,eq=gamma=0.9,scale=out_color_matrix=bt709,format=yuv420p',
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', ...tag709,
]);

// --- images
make('photo-mandelbrot.jpg', ['-f', 'lavfi', '-i', 'mandelbrot=size=1920x1280:start_scale=1.5', '-frames:v', '1', '-q:v', '2']);
make('photo-gradient.png', ['-f', 'lavfi', '-i', 'gradients=size=1600x1200:n=3:seed=7', '-frames:v', '1', '-pix_fmt', 'rgb24']);
make('logo-ring.png', [
  '-f', 'lavfi', '-i', 'color=c=black@0:size=512x512,format=rgba',
  '-vf', "geq=r=255:g=170:b=40:a='if(lt(hypot(X-256\\,Y-256)\\,220)*gt(hypot(X-256\\,Y-256)\\,150)\\,255\\,0)'",
  '-frames:v', '1',
]);

// --- audio
// background music: 4 chords (2 s each) + a soft kick on every beat (0.5 s), 16 s, mp3 44.1 kHz
const chord = (f1, f2, f3) => `(sin(2*PI*${f1}*t)+0.8*sin(2*PI*${f2}*t)+0.6*sin(2*PI*${f3}*t))`;
const music =
  `0.10*(if(lt(mod(t,8),2),${chord(220, 261.63, 329.63)},if(lt(mod(t,8),4),${chord(174.61, 220, 261.63)},if(lt(mod(t,8),6),${chord(261.63, 329.63, 392)},${chord(196, 246.94, 293.66)}))))` +
  `*(0.7+0.3*exp(-3*mod(t,2)))` +
  `+0.35*sin(2*PI*55*t)*exp(-14*mod(t,0.5))`;
make('music.mp3', ['-f', 'lavfi', '-i', `aevalsrc='${music}|${music}':s=44100:d=16`, '-c:a', 'libmp3lame', '-b:a', '192k']);
// "voice-over": syllable-like tone bursts, 4 s, mono 48 kHz
make('voice.wav', [
  '-f', 'lavfi', '-i', "aevalsrc='0.45*sin(2*PI*(170+25*sin(2*PI*1.3*t))*t)*pow(abs(sin(2*PI*2.5*t)),0.6)':s=48000:d=4",
]);
// notification beep
make('beep.wav', ['-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=0.25', '-af', 'afade=t=out:st=0.15:d=0.1']);

// --- fonts: Cascadia Code ships with Windows Terminal / Windows 11 under the SIL Open Font License
const fontDst = path.join(out, 'fonts', 'CascadiaCode.ttf');
const fontSrc = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts', 'CascadiaCode.ttf');
if (!fs.existsSync(fontDst)) {
  if (fs.existsSync(fontSrc)) {
    fs.copyFileSync(fontSrc, fontDst);
    console.log('copied fonts/CascadiaCode.ttf');
  } else console.log('note: CascadiaCode.ttf not found on this system; examples fall back to system fonts');
}

// --- svg logo
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 80">
  <rect x="2" y="2" width="236" height="76" rx="38" fill="#0f172a" stroke="#38bdf8" stroke-width="4"/>
  <circle cx="40" cy="40" r="22" fill="#38bdf8"/>
  <text x="74" y="52" font-family="Segoe UI, Arial, sans-serif" font-size="34" font-weight="700" fill="#f8fafc">ACME</text>
</svg>
`;
if (force || !fs.existsSync(path.join(out, 'logo.svg'))) {
  fs.writeFileSync(path.join(out, 'logo.svg'), svg);
  console.log('wrote logo.svg');
} else console.log('skip  logo.svg');
