// Validation issues: one shape for zod errors and semantic checks, with JSON paths and context.

export interface Issue {
  severity: 'error' | 'warning';
  /** JSON path in the project file, e.g. "tracks[1].clips[2].transitionIn.type" ("" = root) */
  path: string;
  message: string;
  /** human context, e.g. clip "logo" on track "fg" */
  context?: string;
}

export function pathToString(path: readonly PropertyKey[]): string {
  let s = '';
  for (const p of path) {
    if (typeof p === 'number') s += `[${p}]`;
    else if (typeof p === 'string' && /^[A-Za-z_$][\w$]*$/.test(p)) s += s ? `.${p}` : p;
    else s += `[${JSON.stringify(String(p))}]`;
  }
  return s;
}

export function getAt(root: unknown, path: readonly PropertyKey[]): unknown {
  let cur: any = root;
  for (const p of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = cur[p as any];
  }
  return cur;
}

/** Context string for a path: names the track/clip so the issue can be found without counting. */
export function contextFor(raw: unknown, path: readonly PropertyKey[]): string | undefined {
  if (path[0] !== 'tracks' || typeof path[1] !== 'number') return undefined;
  const track: any = getAt(raw, path.slice(0, 2));
  const trackId = track && typeof track.id === 'string' ? `track "${track.id}"` : `track #${path[1]}`;
  if (path[2] === 'clips' && typeof path[3] === 'number') {
    const clip: any = getAt(raw, path.slice(0, 4));
    const what = clip && typeof clip.id === 'string' ? `clip "${clip.id}"` : `clip #${path[3]}`;
    const type = clip && typeof clip.type === 'string' ? ` (${clip.type})` : '';
    return `${what}${type} on ${trackId}`;
  }
  return trackId;
}

export function issue(severity: Issue['severity'], raw: unknown, path: readonly PropertyKey[], message: string): Issue {
  return { severity, path: pathToString(path), message, context: contextFor(raw, path) };
}

/** Convert zod issues into Issues (splitting unknown-key issues per key). */
export function fromZod(issues: readonly any[], raw: unknown): Issue[] {
  const out: Issue[] = [];
  for (const iss of issues) {
    const code = iss.code === 'custom' && iss.params?.origCode ? iss.params.origCode : iss.code;
    const path: PropertyKey[] = iss.path ?? [];
    if (code === 'unrecognized_keys') {
      for (const line of String(iss.message).split('\n')) {
        const tab = line.indexOf('\t');
        if (tab > 0) out.push(issue('error', raw, [...path, line.slice(0, tab)], line.slice(tab + 1)));
        else out.push(issue('error', raw, path, line));
      }
      continue;
    }
    out.push(issue('error', raw, path, String(iss.message)));
  }
  // de-duplicate identical messages (unions can report the same thing twice)
  const seen = new Set<string>();
  return out.filter((i) => {
    const k = `${i.path}|${i.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function formatIssue(i: Issue): string {
  const where = i.path || '(root)';
  const ctx = i.context ? `  [${i.context}]` : '';
  return `${i.severity === 'error' ? 'error' : 'warning'}: ${where}: ${i.message}${ctx}`;
}
