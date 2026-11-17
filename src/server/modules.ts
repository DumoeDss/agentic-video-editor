// Module clips: bundle a project's ES module (and everything it imports: relative files, and bare
// imports such as "three" found in node_modules folders from the module's folder upwards) into one
// browser ES module with esbuild. Cached by the size+mtime of every input file — in memory and on disk
// (<cache>/modules/<id>.json, so the next command starts without bundling again); the input list is
// also what the preview watches for hot reload. Error stacks from the page are mapped back to the
// original files with the bundle's source map.
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { sha1 } from './probe.ts';
import { cacheSubdir } from './paths.ts';

export interface ModuleBundle {
  id: string;
  path: string;
  /** changes whenever any input file changes */
  version: string;
  code: string;
  map: string;
  exports: string[];
  /** absolute paths of the source files (node_modules excluded) */
  deps: string[];
  /** all input files with their size:mtime signature */
  inputs: Array<[string, string]>;
}

const memo = new Map<string, { bundle?: ModuleBundle; error?: string; inputs: Array<[string, string]>; pending?: Promise<ModuleBundle> }>();

const sig = (f: string) => {
  try {
    const st = fs.statSync(f);
    return `${st.size}:${st.mtimeMs}`;
  } catch {
    return 'missing';
  }
};

export function moduleId(absPath: string): string {
  return sha1(path.resolve(absPath).toLowerCase()).slice(0, 12);
}

export class ModuleBuildError extends Error {}

/** bump when the bundle's shape or the build options change: older disk copies are rebuilt */
const BUNDLE_FORMAT = 1;
const diskFile = (key: string) => path.join(cacheSubdir('modules'), `${moduleId(key)}.json`);

/** The bundle of a module from the disk cache, when none of its input files changed since. */
export function cachedBundle(absPath: string): ModuleBundle | null {
  const key = path.resolve(absPath);
  try {
    const d = JSON.parse(fs.readFileSync(diskFile(key), 'utf8'));
    const b = d?.bundle as ModuleBundle | undefined;
    if (d.format === BUNDLE_FORMAT && d.esbuild === esbuild.version && b?.path === key && b.inputs.every(([f, s]) => sig(f) === s)) return b;
  } catch {
    /* not cached */
  }
  return null;
}

function storeBundle(b: ModuleBundle): void {
  try {
    const f = diskFile(b.path);
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ format: BUNDLE_FORMAT, esbuild: esbuild.version, bundle: b }));
    fs.renameSync(tmp, f);
  } catch {
    /* the disk copy is only a shortcut */
  }
}

/** Bundle (or reuse) the module at `absPath`. Throws ModuleBuildError with esbuild's messages. */
export async function bundleModule(absPath: string): Promise<ModuleBundle> {
  const key = path.resolve(absPath);
  const m = memo.get(key);
  if (m && m.inputs.every(([f, s]) => sig(f) === s)) {
    if (m.bundle) return m.bundle;
    if (m.error) throw new ModuleBuildError(m.error);
  }
  if (m?.pending) return m.pending;
  if (!m) {
    const d = cachedBundle(key);
    if (d) {
      memo.set(key, { bundle: d, inputs: d.inputs });
      return d;
    }
  }
  const dir = path.dirname(key);
  const outfile = path.join(dir, '__ave_module.js');
  const pending = (async () => {
    for (let attempt = 0; ; attempt++) {
      const started = Date.now();
      const b = await buildOnce(key, dir, outfile);
      // a file written while esbuild read it: the bundle may hold its older or half-written content under the
      // signature of the new one, and the caches (memory, disk) would keep it until the file changes again — build again
      const written = b.inputs.some(([f]) => {
        try {
          return fs.statSync(f).mtimeMs >= started - 2;
        } catch {
          return true;
        }
      });
      if (written && attempt < 3) continue;
      memo.set(key, { bundle: b, inputs: b.inputs });
      storeBundle(b);
      return b;
    }
  })();
  // while building, concurrent callers share the build (the entry is replaced when it settles)
  memo.set(key, { inputs: [], pending });
  return pending;
}

