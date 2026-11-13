// Third-party libraries the tool loads into HTML clips (never bundled into the tool's own pages;
// served unmodified, with their own copyright headers, from the installed npm package).
//
// GSAP is the default animation driver and can be switched off without touching any other code:
//   AVE_GSAP=off        GSAP is never served or loaded; clips that need it fail validation with a
//                       message that says so
//   not installed       `npm install --omit=optional` (gsap is an optional dependency) has the same
//                       effect, with an "is not installed" message
// See THIRD_PARTY_NOTICES.md for GSAP's license (not open source).
import fs from 'node:fs';
import path from 'node:path';
import { TOOL_ROOT } from './paths.ts';

interface VendorLib {
  /** folder whose files are served as /vendor/<lib>/<file> */
  dir: string;
  version: string;
}

const cache = new Map<string, VendorLib | string>();

function locate(lib: string): VendorLib | string {
  if (lib !== 'gsap') return `the library "${lib}" is not known to this build`;
  if (/^(off|0|false|no)$/i.test(process.env.AVE_GSAP ?? '')) return 'GSAP is turned off (AVE_GSAP=off): clips that use GSAP cannot be rendered in this setup';
  const pkg = path.join(process.env.AVE_GSAP_DIR ?? path.join(TOOL_ROOT, 'node_modules', 'gsap'), 'package.json');
  try {
    const version = JSON.parse(fs.readFileSync(pkg, 'utf8')).version as string;
    return { dir: path.join(path.dirname(pkg), 'dist'), version };
  } catch {
    return 'GSAP is not installed (it is an optional dependency: run "npm install" without --omit=optional, or npm install gsap)';
  }
}

function lib(name: string): VendorLib | string {
  const key = `${name}|${process.env.AVE_GSAP ?? ''}|${process.env.AVE_GSAP_DIR ?? ''}`;
  let v = cache.get(key);
  if (v === undefined) {
    v = locate(name);
    cache.set(key, v);
  }
  return v;
}

/** Why `name` cannot be used, or undefined when it can. */
export function vendorStatus(name: string): string | undefined {
  const v = lib(name);
  return typeof v === 'string' ? v : undefined;
}

export function vendorVersion(name: string): string | undefined {
  const v = lib(name);
  return typeof v === 'string' ? undefined : v.version;
}

/** Absolute path of a served vendor file, or null (unknown lib, switched off, not a plain file name). */
export function vendorFile(name: string, file: string): string | null {
  const v = lib(name);
  if (typeof v === 'string' || !/^[A-Za-z0-9_-]+(\.min)?\.js$/.test(file)) return null;
  const f = path.join(v.dir, file);
  return fs.existsSync(f) ? f : null;
}
