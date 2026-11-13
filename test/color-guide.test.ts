// The numbers the guide and the color docs give about grading are the ones the code uses (as the guide's
// other numbers: test/guide.test.ts): hue angles, the default window size, the thresholds and the matte
// finesse of the eyedropper, the built-in presets (count, ids, every id the guide names exists, the black
// level of the lifted-toe looks).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hueTable, SKIN_LINE } from '../src/core/grade/hue.ts';
import { DARK_FINESSE, DARK_PICK, NEUTRAL_PICK, WINDOW_SIZE } from '../src/core/grade/key.ts';
import { GRADE_PRESETS } from '../src/presets/grade-presets.ts';
import '../src/core/registries.ts';
import { reg } from '../src/core/hub.ts';
import { gradeCpu } from '../src/core/grade/reference.ts';
import { resolveInputSpace } from '../src/core/grade/spaces.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const recipes = read('docs/agent/recipes.md');
const loop = read('docs/agent/loop.md');
const color = read('docs/color.md');
const cli = read('docs/cli.md');
const hue = (name: string) => hueTable().find((h) => h.name === name)!.hue;

test('guide / docs: the hue angles they quote are the vectorscope angles of those colors', () => {
  assert.match(recipes, new RegExp(`${hue('sky blue')}° is sky blue`));
  assert.match(recipes, new RegExp(`red ${hue('red')}°, skin ${SKIN_LINE}°, green ${hue('green')}°`));
  assert.match(recipes, new RegExp(`skin line \\(${SKIN_LINE}°`));
  // the recipes' qualifiers use those angles
  assert.match(recipes, new RegExp(`"center": ${hue('sky blue')}, `));
  assert.match(recipes, new RegExp(`"center": ${SKIN_LINE}, `));
});

test('guide / docs: a window without a shape takes the share of the box the code gives it', () => {
  const pct = `${Math.round(WINDOW_SIZE * 100)} %`;
  assert.ok(recipes.includes(`takes ${pct} of it`), 'recipes: vignette-window');
  assert.ok(color.includes(`takes ${pct} of\nit`) || color.includes(`takes ${pct} of it`), 'color.md: the shortest forms');
  assert.ok(cli.includes(`(default ${WINDOW_SIZE})`), 'cli.md: ave color window');
});

test('guide / docs: the eyedropper\'s thresholds and matte finesse are the code\'s', () => {
  const f = DARK_FINESSE;
  assert.ok(color.includes(`median luma below ${DARK_PICK}`), 'color.md: dark pick');
  assert.ok(cli.includes(`median saturation below ${NEUTRAL_PICK}`) && cli.includes(`median luma below ${DARK_PICK}`), 'cli.md: the notes');
  assert.ok(color.includes(`\`denoise ${f.denoise}, blur ${f.blur}, cleanBlack ${f.cleanBlack}, cleanWhite ${f.cleanWhite}\``), 'color.md: the finesse in the table header');
});

test('guide / docs: the built-in presets — their number, the table, every preset id the guide names', () => {
  const words = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  assert.match(color, new RegExp(`${words[GRADE_PRESETS.length].replace(/^./, (c) => c.toUpperCase())} are built in`));
  const table = [...color.matchAll(/^\| `([a-z-]+)` \| [^|]+ \| [a-z, ]+ \| /gm)].map((m) => m[1]);
  assert.deepEqual(table, GRADE_PRESETS.map((p) => p.id), 'the presets table, in order');
  const ids = new Set(GRADE_PRESETS.map((p) => p.id));
  for (const [file, text] of [['loop.md', loop], ['recipes.md', recipes], ['color.md', color], ['cli.md', cli]] as const)
    for (const m of text.matchAll(/--preset ([a-z][a-z-]+)/g)) assert.ok(ids.has(m[1]) || m[1] === 'our-look', `${file}: --preset ${m[1]}`);
  // the black level of the lifted-toe looks (the CPU reference: display luma of pure black)
  const black = (id: string) => {
    const layers = GRADE_PRESETS.find((p) => p.id === id)!.grade.map((l) => reg().gradeLayers.require(l.type as string).schema().parse(l) as Record<string, any>);
    const q = gradeCpu(layers, resolveInputSpace('rec709'), [0, 0, 0])!.out;
    return Number(((0.2126 * q[0] + 0.7152 * q[1] + 0.0722 * q[2]) * 100).toFixed(1));
  };
  assert.ok(color.replace(/\s+/g, ' ').includes(`(pure black comes out at ${black('film-print')} % and ${black('faded-matte')} % luma)`), 'color.md: the black of Film print / Faded matte');
});
