// Open fonts ave fetches when a project asks for a family this machine does not have (docs/fonts.md): from the
// Google Fonts repository (github.com/google/fonts — its "ofl" and "apache" folders, the fonts licensed under
// the SIL Open Font License or the Apache License 2.0; nothing else), kept in <cache>/fonts/<family>/ with
// their license text, and installed for the current user (Windows: %LOCALAPPDATA%\Microsoft\Windows\Fonts and
// the HKCU font list; macOS: ~/Library/Fonts; Linux: ~/.local/share/fonts). The pages load a fetched family
// from the store file itself (@font-face), so the render that fetched it already uses it and every render
// uses the same file.
//
// A request asks for one file of the repository by its path (METADATA.pb, the font files, the license):
// nothing about the user or the project goes with it. Turn it off: AVE_FONT_DOWNLOAD=0, "--no-font-download",
// or "fonts": { "download": false } in ave.config.json; installing alone: AVE_FONT_INSTALL=0 / "install": false.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { CACHE_DIR } from './paths.ts';
import { readToolConfig } from './config.ts';

export const DEFAULT_FONT_SOURCE = 'https://raw.githubusercontent.com/google/fonts/main/';

export interface StoreFace {
  /** the font file in the store (absolute) */
  file: string;
  /** "400", or "100 900" for a variable font's weight axis */
  weight: string;
  style: 'normal' | 'italic';
  /** the face's full name (the user font list names it) */
  fullName: string;
}

export interface StoreFamily {
  family: string;
  /** the store folder (absolute) */
  dir: string;
  /** "OFL" or "Apache" */
  license: string;
  /** the license text in the store */
  licenseFile: string;
  /** where it came from (the repository folder) */
  source: string;
  files: Array<{ name: string; url: string; size: number }>;
  faces: StoreFace[];
}

export interface FontSettings {
  download: boolean;
  install: boolean;
  source: string;
}

const off = (v: string | undefined) => v !== undefined && /^(0|false|off|no)$/i.test(v.trim());
const on = (v: string | undefined) => v !== undefined && /^(1|true|on|yes)$/i.test(v.trim());

/** What the machine allows: download, install, and from where (environment over ave.config.json over defaults). */
export function fontSettings(): FontSettings {
  const cfg = readToolConfig().fonts ?? {};
  const env = process.env;
  return {
    download: off(env.AVE_FONT_DOWNLOAD) ? false : on(env.AVE_FONT_DOWNLOAD) ? true : cfg.download !== false,
    install: off(env.AVE_FONT_INSTALL) ? false : on(env.AVE_FONT_INSTALL) ? true : cfg.install !== false,
    source: env.AVE_FONT_SOURCE || cfg.source || DEFAULT_FONT_SOURCE,
  };
}

