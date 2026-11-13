// The agent guide (docs/agent-guide.md, docs/agent/*.md) stays true to the tool: every command in it
// parses with the real argument parser, every project and clip in it validates, every field it lists
// exists on that clip type, every topic and section it names can be printed by `ave guide`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, fakeHtml } from './helpers.ts';
import { commandLines, extractBlocks, guideFiles, projectOf, splitArgs, type GuideBlock } from '../scripts/guide-blocks.ts';
import { ParsedOnly, parseOnly } from '../src/cli/util.ts';
import { guideText, guideTopics } from '../src/cli/commands/guide.ts';
import { reg } from '../src/core/hub.ts';
import { allClips } from '../src/core/resolve.ts';
import { parseJsonc } from '../src/core/jsonc.ts';
import { cropAt } from '../src/core/crop.ts';
import { SFX_LEVELS } from '../src/cli/commands/audio.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = guideFiles(root);
const blocks = files.flatMap(extractBlocks);
const where = (b: { file: string; line: number }) => `${path.relative(root, b.file).replace(/\\/g, '/')}:${b.line}`;

/** command name -> [module, function], as src/cli/main.ts maps them */
const COMMANDS = new Map(
  [...fs.readFileSync(path.join(root, 'src', 'cli', 'main.ts'), 'utf8').matchAll(/(\w+): \{ run: lazy\('([\w-]+)', '(\w+)'\)/g)].map((m) => [m[1], [m[2], m[3]] as const]),
);

/** Every `ave …` command of the guide: the sh blocks, and inline `ave …` spans without placeholders. */
function commands(): Array<{ at: string; line: string }> {
  const out: Array<{ at: string; line: string }> = [];
  for (const b of blocks.filter((x) => x.kind === 'sh')) for (const line of commandLines(b)) out.push({ at: where(b), line });
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8').replace(/```[\s\S]*?```/g, (s) => s.replace(/[^\n]/g, ' '));
    text.split('\n').forEach((l, i) => {
      for (const m of l.matchAll(/`(ave [^`]+)`/g)) if (!/[<>|…]/.test(m[1])) out.push({ at: `${where({ file: f, line: i + 1 })}`, line: m[1] });
    });
  }
  return out;
}

test('guide: every code block is a checked kind (sh, jsonc project, jsonc clip, text)', () => {
  const bad = blocks.filter((b) => b.kind === 'unknown').map((b) => `${where(b)} \`\`\`${b.info}`);
  assert.deepEqual(bad, []);
  assert.ok(blocks.filter((b) => b.kind === 'project').length >= 14, 'the recipes and the main example');
});

test('guide: every command parses with the real argument parser', async () => {
  const failures: string[] = [];
  const all = commands();
  assert.ok(all.length > 30, `${all.length} commands found`);
  parseOnly.on = true;
  try {
    for (const { at, line } of all) {
      const args = splitArgs(line);
      const c = args[0] === 'ave' ? COMMANDS.get(args[1]) : undefined;
      if (!c) {
        failures.push(`${at}: not an ave command: ${line}`);
        continue;
      }
      const mod = await import(`../src/cli/commands/${c[0]}.ts`);
      try {
        await mod[c[1]](args.slice(2));
        failures.push(`${at}: ran past its argument parsing: ${line}`);
      } catch (e) {
        if (!(e instanceof ParsedOnly)) failures.push(`${at}: ${line}\n    ${(e as Error).message.split('\n')[0]}`);
      }
    }
  } finally {
    parseOnly.on = false;
  }
  assert.deepEqual(failures, []);
});

test('guide: every project and clip validates (stand-in media; built-in title components as themselves)', () => {
  const failures: string[] = [];
  for (const b of blocks.filter((x) => x.kind === 'project' || x.kind === 'clip')) {
    let raw: any;
    try {
      raw = projectOf(b);
    } catch (e) {
      failures.push(`${where(b)}: not JSON: ${(e as Error).message}`);
      continue;
    }
    for (const m of JSON.stringify(raw).matchAll(/components\/([\w-]+)\/clip\.html/g)) {
      const f = path.join(root, 'presets', 'titles', m[1], 'clip.html');
      if (fs.existsSync(f)) fakeHtml.set(m[0], fs.readFileSync(f, 'utf8'));
    }
    const r = check(raw);
    for (const i of r.issues) failures.push(`${where(b)} [${b.section}]: ${i.severity} ${i.path}: ${i.message}`);
  }
  assert.deepEqual(failures, [], 'errors and warnings of the guide\'s projects');
});

test('guide: the clip fields listed in fields.md exist on those clip types', () => {
  const md = fs.readFileSync(path.join(root, 'docs', 'agent', 'fields.md'), 'utf8');
  const keys = (type: string): string[] => {
    const s: any = reg().clipTypes.get(type)?.schema;
    const shape = s?.shape ?? s?._zod?.def?.shape;
    return shape ? Object.keys(typeof shape === 'function' ? shape() : shape) : [];
  };
  const missing: string[] = [];
  let rows = 0;
  for (const m of md.matchAll(/^\| (`(\w+)`|\(visual\)) \| (.+) \|$/gm)) {
    rows++;
    const type = m[2] ?? 'video';
    const known = keys(type);
    assert.ok(known.length, `clip type ${type} has a schema`);
    for (const f of m[3].matchAll(/`(\w+)`/g)) if (!known.includes(f[1])) missing.push(`${m[2] ?? '(visual)'}.${f[1]}`);
  }
  assert.ok(rows >= 15, `${rows} rows`);
  assert.deepEqual(missing, []);
  // every clip type is in the table
  const listed = new Set([...md.matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]));
  assert.deepEqual(reg().clipTypes.list().map((c: any) => c.name).filter((n: string) => !listed.has(n)), []);
});

