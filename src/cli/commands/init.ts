import fs from 'node:fs';
import path from 'node:path';
import { EXIT, UsageError, out, parse } from '../util.ts';
import { createFromTemplate, listTemplates, minimalProject } from '../../server/templates.ts';

export const usage = 'ave init <new-project.json> [--template <id>] [--width 1920] [--height 1080] [--fps 30] [--force]   (templates: ave list templates)';

export async function initCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(
    argv,
    { width: { type: 'string' }, height: { type: 'string' }, fps: { type: 'string' }, force: { type: 'boolean' }, template: { type: 'string' } },
    usage,
  );
  if (positionals.length !== 1) throw new UsageError(`expected the path of the new project file\nusage: ${usage}`);
  const file = path.resolve(positionals[0]);
  if (fs.existsSync(file) && !values.force) throw new UsageError(`${file} already exists (use --force to overwrite)`);
  if (values.template && values.template !== 'blank') {
    // a template: its commented project, placeholder media (made with ffmpeg), the title components it uses
    if (values.width || values.height || values.fps) throw new UsageError('--template brings its own canvas: leave out --width / --height / --fps');
    const known = listTemplates();
    if (!known.some((t) => t.id === values.template)) throw new UsageError(`no template "${values.template}"; templates: blank, ${known.map((t) => t.id).join(', ')} (ave list templates)`);
    const files = await createFromTemplate(values.template, file, { force: values.force });
    out(file);
    for (const f of files.slice(1)) out(`  ${path.relative(path.dirname(file), f).replace(/\\/g, '/')}`);
    out('replace the files in media/ and the words; the comments in the project explain its parts');
    return EXIT.OK;
  }
  const width = values.width ? parseInt(values.width, 10) : 1920;
  const height = values.height ? parseInt(values.height, 10) : 1080;
  const fps = values.fps ? parseFloat(values.fps) : 30;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(minimalProject(path.basename(file, path.extname(file)), width, height, fps), null, 2) + '\n');
  out(file);
  return EXIT.OK;
}
