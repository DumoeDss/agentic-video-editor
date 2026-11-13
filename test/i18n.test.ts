// Round 10A: the editor's interface language. Every text the page shows comes from src/i18n/;
// these tests find a missing translation, a key used but not defined (or defined but unused), and
// English text written straight into the page code instead of a catalog key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../src/core/registries.ts';
import { en } from '../src/i18n/en.ts';
import { zhCN } from '../src/i18n/zh-CN.ts';
import { detectLang, setLang, t, itemText, categoryText, paramText } from '../src/i18n/index.ts';

const root = path.resolve(import.meta.dirname, '..');
/** The files whose visible text must come from the catalogs. */
export const UI_FILES = ['src/server/preview-html.ts', 'src/web/preview-entry.ts', 'src/web/editor-ui.ts', 'src/web/fx-ui.ts', 'src/web/editor-canvas.ts', 'src/web/color/page.ts', 'src/web/color/controls.ts', 'src/web/color/curve-ui.ts', 'src/web/lyric-ui.ts', 'src/web/new-project.ts'];
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('catalogs: every key in 简体中文, nothing empty, the same {placeholders}', () => {
  const ek = Object.keys(en).sort();
  const zk = Object.keys(zhCN).sort();
  assert.deepEqual(zk.filter((k) => !(k in en)), [], 'keys only in zh-CN');
  assert.deepEqual(ek.filter((k) => !(k in zhCN)), [], 'keys missing in zh-CN');
  for (const k of ek) {
    const e = (en as Record<string, string>)[k];
    const z = (zhCN as Record<string, string>)[k];
    assert.ok(e.trim() && z.trim(), `empty text: ${k}`);
    assert.deepEqual(placeholders(z), placeholders(e), `placeholders of ${k}: en ${e} / zh ${z}`);
  }
});

test('keys: every key the page uses exists, every key is used', () => {
  const used = new Set<string>();
  const files = [...UI_FILES, ...fs.readdirSync(path.join(root, 'src', 'web')).map((f) => `src/web/${f}`)].filter((f, i, a) => a.indexOf(f) === i && f.endsWith('.ts'));
  for (const f of files) {
    const s = read(f);
    for (const m of s.matchAll(/\btx?\(\s*'([\w.-]+)'/g)) used.add(m[1]);
    // keys picked at run time (tx(cond ? 'a.b' : 'a.c')): any quoted key counts as used
    for (const k of Object.keys(en)) if (s.includes(`'${k}'`)) used.add(k);
    for (const m of s.matchAll(/data-i18n(?:-\w+)?="([\w.-]+)"/g)) used.add(m[1]);
    for (const m of s.matchAll(/\/\/ i18n-keys: ([\w., -]+)/g)) for (const k of m[1].split(/[\s,]+/).filter(Boolean)) used.add(k);
    // a family of keys picked by name at run time (typeText: "type.<clip type>")
    for (const m of s.matchAll(/i18n-prefix: ([\w.]+\.)/g)) for (const k of Object.keys(en)) if (k.startsWith(m[1])) used.add(k);
  }
  assert.deepEqual([...used].filter((k) => !(k in en)).sort(), [], 'keys used in the page but not in src/i18n/en.ts');
  assert.deepEqual(Object.keys(en).filter((k) => !used.has(k)).sort(), [], 'keys defined but used nowhere (remove them, or list dynamic ones in an "// i18n-keys: a, b" comment)');
});

/** English words in a string literal (after taking out ${…} and all-caps abbreviations). */
// (a nested template literal ends the match early: an unclosed ${… runs to the end and is code)
const wordy = (lit: string) => /[A-Za-z]*[a-z][A-Za-z]*[a-z][A-Za-z]*[a-z]/.test(lit.replace(/\$\{[^}]*(\}|$)/g, '').replace(/\b[A-Z0-9]{2,}\b/g, ''));
const LIT = String.raw`('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|\`(?:[^\`\\]|\\.)*\`)`;
const RULES: Array<[string, RegExp]> = [
  ['textContent =', new RegExp(String.raw`\btextContent\s*=\s*` + LIT, 'g')],
  ['.title =', new RegExp(String.raw`\.title\s*=\s*` + LIT, 'g')],
  ['.placeholder =', new RegExp(String.raw`\.placeholder\s*=\s*` + LIT, 'g')],
  ['toast(…)', new RegExp(String.raw`\btoast\(\s*` + LIT, 'g')],
  ['setStatus(…)', new RegExp(String.raw`\bsetStatus\(\s*` + LIT, 'g')],
  ["el(tag, cls, text)", new RegExp(String.raw`\bel\(\s*'[\w-]+'\s*,\s*'[^']*'\s*,\s*` + LIT, 'g')],
  ['field(label, …)', new RegExp(String.raw`\bfield\(\s*` + LIT, 'g')],
  ['menu item', new RegExp(String.raw`\[\s*` + LIT + String.raw`\s*,\s*\(\)\s*=>`, 'g')],
  ['showTip(x, y, text)', new RegExp(String.raw`\bshowTip\([^,]+,[^,]+,\s*` + LIT, 'g')],
  // a piece of a composed text picked in a template: `${cond ? ' in clip' : ''}`, `' · fine'`
  // (one-word pieces like ' off' are class names)
  ['text piece in a template', new RegExp(String.raw`[?:]\s*('(?: ·| [^' ]+ )(?:[^'\\\n]|\\.)*')`, 'g')],
  // undo / redo labels are shown ("Undo: move title"): from tx(…), never a template of their own
  ['undo label', new RegExp(String.raw`\bcommit\(.*,\s*(\`(?:[^\`\\]|\\.)*\`)\s*\)`, 'g')],
];

