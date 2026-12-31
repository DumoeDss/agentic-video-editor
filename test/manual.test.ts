// The Chinese manual (docs/i18n/zh/manual/) stays true to the tool: links and pictures exist, the UI labels it quotes
// (「…」) are the interface's own words, and its commands parse with the real argument parser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zhCN } from '../src/i18n/zh-CN.ts';
import { fxZhCN } from '../src/i18n/fx-zh-CN.ts';
import { ParsedOnly, parseOnly } from '../src/cli/util.ts';
import { splitArgs } from '../scripts/guide-blocks.ts';
import { SHOTS } from '../scripts/manual-shots.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'docs', 'i18n', 'zh', 'manual');
const pages = fs.readdirSync(dir).filter((f) => f.endsWith('.md'));
const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');

test('manual: pages, links and pictures', () => {
  assert.deepEqual(pages.sort(), ['README.md', 'editor.md', 'faq.md', 'quick-start.md', 'tasks.md']);
  const bad: string[] = [];
  const pictures = new Set<string>();
  for (const f of pages)
    for (const m of read(f).matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) {
      if (/^https?:/.test(m[1])) continue;
      const target = path.resolve(dir, m[1]);
      if (!fs.existsSync(target)) bad.push(`${f}: ${m[1]}`);
      if (m[1].startsWith('img/')) pictures.add(path.basename(m[1], '.jpg'));
    }
  assert.deepEqual(bad, []);
  // every screenshot the script takes is in the manual, and the manual has no other pictures
  assert.deepEqual([...pictures].sort(), [...SHOTS].sort());
  assert.deepEqual(fs.readdirSync(path.join(dir, 'img')).map((f) => path.basename(f, '.jpg')).sort(), [...SHOTS].sort());
});

test('manual: the labels it quotes (「…」) are the interface\'s own words', () => {
  const words = [...Object.values(zhCN), ...JSON.stringify(fxZhCN).match(/"[^"]*"/g)!].join('\n');
  const missing: string[] = [];
  for (const f of pages)
    for (const m of read(f).matchAll(/「([^」]+)」/g)) {
      if (/^[\x20-\x7e]+$/.test(m[1])) continue; // a button that reads "fx", "M", "S"
      for (const part of m[1].split(' / ')) {
        const w = part.replace(/…$/, '').replace(/\bN\b/g, '{n}');
        if (!words.includes(w)) missing.push(`${f}: 「${m[1]}」`);
      }
    }
  assert.deepEqual([...new Set(missing)], [], 'quote only labels the interface shows (other words: “…”)');
});

test('manual: its commands parse', async () => {
  const main = fs.readFileSync(path.join(root, 'src', 'cli', 'main.ts'), 'utf8');
  const commands = new Map([...main.matchAll(/(\w+): \{ run: lazy\('([\w-]+)', '(\w+)'\)/g)].map((m) => [m[1], [m[2], m[3]] as const]));
  const lines: Array<[string, string]> = [];
  for (const f of pages)
    for (const b of read(f).matchAll(/```[^\n]*\n([\s\S]*?)```/g))
      for (const l of b[1].split('\n')) {
        const c = l.replace(/\s+#.*$/, '').trim();
        if (c.startsWith('node ave.mjs ')) lines.push([f, c]);
        else if (c.startsWith('ave ')) lines.push([f, `node ave.mjs ${c.slice(4)}`]);
      }
  assert.ok(lines.length >= 10, `${lines.length} commands`);
  const failures: string[] = [];
  parseOnly.on = true;
  try {
    for (const [f, line] of lines) {
      const a = splitArgs(line).slice(1); // without "node"
      if (a[1] === 'help') continue; // printed by main.ts itself
      const c = commands.get(a[1]);
      if (!c) {
        failures.push(`${f}: unknown command: ${line}`);
        continue;
      }
      try {
        await (await import(`../src/cli/commands/${c[0]}.ts`))[c[1]](a.slice(2));
        failures.push(`${f}: ran past its parsing: ${line}`);
      } catch (e) {
        if (!(e instanceof ParsedOnly)) failures.push(`${f}: ${line}: ${(e as Error).message.split('\n')[0]}`);
      }
    }
  } finally {
    parseOnly.on = false;
  }
  assert.deepEqual(failures, []);
});
