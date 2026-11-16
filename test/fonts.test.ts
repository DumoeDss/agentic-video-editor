// Fonts of text clips: where each comes from (project, this machine, nowhere), the warning for a font
// nothing provides, the validate note for fonts only this machine has, `ave fonts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { base, check } from './helpers.ts';
import { stackSource, textFontStacks, textsWithoutFont } from '../src/core/font-usage.ts';
import { installedFonts } from '../src/server/system-fonts.ts';
import { loadProject } from '../src/server/project-loader.ts';
import { portabilityNotes } from '../src/cli/commands/validate.ts';
import { TMP_DIR } from '../src/server/paths.ts';

test('font usage: stacks of text clips and runs, grouped; the source of each stack', () => {
  const r = check({
    ...base([
      { id: 'a', type: 'text', text: 'x', fontFamily: 'Brand Mono', start: 0, duration: 1 },
      { id: 'b', type: 'text', text: 'x', fontFamily: 'brand mono', start: 0, duration: 1 },
      { id: 'c', type: 'text', text: ['x', { text: 'y', fontFamily: ['Nope', 'Local Sans'] }], start: 0, duration: 1 },
      { id: 'd', type: 'text', text: 'x', start: 0, duration: 1 },
      { id: 'e', type: 'text', text: 'x', fontFamily: ['Nope', 'sans-serif'], start: 0, duration: 1 },
    ]),
    fonts: [{ family: 'Brand Mono', src: 'fonts/brand.ttf' }],
  });
  const p = r.project!;
  const uses = textFontStacks(p);
  assert.deepEqual(
    uses.map((u) => [u.stack.join('|'), u.clips.join(',')]),
    [
      ['Brand Mono', 'a,b'],
      ['Nope|Local Sans', 'c'],
      ['Nope|sans-serif', 'e'],
    ],
  );
  // c's own text (outside its run) names no font either
  assert.deepEqual(textsWithoutFont(p), ['c', 'd']);
  const own = new Set(p.fonts.map((f) => f.family.toLowerCase()));
  const installed = (f: string) => f === 'Local Sans';
  assert.deepEqual(stackSource(uses[0].stack, own, installed), { family: 'Brand Mono', source: 'project' });
  assert.deepEqual(stackSource(uses[1].stack, own, installed), { family: 'Local Sans', source: 'installed' });
  assert.deepEqual(stackSource(uses[2].stack, own, installed), { family: 'sans-serif', source: 'generic' });
  assert.deepEqual(stackSource(['Nope'], own, installed), { family: 'Nope', source: 'missing' });
});

test('fonts: a missing text font is a warning, a font only this machine has is a validate note; ave fonts finds it', async () => {
  const fam = [...installedFonts().values()].find((f) => /^[\x20-\x7e]+$/.test(f.name));
  assert.ok(fam, 'this machine has at least one installed font');
  const dir = (fs.mkdirSync(TMP_DIR, { recursive: true }), fs.mkdtempSync(path.join(TMP_DIR, 'fonts-')));
  const file = path.join(dir, 'p.json');
  fs.writeFileSync(
    file,
    JSON.stringify({
      schemaVersion: 1,
      canvas: { width: 640, height: 360, fps: 30 },
      tracks: [
        {
          id: 'v',
          type: 'visual',
          clips: [
            { id: 'gone', type: 'text', text: 'x', fontFamily: 'No Such Font 42', start: 0, duration: 1 },
            { id: 'here', type: 'text', text: 'x', fontFamily: fam.name, start: 0, duration: 1 },
          ],
        },
      ],
    }),
  );
  const load = await loadProject(file);
  assert.ok(load.ok);
  const w = load.issues.filter((i) => /font/.test(i.message));
  assert.equal(w.length, 1, JSON.stringify(w));
  assert.equal(w[0].path, 'tracks[0].clips[0].fontFamily');
  assert.match(w[0].message, /"No Such Font 42" \(text gone\) is not installed on this machine and not in the project's "fonts"/);
  const notes = portabilityNotes(load.project!);
  assert.equal(notes.length, 1);
  assert.ok(notes[0].includes(`"${fam.name}" (here)`), notes[0]);

  const r = spawnSync(process.execPath, ['ave.mjs', 'fonts', fam.name, '--json'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.ok(j.fonts.some((f: any) => f.name === fam.name && f.files.length >= 1));
  const pr = spawnSync(process.execPath, ['ave.mjs', 'fonts', '--project', file], { encoding: 'utf8', windowsHide: true });
  assert.equal(pr.status, 0, pr.stderr);
  // the status first, at a glance; a legend; what another machine needs on a line of its own
  assert.match(pr.stdout, /^ {2}\[MISSING\] +"No Such Font 42"$/m);
  assert.ok(pr.stdout.split('\n').some((l) => /^ {2}\[ok, installed\] +"/.test(l) && l.endsWith(`"${fam.name}"`)), pr.stdout);
  assert.match(pr.stdout, /^ {2}\[MISSING\]: not installed, not in the project, not fetched: a fallback font is drawn$/m);
  assert.match(pr.stdout, /^another machine: 1 installed family must be installed there too/m);
  fs.rmSync(dir, { recursive: true, force: true });
});
