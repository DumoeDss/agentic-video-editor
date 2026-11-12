#!/usr/bin/env node
// Real-world media shapes for robustness checks (scripts/check-media.ts), written to
// examples/assets/edge/. Every video encodes its frame number N in 8 vertical bars (bar b is white
// when bit b of N is set), so a decoded frame can be identified exactly.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'examples', 'assets', 'edge');
fs.mkdirSync(dir, { recursive: true });
const tmp = path.join(root, '.cache', 'tmp', 'edge');
fs.mkdirSync(tmp, { recursive: true });

function ff(args, what) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-y', ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`${what}: ffmpeg failed\n${r.stderr}`);
  console.log(`  ${what}`);
}

const BARS = "geq=lum='if(mod(floor(N/pow(2\\,floor(X*8/W)))\\,2)\\,235\\,16)':cb=128:cr=128";
const out = (f) => path.join(dir, f);
const x264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p'];

console.log(`writing ${dir}`);
// constant frame rate reference, 60 frames
ff(['-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=30:d=2', '-vf', `format=yuv420p,${BARS}`, ...x264, out('bars-cfr.mp4')], 'bars-cfr.mp4 (30 fps, 60 frames)');

// variable frame rate: frames 0-29 every 1/30 s, frames 30-59 every 2/30 s
ff(
  ['-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=30:d=2', '-vf', `format=yuv420p,${BARS},setpts='if(lt(N\\,30)\\,N\\,30+(N-30)*2)/(30*TB)'`, '-fps_mode', 'vfr', ...x264, '-video_track_timescale', '30000', out('vfr.mp4')],
  'vfr.mp4 (30 fps then 15 fps)',
);

// timestamps that do not start at 0
ff(['-i', out('bars-cfr.mp4'), '-c', 'copy', '-output_ts_offset', '10', out('offset.mp4')], 'offset.mp4 (first pts 10 s)');
ff(['-i', out('bars-cfr.mp4'), '-c', 'copy', '-f', 'mpegts', out('stream.ts')], 'stream.ts (MPEG-TS, start 1.4 s)');

// portrait phone video: stored landscape, display matrix rotates it 90° counter-clockwise
const upright = path.join(tmp, 'upright.mp4');
ff(['-f', 'lavfi', '-i', 'color=c=blue:s=180x320:r=30:d=2', '-vf', 'drawbox=x=0:y=0:w=180:h=100:color=red:t=fill,transpose=1', ...x264, upright], 'rotated source (coded 320x180)');
ff(['-display_rotation:v:0', '90', '-i', upright, '-c', 'copy', out('rotated.mp4')], 'rotated.mp4 (display 180x320, red on top)');

// 10-bit SDR and 10-bit HDR10 (PQ, BT.2020) from the same colour pattern
ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=2', '-frames:v', '1', out('pattern-sdr.png')], 'pattern-sdr.png (8-bit reference)');
ff(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=2', '-c:v', 'libx265', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', out('sdr-10bit.mp4')], 'sdr-10bit.mp4');
ff(
  [
    '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=2',
    '-vf', 'format=gbrpf32le,zscale=tin=bt709:pin=bt709:min=gbr:t=smpte2084:p=bt2020:m=bt2020nc:r=tv:npl=203,format=yuv420p10le',
    '-c:v', 'libx265', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:hdr10=1:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400',
    '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', '-tag:v', 'hvc1', out('hdr10.mp4'),
  ],
  'hdr10.mp4 (HEVC Main10, PQ, BT.2020)',
);

// transparency: red box on a fully transparent background
const alphaSrc = 'color=c=red@0.0:s=320x180:r=30:d=2,format=rgba,drawbox=x=100:y=40:w=120:h=100:color=red@1.0:t=fill:replace=1';
ff(['-f', 'lavfi', '-i', alphaSrc, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-b:v', '1M', out('alpha-vp9.webm')], 'alpha-vp9.webm (VP9 + alpha)');
ff(['-f', 'lavfi', '-i', alphaSrc, '-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', out('alpha-prores4444.mov')], 'alpha-prores4444.mov (ProRes 4444 + alpha)');

// an .mp4 with only an audio stream
ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac', '-b:a', '128k', out('audio-only.mp4')], 'audio-only.mp4 (AAC, no video)');

console.log('done');
