// `ave color copy | preset | window`: grades written into a project file (docs/color.md, "Presets" and
// "Qualifiers and windows"). Every change goes through the editor's minimal-diff edit engine
// (src/core/edit-ops.ts): only the touched lines change, comments and formatting stay; the result
// is validated before it is written.
//   copy     a clip's grade (or some of its layers) onto other clips (replace, or --append)
//   preset   list | apply a preset to clips | save a clip's grade as a preset (grades/ or $AVE_GRADE_DIR)
//   window   add a default window (centred in the clip's box, a share of it) to a grade layer
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from '../../server/project-loader.ts';
import { allClips } from '../../core/resolve.ts';
import { applyEdits, locate, type EditOp } from '../../core/edit-ops.ts';
import { valueAt } from '../../core/jsonc-edit.ts';
import { windowShape, WINDOW_SIZE } from '../../core/grade/key.ts';
import type { RClip, RProject } from '../../core/types.ts';
import { findGradePreset, gradeProblem, ID_RE, libraryDir, listGradePresets, saveGradePreset } from '../../server/grade-presets.ts';
import { runJob } from '../frame-job.ts';
import { EXIT, UsageError, err, out, parse, parseFrames, printIssues, printJson, splitIssues } from '../util.ts';

export const editUsage =
  'ave color copy <project.json> --from <clip> --to <clip>[,<clip>…] [--layers a-b] [--append] [--json]\n' +
  '       ave color preset list [<project.json>] [--json]\n' +
  '       ave color preset apply <project.json> --preset <id> --clip <clip>[,<clip>…] [--append] [--json]\n' +
  '       ave color preset save <project.json> --clip <clip> --name <id> [--layers a-b] [--title "…"] [--description "…"] [--library] [--force] [--json]\n' +
  '       ave color window <project.json> --clip <clip> --layer <n> --add ellipse|rect|gradient [--size 0.6] [--feather px] [--json]';

type Loaded = Awaited<ReturnType<typeof loadProject>> & { project: RProject };

async function load(file: string, json: boolean): Promise<Loaded | null> {
  const l = await loadProject(file);
  if (!l.ok || !l.project) {
    if (json) printJson({ ok: false, file: l.file, ...splitIssues(l.issues) });
    else {
      printIssues(l.issues);
      err('project is invalid; nothing written');
    }
    return null;
  }
  return l as Loaded;
}
const clipOf = (p: RProject, id: string): RClip => {
  const c = [...allClips(p)].map((x) => x.clip).find((x) => x.id === id);
  if (!c) throw new UsageError(`no clip "${id}"`);
  return c;
};
/** a clip's "grade" as written in the file (keyframes and all; a "$constant" stays a reference) */
function rawGrade(src: string, c: RClip): unknown {
  const loc = locate(src, [...c.jsonPath, 'grade']);
  return valueAt(src, loc.path);
}
function layerRange(spec: string | undefined, n: number): [number, number] {
  if (!spec) return [0, n - 1];
  const m = /^(\d+)(?:-(\d+))?$/.exec(spec);
  if (!m) throw new UsageError('--layers must be an index or a range like 0-2 (positions in the clip\'s "grade" array)');
  const a = Number(m[1]);
  const b = m[2] !== undefined ? Number(m[2]) : a;
  if (b < a || b >= n) throw new UsageError(`--layers ${spec}: the clip has layers 0-${n - 1}`);
  return [a, b];
}
/** apply ops to the file text, validate the result, write it; the number of changed lines */
async function write(l: Loaded, ops: EditOp[]): Promise<{ changed: number; notes: string[] }> {
  const src = fs.readFileSync(l.file, 'utf8');
  const applied = applyEdits(src, ops);
  const tmp = `${l.file}.ave-check.json`;
  fs.writeFileSync(tmp, applied.text);
  try {
    const check = await loadProject(tmp);
    if (!check.ok) throw new Error(`the result would be invalid: ${splitIssues(check.issues).errors.map((e: any) => e.message ?? String(e)).slice(0, 3).join('; ')}`);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  fs.writeFileSync(l.file, applied.text);
  // the changed region: between the lines that stayed at the start and at the end
  const a = src.split('\n');
  const b = applied.text.split('\n');
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { changed: Math.max(a.length, b.length) - p - s, notes: applied.notes };
}
/** ops that put `layers` into each target clip: replace its grade, or append to it */
function gradeOps(src: string, targets: RClip[], layers: unknown, append: boolean): EditOp[] {
  const ops: EditOp[] = [];
  for (const c of targets) {
    const path = [...c.jsonPath, 'grade'];
    const cur = rawGrade(src, c);
    if (append && Array.isArray(cur) && Array.isArray(layers)) layers.forEach((x, i) => ops.push({ op: 'insert', path, index: cur.length + i, value: x }));
    else ops.push({ op: 'set', path, value: layers });
  }
  return ops;
}

export async function colorEditCmd(sub: string, argv: string[]): Promise<number> {
  if (sub === 'copy') return copy(argv);
  if (sub === 'preset') return preset(argv);
  if (sub === 'window') return window(argv);
  throw new UsageError(`unknown "ave color" command "${sub}"\nusage: ${editUsage}`);
}

async function copy(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { from: { type: 'string' }, to: { type: 'string' }, layers: { type: 'string' }, append: { type: 'boolean' }, json: { type: 'boolean' } }, editUsage);
  if (positionals.length !== 1 || !values.from || !values.to) throw new UsageError(`expected a project, --from and --to\nusage: ${editUsage}`);
  const l = await load(positionals[0], !!values.json);
  if (!l) return EXIT.INVALID;
  const src = fs.readFileSync(l.file, 'utf8');
  const from = clipOf(l.project, values.from);
  let layers = rawGrade(src, from);
  if (layers === undefined) throw new UsageError(`clip "${from.id}" has no "grade"`);
  if (typeof layers === 'string') {
    if (values.layers) throw new UsageError(`clip "${from.id}" uses the shared grade ${layers}: copy all of it (without --layers), or edit the constant`);
  } else if (Array.isArray(layers)) {
    const [a, b] = layerRange(values.layers, layers.length);
    layers = layers.slice(a, b + 1);
  }
  const targets = values.to.split(',').map((id) => clipOf(l.project, id.trim()));
  if (targets.some((c) => c.id === from.id)) throw new UsageError('--to includes the --from clip');
  const r = await write(l, gradeOps(src, targets, layers, !!values.append));
  const res = { ok: true, file: l.file, from: from.id, to: targets.map((c) => c.id), layers: Array.isArray(layers) ? layers.length : layers, append: !!values.append, linesChanged: r.changed, notes: r.notes };
  if (values.json) printJson(res);
  else {
    out(`${l.file}: the grade of "${from.id}" (${typeof layers === 'string' ? `shared: ${layers}` : `${(layers as unknown[]).length} layer${(layers as unknown[]).length === 1 ? '' : 's'}`}) ${values.append ? 'appended to' : 'copied onto'} ${targets.map((c) => `"${c.id}"`).join(', ')} (${r.changed} line${r.changed === 1 ? '' : 's'} changed)`);
    for (const n of r.notes) out(`  note: ${n}`);
  }
  return EXIT.OK;
}

