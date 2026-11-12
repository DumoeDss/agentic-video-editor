import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

/** Root of the tool's repository. */
export const TOOL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Cache directory (extracted video frames, frame indexes, probe results, bundles, audio mixes).
 * Default: <tool root>/.cache. Override with AVE_CACHE_DIR.
 */
export const CACHE_DIR = process.env.AVE_CACHE_DIR ? path.resolve(process.env.AVE_CACHE_DIR) : path.join(TOOL_ROOT, '.cache');

/**
 * Temp directory for everything the tool and its child processes (headless Chrome profile,
 * Playwright artifacts, ffmpeg) would otherwise put in the system temp folder.
 * Default: <cache dir>/tmp. Override with AVE_TMP_DIR.
 */
export const TMP_DIR = process.env.AVE_TMP_DIR ? path.resolve(process.env.AVE_TMP_DIR) : path.join(CACHE_DIR, 'tmp');

export function cacheSubdir(name: string): string {
  const d = path.join(CACHE_DIR, name);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

let redirected = false;

/** Point TEMP/TMP/TMPDIR (inherited by Chrome and ffmpeg, used by os.tmpdir()) at TMP_DIR. */
export function redirectTempDir(): string {
  if (!redirected) {
    fs.mkdirSync(TMP_DIR, { recursive: true });
    process.env.TEMP = TMP_DIR;
    process.env.TMP = TMP_DIR;
    process.env.TMPDIR = TMP_DIR;
    redirected = true;
  }
  return TMP_DIR;
}
