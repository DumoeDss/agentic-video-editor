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

/**
 * Remove leftovers in TMP_DIR (Chrome profiles that could not be deleted while Chrome was exiting).
 * An entry older than 5 minutes is deleted only if it can be renamed first: on Windows a folder
 * that a running Chrome still uses cannot be renamed, so live profiles are never touched.
 * Runs in the background; whatever is not finished is picked up by the next command.
 */
function pruneTemp(): void {
  let names: string[];
  try {
    names = fs.readdirSync(TMP_DIR);
  } catch {
    return;
  }
  const cutoff = Date.now() - 5 * 60 * 1000;
  const doomed: string[] = [];
  for (const name of names) {
    const p = path.join(TMP_DIR, name);
    try {
      if (name.endsWith('.del')) doomed.push(p);
      else if (fs.statSync(p).mtimeMs < cutoff) {
        // synchronous rename = claim it (fails while Chrome still uses it); deletion is async
        fs.renameSync(p, `${p}.${process.pid}.del`);
        doomed.push(`${p}.${process.pid}.del`);
      }
    } catch {
      /* in use or already gone */
    }
  }
  for (const d of doomed) fs.promises.rm(d, { recursive: true, force: true }).catch(() => {});
}

/** Point TEMP/TMP/TMPDIR (inherited by Chrome and ffmpeg, used by os.tmpdir()) at TMP_DIR. */
export function redirectTempDir(): string {
  if (!redirected) {
    fs.mkdirSync(TMP_DIR, { recursive: true });
    pruneTemp();
    process.env.TEMP = TMP_DIR;
    process.env.TMP = TMP_DIR;
    process.env.TMPDIR = TMP_DIR;
    redirected = true;
  }
  return TMP_DIR;
}
