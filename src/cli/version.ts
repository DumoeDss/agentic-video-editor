// What this ave is: the package version, the git commit of the checkout (when it is one) and the
// project file schema it reads. `ave --version`, `ave doctor`.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { TOOL_ROOT } from '../server/paths.ts';
import { SCHEMA_VERSION } from '../core/schema.ts';

export interface VersionInfo {
  version: string;
  /** short commit hash; null outside a git checkout */
  commit: string | null;
  /** tracked files changed since that commit */
  dirty: boolean;
  /** the "schemaVersion" project files have */
  schemaVersion: number;
  node: string;
}

let memo: VersionInfo | null = null;

export function versionInfo(): VersionInfo {
  if (memo) return memo;
  let version = 'unknown';
  try {
    version = JSON.parse(fs.readFileSync(path.join(TOOL_ROOT, 'package.json'), 'utf8')).version ?? 'unknown';
  } catch {
    /* not next to its package.json */
  }
  let commit: string | null = null;
  let dirty = false;
  if (fs.existsSync(path.join(TOOL_ROOT, '.git'))) {
    const git = (...a: string[]) => spawnSync('git', ['-C', TOOL_ROOT, ...a], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    const h = git('rev-parse', '--short', 'HEAD');
    if (h.status === 0) {
      commit = h.stdout.trim() || null;
      const s = git('status', '--porcelain', '--untracked-files=no');
      dirty = s.status === 0 && s.stdout.trim() !== '';
    }
  }
  return (memo = { version, commit, dirty, schemaVersion: SCHEMA_VERSION, node: process.versions.node });
}

/** "ave 2.0.0 · commit 1d15b27 · project schema 1 · Node 24.15.0" */
export function versionLine(v = versionInfo()): string {
  return `ave ${v.version} · ${v.commit ? `commit ${v.commit}${v.dirty ? ' (with uncommitted changes)' : ''}` : 'not a git checkout'} · project schema ${v.schemaVersion} · Node ${v.node}`;
}
