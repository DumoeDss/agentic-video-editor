// HTML clip files: read, scan (src/core/html-doc.ts), check that local files exist, syntax-check the
// scripts (esbuild), and list the files the preview watches (the document and what it loads).
import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { addScriptFile, scanHtmlDoc } from '../core/html-doc.ts';
import type { AssetInfo } from '../core/types.ts';
import { sha1 } from './probe.ts';

const sig = (f: string) => {
  try {
    const st = fs.statSync(f);
    return `${st.size}:${st.mtimeMs}`;
  } catch {
    return 'missing';
  }
};

/** Syntax errors of a script, with 1-based lines relative to `firstLine`. */
function syntaxErrors(code: string, firstLine: number, module: boolean): Array<{ line: number; message: string }> {
  try {
    esbuild.transformSync(code, { loader: 'js', logLevel: 'silent', format: module ? 'esm' : undefined, target: 'esnext' });
    return [];
  } catch (e: any) {
    const errs: esbuild.Message[] = e?.errors ?? [];
    return errs.slice(0, 3).map((x) => ({ line: firstLine + (x.location?.line ?? 1) - 1, message: `syntax error: ${x.text}${x.location ? ` (column ${x.location.column + 1})` : ''}` }));
  }
}

/** A local URL of the document -> the file on disk (relative to the document), or null. */
export function localFile(docDir: string, url: string): string | null {
  const clean = url.split(/[?#]/)[0];
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(clean);
  } catch {
    rel = clean;
  }
  return path.resolve(docDir, rel.replace(/^\/+/, ''));
}

export function loadHtmlAsset(abs: string): AssetInfo {
  const text = fs.readFileSync(abs, 'utf8');
  const info = scanHtmlDoc(text);
  const dir = path.dirname(abs);
  const deps = new Set<string>([abs]);
  for (const r of info.refs) {
    if (r.remote) continue;
    if (r.url.startsWith('/')) {
      info.problems.push({ line: r.line, message: `${r.what} "${r.url}": a path from the server root does not exist for a clip; use a path relative to the HTML file` });
      continue;
    }
    const f = localFile(dir, r.url);
    if (!f) continue;
    if (!fs.existsSync(f)) info.problems.push({ line: r.line, message: `${r.what} "${r.url}": file not found (${f})` });
    else deps.add(f);
  }
  for (const s of info.scripts) {
    if (s.src !== undefined) {
      const f = localFile(dir, s.src);
      if (!f || !fs.existsSync(f)) {
        info.problems.push({ line: s.line, message: `<script src="${s.src}">: file not found${f ? ` (${f})` : ''}` });
        continue;
      }
      deps.add(f);
      const code = fs.readFileSync(f, 'utf8');
      for (const w of addScriptFile(info, code)) info.warnings.push({ line: s.line, message: `${s.src}:${w.line}: ${w.message}` });
      for (const e of syntaxErrors(code, 1, s.module)) info.problems.push({ line: s.line, message: `${s.src}:${e.line}: ${e.message}` });
    } else if (s.code !== undefined) {
      info.problems.push(...syntaxErrors(s.code, s.line, s.module));
    }
  }
  const files = [...deps];
  const version = sha1(files.map((f) => `${f}|${sig(f)}`).join('\n')).slice(0, 12);
  const id = sha1('html|' + abs.toLowerCase()).slice(0, 12);
  return { id, path: abs, url: `/html/${id}/index.html?v=${version}`, kind: 'html', version, html: info, deps: files };
}
