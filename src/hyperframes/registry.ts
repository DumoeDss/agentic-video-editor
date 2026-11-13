// Where hyperframes items come from: the public registry (HTTPS, nothing else is contacted) or a
// local folder / file. See docs/hyperframes.md.
//
// Network rules: every request goes to the registry's own host, under the registry's path (the
// item's files with an absolute "url" elsewhere — CDN-hosted pictures and videos — are fetched only
// with --allow-asset-hosts). Requests carry nothing about the user: no cookies, no credentials, no
// custom headers, no query strings; Node's default headers only. Redirects are followed only within
// the same host.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cacheSubdir } from '../server/paths.ts';

export const DEFAULT_REGISTRY = 'https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry';
export const TYPE_DIRS: Record<string, string> = { 'hyperframes:component': 'components', 'hyperframes:block': 'blocks', 'hyperframes:example': 'examples' };
const MAX_FILE = 32 * 1024 * 1024;
const MAX_TOTAL = 128 * 1024 * 1024;
const TIMEOUT_MS = 60_000;

export interface HfVariable {
  id: string;
  type: string;
  label?: string;
  description?: string;
  default?: unknown;
  options?: Array<{ value: string; label?: string } | string>;
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
}

export interface HfFileRef {
  path: string;
  target?: string;
  type: string;
  url?: string;
}

/** registry-item.json (the fields used here) */
export interface HfItem {
  name: string;
  type: string;
  title: string;
  description: string;
  tags?: string[];
  author?: string;
  authorUrl?: string;
  license?: string;
  dimensions?: { width: number; height: number };
  duration?: number;
  variables?: HfVariable[];
  files: HfFileRef[];
  registryDependencies?: string[];
  deprecated?: string;
}

export interface HfFile {
  /** path relative to the item (registry-item.json's folder) */
  path: string;
  type: string;
  bytes: Buffer;
  sha256: string;
  /** where it was read from (URL or file) */
  from: string;
}

export interface HfSource {
  item: HfItem;
  files: HfFile[];
  /** the item's files that were not fetched (hosted elsewhere): path and URL */
  skipped: Array<{ path: string; url: string; host: string }>;
  /** human-readable origin: registry URL of the item, or the local path */
  origin: string;
  registry?: string;
}

export class HfError extends Error {}

const sha256 = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const validName = (n: string) => n.length <= 128 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(n);

/** The registry base URL: AVE_HF_REGISTRY or the public registry. HTTPS only (plain HTTP only on this machine, for tests). */
export function registryBase(): string {
  const raw = process.env.AVE_HF_REGISTRY?.trim() || DEFAULT_REGISTRY;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new HfError(`AVE_HF_REGISTRY is not a URL: ${raw}`);
  }
  const local = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new HfError(`the registry must be an https:// URL (got ${raw})`);
  if (u.username || u.password || u.search || u.hash) throw new HfError(`the registry URL must not contain credentials, a query or a fragment: ${raw}`);
  return u.href.replace(/\/$/, '');
}

/** <base>/<parts…>, every part a plain path segment (no "..", no backslashes, no control characters). */
export function registryUrl(base: string, ...parts: string[]): string {
  const segs = parts.flatMap((p) => p.split('/'));
  if (segs.some((s) => !s || s === '.' || s === '..' || s.includes('\\') || /[\x00-\x1f]/.test(s))) throw new HfError(`unsafe path in the registry: ${parts.join('/')}`);
  return `${base}/${segs.map(encodeURIComponent).join('/')}`;
}

/** Only the registry's host (under its path), or, with allowHosts, any https URL the item names. */
export function allowedUrl(url: string, base: string, allowHosts: boolean): boolean {
  let u: URL;
  let b: URL;
  try {
    u = new URL(url);
    b = new URL(base);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.host === b.host && u.protocol === b.protocol && (u.pathname + '/').startsWith(b.pathname.replace(/\/?$/, '/'))) return true;
  return allowHosts && u.protocol === 'https:';
}

