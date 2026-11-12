import fs from 'node:fs';
import path from 'node:path';
import { EXIT, UsageError, out, parse } from '../util.ts';

export const usage = 'ave init <new-project.json> [--width 1920] [--height 1080] [--fps 30] [--force]';

export async function initCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    { width: { type: 'string' }, height: { type: 'string' }, fps: { type: 'string' }, force: { type: 'boolean' } },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected the path of the new project file\nusage: ${usage}`);
  const file = path.resolve(positionals[0]);
  if (fs.existsSync(file) && !values.force) throw new UsageError(`${file} already exists (use --force to overwrite)`);
  const width = values.width ? parseInt(values.width, 10) : 1920;
  const height = values.height ? parseInt(values.height, 10) : 1080;
  const fps = values.fps ? parseFloat(values.fps) : 30;
  const project = {
    schemaVersion: 1,
    name: path.basename(file, path.extname(file)),
    canvas: { width, height, fps, background: '#0b0d12' },
    tracks: [
      {
        id: 'bg',
        type: 'visual',
        clips: [
          {
            id: 'bg-gradient',
            type: 'gradient',
            start: 0,
            duration: 4,
            gradient: { type: 'linear', angle: 135, stops: [{ offset: 0, color: '#1e293b' }, { offset: 1, color: '#0f172a' }] },
          },
        ],
      },
      {
        id: 'titles',
        type: 'visual',
        clips: [
          {
            id: 'title',
            type: 'text',
            start: 0.3,
            duration: 3.4,
            text: 'Hello',
            fontSize: Math.round(height / 9),
            fontWeight: 700,
            color: '#ffffff',
            position: [width / 2, height / 2],
            animIn: { type: 'slideUp', duration: 0.6 },
            animOut: { type: 'fade', duration: 0.4 },
          },
        ],
      },
    ],
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(project, null, 2) + '\n');
  out(file);
  return EXIT.OK;
}
