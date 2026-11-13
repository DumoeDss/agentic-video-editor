// ave guide [topic [section]]: the guide for AI agents — docs/agent-guide.md (the short version) and
// docs/agent/<topic>.md (one subject each), printed as Markdown so an agent reads only what it needs.
import fs from 'node:fs';
import path from 'node:path';
import { TOOL_ROOT } from '../../server/paths.ts';
import { EXIT, UsageError, out, parse, printJson } from '../util.ts';

export const usage = 'ave guide [<topic> [<section>]] | ave guide ref [<doc> [<heading>]]  [--list] [--path] [--json]';

const MAIN = path.join(TOOL_ROOT, 'docs', 'agent-guide.md');
const DIR = path.join(TOOL_ROOT, 'docs', 'agent');
const DOCS = path.join(TOOL_ROOT, 'docs');

/** The reference documents (docs/*.md: schema, cli, color …): `ave guide ref <name>`. */
export function guideRefs(): Array<{ id: string; title: string; file: string }> {
  return fs
    .readdirSync(DOCS)
    .filter((f) => f.endsWith('.md') && f !== 'agent-guide.md')
    .sort()
    .map((f) => ({ id: f.slice(0, -3), file: path.join(DOCS, f), title: titleOf(read(path.join(DOCS, f))) }));
}

/** One "## " (or "### ") part of a document whose heading contains the words asked for. */
function partOf(text: string, want: string): string | undefined {
  const w = want.toLowerCase();
  for (const level of ['## ', '### ']) {
    const parts = text.split(new RegExp(`^(?=${level})`, 'm')).filter((p) => p.startsWith(level));
    const hit = parts.find((p) => p.split('\n')[0].toLowerCase().includes(w));
    if (hit) return level === '## ' ? hit : hit.split(/^(?=##? )/m)[0];
  }
  return undefined;
}

export interface GuideTopic {
  id: string;
  /** its "# " heading */
  title: string;
  file: string;
  /** the ids of its "## id — title" sections (recipes, loop steps …): ave guide <topic> <id> */
  sections: string[];
}

const read = (f: string) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
const titleOf = (text: string) => /^# (.+)$/m.exec(text)?.[1].trim() ?? '';

export function guideTopics(): GuideTopic[] {
  if (!fs.existsSync(DIR)) return [];
  return fs
    .readdirSync(DIR)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => {
      const file = path.join(DIR, f);
      const text = read(file);
      return { id: f.slice(0, -3), title: titleOf(text), file, sections: [...text.matchAll(/^## ([\w-]+) — /gm)].map((m) => m[1]) };
    });
}

/** The text to print: the main guide, a topic, or one "## " section of a topic. */
export function guideText(topic?: string, section?: string, heading?: string): { file: string; title: string; text: string } {
  if (!topic) {
    const text = read(MAIN);
    return { file: MAIN, title: titleOf(text), text };
  }
  if (topic.toLowerCase() === 'ref') {
    const refs = guideRefs();
    if (!section) return { file: DOCS, title: 'Reference documents', text: `# Reference documents (ave guide ref <name> [<heading words>])\n\n${refs.map((r) => `- ${r.id.padEnd(14)} ${r.title}`).join('\n')}\n` };
    const r = refs.find((x) => x.id === section.toLowerCase());
    if (!r) throw new UsageError(`no reference document "${section}"; documents: ${refs.map((x) => x.id).join(', ')}`);
    const text = read(r.file);
    if (!heading) return { file: r.file, title: r.title, text };
    const part = partOf(text, heading);
    if (!part) throw new UsageError(`no heading with "${heading}" in ${r.id}; headings: ${[...text.matchAll(/^##+ (.+)$/gm)].map((m) => m[1]).slice(0, 40).join(' · ')}`);
    return { file: r.file, title: part.split('\n')[0].replace(/^#+ /, ''), text: part.trimEnd() + '\n' };
  }
  const topics = guideTopics();
  const t = topics.find((x) => x.id === topic.toLowerCase());
  if (!t) throw new UsageError(`no guide topic "${topic}"; topics: ${topics.map((x) => x.id).join(', ')} (ave guide --list)`);
  const text = read(t.file);
  if (!section) return { file: t.file, title: t.title, text };
  // "## id — title" blocks; matched by the id, else by any word of the heading
  const parts = text.split(/^(?=## )/m).slice(1);
  const want = section.toLowerCase();
  const hit =
    parts.find((p) => /^## (\S+)/.exec(p)![1].toLowerCase() === want) ?? parts.find((p) => p.split('\n')[0].toLowerCase().includes(want));
  if (!hit) throw new UsageError(`no section "${section}" in guide topic "${t.id}"; sections: ${t.sections.join(', ')}`);
  return { file: t.file, title: hit.split('\n')[0].replace(/^## /, ''), text: hit.trimEnd() + '\n' };
}

export async function guideCmd(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv, { list: { type: 'boolean' }, path: { type: 'boolean' }, json: { type: 'boolean' } }, usage);
  if (positionals.length > (positionals[0]?.toLowerCase() === 'ref' ? 3 : 2)) throw new UsageError(`too many arguments\nusage: ${usage}`);
  if (values.list) {
    const topics = guideTopics();
    if (values.json) printJson({ main: MAIN, topics: topics.map(({ id, title, sections }) => ({ id, title, sections })), refs: guideRefs().map(({ id, title }) => ({ id, title })) });
    else {
      out(`ave guide              ${titleOf(read(MAIN))} (the short version)`);
      for (const t of topics) out(`ave guide ${t.id.padEnd(12)} ${t.title}${t.sections.length ? `\n    sections: ${t.sections.join(', ')}` : ''}`);
      out(`ave guide ref <doc>    the full reference: ${guideRefs().map((r) => r.id).join(', ')}`);
    }
    return EXIT.OK;
  }
  const g = guideText(positionals[0], positionals[1], positionals[2]);
  if (values.json) printJson({ topic: positionals[0] ?? null, section: positionals[1] ?? null, file: g.file, title: g.title, text: g.text });
  else if (values.path) out(g.file);
  else process.stdout.write(g.text.endsWith('\n') ? g.text : g.text + '\n');
  return EXIT.OK;
}