function proxyHint(e: unknown): string {
  const code = (e as any)?.cause?.code ?? (e as any)?.code ?? '';
  const behindProxy = !!(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy);
  const why = `${(e as Error)?.message ?? e}${code ? ` (${code})` : ''}`;
  if (behindProxy && !process.env.NODE_USE_ENV_PROXY) return `${why}; HTTPS_PROXY is set but Node uses it only with NODE_USE_ENV_PROXY=1 — run again with NODE_USE_ENV_PROXY=1`;
  return why;
}

/** GET a URL of the registry (bounded size, timeout, redirects only within the allowed hosts). */
async function get(url: string, base: string, allowHosts: boolean, budget: { left: number }): Promise<Buffer> {
  let cur = url;
  for (let hop = 0; hop <= 3; hop++) {
    if (!allowedUrl(cur, base, allowHosts)) throw new HfError(`refusing to contact ${cur}: only the registry (${new URL(base).host}) is contacted`);
    // the request and the download, tried 3 times (a slow proxy, a dropped connection)
    let got: { redirect?: string; body?: Buffer } | null = null;
    for (let attempt = 1; !got; attempt++) {
      try {
        const res = await fetch(cur, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
        if ([301, 302, 303, 307, 308].includes(res.status)) {
          const loc = res.headers.get('location');
          await res.body?.cancel();
          if (!loc) throw new HfError(`${cur}: redirect without a location`);
          got = { redirect: new URL(loc, cur).href };
          break;
        }
        if (!res.ok) {
          await res.body?.cancel();
          throw new HfError(`${cur}: HTTP ${res.status}${res.status === 404 ? ' (not in the registry)' : ''}`);
        }
        const chunks: Buffer[] = [];
        let n = 0;
        for await (const c of res.body as any as AsyncIterable<Uint8Array>) {
          n += c.byteLength;
          if (n > MAX_FILE || n > budget.left) throw new HfError(`${cur}: larger than the download limit`);
          chunks.push(Buffer.from(c));
        }
        budget.left -= n;
        got = { body: Buffer.concat(chunks) };
      } catch (e) {
        if (e instanceof HfError) throw e;
        if (attempt >= 3) throw new HfError(`could not download ${cur} (3 attempts, ${TIMEOUT_MS / 1000} s each): ${proxyHint(e)}`);
        await new Promise((r) => setTimeout(r, 500 * attempt));
      }
    }
    if (got.redirect) {
      cur = got.redirect;
      continue;
    }
    return got.body!;
  }
  throw new HfError(`${url}: too many redirects`);
}

function itemShape(v: any, name?: string): HfItem {
  if (!v || typeof v !== 'object' || typeof v.name !== 'string' || typeof v.type !== 'string' || !Array.isArray(v.files) || !v.files.length)
    throw new HfError('not a hyperframes registry item (registry-item.json needs name, type, files)');
  if (name && v.name !== name) throw new HfError(`registry-item.json names "${v.name}", expected "${name}"`);
  if (!TYPE_DIRS[v.type]) throw new HfError(`unknown item type ${JSON.stringify(v.type)}`);
  for (const f of v.files) {
    if (!f || typeof f.path !== 'string' || /(^|[\\/])\.\.([\\/]|$)/.test(f.path) || path.isAbsolute(f.path) || /^[A-Za-z]:/.test(f.path)) throw new HfError(`unsafe file path in the item: ${JSON.stringify(f?.path)}`);
  }
  return { title: v.name, description: '', ...v } as HfItem;
}

/** registry.json: every item's name and type (cached for a day in .cache/hf/). */
export async function registryIndex(opts: { refresh?: boolean } = {}): Promise<Array<{ name: string; type: string }>> {
  const base = registryBase();
  const cache = path.join(cacheSubdir('hf'), `registry-${sha256(Buffer.from(base)).slice(0, 12)}.json`);
  if (!opts.refresh) {
    try {
      const c = JSON.parse(fs.readFileSync(cache, 'utf8'));
      if (Date.now() - c.at < 24 * 3600 * 1000 && Array.isArray(c.items)) return c.items;
    } catch {
      /* not cached */
    }
  }
  const body = await get(registryUrl(base, 'registry.json'), base, false, { left: MAX_TOTAL });
  let j: any;
  try {
    j = JSON.parse(body.toString('utf8'));
  } catch {
    throw new HfError('registry.json is not JSON');
  }
  if (!Array.isArray(j?.items)) throw new HfError('registry.json has no "items"');
  const items = j.items.filter((i: any) => i && typeof i.name === 'string' && validName(i.name) && TYPE_DIRS[i.type]).map((i: any) => ({ name: i.name, type: i.type }));
  fs.writeFileSync(cache, JSON.stringify({ at: Date.now(), base, items }));
  return items;
}

/** An item and its files from the registry. */
export async function fetchItem(name: string, opts: { allowHosts?: boolean } = {}): Promise<HfSource> {
  if (!validName(name)) throw new HfError(`"${name}" is not a registry item name (lower-case letters, digits and "-")`);
  const base = registryBase();
  const index = await registryIndex();
  const entry = index.find((i) => i.name === name);
  if (!entry) {
    const near = index.filter((i) => i.name.includes(name) || name.includes(i.name)).slice(0, 6).map((i) => i.name);
    throw new HfError(`no item "${name}" in the registry${near.length ? ` (similar: ${near.join(', ')})` : ''}; ave import hyperframes --list shows them all`);
  }
  const dir = TYPE_DIRS[entry.type];
  const budget = { left: MAX_TOTAL };
  const itemUrl = registryUrl(base, dir, name, 'registry-item.json');
  let raw: any;
  try {
    raw = JSON.parse((await get(itemUrl, base, false, budget)).toString('utf8'));
  } catch (e) {
    if (e instanceof HfError) throw e;
    throw new HfError(`${itemUrl}: not JSON`);
  }
  const item = itemShape(raw, name);
  const files: HfFile[] = [];
  const skipped: HfSource['skipped'] = [];
  for (const f of item.files) {
    const url = f.url ?? registryUrl(base, dir, name, f.path);
    if (f.url && !allowedUrl(url, base, !!opts.allowHosts)) {
      let host = url;
      try {
        host = new URL(url).host;
      } catch {
        /* keep */
      }
      skipped.push({ path: f.path, url, host });
      continue;
    }
    const bytes = await get(url, base, !!opts.allowHosts, budget);
    files.push({ path: f.path, type: f.type, bytes, sha256: sha256(bytes), from: url });
  }
  return { item, files, skipped, origin: itemUrl.replace(/\/registry-item\.json$/, ''), registry: base };
}

/** Every file below a folder (relative paths with "/"). */
function walk(dir: string, rel = ''): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(dir, r));
    else out.push(r);
  }
  return out;
}