test('guide: every topic and section it names can be printed; the recipe lists match the recipes', () => {
  const topics = guideTopics();
  assert.deepEqual(topics.map((t) => t.id).sort(), ['checklist', 'choose', 'fields', 'loop', 'recipes']);
  for (const { at, line } of commands()) {
    const a = splitArgs(line);
    if (a[1] !== 'guide') continue;
    const pos = a.slice(2).filter((x) => !x.startsWith('--'));
    assert.doesNotThrow(() => guideText(pos[0], pos[1], pos[2]), `${at}: ${line}`);
  }
  // an agent that only has the tool reads the reference through `ave guide ref`, not as files
  const paths = files.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/docs\/[\w./-]+/g)].map((m) => `${path.basename(f)}: ${m[0]}`));
  assert.deepEqual(paths, [], 'write `ave guide ref <doc>` instead of a docs/ path');
  // the main guide's topic table names every topic, and only those
  const main = fs.readFileSync(path.join(root, 'docs', 'agent-guide.md'), 'utf8');
  assert.deepEqual([...main.matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]).sort(), topics.map((t) => t.id).sort());
  // the recipe id lists (main guide, top of recipes.md) are the recipes, in order; the count is right
  const recipes = topics.find((t) => t.id === 'recipes')!.sections;
  const idLine = (text: string) => [...(/(?:^|Ids: )`opening-title`.*(?:\n.*`)*$/m.exec(text)?.[0] ?? '').matchAll(/`([\w-]+)`/g)].map((m) => m[1]);
  assert.deepEqual(idLine(main), recipes);
  assert.deepEqual(idLine(fs.readFileSync(topics.find((t) => t.id === 'recipes')!.file, 'utf8')), recipes);
  assert.match(main, new RegExp(`\\| ${recipes.length} projects to copy`));
  // every recipe has a project
  const withProject = new Set(blocks.filter((b: GuideBlock) => b.kind === 'project' && b.file.endsWith('recipes.md')).map((b) => b.section));
  assert.deepEqual(recipes.filter((r) => !withProject.has(r)), []);
});

test('guide: the main page stays short (agents have little context)', () => {
  const lines = fs.readFileSync(path.join(root, 'docs', 'agent-guide.md'), 'utf8').split('\n').length;
  assert.ok(lines <= 120, `docs/agent-guide.md has ${lines} lines (at most 120: move details into a topic)`);
});

// ---- round 12: the numbers the guide gives are the ones its projects (and the tools) use

/** Text and logos of a vertical film for feeds stay inside this (docs/agent/checklist.md item 2). */
const VERTICAL_SAFE = { x0: 60, x1: 930, y0: 250, y1: 1520 };
const read = (...p: string[]) => fs.readFileSync(path.join(root, ...p), 'utf8');
const minus = (s: string) => s.replace(/−/g, '-');
const verticalProjects = () => [
  ...blocks
    .filter((b) => b.kind === 'project')
    .map((b) => ({ at: where(b), p: projectOf(b) }))
    .filter((x) => x.p.canvas.height > x.p.canvas.width),
  { at: 'templates/vertical/project.json', p: parseJsonc(read('templates', 'vertical', 'project.json')) },
];

test('guide: vertical safe area — the checklist, the main page and every vertical project use the same numbers', () => {
  const area = `x ${VERTICAL_SAFE.x0}–${VERTICAL_SAFE.x1}, y ${VERTICAL_SAFE.y0}–${VERTICAL_SAFE.y1}`;
  assert.ok(read('docs', 'agent', 'checklist.md').includes(area), 'checklist');
  assert.ok(read('docs', 'agent-guide.md').includes(area), 'main page');
  const vertical = verticalProjects();
  assert.ok(vertical.length >= 4, `${vertical.length} vertical projects (3 recipes + the template)`);
  const bad: string[] = [];
  for (const { at, p } of vertical) {
    const r = check(p);
    for (const { clip } of allClips(r.project!)) {
      if (clip.type !== 'text') continue;
      const [x, y] = clip.props.position as [number, number];
      const [ax] = (clip.props.anchor as [number, number] | undefined) ?? [0.5, 0.5];
      // the anchor point inside the area; a centered line's half width (maxWidth / 2) too
      const half = ax === 0.5 && clip.props.maxWidth ? clip.props.maxWidth / 2 : 0;
      const right = ax === 0 && clip.props.maxWidth ? x + clip.props.maxWidth : x + half;
      if (x - half < VERTICAL_SAFE.x0 || right > VERTICAL_SAFE.x1 || y < VERTICAL_SAFE.y0 || y > VERTICAL_SAFE.y1) bad.push(`${at} ${clip.id}: [${x}, ${y}] maxWidth ${clip.props.maxWidth}`);
      if ((clip.props.fontSize ?? 0) < 48) bad.push(`${at} ${clip.id}: fontSize ${clip.props.fontSize} < 48 (vertical body text)`);
    }
  }
  assert.deepEqual(bad, []);
});

test('guide: frame 0 is the cover — vertical projects start on a picture with the hook readable (no fadeIn, no animIn)', () => {
  const bad: string[] = [];
  for (const { at, p } of verticalProjects()) {
    const r = check(p);
    const atZero = [...allClips(r.project!)].filter(({ clip }) => clip.startFrame === 0 && reg().clipTypes.get(clip.type)?.track === 'visual');
    for (const { clip } of atZero) if (clip.props.fadeIn || clip.transitionIn) bad.push(`${at} ${clip.id}: fades in at frame 0`);
    if (!atZero.some(({ clip }) => clip.type === 'text' && !clip.props.animIn)) bad.push(`${at}: no text readable at frame 0`);
  }
  assert.deepEqual(bad, []);
  assert.match(read('docs', 'agent', 'checklist.md'), /13\. \*\*The first and the last frame\.\*\*/);
});

test('guide: vertical-crop — the formula in the text is what "aspect": "box" computes', () => {
  const text = guideText('recipes', 'vertical-crop').text;
  const c = cropAt({ aspect: 'box' }, 0, 1920, 1080, 1080, 1920);
  const w = 1 - c.l - c.r;
  assert.ok(text.includes(`${(w * 100).toFixed(1)} %`), `${(w * 100).toFixed(1)} %`);
  assert.ok(text.includes(`${Math.round(w * 1920)}×1080 px`), `${Math.round(w * 1920)}×1080`);
  assert.ok(text.includes(`x from ${(w / 2).toFixed(3)} to ${(1 - w / 2).toFixed(3)}`), 'center range');
  assert.ok(text.includes(`= ${w.toFixed(3)}`) && text.includes(`cx × 1920 − ${Math.round((w * 1920) / 2)}, 0, ${Math.round(w * 1920)}, 1080`), 'by hand');
  // the pan of the recipe: 0.35 → 0.6 = 25 % of the source width
  const proj = projectOf(blocks.find((b) => b.kind === 'project' && b.section === 'vertical-crop')!);
  const ck = proj.tracks[0].clips[0].crop.center;
  assert.equal(Math.round((ck[1].v[0] - ck[0].v[0]) * 100), 25);
  assert.ok(text.includes('25 % of the source width (0.35 → 0.6: 480 px of 1920)'));
});

test('guide: beat-cut — "align": "end" makes the new shot complete exactly on its beat', () => {
  const b = blocks.find((x) => x.kind === 'project' && x.section === 'beat-cut')!;
  const raw = projectOf(b);
  const p = check(raw).project!;
  const c4 = p.tracks[0].clips.find((c) => c.id === 'c4')!;
  assert.equal(raw.tracks[0].clips[3].transitionIn.align, 'end');
  const t = c4.transitionIn!;
  assert.equal(t.endFrame, c4.startFrame, 'the transition is over at the cut');
  const beat = (c4.startFrame / p.fps - raw.beatOffset) / (60 / raw.bpm);
  assert.ok(Math.abs(beat - Math.round(beat)) * (60 / raw.bpm) * p.fps < 0.51, `c4 starts on a beat (${beat})`);
});

test('guide: effect levels — the guide and `ave audio` give the same numbers', () => {
  const lv = minus(SFX_LEVELS); // "emphasis ≈ 0 LU, accent -3 … -6 LU"
  const nums = [...lv.matchAll(/-?\d+(?: … -?\d+)? LU/g)].map((m) => m[0]);
  assert.deepEqual(nums, ['0 LU', '-3 … -6 LU']);
  for (const f of [read('docs', 'agent', 'loop.md'), read('docs', 'agent', 'checklist.md')]) {
    const t = minus(f);
    assert.ok(t.includes('emphasis') && t.includes('0 LU') && t.includes('-3 … -6 LU') && t.includes('3–6 LU under'), 'emphasis / accent numbers');
  }
});

test('guide: speed and length — the example\'s numbers are what the resolver makes of it', () => {
  const b = blocks.find((x) => x.kind === 'clip' && x.code.includes('"slow-scene"'))!;
  const p = check(projectOf(b)).project!;
  const g = p.tracks[0].clips[0];
  const slow = g.children!.find((c) => c.id === 'slow')!;
  const title = g.children!.find((c) => c.id === 'slow-title')!;
  // the stand-in media is 10 s long: (10 − 1) / 0.5 = 18 s, and the group as long; the title fills it
  assert.equal(slow.duration, 18);
  assert.equal(g.duration, 18);
  assert.equal(title.duration, 18);
  const fields = read('docs', 'agent', 'fields.md');
  assert.ok(fields.includes('(10 − 1) / 0.5 = **18 s**') && fields.includes('1 + 6 × 0.5 = 4 s'));
});
