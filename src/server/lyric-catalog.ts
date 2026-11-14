// The parts of the user's local lyric-motion engine (JIZURA, not part of ave): `ave list lyric-parts`, the
// editor's library and the checks of pinned parts read them from the engine itself — nothing is listed
// in ave, so another engine version lists its own parts. Names: the engine's own (Japanese) and, when its
// copy has them, the labels of its English and Simplified Chinese editions (app/english.js,
// app/chinese_hans.js; read only). Cached per engine version in .cache/lyric-parts/.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { cacheSubdir } from './paths.ts';
import { engineMeta, newEngine, type Engine } from './lyric-engine.ts';
import { PART_CATEGORIES, type CatKey, type PartSet } from '../core/lyric-parts.ts';

export interface PartInfo {
  id: string;
  category: CatKey;
  /** the part set it belongs to (base, extra, extra2, typo, kinetic, horror) */
  set: Exclude<PartSet, 'wa'>;
  /** the "parts" switches random picks need for it (empty: always) */
  switches: Array<Exclude<PartSet, 'base'>>;
  /** picked at random with the engine's default switches */
  byDefault: boolean;
  /** the engine's name (Japanese) */
  name: string;
  en?: string;
  zh?: string;
  /** moods the engine tags it with (glitch, calm, pop, graphic, editorial, emotional, horror) */
  tags: string[];
}

export interface Catalog {
  engine: { name: 'JIZURA'; version: string; folder: string };
  /** which label files of the engine's editions were found */
  labels: { en: boolean; zh: boolean };
  categories: Array<{ key: CatKey; group: string; en: string; zh: string; ja: string; count: number }>;
  parts: PartInfo[];
}

const LABELS = { en: 'app/english.js', zh: 'app/chinese_hans.js' } as const;

/** names after an edition's label script ran on a fresh engine instance (key `${group}:${id}`) */
function labelled(e: Engine, file: string): Map<string, string> | null {
  const f = path.join(e.root, file);
  if (!fs.existsSync(f)) return null;
  try {
    const J = newEngine(e);
    vm.runInContext(fs.readFileSync(f, 'utf8'), vm.createContext({ J, console: { log() {}, warn() {}, error() {} } }), { filename: f });
    const out = new Map<string, string>();
    for (const g of J.GROUP_KEYS as string[]) for (const k of Object.keys(J.registry(g))) out.set(`${g}:${k}`, String(J.registry(g)[k].name ?? k));
    return out;
  } catch {
    return null;
  }
}

const built = new Map<string, Catalog>();

/** The catalog of an engine copy (built once per version and label files; then read from the cache). */
export function partsCatalog(e: Engine): Catalog {
  const labelSig = Object.values(LABELS)
    .map((f) => {
      try {
        const st = fs.statSync(path.join(e.root, f));
        return `${f}:${st.size}:${st.mtimeMs}`;
      } catch {
        return `${f}:-`;
      }
    })
    .join('|');
  const key = crypto.createHash('sha1').update(`${e.sig}|${labelSig}|catalog 1`).digest('hex').slice(0, 16);
  const have = built.get(key);
  if (have) return have;
  const file = path.join(cacheSubdir('lyric-parts'), `${key}.json`);
  try {
    const c = JSON.parse(fs.readFileSync(file, 'utf8')) as Catalog;
    c.engine.folder = e.root;
    built.set(key, c);
    return c;
  } catch {
    /* build it */
  }
  const J = engineMeta(e).J;
  const en = labelled(e, LABELS.en);
  const zh = labelled(e, LABELS.zh);
  const defaults = J.defaultProject();
  const parts: PartInfo[] = [];
  const categories: Catalog['categories'] = [];
  for (const c of PART_CATEGORIES) {
    const reg = J.registry(c.group) ?? {};
    const order: string[] = (J.order(c.group) ?? Object.keys(reg)).filter((k: string) => reg[k] && !reg[k].special);
    for (const id of order) {
      const d = reg[id];
      const set = (d.set && d.set !== 'extra2' ? d.set : d.x2 ? 'extra2' : d.extra ? 'extra' : 'base') as PartInfo['set'];
      const switches: PartInfo['switches'] = [];
      if (d.extra) switches.push('extra');
      if (d.set) switches.push(d.set);
      if (d.x2 && !switches.includes('extra2')) switches.push('extra2');
      if (d.wa) switches.push('wa');
      const ja = String(d.name ?? id);
      const p: PartInfo = { id, category: c.key, set, switches, byDefault: J.randomOk ? !!J.randomOk(defaults, c.group, id) : true, name: ja, tags: Array.isArray(d.tags) ? d.tags.map(String) : [] };
      const enName = en?.get(`${c.group}:${id}`);
      if (enName && enName !== ja) p.en = enName;
      const zhName = zh?.get(`${c.group}:${id}`);
      if (zhName && zhName !== ja) p.zh = zhName;
      parts.push(p);
    }
    categories.push({ key: c.key, group: c.group, en: c.en, zh: c.zh, ja: c.ja, count: order.length });
  }
  const cat: Catalog = { engine: { name: 'JIZURA', version: engineMeta(e).version, folder: e.root }, labels: { en: !!en, zh: !!zh }, categories, parts };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cat));
  } catch {
    /* cache is best effort */
  }
  built.set(key, cat);
  return cat;
}

/** Search text of a part (id, names, set, tags), lower case. */
export const searchText = (p: PartInfo) => `${p.id} ${p.name} ${p.en ?? ''} ${p.zh ?? ''} ${p.set} ${p.switches.join(' ')} ${p.tags.join(' ')}`.toLowerCase();
