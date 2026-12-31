// Cache bookkeeping: sizes per kind, clearing, and least-recently-used eviction of extracted video
// frames (the only cache that grows quickly: ~100–400 KB per frame).
//
// Limit for .cache/vframes: AVE_CACHE_LIMIT (e.g. "5GB") > .cache/config.json {"vframesLimit": "5GB"}
// > default 5 GB. Each asset version has its own folder with a `.used` marker whose mtime is the last
// use; eviction removes whole folders, oldest first, down to 90 % of the limit, and never touches a
// folder used in the last 2 minutes.
import fs from 'node:fs';
import path from 'node:path';
import { CACHE_DIR, TMP_DIR } from './paths.ts';

export const KINDS = ['vframes', 'vindex', 'probe', 'audio', 'bundle', 'chunks', 'daemon', 'tmp'] as const;
export type CacheKind = (typeof KINDS)[number];

const DEFAULT_LIMIT = 5 * 1024 ** 3;
const DEFAULT_CHUNKS_LIMIT = 2 * 1024 ** 3;
const CONFIG = () => path.join(CACHE_DIR, 'config.json');

export function parseSize(s: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(b|k|kb|m|mb|g|gb|t|tb)?\s*$/i.exec(s);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const u = (m[2] ?? 'b').toLowerCase()[0];
  const mul = u === 'k' ? 1024 : u === 'm' ? 1024 ** 2 : u === 'g' ? 1024 ** 3 : u === 't' ? 1024 ** 4 : 1;
  return Math.round(n * mul);
}

export function fmtBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

function readConfig(): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(CONFIG(), 'utf8'));
  } catch {
    return {};
  }
}

export function getLimit(): { bytes: number; source: string } {
  const env = process.env.AVE_CACHE_LIMIT;
  if (env && parseSize(env) !== null) return { bytes: parseSize(env)!, source: 'AVE_CACHE_LIMIT' };
  const c = readConfig().vframesLimit;
  if (typeof c === 'string' && parseSize(c) !== null) return { bytes: parseSize(c)!, source: '.cache/config.json' };
  return { bytes: DEFAULT_LIMIT, source: 'default' };
}

export function setLimit(size: string): void {
  const c = readConfig();
  c.vframesLimit = size;
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(CONFIG(), JSON.stringify(c, null, 2));
}

export function getChunksLimit(): { bytes: number; source: string } {
  const env = process.env.AVE_CHUNK_CACHE_LIMIT;
  if (env && parseSize(env) !== null) return { bytes: parseSize(env)!, source: 'AVE_CHUNK_CACHE_LIMIT' };
  const c = readConfig().chunksLimit;
  if (typeof c === 'string' && parseSize(c) !== null) return { bytes: parseSize(c)!, source: '.cache/config.json' };
  return { bytes: DEFAULT_CHUNKS_LIMIT, source: 'default' };
}

export function setChunksLimit(size: string): void {
  const c = readConfig();
  c.chunksLimit = size;
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(CONFIG(), JSON.stringify(c, null, 2));
}

/** Update a cached chunk file's mtime for LRU eviction ordering. */
export function touchChunkFile(file: string): void {
  try {
    const t = new Date();
    fs.utimesSync(file, t, t);
  } catch {
    /* ignore */
  }
}

function dirOf(kind: CacheKind): string {
  return kind === 'tmp' ? TMP_DIR : path.join(CACHE_DIR, kind);
}

function du(p: string): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  let st: fs.Stats;
  try {
    st = fs.statSync(p);
  } catch {
    return { bytes, files };
  }
  if (!st.isDirectory()) return { bytes: st.size, files: 1 };
  let names: string[] = [];
  try {
    names = fs.readdirSync(p);
  } catch {
    return { bytes, files };
  }
  for (const n of names) {
    const r = du(path.join(p, n));
    bytes += r.bytes;
    files += r.files;
  }
  return { bytes, files };
}

// ------------------------------------------------------------------ usage markers
const touched = new Map<string, number>();

/** Mark a vframes folder as used now (throttled to once per 30 s per folder). */
export function touchUsed(dir: string): void {
  const now = Date.now();
  if (now - (touched.get(dir) ?? 0) < 30_000) return;
  touched.set(dir, now);
  const f = path.join(dir, '.used');
  try {
    const t = new Date();
    if (fs.existsSync(f)) fs.utimesSync(f, t, t);
    else fs.writeFileSync(f, '');
  } catch {
    /* ignore */
  }
}

interface FrameDir {
  dir: string;
  name: string;
  bytes: number;
  frames: number;
  lastUsed: number;
}

function frameDirs(): FrameDir[] {
  const root = dirOf('vframes');
  let names: string[] = [];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const out: FrameDir[] = [];
  for (const name of names) {
    const dir = path.join(root, name);
    let st: fs.Stats;
    try {
      st = fs.statSync(dir);
    } catch {
      continue;
    }
    if (!st.isDirectory() || name.endsWith('.del')) continue;
    let lastUsed = st.mtimeMs;
    try {
      lastUsed = Math.max(lastUsed, fs.statSync(path.join(dir, '.used')).mtimeMs);
    } catch {
      /* no marker yet */
    }
    const u = du(dir);
    out.push({ dir, name, bytes: u.bytes, frames: u.files, lastUsed });
  }
  return out;
}

interface ChunkEntry {
  file: string;
  name: string;
  bytes: number;
  lastUsed: number;
}