const readLocal = (file: string, rel: string, type: string): HfFile => {
  const bytes = fs.readFileSync(file);
  return { path: rel, type, bytes, sha256: sha256(bytes), from: file };
};

/**
 * An item from this machine:
 *   - a folder with registry-item.json (an item folder of a registry checkout);
 *   - a registry checkout (registry.json, or components/ blocks/ folders) + the item name;
 *   - a hyperframes project (hyperframes.json) + the item name: its installed composition file;
 *   - an .html file: that composition (and the local files it refers to).
 */
export function localItem(where: string, name?: string): HfSource {
  const p = path.resolve(where);
  if (!fs.existsSync(p)) throw new HfError(`no such file or folder: ${p}`);
  if (fs.statSync(p).isFile()) {
    if (!/\.html?$/i.test(p)) throw new HfError(`${p}: expected an .html file or a folder`);
    return fromHtmlFile(p, name);
  }
  if (fs.existsSync(path.join(p, 'registry-item.json'))) return fromItemFolder(p);
  if (name) {
    for (const d of Object.values(TYPE_DIRS)) if (fs.existsSync(path.join(p, d, name, 'registry-item.json'))) return fromItemFolder(path.join(p, d, name));
    if (fs.existsSync(path.join(p, 'registry', 'components')) || fs.existsSync(path.join(p, 'registry', 'blocks')))
      for (const d of Object.values(TYPE_DIRS)) if (fs.existsSync(path.join(p, 'registry', d, name, 'registry-item.json'))) return fromItemFolder(path.join(p, 'registry', d, name));
    const proj = path.join(p, 'hyperframes.json');
    if (fs.existsSync(proj)) {
      let j: any;
      try {
        j = JSON.parse(fs.readFileSync(proj, 'utf8'));
      } catch {
        throw new HfError(`${proj} is not JSON`);
      }
      const entry = (j.registryItems ?? []).find((i: any) => i?.name === name);
      if (!entry?.target) throw new HfError(`${proj} has no installed item "${name}" (registryItems)`);
      const file = path.resolve(p, entry.target);
      if (!file.startsWith(p + path.sep)) throw new HfError(`${proj}: the target of "${name}" is outside the project`);
      const src = fromHtmlFile(file, name);
      src.item.type = entry.type ?? src.item.type;
      return src;
    }
    throw new HfError(`${p}: no item "${name}" (looked for <folder>/{components,blocks,examples}/${name}/registry-item.json and a hyperframes project)`);
  }
  throw new HfError(`${p}: a folder needs registry-item.json, or give the item name: ave import hyperframes <name> --from <folder>`);
}