async function preset(argv: string[]): Promise<number> {
  const [what, ...rest] = argv;
  if (what === 'list') {
    const { values, positionals } = parse(rest, { json: { type: 'boolean' } }, editUsage);
    const file = positionals[0] ? path.resolve(positionals[0]) : undefined;
    const items = listGradePresets(file);
    if (values.json) printJson({ ok: true, library: libraryDir(), items: items.map(({ file: f, ...x }) => ({ ...x, file: f ?? null })) });
    else {
      for (const p of items) out(`${p.id.padEnd(18)} ${p.where.padEnd(8)} ${p.category.padEnd(11)} ${p.grade.length} layer${p.grade.length === 1 ? ' ' : 's'}  ${p.name}: ${p.description}${p.error ? `  [unusable: ${p.error}]` : ''}`);
      out(`(built-in presets; ${libraryDir() ? `the library ${libraryDir()}` : 'no library (set AVE_GRADE_DIR)'}; ${file ? `the project's grades/` : 'give a project to see its grades/'})`);
    }
    return EXIT.OK;
  }
  if (what === 'apply') {
    const { values, positionals } = parse(rest, { preset: { type: 'string' }, clip: { type: 'string' }, append: { type: 'boolean' }, json: { type: 'boolean' } }, editUsage);
    if (positionals.length !== 1 || !values.preset || !values.clip) throw new UsageError(`expected a project, --preset and --clip\nusage: ${editUsage}`);
    const l = await load(positionals[0], !!values.json);
    if (!l) return EXIT.INVALID;
    const p = findGradePreset(values.preset, l.file);
    if (!p) throw new UsageError(`no preset "${values.preset}" (ave color preset list ${positionals[0]})`);
    if (p.error) throw new UsageError(`preset "${p.id}" (${p.file}) cannot be used: ${p.error}`);
    const src = fs.readFileSync(l.file, 'utf8');
    const targets = values.clip.split(',').map((id) => clipOf(l.project, id.trim()));
    const r = await write(l, gradeOps(src, targets, p.grade, !!values.append));
    if (values.json) printJson({ ok: true, file: l.file, preset: p.id, where: p.where, clips: targets.map((c) => c.id), layers: p.grade.length, append: !!values.append, linesChanged: r.changed });
    else out(`${l.file}: preset "${p.id}" (${p.name}, ${p.grade.length} layer${p.grade.length === 1 ? '' : 's'}) ${values.append ? 'appended to' : 'is now the grade of'} ${targets.map((c) => `"${c.id}"`).join(', ')} (${r.changed} line${r.changed === 1 ? '' : 's'} changed); edit it like any grade`);
    return EXIT.OK;
  }
  if (what === 'save') {
    const { values, positionals } = parse(rest, { clip: { type: 'string' }, name: { type: 'string' }, layers: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' }, library: { type: 'boolean' }, force: { type: 'boolean' }, json: { type: 'boolean' } }, editUsage);
    if (positionals.length !== 1 || !values.clip || !values.name) throw new UsageError(`expected a project, --clip and --name\nusage: ${editUsage}`);
    if (!ID_RE.test(values.name)) throw new UsageError(`--name "${values.name}": letters, digits, . _ - (it is the file name)`);
    const l = await load(positionals[0], !!values.json);
    if (!l) return EXIT.INVALID;
    const src = fs.readFileSync(l.file, 'utf8');
    const c = clipOf(l.project, values.clip);
    let layers = rawGrade(src, c);
    if (typeof layers === 'string') layers = c.props.grade; // a shared grade: its layers as they resolve
    if (!Array.isArray(layers) || !layers.length) throw new UsageError(`clip "${c.id}" has no grade layers`);
    const [a, b] = layerRange(values.layers, layers.length);
    const grade = layers.slice(a, b + 1);
    const problem = gradeProblem(grade);
    if (problem) throw new UsageError(problem);
    const file = saveGradePreset({ id: values.name, name: values.title ?? values.name, description: values.description ?? `from clip "${c.id}" of ${path.basename(l.file)}`, grade, where: values.library ? 'library' : 'project', projectFile: l.file, overwrite: !!values.force });
    if (values.json) printJson({ ok: true, file, id: values.name, layers: grade.length });
    else out(`${file}: preset "${values.name}" (${grade.length} layer${grade.length === 1 ? '' : 's'} of "${c.id}"); ave color preset apply <project> --preset ${values.name} --clip …`);
    return EXIT.OK;
  }
  throw new UsageError(`expected "ave color preset list | apply | save"\nusage: ${editUsage}`);
}

async function window(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { clip: { type: 'string' }, layer: { type: 'string' }, add: { type: 'string' }, size: { type: 'string' }, feather: { type: 'string' }, time: { type: 'string', short: 't' }, json: { type: 'boolean' }, 'no-daemon': { type: 'boolean' } }, editUsage);
  if (positionals.length !== 1 || !values.clip || values.layer === undefined || !values.add) throw new UsageError(`expected a project, --clip, --layer and --add\nusage: ${editUsage}`);
  if (!['ellipse', 'rect', 'gradient'].includes(values.add)) throw new UsageError('--add ellipse | rect | gradient (a path needs its points: write them in the file)');
  const size = values.size !== undefined ? Number(values.size) : WINDOW_SIZE;
  if (!(size > 0 && size <= 2)) throw new UsageError('--size: the share of the clip\'s box, e.g. 0.6 (60 %)');
  const l = await load(positionals[0], !!values.json);
  if (!l) return EXIT.INVALID;
  const c = clipOf(l.project, values.clip);
  const src = fs.readFileSync(l.file, 'utf8');
  const g = rawGrade(src, c);
  const li = Number(values.layer);
  if (!Array.isArray(g) || !Number.isInteger(li) || li < 0 || li >= g.length) throw new UsageError(`clip "${c.id}" has ${Array.isArray(g) ? `grade layers 0-${g.length - 1}` : 'no grade layers written in it'}`);
  // the clip's box (its untransformed size: a video's fitted frame, a text box …) from the layout
  const [frame] = values.time ? parseFrames([values.time], l.project) : [Math.min(c.endFrame - 1, c.startFrame)];
  const r = await runJob(l, { mode: 'layout', frames: [frame], scale: 1, format: 'png', hash: false }, { noDaemon: values['no-daemon'] });
  const item = r.result?.layout?.[frame]?.find((x: any) => x.id === c.id && !x.group);
  const box: [number, number] = item ? [item.size.w, item.size.h] : [l.project.width, l.project.height];
  const w: Record<string, unknown> = windowShape({ type: values.add }, box, size);
  const feather = values.feather !== undefined ? Number(values.feather) : values.add === 'gradient' ? undefined : Math.round(Math.min(...box) * 0.06);
  if (feather !== undefined) w.feather = feather;
  const path0 = [...c.jsonPath, 'grade', li, 'windows'];
  const cur = valueAt(src, locate(src, path0).path);
  const ops: EditOp[] = Array.isArray(cur) ? [{ op: 'insert', path: path0, index: cur.length, value: w }] : [{ op: 'set', path: path0, value: [w] }];
  const res = await write(l, ops);
  if (values.json) printJson({ ok: true, file: l.file, clip: c.id, layer: li, box, window: w, linesChanged: res.changed });
  else out(`${l.file}: layer ${li} of "${c.id}" has a new window ${JSON.stringify(w)} (the clip's box is ${box[0]}×${box[1]})`);
  return EXIT.OK;
}
