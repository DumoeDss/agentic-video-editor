// Grade presets and the defaults of stage D (docs/color.md, "Presets, copy and the clip strip"): the
// built-in presets are valid grade stacks with a Chinese name and description, keep the tonal order of a
// gray ramp (no inversion) and stay in range; the preset store (built-in < library < project, broken
// files reported, saving); windows written without a shape; the note of a nearly neutral pick.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../src/core/registries.ts';
import { reg } from '../src/core/hub.ts';
import { GRADE_PRESETS, GRADE_PRESET_CATEGORIES } from '../src/presets/grade-presets.ts';
import { fxZhCN } from '../src/i18n/fx-zh-CN.ts';
import { gradeCpu } from '../src/core/grade/reference.ts';
import { resolveInputSpace } from '../src/core/grade/spaces.ts';
import { pickInfo, suggestQualifier, windowShape, windowValue } from '../src/core/grade/key.ts';
import { findGradePreset, gradeProblem, listGradePresets, saveGradePreset } from '../src/server/grade-presets.ts';

const tmp = path.resolve('out', 'test-color-presets');

test('built-in presets: 8–12, valid stacks of primary / curves layers, a Chinese name, a known category', () => {
  assert.ok(GRADE_PRESETS.length >= 8 && GRADE_PRESETS.length <= 12, `${GRADE_PRESETS.length} presets`);
  assert.equal(new Set(GRADE_PRESETS.map((p) => p.id)).size, GRADE_PRESETS.length, 'unique ids');
  for (const p of GRADE_PRESETS) {
    assert.equal(gradeProblem(p.grade), null, p.id);
    assert.ok(p.grade.every((l) => l.type === 'primary' || l.type === 'curves'), `${p.id}: ordinary editable layers`);
    assert.ok((GRADE_PRESET_CATEGORIES as readonly string[]).includes(p.category), `${p.id}: category ${p.category}`);
    const zh = (fxZhCN.gradePreset as Record<string, [string, string]>)[p.id];
    assert.ok(zh?.[0] && zh?.[1], `${p.id}: Chinese name and description`);
    assert.ok(fxZhCN.category[p.category], `category ${p.category} in Chinese`);
  }
});

test('built-in presets keep the order of a gray ramp (no tonal inversion) and stay in range; monochrome ones are gray', () => {
  const sp = resolveInputSpace('rec709');
  for (const p of GRADE_PRESETS) {
    const layers = p.grade.map((l) => reg().gradeLayers.require(l.type as string).schema().parse(l) as Record<string, any>);
    let prev = -1;
    for (let i = 0; i <= 64; i++) {
      const v = i / 64;
      const o = gradeCpu(layers, sp, [v, v, v])!.out;
      const y = 0.2126 * o[0] + 0.7152 * o[1] + 0.0722 * o[2];
      assert.ok(y >= prev - 1e-6, `${p.id}: luma falls at ${v.toFixed(3)} (${prev.toFixed(4)} → ${y.toFixed(4)})`);
      assert.ok(y > -0.02 && y < 1.02, `${p.id}: ${y} at ${v}`);
      prev = y;
    }
    if (p.category === 'monochrome') {
      const o = gradeCpu(layers, sp, [0.8, 0.2, 0.1])!.out;
      assert.ok(Math.max(...o) - Math.min(...o) < 1e-3, `${p.id}: a color comes out gray (${o})`);
    }
  }
});