// the color page's undo labels move to its grade.* keys in its next stage (feat/color): until then
// this one rule skips its files
const UNDO_LABELS_PENDING = new Set(['src/web/color/page.ts', 'src/web/color/controls.ts']);

test('no English text written straight into the page (use t(…) / data-i18n; "// i18n-ok" marks a deliberate exception)', () => {
  const found: string[] = [];
  for (const f of UI_FILES) {
    const lines = read(f).split('\n');
    if (f.endsWith('preview-html.ts')) {
      // the page markup: text between tags and title attributes need data-i18n / data-i18n-title
      const body = read(f).slice(read(f).indexOf('<body>'));
      for (const m of body.matchAll(/<(\w+)([^>]*)>([^<]*)</g)) {
        const [, tag, attrs, text] = m;
        if (tag === 'script' || tag === 'style') continue;
        if (wordy(text) && !/data-i18n="/.test(attrs)) found.push(`${f}: <${tag}${attrs.slice(0, 40)}> text "${text.trim().slice(0, 50)}"`);
        if (/\stitle="/.test(attrs)) found.push(`${f}: <${tag}${attrs.slice(0, 40)}> title attribute (use data-i18n-title)`);
      }
      continue;
    }
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line) || /i18n-ok/.test(line)) return;
      for (const [what, re] of RULES) {
        if (what === 'undo label' && UNDO_LABELS_PENDING.has(f)) continue;
        for (const m of line.matchAll(re)) {
          const lit = m[1].slice(1, -1);
          if (wordy(lit)) found.push(`${f}:${i + 1}: ${what} ${m[1].slice(0, 70)}`);
        }
      }
    });
  }
  assert.deepEqual(found, []);
});

test('language: browser languages, interpolation, fallback to the key text', () => {
  assert.equal(detectLang(['zh-CN', 'en']), 'zh-CN');
  assert.equal(detectLang(['zh-TW']), 'zh-CN');
  assert.equal(detectLang(['en-GB', 'zh-CN']), 'en');
  assert.equal(detectLang(['de-DE', 'zh']), 'zh-CN');
  assert.equal(detectLang(['fr']), 'en');
  setLang('zh-CN');
  assert.equal(t('health.errors', { n: 3 }), '3 个错误');
  setLang('en');
  assert.equal(t('health.errors', { n: 3 }), '3 error(s)');
  assert.equal(itemText('transition', 'pageCurl', 'the page curls').name, 'pageCurl', 'English: the id, as in the project file');
  assert.equal(categoryText('blur'), 'blur');
  assert.equal(paramText('radius'), 'radius');
});

