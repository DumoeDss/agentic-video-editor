// Round 6 #1: undo/redo on a project file that was changed on disk after the edit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../src/core/registries.ts';
import { createEditor } from '../src/server/editor.ts';
import { replaceValue, valueAt } from '../src/core/jsonc-edit.ts';
import { EditError } from '../src/core/edit-ops.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, '.cache', 'tmp', `test-history-${process.pid}`);
fs.mkdirSync(dir, { recursive: true });

const K = (t: number | string, v: number, ease?: string) => ({ t, v, ...(ease ? { ease } : {}) });
const KEYS = [K(0, 0.58), K(18.867, 0.58), K(23.867, 0.58), K(24.733, 0.58), K('end', 0.58)];
const PATH = ['tracks', 0, 'clips', 0, 'opacity'];

function project(name: string): string {
  const file = path.join(dir, `${name}.json`);
  const text = [
    '{',
    '  // undo test',
    '  "schemaVersion": 1,',
    '  "canvas": { "width": 320, "height": 180, "fps": 30 },',
    '  "tracks": [',
    '    { "id": "v", "type": "visual", "clips": [',
    `      { "id": "score", "type": "color", "color": "#123", "start": 0, "duration": 26, "opacity": ${JSON.stringify(KEYS)} },`,
    '      { "id": "other", "type": "color", "color": "#456", "start": 0, "duration": 26 }',
    '    ] }',
    '  ]',
    '}',
  ].join('\n');
  fs.writeFileSync(file, text);
  return file;
}
const editorFor = (file: string) => createEditor({ projectFile: file, adopt: () => 1, log: () => {} });
const read = (f: string) => fs.readFileSync(f, 'utf8');

test('undo never overwrites a keyframe list edited on disk after the edit (round 6 #1: the reported case)', async () => {
  const file = project('reported');
  const ed = editorFor(file);
  // in the editor: drag the 18.867 point down, then (by mistake) add a point at 4.833
  const dragged = KEYS.map((k) => (k.t === 18.867 ? K(18.867, 0.034) : k));
  await ed.edit({ ops: [{ op: 'set', path: PATH, value: dragged }], label: 'drag' });
  const withMistake = [dragged[0], K(4.833, 0.58), ...dragged.slice(1)];
  await ed.edit({ ops: [{ op: 'set', path: PATH, value: withMistake }], label: 'mis-click' });
  // on disk: remove the 4.833 point, 18.867 -> 0.3 + ease, 23.867 -> 0.3, ease on 24.733
  const external = [K(0, 0.58), K(18.867, 0.3, 'easeInOut'), K(23.867, 0.3), K(24.733, 0.58, 'easeInOut'), K('end', 0.58)];
  const onDisk = replaceValue(read(file), PATH, external);
  fs.writeFileSync(file, onDisk);
  // undo: refused, the file keeps the external edit, the history is cleared
  await assert.rejects(ed.step('undo'), (e: Error) => e instanceof EditError && e.status === 409 && /changed in the file after this edit/.test(e.message) && /history was cleared/.test(e.message));
  assert.equal(read(file), onDisk);
  assert.deepEqual(valueAt(read(file), PATH), external);
  assert.deepEqual(ed.history(), { undo: null, redo: null });
});

test('undo reverts only the keyframe it changed when another keyframe was edited on disk', async () => {
  const file = project('fine');
  const ed = editorFor(file);
  const dragged = KEYS.map((k) => (k.t === 18.867 ? K(18.867, 0.2) : k));
  await ed.edit({ ops: [{ op: 'set', path: PATH, value: dragged }], label: 'drag' });
  // on disk: a different keyframe changes (value + ease)
  const onDisk = replaceValue(read(file), [...PATH, 2], K(23.867, 0.3, 'easeIn'));
  fs.writeFileSync(file, onDisk);
  await ed.step('undo');
  const now = valueAt(read(file), PATH) as any[];
  assert.deepEqual(now[1], K(18.867, 0.58), 'the dragged point is back');
  assert.deepEqual(now[2], K(23.867, 0.3, 'easeIn'), 'the point edited on disk is kept');
  // only that one value's characters changed
  assert.equal(read(file), onDisk.replace('{ "t": 18.867, "v": 0.2 }', '{ "t": 18.867, "v": 0.58 }'));
  // redo works the same way
  await ed.step('redo');
  assert.deepEqual((valueAt(read(file), PATH) as any[])[1], K(18.867, 0.2));
  assert.deepEqual((valueAt(read(file), PATH) as any[])[2], K(23.867, 0.3, 'easeIn'));
});

test('undo of an edit whose exact value was changed on disk is refused; unrelated changes merge', async () => {
  const file = project('same');
  const ed = editorFor(file);
  const dragged = KEYS.map((k) => (k.t === 18.867 ? K(18.867, 0.2) : k));
  await ed.edit({ ops: [{ op: 'set', path: PATH, value: dragged }], label: 'drag' });
  // on disk: the same keyframe changed again
  fs.writeFileSync(file, replaceValue(read(file), [...PATH, 1, 'v'], 0.4));
  const before = read(file);
  await assert.rejects(ed.step('undo'), (e: Error) => e instanceof EditError && e.status === 409 && /\[1\]\.v|\.1\.v|opacity/.test(e.message));
  assert.equal(read(file), before);
  // a fresh edit + an unrelated change on disk: undo works and keeps the unrelated change
  await ed.edit({ ops: [{ op: 'set', path: PATH, value: KEYS }], label: 'reset' });
  fs.writeFileSync(file, replaceValue(read(file), ['canvas', 'fps'], 25));
  await ed.step('undo');
  assert.equal(valueAt(read(file), ['canvas', 'fps']), 25);
  assert.deepEqual((valueAt(read(file), PATH) as any[])[1], K(18.867, 0.4));
});