test('the preset store: built-in, then the library ($AVE_GRADE_DIR), then the project\'s grades/; broken files are reported; saving', () => {
  fs.rmSync(tmp, { recursive: true, force: true });
  const proj = path.join(tmp, 'film', 'film.json');
  fs.mkdirSync(path.join(tmp, 'film', 'grades'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'lib'), { recursive: true });
  fs.writeFileSync(proj, '{}');
  const layer = { type: 'primary', saturation: 0.5 };
  fs.writeFileSync(path.join(tmp, 'lib', 'noir.json'), JSON.stringify({ name: 'Library noir', grade: [layer] }));
  fs.writeFileSync(path.join(tmp, 'lib', 'shared.json'), JSON.stringify({ name: 'Shared', grade: [layer] }));
  fs.writeFileSync(path.join(tmp, 'film', 'grades', 'shared.json'), JSON.stringify({ name: 'Project shared', grade: [layer] }));
  fs.writeFileSync(path.join(tmp, 'film', 'grades', 'broken.json'), JSON.stringify({ grade: [{ type: 'primary', saturation: 'lots' }] }));
  const prev = process.env.AVE_GRADE_DIR;
  process.env.AVE_GRADE_DIR = path.join(tmp, 'lib');
  try {
    const all = listGradePresets(proj);
    assert.equal(findGradePreset('noir', proj)?.where, 'library', 'the library overrides a built-in');
    assert.equal(findGradePreset('shared', proj)?.name, 'Project shared', 'the project overrides the library');
    assert.equal(findGradePreset('film-print', proj)?.where, 'builtin');
    assert.match(all.find((p) => p.id === 'broken')!.error!, /layer 0 \(primary\) saturation/);
    const file = saveGradePreset({ id: 'mine', grade: [layer], where: 'project', projectFile: proj });
    assert.equal(path.dirname(file), path.join(tmp, 'film', 'grades'));
    assert.equal(findGradePreset('mine', proj)?.grade.length, 1);
    assert.throws(() => saveGradePreset({ id: 'mine', grade: [layer], where: 'project', projectFile: proj }), /exists/);
    assert.throws(() => saveGradePreset({ id: 'no good', grade: [layer], where: 'project', projectFile: proj }), /letters, digits/);
    assert.throws(() => saveGradePreset({ id: 'empty', grade: [], where: 'project', projectFile: proj }), /non-empty/);
    delete process.env.AVE_GRADE_DIR;
    assert.throws(() => saveGradePreset({ id: 'x', grade: [layer], where: 'library', projectFile: proj }), /AVE_GRADE_DIR/);
  } finally {
    if (prev === undefined) delete process.env.AVE_GRADE_DIR;
    else process.env.AVE_GRADE_DIR = prev;
  }
});

test('a window written without its shape: centred in the box, 60 % of it (ellipse, rect, gradient); the CPU key follows', () => {
  const box: [number, number] = [1280, 720];
  assert.deepEqual(windowShape({ type: 'ellipse' }, box), { type: 'ellipse', center: [640, 360], radius: [384, 216] });
  assert.deepEqual(windowShape({ type: 'rect' }, box).rect, [256, 144, 768, 432]);
  assert.deepEqual(windowShape({ type: 'gradient' }, box), { type: 'gradient', from: [640, 0], to: [640, 432] });
  assert.deepEqual(windowShape({ type: 'ellipse', center: [100, 100] }, box, 0.5).radius, [320, 180], 'a given center stays; --size 0.5');
  const w = { type: 'ellipse' };
  assert.equal(windowValue(w, [640, 360], 1, box), 1, 'centre');
  assert.ok(Math.abs(windowValue(w, [640 + 384, 360], 1, box) - 0.5) < 1e-9, 'on the outline at 0.3 × width');
  assert.equal(windowValue(w, [20, 20], 1, box), 0, 'corner');
  assert.equal(reg().gradeLayers.require('primary').schema().safeParse({ type: 'primary', windows: [{ type: 'ellipse' }, { type: 'gradient' }, { type: 'rect', invert: true }] }).success, true, 'shorthand validates');
  assert.equal(reg().gradeLayers.require('primary').schema().safeParse({ type: 'primary', windows: [{ type: 'path' }] }).success, false, 'a path needs its points');
});

test('a nearly neutral pick is said to be selected by luma only; a dark pick gets the matte finesse', () => {
  const warmWhite: Array<[number, number, number]> = Array.from({ length: 30 }, (_, i) => [0.9, 0.88 - (i % 3) * 0.002, 0.84]);
  const info = pickInfo(warmWhite);
  assert.ok(info.neutral && !info.dark, JSON.stringify(info));
  const q = suggestQualifier(warmWhite);
  assert.ok(!q.hue && q.lum, `luma only: ${JSON.stringify(q)}`);
  const dark = pickInfo([[0.1, 0.05, 0.05], [0.12, 0.06, 0.05]]);
  assert.ok(dark.dark && !dark.neutral, JSON.stringify(dark));
});