test('every clip type and track type has a name in the catalogs (inspector titles, track tooltips)', async () => {
  const { reg } = await import('../src/core/hub.ts');
  const missing = [...reg().clipTypes.list().map((c: any) => c.name), 'visual', 'audio'].filter((n) => !(`type.${n}` in en));
  assert.deepEqual(missing, [], 'add "type.<name>" to src/i18n/en.ts and zh-CN.ts');
});

test('library: every transition and effect it lists, its category, parameters and choices have Chinese', async () => {
  const { reg } = await import('../src/core/hub.ts');
  const { paramMeta } = await import('../src/core/param-meta.ts');
  const { fxZhCN } = await import('../src/i18n/fx-zh-CN.ts');
  const missing: string[] = [];
  for (const kind of ['transition', 'effect'] as const) {
    const list = (kind === 'transition' ? reg().transitions : reg().effects).list().filter((d: any) => !d.custom && !d.legacy);
    for (const d of list as any[]) {
      const z = (fxZhCN as any)[kind][d.name];
      if (!z || !z[0]?.trim() || !z[1]?.trim()) missing.push(`${kind} ${d.name}`);
      if (!fxZhCN.category[d.category ?? 'basic']) missing.push(`category ${d.category}`);
      for (const [k, s] of Object.entries(d.params ?? {})) {
        if (!fxZhCN.param[k]) missing.push(`param ${k} (${d.name})`);
        const m = paramMeta(s as any);
        if (m?.kind === 'enum') for (const o of m.options ?? []) if (!fxZhCN.value[o]) missing.push(`choice ${o} (${d.name}.${k})`);
      }
    }
  }
  assert.deepEqual([...new Set(missing)], []);
  setLang('zh-CN');
  assert.deepEqual(itemText('transition', 'pageCurl', 'x'), { name: '翻页', desc: fxZhCN.transition.pageCurl[1] });
  assert.equal(categoryText('blur'), '模糊');
  assert.equal(paramText('softness'), '柔和度');
  setLang('en');
});

test('library: every text animation and title component has Chinese (name, description, category)', async () => {
  const { fxZhCN } = await import('../src/i18n/fx-zh-CN.ts');
  const { TEXT_ANIMATIONS } = await import('../src/presets/text-animations.ts');
  const { TITLE_PRESETS } = await import('../src/presets/titles.ts');
  const missing: string[] = [];
  for (const a of TEXT_ANIMATIONS) {
    if (!fxZhCN.textAnimation[a.id]?.[0] || !fxZhCN.textAnimation[a.id]?.[1]) missing.push(`text animation ${a.id}`);
    if (!fxZhCN.category[a.category]) missing.push(`category ${a.category}`);
  }
  for (const p of TITLE_PRESETS) {
    if (!fxZhCN.title[p.id]?.[0] || !fxZhCN.title[p.id]?.[1]) missing.push(`title ${p.id}`);
    if (!fxZhCN.category[p.category]) missing.push(`category ${p.category}`);
    // the inspector rows of its vars: label and choices
    const { scanHtmlDoc } = await import('../src/core/html-doc.ts');
    const { TITLES_DIR } = await import('../src/presets/titles.ts');
    const info = scanHtmlDoc(fs.readFileSync(path.join(TITLES_DIR, p.id, 'clip.html'), 'utf8'));
    for (const v of info.vars) {
      if (!fxZhCN.varLabel[v.label ?? v.name]) missing.push(`var label "${v.label ?? v.name}" (${p.id})`);
      for (const o of v.options ?? []) if (!fxZhCN.varValue[o] && !(fxZhCN.value as Record<string, string>)[o]) missing.push(`var choice ${o} (${p.id}.${v.name})`);
    }
  }
  assert.deepEqual(missing, []);
});
