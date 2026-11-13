// `ave frame`, `ave audio` and `ave scope` also take a media file instead of a project: a video (your
// footage, or the mp4 a render made), a song, a picture. It is wrapped in a project of its own — its size,
// frame rate and length, the media from 0 to its end — written to <cache>/media-projects, and the command
// runs on that, so a contact sheet of a clip, the waveform and loudness of a song, or frames of the finished
// film need no project of your own.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { probe } from './probe.ts';
import { cacheSubdir } from './paths.ts';

const PROJECT = /\.(json|jsonc)$/i;

/** Is this argument a media file rather than a project? */
export function isMediaArg(arg: string): boolean {
  return !PROJECT.test(arg) && fs.existsSync(arg) && fs.statSync(arg).isFile();
}

/** A project file that shows `media` as it is (see above), and what the media is. */
export async function mediaProject(media: string): Promise<{ file: string; kind: 'video' | 'audio' | 'image'; name: string; duration: number }> {
  const abs = path.resolve(media);
  const info = await probe(abs);
  if (info.kind === 'font') throw new Error(`${media} is a font, not a picture or sound`);
  const name = path.basename(abs);
  let project: object;
  let duration: number;
  if (info.kind === 'video' && info.hasVideo) {
    duration = Math.max(1 / 30, info.duration ?? 0);
    const w = info.width ?? 1920;
    const h = info.height ?? 1080;
    project = {
      schemaVersion: 1,
      name,
      canvas: { width: w + (w % 2), height: h + (h % 2), fps: info.fps && info.fps <= 240 ? info.fps : 30, background: '#000000' },
      tracks: [{ id: 'media', type: 'visual', clips: [{ id: 'media', type: 'video', src: abs, start: 0, duration }] }],
    };
  } else if (info.kind === 'image') {
    duration = 1;
    const w = info.width ?? 1920;
    const h = info.height ?? 1080;
    project = {
      schemaVersion: 1,
      name,
      canvas: { width: w + (w % 2), height: h + (h % 2), fps: 30, background: '#000000' },
      tracks: [{ id: 'media', type: 'visual', clips: [{ id: 'media', type: 'image', src: abs, start: 0, duration: 1 }] }],
    };
  } else {
    // a sound: a dark frame as long as the sound (pictures need a frame), the sound on an audio track
    duration = Math.max(0.1, info.duration ?? 0);
    project = {
      schemaVersion: 1,
      name,
      canvas: { width: 1280, height: 720, fps: 30, background: '#0b0d12' },
      duration,
      tracks: [
        { id: 'frame', type: 'visual', clips: [{ id: 'frame', type: 'color', color: '#0b0d12', start: 0, duration }] },
        { id: 'media', type: 'audio', clips: [{ id: 'media', type: 'audio', src: abs, start: 0, duration }] },
      ],
    };
  }
  const dir = path.join(cacheSubdir('media-projects'), crypto.createHash('sha1').update(`${abs}|${info.size}|${info.mtimeMs}`).digest('hex').slice(0, 12));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify(project, null, 1));
  return { file, kind: info.kind === 'video' && info.hasVideo ? 'video' : info.kind === 'image' ? 'image' : 'audio', name, duration };
}

/** The project to load for a command argument: the project itself, or the project of a media file. */
export async function projectOrMedia(arg: string): Promise<{ file: string; media?: { kind: 'video' | 'audio' | 'image'; name: string; duration: number } }> {
  if (!isMediaArg(arg)) return { file: arg };
  const m = await mediaProject(arg);
  return { file: m.file, media: { kind: m.kind, name: m.name, duration: m.duration } };
}