function fromItemFolder(dir: string): HfSource {
  let raw: any;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, 'registry-item.json'), 'utf8'));
  } catch {
    throw new HfError(`${dir}/registry-item.json is not JSON`);
  }
  const item = itemShape(raw);
  const files: HfFile[] = [];
  const skipped: HfSource['skipped'] = [];
  for (const f of item.files) {
    const file = path.join(dir, f.path);
    if (fs.existsSync(file)) files.push(readLocal(file, f.path.replace(/\\/g, '/'), f.type));
    else if (f.url) skipped.push({ path: f.path, url: f.url, host: (() => { try { return new URL(f.url!).host; } catch { return f.url!; } })() });
    else throw new HfError(`${dir}: the item lists ${f.path}, which is not there`);
  }
  return { item, files, skipped, origin: dir };
}

function fromHtmlFile(file: string, name?: string): HfSource {
  const text = fs.readFileSync(file, 'utf8');
  const dir = path.dirname(file);
  const base = path.basename(file);
  const isComposition = /\sdata-composition-id\s*=/.test(text);
  const title = /<title>([^<]*)<\/title>/i.exec(text)?.[1]?.trim();
  const item: HfItem = {
    name: name ?? (path.basename(file, path.extname(file)).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'component'),
    type: isComposition ? 'hyperframes:block' : 'hyperframes:component',
    title: title || name || path.basename(file, path.extname(file)),
    description: '',
    files: [{ path: base, type: isComposition ? 'hyperframes:composition' : 'hyperframes:snippet' }],
  };
  const files: HfFile[] = [readLocal(file, base, item.files[0].type)];
  // the local files it refers to (relative URLs), copied along
  const seen = new Set<string>([base]);
  const refs = new Set<string>();
  const re = /(?:\s(?:src|href|poster|data-src)\s*=\s*["']([^"']+)["'])|url\(\s*["']?([^"')]+)["']?\s*\)|["'`]((?:\.\/)?(?:assets|images|img|fonts|media|data)\/[^"'`\s]+)["'`]/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) refs.add((m[1] ?? m[2] ?? m[3] ?? '').trim());
  for (const r of refs) {
    if (!r || /^(?:[a-z]+:|\/\/|#|\/)/i.test(r)) continue;
    const rel = r.split(/[?#]/)[0].replace(/^\.\//, '');
    const abs = path.resolve(dir, rel);
    if (!abs.startsWith(dir + path.sep) || seen.has(rel) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    seen.add(rel);
    files.push(readLocal(abs, rel.replace(/\\/g, '/'), 'hyperframes:asset'));
    item.files.push({ path: rel, type: 'hyperframes:asset' });
  }
  // license files next to it
  for (const f of walk(dir).filter((f) => !f.includes('/') && /^(license|licence|notice|copying)|ofl/i.test(f))) {
    if (seen.has(f)) continue;
    seen.add(f);
    files.push(readLocal(path.join(dir, f), f, 'hyperframes:asset'));
  }
  return { item, files, skipped: [], origin: file };
}
