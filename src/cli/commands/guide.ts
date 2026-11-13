// ave guide [topic [section]]: the guide for AI agents — docs/agent-guide.md (the short version) and
// docs/agent/<topic>.md (one subject each), printed as Markdown so an agent reads only what it needs.
import fs from 'node:fs';
import path from 'node:path';
import { TOOL_ROOT } from '../../server/paths.ts';
import { EXIT, UsageError, out, parse, printJson } from '../util.ts';

export const usage = 'ave guide [<topic> [<section>]] [--list] [--path] [--json]';

const MAIN = path.join(TOOL_ROOT, 'docs', 'agent-guide.md');
const DIR = path.join(TOOL_ROOT, 'docs', 'agent');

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
export function guideText(topic?: string, section?: string): { file: string; title: string; text: string } {
  if (!topic) {
    const text = read(MAIN);
    return { file: MAIN, title: titleOf(text), text };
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
  if (positionals.length > 2) throw new UsageError(`too many arguments\nusage: ${usage}`);
  if (values.list) {
    const topics = guideTopics();
    if (values.json) printJson({ main: MAIN, topics: topics.map(({ id, title, sections }) => ({ id, title, sections })) });
    else {
      out(`ave guide              ${titleOf(read(MAIN))} (the short version)`);
      for (const t of topics) out(`ave guide ${t.id.padEnd(12)} ${t.title}${t.sections.length ? `\n    sections: ${t.sections.join(', ')}` : ''}`);
    }
    return EXIT.OK;
  }
  const g = guideText(positionals[0], positionals[1]);
  if (values.json) printJson({ topic: positionals[0] ?? null, section: positionals[1] ?? null, file: g.file, title: g.title, text: g.text });
  else if (values.path) out(g.file);
  else process.stdout.write(g.text.endsWith('\n') ? g.text : g.text + '\n');
  return EXIT.OK;
}
