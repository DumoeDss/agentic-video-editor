// The code blocks of the agent guide (docs/agent-guide.md, docs/agent/*.md), for the tests that keep it
// true (test/guide.test.ts) and the acceptance step that renders its recipes.
//   ```sh               commands: every line that is not a comment starts with `ave `
//   ```jsonc project    a whole project: must validate
//   ```jsonc clip       one clip or an array of clips: put on a picture track (audio clips on an audio track)
//   ```text             anything else (output samples, fragments): not checked
// Any other fence in these files is an error, so nothing slips through unchecked.
import fs from 'node:fs';
import path from 'node:path';
import { parseJsonc } from '../src/core/jsonc.ts';

export interface GuideBlock {
  file: string;
  /** 1-based line of the opening fence */
  line: number;
  /** the "## id — title" section it is in ("" before the first one) */
  section: string;
  kind: 'sh' | 'project' | 'clip' | 'text' | 'unknown';
  info: string;
  code: string;
}

export function guideFiles(root: string): string[] {
  const dir = path.join(root, 'docs', 'agent');
  return [path.join(root, 'docs', 'agent-guide.md'), ...fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => path.join(dir, f))];
}

export function extractBlocks(file: string): GuideBlock[] {
  const lines = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n').split('\n');
  const out: GuideBlock[] = [];
  let section = '';
  for (let i = 0; i < lines.length; i++) {
    const h = /^## (\S+)/.exec(lines[i]);
    if (h) section = h[1];
    const m = /^```(.*)$/.exec(lines[i]);
    if (!m) continue;
    const info = m[1].trim();
    const start = i;
    const body: string[] = [];
    for (i++; i < lines.length && !/^```\s*$/.test(lines[i]); i++) body.push(lines[i]);
    const kind = info === 'sh' ? 'sh' : info === 'jsonc project' ? 'project' : info === 'jsonc clip' ? 'clip' : info === 'text' ? 'text' : 'unknown';
    out.push({ file, line: start + 1, section, kind, info, code: body.join('\n') });
  }
  return out;
}

/** A project from a "project" or "clip" block (clip blocks go onto a 1920×1080 project). */
export function projectOf(b: GuideBlock): any {
  const v = parseJsonc(b.code);
  if (b.kind === 'project') return v;
  const clips = Array.isArray(v) ? v : [v];
  const audio = clips.filter((c: any) => c?.type === 'audio');
  const visual = clips.filter((c: any) => c?.type !== 'audio');
  return {
    schemaVersion: 1,
    canvas: { width: 1920, height: 1080, fps: 30 },
    tracks: [...(visual.length ? [{ id: 'v', type: 'visual', clips: visual }] : []), ...(audio.length ? [{ id: 'a', type: 'audio', clips: audio }] : [])],
  };
}

/** The command lines of an "sh" block: comments and blank lines left out, `# …` tails cut. */
export function commandLines(b: GuideBlock): string[] {
  return b.code
    .split('\n')
    .map((l) => l.replace(/\s+#.*$/, '').trim())
    .filter((l) => l && !l.startsWith('#'));
}

/** Split a command line into arguments ("…" and '…' keep spaces). */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

/** Media the recipes refer to, and the example asset each one is made from (acceptance / manual runs). */
export const RECIPE_MEDIA: Record<string, string> = {
  'media/clip.mp4': 'examples/assets/clip-1080p25.mp4',
  'media/clip2.mp4': 'examples/assets/clip-720p30.mp4',
  'media/photo.jpg': 'examples/assets/photo-mandelbrot.jpg',
  'media/photo2.png': 'examples/assets/photo-gradient.png',
  'media/music.mp3': 'examples/assets/music.mp3',
  'media/voice.wav': 'examples/assets/voice.wav',
  'media/logo.png': 'examples/assets/logo-ring.png',
};
