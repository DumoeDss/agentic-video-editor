// Validation issues: one shape for zod errors and semantic checks, with JSON paths and context.

export interface Issue {
  severity: 'error' | 'warning';
  /** JSON path in the project file, e.g. "tracks[1].clips[2].transitionIn.type" ("" = root) */
  path: string;
  message: string;
  /** human context, e.g. clip "logo" on track "fg" */
  context?: string;
}

export type JsonPath = readonly PropertyKey[];

export function pathToString(path: JsonPath): string {
  let s = '';
  for (const p of path) {
    if (typeof p === 'number') s += `[${p}]`;
    else if (typeof p === 'string' && /^[A-Za-z_$][\w$]*$/.test(p)) s += s ? `.${p}` : p;
    else s += `[${JSON.stringify(String(p))}]`;
  }
  return s;
}

export function getAt(root: unknown, path: JsonPath): unknown {
  let cur: any = root;
  for (const p of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = cur[p as any];
  }
  return cur;
}

function clipLabel(clip: any, index: number): string {
  const what = clip && typeof clip.id === 'string' ? `clip "${clip.id}"` : `clip #${index}`;
  const type = clip && typeof clip.type === 'string' ? ` (${clip.type})` : '';
  return what + type;
}

/**
 * Context string for a path: names the track/clip (and enclosing groups) so the issue can be found
 * without counting, e.g. `clip "title" (text) in group "scene2" on track "content"`.
 */
export function contextFor(tree: unknown, path: JsonPath): string | undefined {
  if (path[0] !== 'tracks' || typeof path[1] !== 'number') return undefined;
  const track: any = getAt(tree, path.slice(0, 2));
  const trackId = track && typeof track.id === 'string' ? `track "${track.id}"` : `track #${path[1]}`;
  const chain: string[] = [];
  let i = 2;
  while (path[i] === 'clips' && typeof path[i + 1] === 'number') {
    const clip: any = getAt(tree, path.slice(0, i + 2));
    chain.push(clipLabel(clip, path[i + 1] as number));
    i += 2;
  }
  if (!chain.length) return trackId;
  const inner = chain.pop()!;
  const groups = chain.reverse().map((g) => ` in ${g.replace(/^clip /, 'group ').replace(/ \(group\)$/, '')}`);
  return `${inner}${groups.join('')} on ${trackId}`;
}

/**
 * Where expanded values came from. Styles and constants are expanded before validation
 * (src/core/expand.ts); an issue found in an expanded value is reported at the place the user
 * wrote it (the style or constant), with the clip it affects as context.
 */
export class Provenance {
  /** expanded path (string) -> chain of source paths, innermost source first */
  private map = new Map<string, PropertyKey[][]>();

  set(expanded: JsonPath, chain: PropertyKey[][]): void {
    this.map.set(pathToString(expanded), chain);
  }

  /** Source location of an expanded path: the longest recorded prefix is replaced by its source. */
  resolve(path: JsonPath): { path: PropertyKey[]; via: string[] } {
    for (let n = path.length; n > 0; n--) {
      const chain = this.map.get(pathToString(path.slice(0, n)));
      if (chain) {
        return { path: [...chain[0], ...path.slice(n)], via: chain.slice(1).map((c) => pathToString(c)) };
      }
    }
    return { path: [...path], via: [] };
  }

  get size(): number {
    return this.map.size;
  }
}

/** Collects issues; computes context on the (expanded) project tree and maps paths back to their source. */
export class Reporter {
  issues: Issue[] = [];
  tree: unknown;
  prov?: Provenance;
  constructor(tree: unknown, prov?: Provenance) {
    this.tree = tree;
    this.prov = prov;
  }

  add(severity: Issue['severity'], path: JsonPath, message: string): void {
    const context = contextFor(this.tree, path);
    let p: PropertyKey[] = [...path];
    let msg = message;
    if (this.prov) {
      const r = this.prov.resolve(path);
      if (pathToString(r.path) !== pathToString(path)) {
        p = r.path;
        const used = pathToString(path);
        const via = r.via.filter((v) => v !== used);
        msg += via.length ? ` (via ${via.join(', ')}; used at ${used})` : ` (used at ${used})`;
      }
    }
    const key = `${severity}|${pathToString(p)}|${msg}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.issues.push({ severity, path: pathToString(p), message: msg, context });
  }
  private seen = new Set<string>();

  error(path: JsonPath, message: string): void {
    this.add('error', path, message);
  }
  warn(path: JsonPath, message: string): void {
    this.add('warning', path, message);
  }

  /** Add zod issues (paths relative to `base`), splitting unknown-key issues per key. */
  zod(issues: readonly any[], base: JsonPath = []): void {
    for (const iss of issues) {
      const code = iss.code === 'custom' && iss.params?.origCode ? iss.params.origCode : iss.code;
      const path: PropertyKey[] = [...base, ...(iss.path ?? [])];
      if (code === 'unrecognized_keys') {
        for (const line of String(iss.message).split('\n')) {
          const tab = line.indexOf('\t');
          if (tab > 0) this.error([...path, line.slice(0, tab)], line.slice(tab + 1));
          else this.error(path, line);
        }
        continue;
      }
      this.error(path, String(iss.message));
    }
  }

  get errorCount(): number {
    return this.issues.filter((i) => i.severity === 'error').length;
  }
}

export function issue(severity: Issue['severity'], raw: unknown, path: JsonPath, message: string): Issue {
  return { severity, path: pathToString(path), message, context: contextFor(raw, path) };
}

/** Convert zod issues into Issues (splitting unknown-key issues per key). */
export function fromZod(issues: readonly any[], raw: unknown): Issue[] {
  const r = new Reporter(raw);
  r.zod(issues);
  return r.issues;
}

export function formatIssue(i: Issue): string {
  const where = i.path || '(root)';
  const ctx = i.context ? `  [${i.context}]` : '';
  return `${i.severity === 'error' ? 'error' : 'warning'}: ${where}: ${i.message}${ctx}`;
}