/** <cache>/fonts (AVE_FONT_STORE moves it) — always under the tool folder unless said otherwise. */
export function storeDir(): string {
  const d = process.env.AVE_FONT_STORE ? path.resolve(process.env.AVE_FONT_STORE) : path.join(CACHE_DIR, 'fonts');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/** The repository folder name of a family: "Dela Gothic One" → "delagothicone". */
export const folderOf = (family: string) => family.toLowerCase().replace(/[^a-z0-9]/g, '');

// ------------------------------------------------------------------ the store's index

type Index = Record<string, StoreFamily>;
const indexFile = () => path.join(storeDir(), 'index.json');
let memo: { file: string; index: Index } | null = null;

function readIndex(): Index {
  const f = indexFile();
  if (memo?.file === f) return memo.index;
  let index: Index = {};
  try {
    index = JSON.parse(fs.readFileSync(f, 'utf8')) as Index;
  } catch {
    /* empty store */
  }
  // a family whose files went missing is not in the store
  for (const [k, fam] of Object.entries(index)) if (!fam.faces.every((x) => fs.existsSync(x.file))) delete index[k];
  memo = { file: f, index };
  return index;
}

function writeIndex(index: Index): void {
  fs.writeFileSync(indexFile(), JSON.stringify(index, null, 1));
  memo = { file: indexFile(), index };
}

/** The family in the store (case does not matter), or undefined. */
export function storeFamily(family: string): StoreFamily | undefined {
  return readIndex()[family.toLowerCase()];
}

/** Every family in the store. */
export function storeFamilies(): StoreFamily[] {
  return Object.values(readIndex()).sort((a, b) => a.family.localeCompare(b.family));
}

// ------------------------------------------------------------------ METADATA.pb (the repository's text protobuf)

export interface FamilyMeta {
  name: string;
  license: string;
  fonts: Array<{ name: string; style: string; weight: number; filename: string; fullName: string }>;
  axes: Array<{ tag: string; min: number; max: number }>;
}

/** Read a METADATA.pb (protobuf text format): the family name, license, font files and axes. */
export function parseMetadata(text: string): FamilyMeta {
  const str = (s: string, key: string) => new RegExp(`(?:^|\\n)\\s*${key}:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(s)?.[1] ?? '';
  const num = (s: string, key: string) => Number(new RegExp(`(?:^|\\n|\\s)${key}:\\s*([-\\d.]+)`).exec(s)?.[1] ?? NaN);
  const blocks = (key: string) => {
    const out: string[] = [];
    const re = new RegExp(`(?:^|\\n)${key}\\s*\\{`, 'g');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      let depth = 1;
      let i = re.lastIndex;
      while (i < text.length && depth) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}') depth--;
        i++;
      }
      out.push(text.slice(re.lastIndex, i - 1));
    }
    return out;
  };
  // the top level, without the blocks (a font's "name" is not the family's)
  const top = text.replace(/\n\w+\s*\{[\s\S]*?\n\}/g, '\n');
  return {
    name: str(top, 'name'),
    license: str(top, 'license'),
    fonts: blocks('fonts').map((b) => ({ name: str(b, 'name'), style: str(b, 'style') || 'normal', weight: num(b, 'weight') || 400, filename: str(b, 'filename'), fullName: str(b, 'full_name') })),
    axes: blocks('axes').map((b) => ({ tag: str(b, 'tag'), min: num(b, 'min_value'), max: num(b, 'max_value') })),
  };
}

// ------------------------------------------------------------------ fetching

const LICENSE_FOLDERS: Array<{ folder: string; license: string; text: string }> = [
  { folder: 'ofl', license: 'OFL', text: 'OFL.txt' },
  { folder: 'apache', license: 'Apache', text: 'LICENSE.txt' },
];

/** One file of the source by its path; null when it is not there. A URL or a local folder (tests, mirrors). */
async function getFile(source: string, rel: string): Promise<Buffer | null> {
  if (/^https?:\/\//i.test(source)) {
    const url = source.replace(/\/?$/, '/') + rel.split('/').map(encodeURIComponent).join('/');
    return httpGet(url);
  }
  const base = source.startsWith('file://') ? new URL(source).pathname.replace(/^\/([A-Za-z]:)/, '$1') : source;
  const f = path.join(base, ...rel.split('/'));
  return fs.existsSync(f) ? fs.readFileSync(f) : null;
}

const proxyEnv = () => process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;

/**
 * A plain GET (no cookies, no referrer, a generic client name, nothing about the user or the project); null on
 * 404. Behind a proxy the environment names (HTTPS_PROXY …), Node's own fetch does not use it unless it was
 * started with NODE_USE_ENV_PROXY=1: then the request runs in a child Node that was.
 */
async function httpGet(url: string): Promise<Buffer | null> {
  // a dropped connection is tried again (three times in all); a missing file or an HTTP error is not
  for (let attempt = 1; ; attempt++) {
    try {
      return await httpGetOnce(url);
    } catch (e) {
      if (attempt >= 3 || /HTTP \d/.test((e as Error).message)) throw e;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

async function httpGetOnce(url: string): Promise<Buffer | null> {
  if (!proxyEnv() || process.env.NODE_USE_ENV_PROXY === '1') {
    const r = await fetch(url, { headers: { 'user-agent': 'ave-font-fetch' }, redirect: 'follow' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
  const out = path.join(storeDir(), `.get-${process.pid}-${Date.now().toString(36)}`);
  const js =
    'const [u,o]=process.argv.slice(1);fetch(u,{headers:{"user-agent":"ave-font-fetch"},redirect:"follow"}).then(async r=>{' +
    'if(r.status===404){console.log("MISSING");process.exit(4)}if(!r.ok){console.error("HTTP "+r.status);process.exit(5)}' +
    'const b=Buffer.from(await r.arrayBuffer());require("fs").writeFileSync(o,b);console.log("OK "+b.length)}).catch(e=>{console.error((e.cause&&e.cause.code)||e.message);process.exit(6)})';
  const r = spawnSync(process.execPath, ['-e', js, url, out], { encoding: 'utf8', windowsHide: true, env: { ...process.env, NODE_USE_ENV_PROXY: '1' }, timeout: 300000 });
  try {
    if (r.status === 4 || /^MISSING$/m.test(r.stdout ?? '')) return null;
    // the file was written whole (the child said so, and the size matches): that is what counts — a child Node
    // on Windows can abort while it exits (libuv "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)",
    // exit code 0xC0000409) after its work is done
    const said = /^OK (\d+)/m.exec(r.stdout ?? '');
    if (said && fs.existsSync(out) && fs.statSync(out).size === Number(said[1])) return fs.readFileSync(out);
    if (r.status !== 0) throw new Error(`${url}: ${String(r.stderr || r.error || `exit ${r.status}`).trim()}`);
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(out, { force: true });
  }
}

export type FetchResult ={ ok: true; family: StoreFamily; fetched: boolean } | { ok: false; reason: string };

/**
 * Put a family into the store (when it is not there yet): its METADATA.pb, every font file it lists, its license
 * text. Only from the "ofl" and "apache" folders, only when METADATA.pb names the family and an open license.
 */
export async function fetchFamily(family: string, settings = fontSettings()): Promise<FetchResult> {
  const have = storeFamily(family);
  if (have) return { ok: true, family: have, fetched: false };
  const d = folderOf(family);
  if (!d) return { ok: false, reason: 'not a family name' };
  for (const L of LICENSE_FOLDERS) {
    const metaBuf = await getFile(settings.source, `${L.folder}/${d}/METADATA.pb`);
    if (!metaBuf) continue;
    const meta = parseMetadata(metaBuf.toString('utf8'));
    if (meta.name.toLowerCase() !== family.toLowerCase()) return { ok: false, reason: `${L.folder}/${d}/ is "${meta.name}", not "${family}"` };
    const lic = meta.license.toUpperCase();
    if (!(lic === 'OFL' || lic.startsWith('APACHE'))) return { ok: false, reason: `"${family}" is licensed ${meta.license || '(unknown)'}, not OFL / Apache: not fetched` };
    if (!meta.fonts.length) return { ok: false, reason: `${L.folder}/${d}/METADATA.pb lists no font file` };
    const dir = path.join(storeDir(), d);
    const part = `${dir}.part`;
    fs.rmSync(part, { recursive: true, force: true });
    fs.mkdirSync(part, { recursive: true });
    const files: StoreFamily['files'] = [];
    const want = [...new Set(meta.fonts.map((f) => f.filename))];
    for (const name of want) {
      const buf = await getFile(settings.source, `${L.folder}/${d}/${name}`);
      if (!buf) {
        fs.rmSync(part, { recursive: true, force: true });
        return { ok: false, reason: `${L.folder}/${d}/${name} is listed but not there` };
      }
      fs.writeFileSync(path.join(part, name), buf);
      files.push({ name, url: `${settings.source.replace(/\/?$/, '/')}${L.folder}/${d}/${name}`, size: buf.length });
    }
    // the license text: OFL.txt / LICENSE.txt; a few folders carry none (their METADATA.pb names the license):
    // then a note saying so is kept in its place
    let licenseName = '';
    for (const name of [L.text, ...LICENSE_FOLDERS.map((x) => x.text).filter((x) => x !== L.text)]) {
      const buf = await getFile(settings.source, `${L.folder}/${d}/${name}`);
      if (!buf) continue;
      fs.writeFileSync(path.join(part, name), buf);
      files.push({ name, url: `${settings.source.replace(/\/?$/, '/')}${L.folder}/${d}/${name}`, size: buf.length });
      licenseName = name;
      break;
    }
    if (!licenseName) {
      licenseName = 'LICENSE-NOTE.txt';
      fs.writeFileSync(
        path.join(part, licenseName),
        `${meta.name}: the repository folder ${settings.source.replace(/\/?$/, '/')}${L.folder}/${d}/ has no license text file; its METADATA.pb (kept here) gives the license as "${meta.license}"` +
          `${L.license === 'OFL' ? ' — the SIL Open Font License 1.1, https://openfontlicense.org' : ' — the Apache License 2.0, https://www.apache.org/licenses/LICENSE-2.0'}.\n`,
      );
    }
    fs.writeFileSync(path.join(part, 'METADATA.pb'), metaBuf);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(part, dir);
    const wght = meta.axes.find((a) => a.tag === 'wght');
    const fam: StoreFamily = {
      family: meta.name,
      dir,
      license: L.license,
      licenseFile: path.join(dir, licenseName),
      source: `${settings.source.replace(/\/?$/, '/')}${L.folder}/${d}/`,
      files,
      faces: meta.fonts.map((f) => ({
        file: path.join(dir, f.filename),
        // a variable font covers its weight axis; a static one is the weight it says
        weight: wght && /\[.*wght.*\]/.test(f.filename) ? `${Math.round(wght.min)} ${Math.round(wght.max)}` : String(f.weight),
        style: f.style === 'italic' ? 'italic' : 'normal',
        fullName: f.fullName || `${meta.name} ${f.weight}`,
      })),
    };
    const index = readIndex();
    index[family.toLowerCase()] = fam;
    writeIndex(index);
    return { ok: true, family: fam, fetched: true };
  }
  return { ok: false, reason: `not an open font of Google Fonts (no ofl/${d}/ or apache/${d}/ in ${settings.source})` };
}

// ------------------------------------------------------------------ installing for the current user

export interface InstallResult {
  ok: boolean;
  /** where the files went */
  dir?: string;
  installed: string[];
  message: string;
}

/** The current user's font folder of this platform, or null where ave does not install fonts. */
export function userFontDir(): string | null {
  if (process.platform === 'win32') return process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts') : null;
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Fonts');
  if (process.platform === 'linux') return path.join(os.homedir(), '.local', 'share', 'fonts');
  return null;
}

/**
 * Install a stored family for the current user (no administrator rights; C:\Windows\Fonts is never touched):
 * the files are copied into the user font folder and, on Windows, listed under
 * HKCU\Software\Microsoft\Windows NT\CurrentVersion\Fonts; on Linux fc-cache is told when it is there.
 */
export function installForUser(fam: StoreFamily): InstallResult {
  const dir = userFontDir();
  if (!dir) return { ok: false, installed: [], message: `installing fonts for the user is not implemented on ${process.platform}: the fonts are used from ${fam.dir}` };
  fs.mkdirSync(dir, { recursive: true });
  const installed: string[] = [];
  for (const face of fam.faces) {
    const dest = path.join(dir, path.basename(face.file));
    if (!fs.existsSync(dest) || fs.statSync(dest).size !== fs.statSync(face.file).size) fs.copyFileSync(face.file, dest);
    installed.push(dest);
    if (process.platform === 'win32') {
      const kind = /\.otf$/i.test(dest) ? 'OpenType' : 'TrueType';
      const r = spawnSync('reg', ['add', 'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Fonts', '/v', `${face.fullName} (${kind})`, '/t', 'REG_SZ', '/d', dest, '/f'], { encoding: 'utf8', windowsHide: true });
      if (r.status !== 0) return { ok: false, dir, installed, message: `the user font list could not be written (reg add: ${String(r.stderr || r.error || '').trim()}): the fonts are still used from ${fam.dir}` };
    }
  }
  if (process.platform === 'linux') spawnSync('fc-cache', ['-f', dir], { windowsHide: true });
  return { ok: true, dir, installed, message: `installed for this user in ${dir}` };
}

export type EnsureResult = { family: string; state: 'store' | 'fetched' | 'unavailable' | 'off'; reason?: string; installed?: InstallResult };

/**
 * Make families available from the store: those already there, and — when downloading is allowed and `fetch`
 * is asked for — those Google Fonts has as open fonts (fetched, then installed for the user when allowed).
 */
export async function ensureFamilies(families: string[], opts: { fetch: boolean; log?: (s: string) => void }): Promise<EnsureResult[]> {
  const s = fontSettings();
  const out: EnsureResult[] = [];
  for (const family of [...new Set(families.map((f) => f.trim()).filter(Boolean))]) {
    if (storeFamily(family)) {
      out.push({ family, state: 'store' });
      continue;
    }
    if (!opts.fetch || !s.download) {
      out.push({ family, state: 'off', reason: !s.download ? 'downloading fonts is off' : 'not fetched by this command' });
      continue;
    }
    let r: FetchResult;
    try {
      r = await fetchFamily(family, s);
    } catch (e) {
      r = { ok: false, reason: (e as Error).message };
    }
    if (!r.ok) {
      out.push({ family, state: 'unavailable', reason: r.reason });
      continue;
    }
    const size = r.family.files.reduce((a, f) => a + f.size, 0);
    opts.log?.(`font "${r.family.family}" fetched from ${r.family.source} (${r.family.license}, ${r.family.faces.length} file${r.family.faces.length > 1 ? 's' : ''}, ${(size / 1048576).toFixed(1)} MB) into ${r.family.dir}`);
    const ins = s.install ? installForUser(r.family) : undefined;
    if (ins) opts.log?.(`font "${r.family.family}": ${ins.message}`);
    out.push({ family, state: 'fetched', installed: ins });
  }
  return out;
}

/** Commands that draw (render, frame, preview, lyric try, check, layout) fetch missing fonts; the others only say so. */
let fetchAllowed = false;
export const allowFontFetch = (yes = true) => (fetchAllowed = yes);
export const fontFetchAllowed = () => fetchAllowed;
