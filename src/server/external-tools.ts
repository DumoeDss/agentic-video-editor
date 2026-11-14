// Tools outside ave that some workflows can use when the machine has them (ave never needs them):
// Python with audio/lyrics packages (librosa, faster-whisper), Blender (3D image sequences), an
// image-generator CLI. Found by environment variable, then PATH, then the usual install folders;
// never installed, configured or run for real work by ave itself (ave doctor only asks for versions).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];

/** An executable on PATH (absolute path), or null. */
export function onPath(name: string): string | null {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const e of exts) {
      const f = path.join(dir, name + e);
      try {
        if (fs.statSync(f).isFile()) return f;
      } catch {
        /* not here */
      }
    }
  }
  return null;
}

export interface PythonInfo {
  exe: string;
  version: string;
  modules: Record<string, boolean>;
}

/** Python 3 (AVE_PYTHON, else python / python3 / py on PATH) and which of `modules` it has. */
export function findPython(modules: string[]): PythonInfo | null {
  const cands = [process.env.AVE_PYTHON, onPath('python'), onPath('python3'), onPath('py')].filter((x): x is string => !!x);
  // (the Windows store's python.exe stub opens the store: skip WindowsApps)
  for (const exe of cands.filter((c) => !/WindowsApps/i.test(c))) {
    const code = `import sys, json, importlib.util as u; print(json.dumps({"v": sys.version.split()[0], "m": {m: bool(u.find_spec(m)) for m in ${JSON.stringify(modules)}}}))`;
    const r = spawnSync(exe, ['-I', '-c', code], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
    if (r.status !== 0 || !r.stdout) continue;
    try {
      const j = JSON.parse(r.stdout.trim().split('\n').pop()!);
      if (!String(j.v).startsWith('3')) continue;
      return { exe, version: j.v, modules: j.m };
    } catch {
      /* not this one */
    }
  }
  return null;
}

/** Blender: AVE_BLENDER, else on PATH, else the newest install in the usual folders. */
export function findBlender(): { exe: string; version: string } | null {
  const cands: string[] = [];
  if (process.env.AVE_BLENDER) cands.push(process.env.AVE_BLENDER);
  const p = onPath('blender');
  if (p) cands.push(p);
  if (process.platform === 'win32') {
    for (const drive of ['C', 'D', 'E', 'F', 'G']) {
      for (const pf of ['Program Files', 'Program Files (x86)']) {
        const base = `${drive}:\\${pf}\\Blender Foundation`;
        let dirs: string[] = [];
        try {
          dirs = fs.readdirSync(base).filter((d) => /^Blender/i.test(d));
        } catch {
          continue;
        }
        dirs.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const d of dirs) cands.push(path.join(base, d, 'blender.exe'));
      }
    }
  } else if (process.platform === 'darwin') cands.push('/Applications/Blender.app/Contents/MacOS/Blender');
  for (const exe of cands) {
    if (!fs.existsSync(exe)) continue;
    const r = spawnSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    const m = /Blender\s+([\d.]+(?:\s*LTS)?)/.exec(r.stdout ?? '');
    if (m) return { exe, version: m[1] };
  }
  return null;
}