/** One esbuild run of a module (a failure is remembered in the memo until one of the files involved changes). */
async function buildOnce(key: string, dir: string, outfile: string): Promise<ModuleBundle> {
  {
    let r: esbuild.BuildResult & { metafile: esbuild.Metafile; outputFiles: esbuild.OutputFile[] };
    try {
      r = (await esbuild.build({
        entryPoints: [key],
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        target: 'chrome110',
        outfile,
        sourcemap: 'external',
        metafile: true,
        logLevel: 'silent',
        absWorkingDir: dir,
        loader: { '.glsl': 'text', '.vert': 'text', '.frag': 'text', '.wgsl': 'text', '.txt': 'text' },
        define: { 'process.env.NODE_ENV': '"production"' },
      })) as any;
    } catch (e: any) {
      const errors: esbuild.Message[] = e?.errors ?? [];
      const msg = errors.length
        ? errors
            .slice(0, 5)
            .map((x) => `${x.location ? `${path.resolve(dir, x.location.file)}:${x.location.line}:${x.location.column + 1}: ` : ''}${x.text}`)
            .join('; ')
        : String(e?.message ?? e);
      // remember the failure until one of the files involved changes
      const files = new Set<string>([key]);
      for (const x of errors) if (x.location?.file) files.add(path.resolve(dir, x.location.file));
      memo.set(key, { error: msg, inputs: [...files].map((f) => [f, sig(f)]) });
      throw new ModuleBuildError(msg);
    }
    const js = r.outputFiles.find((f) => f.path.endsWith('.js'))!;
    const map = r.outputFiles.find((f) => f.path.endsWith('.map'))!;
    const out = Object.values(r.metafile.outputs).find((o) => o.entryPoint);
    const inputs = Object.keys(r.metafile.inputs).map((f) => path.resolve(dir, f));
    const inputSigs: Array<[string, string]> = inputs.map((f) => [f, sig(f)]);
    const version = sha1(inputSigs.map(([f, s]) => `${f}|${s}`).join('\n')).slice(0, 12);
    const bundle: ModuleBundle = {
      id: moduleId(key),
      path: key,
      version,
      code: js.text.replace(/\/\/# sourceMappingURL=.*$/m, '') + `\n//# sourceMappingURL=module.js.map`,
      map: map.text,
      exports: out?.exports ?? [],
      deps: inputs.filter((f) => !/[\\/]node_modules[\\/]/.test(f)),
      inputs: inputSigs,
    };
    return bundle;
  }
}

// ------------------------------------------------------------------ source maps
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64I = new Map([...B64].map((c, i) => [c, i]));

/** Decode a source map's mappings into per-generated-line segments [genCol, src, line, col]. */
function decodeMappings(mappings: string): number[][][] {
  const lines: number[][][] = [];
  let src = 0;
  let line = 0;
  let col = 0;
  for (const l of mappings.split(';')) {
    const segs: number[][] = [];
    let genCol = 0;
    for (const s of l.split(',')) {
      if (!s) continue;
      const vals: number[] = [];
      let shift = 0;
      let value = 0;
      for (const ch of s) {
        const d = B64I.get(ch)!;
        value += (d & 31) << shift;
        if (d & 32) shift += 5;
        else {
          vals.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      genCol += vals[0];
      if (vals.length >= 4) {
        src += vals[1];
        line += vals[2];
        col += vals[3];
        segs.push([genCol, src, line, col]);
      }
    }
    lines.push(segs);
  }
  return lines;
}

const decoded = new Map<string, { lines: number[][][]; sources: string[] }>();

/**
 * Replace `…/mod/<id>/module.js?v=…:LINE:COL` locations in an error stack with the original
 * `file:line:col`. `bundles` maps module ids to their bundles.
 */
export function mapStack(stack: string, bundles: (id: string) => ModuleBundle | undefined): string {
  return stack.replace(/(?:https?:\/\/[^\s)]*?)?\/mod\/([0-9a-f]+)\/module\.js(?:\?[^\s:)]*)?:(\d+):(\d+)/g, (all, id: string, ln: string, cn: string) => {
    const b = bundles(id);
    if (!b) return all;
    let d = decoded.get(b.version + b.id);
    if (!d) {
      const map = JSON.parse(b.map);
      d = { lines: decodeMappings(map.mappings), sources: (map.sources as string[]).map((s) => path.resolve(path.dirname(b.path), s)) };
      decoded.set(b.version + b.id, d);
    }
    const segs = d.lines[parseInt(ln, 10) - 1];
    const col = parseInt(cn, 10) - 1;
    if (!segs?.length) return all;
    let best = segs[0];
    for (const s of segs) if (s[0] <= col) best = s;
    return `${d.sources[best[1]]}:${best[2] + 1}:${best[3] + 1}`;
  });
}
