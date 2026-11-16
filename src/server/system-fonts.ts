// Font families installed on this machine, read from the font files' "name" tables (TrueType / OpenType /
// collections), so `ave validate` can say which fonts a text or lyric motion clip will really get without
// starting a browser, and `ave fonts` can list them with their files. Cached in <cache>/system-fonts.json,
// keyed by the font folders' file lists.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { CACHE_DIR } from './paths.ts';

function fontDirs(): string[] {
  if (process.platform === 'win32') {
    const win = process.env.WINDIR ?? process.env.SystemRoot ?? 'C:\\Windows';
    const dirs = [path.join(win, 'Fonts')];
    if (process.env.LOCALAPPDATA) dirs.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts'));
    return dirs;
  }
  if (process.platform === 'darwin') return ['/System/Library/Fonts', '/Library/Fonts', path.join(os.homedir(), 'Library', 'Fonts')];
  return ['/usr/share/fonts', '/usr/local/share/fonts', path.join(os.homedir(), '.fonts'), path.join(os.homedir(), '.local', 'share', 'fonts')];
}

function listFonts(dir: string, out: string[], depth = 0): void {
  let ents: fs.Dirent[];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 4) listFonts(p, out, depth + 1);
    else if (/\.(ttf|otf|ttc|otc)$/i.test(e.name)) out.push(p);
  }
}

function readAt(fd: number, pos: number, len: number): Buffer {
  const b = Buffer.alloc(len);
  const n = fs.readSync(fd, b, 0, len, pos);
  return n === len ? b : b.subarray(0, n);
}

/** Family names (legacy + typographic, every language) of every font in a TTF/OTF/TTC file. */
export function familiesOf(file: string): string[] {
  const out = new Set<string>();
  let fd: number;
  try {
    fd = fs.openSync(file, 'r');
  } catch {
    return [];
  }
  try {
    const head = readAt(fd, 0, 12);
    if (head.length < 12) return [];
    const tag = head.toString('latin1', 0, 4);
    const offsets: number[] = [];
    if (tag === 'ttcf') {
      const n = Math.min(head.readUInt32BE(8), 64);
      const t = readAt(fd, 12, n * 4);
      for (let i = 0; i < n && i * 4 + 4 <= t.length; i++) offsets.push(t.readUInt32BE(i * 4));
    } else offsets.push(0);
    for (const off of offsets) {
      const dir = readAt(fd, off, 12);
      if (dir.length < 12) continue;
      const numTables = dir.readUInt16BE(4);
      const recs = readAt(fd, off + 12, numTables * 16);
      let nameOff = -1;
      let nameLen = 0;
      for (let i = 0; i + 16 <= recs.length; i += 16) {
        if (recs.toString('latin1', i, i + 4) === 'name') {
          nameOff = recs.readUInt32BE(i + 8);
          nameLen = recs.readUInt32BE(i + 12);
        }
      }
      if (nameOff < 0 || nameLen > 4 << 20) continue;
      const nt = readAt(fd, nameOff, nameLen);
      if (nt.length < 6) continue;
      const count = nt.readUInt16BE(2);
      const strOff = nt.readUInt16BE(4);
      for (let i = 0; i < count; i++) {
        const r = 6 + i * 12;
        if (r + 12 > nt.length) break;
        const platform = nt.readUInt16BE(r);
        const nameId = nt.readUInt16BE(r + 6);
        const len = nt.readUInt16BE(r + 8);
        const so = strOff + nt.readUInt16BE(r + 10);
        if (nameId !== 1 && nameId !== 16 && nameId !== 21) continue;
        if (so + len > nt.length) continue;
        const raw = nt.subarray(so, so + len);
        let s = '';
        if (platform === 3 || platform === 0) {
          for (let k = 0; k + 1 < raw.length; k += 2) s += String.fromCharCode(raw.readUInt16BE(k));
        } else if (platform === 1) s = raw.toString('latin1');
        s = s.replace(/\0/g, '').trim();
        if (s) out.add(s);
      }
    }
  } catch {
    /* unreadable or not a font */
  } finally {
    fs.closeSync(fd);
  }
  return [...out];
}

let memo: Set<string> | null = null;
let memoIndex: Map<string, InstalledFont> | null = null;

/** Forget the index (fonts were installed): the next call reads the font folders again. */
export function resetInstalledFonts(): void {
  memo = null;
  memoIndex = null;
}

export interface InstalledFont {
  /** the family name as the font file spells it */
  name: string;
  files: string[];
}

/** Lower-cased family names of the installed fonts. */
export function installedFamilies(): Set<string> {
  return (memo ??= new Set(installedFonts().keys()));
}

/** The installed families (key: lower-cased name) with their name as spelled and their files. */
export function installedFonts(): Map<string, InstalledFont> {
  if (memoIndex) return memoIndex;
  const files: string[] = [];
  for (const d of fontDirs()) listFonts(d, files);
  const stats = files.map((f) => {
    try {
      const st = fs.statSync(f);
      return `${f}|${st.size}|${st.mtimeMs}`;
    } catch {
      return f;
    }
  });
  const key = crypto.createHash('sha1').update(stats.join('\n')).digest('hex').slice(0, 16);
  const cacheFile = path.join(CACHE_DIR, 'system-fonts.json');
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (c.key === key && Array.isArray(c.fonts)) return (memoIndex = new Map(c.fonts.map((f: InstalledFont) => [f.name.toLowerCase(), f])));
  } catch {
    /* no cache yet (or one without the files) */
  }
  const index = new Map<string, InstalledFont>();
  for (const f of files)
    for (const n of familiesOf(f)) {
      const k = n.toLowerCase();
      const e = index.get(k);
      if (!e) index.set(k, { name: n, files: [f] });
      else if (!e.files.includes(f)) e.files.push(f);
    }
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const fonts = [...index.values()].sort((a, b) => a.name.localeCompare(b.name));
    fs.writeFileSync(cacheFile, JSON.stringify({ key, families: [...index.keys()].sort(), fonts }));
  } catch {
    /* cache is optional */
  }
  return (memoIndex = index);
}
