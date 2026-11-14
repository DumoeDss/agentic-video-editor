// Project templates (templates/<id>/, ave init --template): each one is described in both languages,
// validates (stand-in media), uses only media it makes or brings, and uses the features it shows off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { check, fakeDuration, fakeHtml } from './helpers.ts';
import { listTemplates, templateText, TEMPLATES_DIR } from '../src/server/templates.ts';
import { TITLES_DIR } from '../src/presets/titles.ts';
import { parseJsonc } from '../src/core/jsonc.ts';
import { projectName } from '../src/server/new-project.ts';

const srcs = (v: unknown, out: string[] = []): string[] => {
  if (Array.isArray(v)) for (const x of v) srcs(x, out);
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      if ((k === 'src' || k === 'lyricsFile') && typeof x === 'string') out.push(x);
      else srcs(x, out);
    }
  return out;
};

test('templates: six, described in English and Chinese, in a fixed order', () => {
  const t = listTemplates();
  assert.deepEqual(t.map((x) => x.id), ['promo', 'interview', 'vertical', 'data', 'lyric-mv', 'still-mv']);
  for (const x of t) assert.ok(x.title && x.titleZh && x.description && x.descriptionZh && x.placeholders.length, x.id);
  assert.deepEqual([t.find((x) => x.id === 'vertical')!.canvas.width, t.find((x) => x.id === 'vertical')!.canvas.height], [1080, 1920]);
});

test('templates: every project validates, with comments, and every file it uses is made or brought by the template', () => {
  for (const t of listTemplates()) {
    const text = templateText(t.id);
    assert.match(text, /^\{\s*\n\s*\/\/ /, `${t.id}: starts with a comment that explains it`);
    const raw = parseJsonc(text) as any;
    const brought = new Set([...t.placeholders.map((p) => p.file), ...(t.files ?? []), ...(t.components ?? []).map((c) => `components/${c}/clip.html`)]);
    const used = srcs(raw);
    assert.deepEqual(used.filter((s) => !brought.has(s)), [], `${t.id}: files the template does not make`);
    for (const c of t.components ?? []) fakeHtml.set(`components/${c}/clip.html`, fs.readFileSync(path.join(TITLES_DIR, c, 'clip.html'), 'utf8'));
    for (const f of t.files ?? []) assert.ok(fs.existsSync(path.join(TEMPLATES_DIR, t.id, f)), `${t.id}: ${f}`);
    for (const p of t.placeholders) if ("duration" in p) fakeDuration.set(p.file, p.duration);
    const r = check(raw);
    assert.deepEqual(r.issues.map((i) => `${i.severity} ${i.path}: ${i.message}`), [], t.id);
    // what the templates are for: scenes or sequences, styles, beat or clip-relative times, a loudness target
    assert.ok(/"sequence": true/.test(text) && /"styles"/.test(text) && /"audio": \{ "loudness": -14 \}/.test(text), `${t.id}: sequence, styles, loudness`);
    assert.ok(/"\d+b"|"@[\w-]+\.(start|end)/.test(text), `${t.id}: beat or clip-relative times`);
  }
});

test('templates: names for new projects (the editor\'s dialog)', () => {
  assert.equal(projectName('竖屏测试-2'), '竖屏测试-2');
  assert.equal(projectName('my_film'), 'my_film');
  for (const bad of ['', '../x', 'a b', 'a/b', 'x'.repeat(61), 'C:']) assert.equal(projectName(bad), null, bad);
});