function chunkEntries(root = dirOf('chunks')): ChunkEntry[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const out: ChunkEntry[] = [];
  for (const name of names) {
    if (!name.endsWith('.m4s') || name.includes('.tmp.')) continue;
    const file = path.join(root, name);
    let st: fs.Stats;
    try {
      st = fs.statSync(file);
    } catch {
      continue;
    }
    if (!st.isFile()) continue;
    out.push({ file, name, bytes: st.size, lastUsed: st.mtimeMs });
  }
  return out;
}

export interface CacheStatus {
  dir: string;
  total: number;
  kinds: Array<{ kind: CacheKind; dir: string; bytes: number; files: number }>;
  vframes: { assets: number; limit: number; limitSource: string };
  chunks: { count: number; bytes: number; limit: number; limitSource: string };
}

export function cacheStatus(): CacheStatus {
  const kinds = KINDS.map((kind) => ({ kind, dir: dirOf(kind), ...du(dirOf(kind)) }));
  const lim = getLimit();
  const cLim = getChunksLimit();
  const chunks = chunkEntries();
  return {
    dir: CACHE_DIR,
    total: kinds.reduce((s, k) => s + k.bytes, 0),
    kinds,
    vframes: { assets: frameDirs().length, limit: lim.bytes, limitSource: lim.source },
    chunks: {
      count: chunks.length,
      bytes: chunks.reduce((s, c) => s + c.bytes, 0),
      limit: cLim.bytes,
      limitSource: cLim.source,
    },
  };
}

function removeDir(dir: string): void {
  const doomed = `${dir}.${process.pid}.${Date.now()}.del`;
  try {
    fs.renameSync(dir, doomed);
  } catch {
    return; // in use
  }
  fs.rmSync(doomed, { recursive: true, force: true });
}

/** Delete one kind of cache entirely (tmp: only entries no running Chrome holds). */
export function clearCache(kinds: CacheKind[]): Array<{ kind: CacheKind; freed: number }> {
  const out: Array<{ kind: CacheKind; freed: number }> = [];
  for (const kind of kinds) {
    const root = dirOf(kind);
    const before = du(root).bytes;
    let names: string[] = [];
    try {
      names = fs.readdirSync(root);
    } catch {
      out.push({ kind, freed: 0 });
      continue;
    }
    for (const n of names) {
      const p = path.join(root, n);
      if (kind === 'daemon' && /daemon\.json$/.test(n)) continue; // the running daemon's address
      try {
        if (fs.statSync(p).isDirectory()) removeDir(p);
        else fs.rmSync(p, { force: true });
      } catch {
        /* in use */
      }
    }
    out.push({ kind, freed: before - du(root).bytes });
  }
  return out;
}

export interface Eviction {
  limit: number;
  before: number;
  after: number;
  removed: Array<{ name: string; bytes: number; lastUsed: string }>;
  chunks?: Omit<Eviction, 'chunks'>;
}

/** Evict least-recently-used fMP4 chunks until the chunks cache is under 90 % of its limit. */
export async function maintainChunksCache(
  limit = getChunksLimit().bytes,
  opts: { dir?: string; recentMs?: number } = {},
): Promise<Omit<Eviction, 'chunks'>> {
  const root = opts.dir ?? dirOf('chunks');
  // Remove stale temp chunk files left behind by crashed renders (> 5 min old)
  try {
    const staleCutoff = Date.now() - 5 * 60_000;
    for (const name of fs.readdirSync(root)) {
      if (!name.includes('.tmp.')) continue;
      const p = path.join(root, name);
      try {
        if (fs.statSync(p).mtimeMs < staleCutoff) fs.rmSync(p, { force: true });
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* chunks dir may not exist yet */
  }

  const entries = chunkEntries(root);
  const before = entries.reduce((s, e) => s + e.bytes, 0);
  const res: Omit<Eviction, 'chunks'> = { limit, before, after: before, removed: [] };
  if (before <= limit) return res;
  const recentMs = opts.recentMs ?? 2 * 60_000;
  const recent = Date.now() - recentMs;
  let total = before;
  for (const e of entries.sort((a, b) => a.lastUsed - b.lastUsed)) {
    if (total <= limit * 0.9) break;
    if (recentMs > 0 && e.lastUsed > recent) continue;
    try {
      fs.rmSync(e.file, { force: true });
    } catch {
      continue;
    }
    if (!fs.existsSync(e.file)) {
      total -= e.bytes;
      res.removed.push({ name: e.name, bytes: e.bytes, lastUsed: new Date(e.lastUsed).toISOString() });
    }
  }
  res.after = total;
  return res;
}

/** Evict least-recently-used frame folders and video chunks until each cache is under 90 % of its limit. */
export async function maintainCache(limit = getLimit().bytes): Promise<Eviction> {
  const dirs = frameDirs();
  const before = dirs.reduce((s, d) => s + d.bytes, 0);
  const res: Eviction = { limit, before, after: before, removed: [] };
  if (before > limit) {
    const recent = Date.now() - 2 * 60_000;
    let total = before;
    for (const d of dirs.sort((a, b) => a.lastUsed - b.lastUsed)) {
      if (total <= limit * 0.9) break;
      if (d.lastUsed > recent) continue;
      removeDir(d.dir);
      if (!fs.existsSync(d.dir)) {
        total -= d.bytes;
        res.removed.push({ name: d.name, bytes: d.bytes, lastUsed: new Date(d.lastUsed).toISOString() });
      }
    }
    res.after = total;
  }
  res.chunks = await maintainChunksCache();
  return res;
}
