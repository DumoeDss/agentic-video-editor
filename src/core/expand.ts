// Reusable values: project-level `constants` and named `styles`, expanded BEFORE validation.
//
//   "constants": { "accent": "#5eead4", "titleY": 190 }
//   "styles": {
//     "num":  { "fontFamily": "Mono", "fontSize": 56, "color": "$accent" },
//     "head": { "style": "num", "fontFamily": "Segoe UI", "fontSize": 68 }      <- a style may extend others
//   }
//   clip:  { "type": "text", "style": "num", "text": "01", "position": [160, "$titleY"] }
//   clip:  { "type": "text", "style": ["head", "big"], … }                         <- later styles win
//
// - A string that is exactly "$name" is replaced by the constant's value (any JSON value). "$$x" is a
//   literal "$x". References are substituted everywhere except in `notes`.
// - `style` is accepted on clips (any depth inside groups) and on text runs. Style fields are merged
//   shallowly: the clip's own fields replace the style's fields of the same name.
// - The expanded project is what gets validated; a Provenance map sends every issue found in an
//   expanded value back to the place the user wrote it (styles.x.field / constants.y).
import { Provenance, Reporter, type JsonPath } from './errors.ts';
import { IDENT_RE, isPlainObject } from './schema-parts.ts';
import { didYouMean, preview } from './strings.ts';
import {
  applyVariant,
  collectWhenConstantRefs,
  matchesWhen,
  validateWhenPredicate,
  VariantError,
  type VariantContext,
  type WhenPredicate,
} from './variants.ts';

const REF_RE = /^\$([A-Za-z_][A-Za-z0-9_-]*)$/;
const NO_SUBST = new Set(['notes', '$schema']);

export interface ExpandOptions {
  variant?: string;
  overrides?: Record<string, unknown> | readonly string[];
}

export interface Expanded {
  value: any;
  prov: Provenance;
  /** style / constant names that were referenced */
  usedStyles: Set<string>;
  usedConstants: Set<string>;
}

function clone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function collectStyleNamesFromRaw(node: unknown, out: Set<string>): void {
  if (!isPlainObject(node)) return;
  if (typeof node.style === 'string') out.add(node.style);
  else if (Array.isArray(node.style)) {
    for (const s of node.style) if (typeof s === 'string') out.add(s);
  }
  if (Array.isArray(node.text)) {
    for (const run of node.text) collectStyleNamesFromRaw(run, out);
  }
  if (Array.isArray(node.clips)) {
    for (const ch of node.clips) collectStyleNamesFromRaw(ch, out);
  }
  if (isPlainObject(node.mask) && isPlainObject(node.mask.clip)) {
    collectStyleNamesFromRaw(node.mask.clip, out);
  }
}

export function expandProject(rawInput: unknown, rep: Reporter, opts?: ExpandOptions): Expanded {
  const prov = new Provenance();
  const usedStyles = new Set<string>();
  const usedConstants = new Set<string>();
  if (!isPlainObject(rawInput)) return { value: rawInput, prov, usedStyles, usedConstants };

  let raw: Record<string, unknown> = rawInput;
  // Record constants/styles declared in variants or referenced in `when` before filtering
  const variantManagedConstants = new Set<string>();
  const variantManagedStyles = new Set<string>();
  if (isPlainObject(rawInput.variants)) {
    for (const vdef of Object.values(rawInput.variants)) {
      if (!isPlainObject(vdef)) continue;
      if (isPlainObject(vdef.constants)) for (const k of Object.keys(vdef.constants)) variantManagedConstants.add(k);
      if (isPlainObject(vdef.styles)) for (const k of Object.keys(vdef.styles)) variantManagedStyles.add(k);
    }
  }

  if (opts?.variant !== undefined || opts?.overrides !== undefined) {
    // Capture style/constant refs from clips that may be filtered out by the chosen variant
    if (Array.isArray(rawInput.tracks)) {
      for (const t of rawInput.tracks) {
        if (!isPlainObject(t)) continue;
        if (t.when !== undefined) for (const c of collectWhenConstantRefs(t.when)) variantManagedConstants.add(c);
        if (Array.isArray(t.clips)) {
          for (const c of t.clips) {
            if (isPlainObject(c) && c.when !== undefined) {
              for (const k of collectWhenConstantRefs(c.when)) variantManagedConstants.add(k);
              collectStyleNamesFromRaw(c, variantManagedStyles);
            }
          }
        }
      }
    }
    try {
      raw = applyVariant(rawInput, opts.variant, opts.overrides);
    } catch (e) {
      if (e instanceof VariantError) {
        rep.error(['variants'], e.message);
        return { value: rawInput, prov, usedStyles, usedConstants };
      }
      throw e;
    }
  }

  // ------------------------------------------------------------------ definitions
  const constDefs: Record<string, unknown> = {};
  if (raw.constants !== undefined) {
    if (!isPlainObject(raw.constants)) rep.error(['constants'], `expected an object of named values like {"accent": "#5eead4", "margin": 160}, got ${preview(raw.constants)}`);
    else
      for (const [k, v] of Object.entries(raw.constants)) {
        if (!IDENT_RE.test(k)) rep.error(['constants', k], `constant names must be identifiers (letters, digits, _ and -, not starting with a digit), got "${k}"`);
        else constDefs[k] = v;
      }
  }
  const styleDefs: Record<string, Record<string, unknown>> = {};
  if (raw.styles !== undefined) {
    if (!isPlainObject(raw.styles)) rep.error(['styles'], `expected an object of named styles like {"title": {"fontSize": 72, "fontWeight": 800}}, got ${preview(raw.styles)}`);
    else
      for (const [k, v] of Object.entries(raw.styles)) {
        if (!IDENT_RE.test(k)) rep.error(['styles', k], `style names must be identifiers (letters, digits, _ and -, not starting with a digit), got "${k}"`);
        else if (!isPlainObject(v)) rep.error(['styles', k], `a style must be an object of clip fields, got ${preview(v)}`);
        else styleDefs[k] = v;
      }
  }

  // ------------------------------------------------------------------ constants
  const constCache = new Map<string, { ok: boolean; value: unknown }>();
  const constStack: string[] = [];

  function constant(name: string, at: JsonPath): { ok: boolean; value: unknown } {
    if (!(name in constDefs)) {
      const names = Object.keys(constDefs);
      rep.error(
        at,
        `unknown constant "$${name}"${didYouMean(name, names)}; ${names.length ? `defined: ${names.map((n) => '$' + n).join(', ')}` : 'add it to "constants" at the top of the project'} (write "$$${name}" for a literal "$${name}")`,
      );
      return { ok: false, value: undefined };
    }
    usedConstants.add(name);
    const have = constCache.get(name);
    if (have) return have;
    if (constStack.includes(name)) {
      rep.error(['constants', name], `constant "$${name}" refers to itself (${[...constStack, name].map((n) => '$' + n).join(' -> ')})`);
      return { ok: false, value: undefined };
    }
    constStack.push(name);
    // constants may refer to other constants; issues inside them are reported at the outer constant
    const value = substitute(constDefs[name], ['constants', name], ['constants', name], new Provenance());
    constStack.pop();
    const r = { ok: true, value };
    constCache.set(name, r);
    return r;
  }

  /** Replace "$name" references inside a value. `at` = expanded path, `origin` = where the value is written. */
  function substitute(v: unknown, at: JsonPath, origin: JsonPath, p: Provenance = prov): unknown {
    if (typeof v === 'string') {
      if (v.startsWith('$$')) return v.slice(1);
      const m = REF_RE.exec(v);
      if (!m) return v;
      const c = constant(m[1], origin);
      if (!c.ok) return v;
      p.set(at, [['constants', m[1]], [...origin]]);
      return clone(c.value);
    }
    if (Array.isArray(v)) return v.map((x, i) => substitute(x, [...at, i], [...origin, i], p));
    if (isPlainObject(v)) {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = NO_SUBST.has(k) ? x : substitute(x, [...at, k], [...origin, k], p);
      return out;
    }
    return v;
  }

  // ------------------------------------------------------------------ styles
  /** Flattened fields of a style (with inheritance), each with the path it is written at. */
  const styleCache = new Map<string, Map<string, JsonPath> | null>();
  const styleStack: string[] = [];

  function styleFields(name: string, at: JsonPath): Map<string, JsonPath> | null {
    if (!(name in styleDefs)) {
      const names = Object.keys(styleDefs);
      rep.error(at, `unknown style "${name}"${didYouMean(name, names)}; ${names.length ? `defined styles: ${names.join(', ')}` : 'define it under "styles" at the top of the project'}`);
      return null;
    }
    usedStyles.add(name);
    if (styleCache.has(name)) return styleCache.get(name)!;
    if (styleStack.includes(name)) {
      rep.error(['styles', name, 'style'], `style "${name}" extends itself (${[...styleStack, name].join(' -> ')})`);
      return null;
    }
    styleStack.push(name);
    const def = styleDefs[name];
    const fields = new Map<string, JsonPath>();
    if (def.style !== undefined) {
      const parents = styleNames(def.style, ['styles', name, 'style']);
      for (const [pn, ppath] of parents) {
        const pf = styleFields(pn, ppath);
        if (pf) for (const [k, src] of pf) fields.set(k, src);
      }
    }
    for (const k of Object.keys(def)) if (k !== 'style') fields.set(k, ['styles', name, k]);
    styleStack.pop();
    styleCache.set(name, fields);
    return fields;
  }

  function styleNames(v: unknown, at: JsonPath): Array<[string, JsonPath]> {
    if (typeof v === 'string') return [[v, at]];
    if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v.map((x, i) => [x as string, [...at, i]]);
    rep.error(at, `"style" must be a style name or an array of style names, got ${preview(v)}`);
    return [];
  }

  /**
   * Merge styles into an object (clip or text run) at `at`; returns the merged object with constants
   * substituted. Keys in `done` are already expanded and copied as they are.
   */
  function applyStyles(obj: Record<string, unknown>, at: JsonPath, done: Record<string, unknown> = {}): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (obj.style !== undefined) {
      for (const [name, spath] of styleNames(obj.style, [...at, 'style'])) {
        const fields = styleFields(name, spath);
        if (!fields) continue;
        for (const [k, src] of fields) {
          // record the style as the source first; references inside the value add deeper entries
          prov.set([...at, k], [[...src]]);
          out[k] = NO_SUBST.has(k) ? clone(getPath(raw, src)) : substitute(clone(getPath(raw, src)), [...at, k], src);
        }
      }
    }
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'style' || k === 'when') continue;
      if (k in done) out[k] = done[k];
      else out[k] = NO_SUBST.has(k) ? v : substitute(v, [...at, k], [...at, k]);
    }
    return out;
  }

  const whenCtx: VariantContext = { variant: undefined, tags: new Set(), constants: constDefs };

  function keepByWhen(node: Record<string, unknown>, path: JsonPath): boolean {
    if (node.when === undefined) return true;
    const errMsg = validateWhenPredicate(node.when);
    if (errMsg) {
      rep.error([...path, 'when'], errMsg);
      return true;
    }
    for (const c of collectWhenConstantRefs(node.when)) {
      if (c in constDefs) usedConstants.add(c);
    }
    if (!matchesWhen(node.when as WhenPredicate, whenCtx)) {
      collectStyleNamesFromRaw(node, variantManagedStyles);
      return false;
    }
    return true;
  }

  function expandClip(c: unknown, at: JsonPath, origAt: JsonPath = at): unknown {
    if (!isPlainObject(c)) return substitute(c, at, at);
    const done: Record<string, unknown> = {};
    if (Array.isArray(c.text)) {
      done.text = c.text.map((run, i) =>
        isPlainObject(run) ? applyStyles(run, [...at, 'text', i]) : substitute(run, [...at, 'text', i], [...at, 'text', i]),
      );
    }
    if (c.type === 'group' && Array.isArray(c.clips)) {
      done.clips = expandList(c.clips, [...at, 'clips'], [...origAt, 'clips']);
    }
    if (isPlainObject(c.mask) && isPlainObject(c.mask.clip)) {
      const { clip: inner, ...rest } = c.mask;
      if (keepByWhen(inner, [...origAt, 'mask', 'clip'])) {
        done.mask = { ...(substitute(rest, [...at, 'mask'], [...at, 'mask']) as Record<string, unknown>), clip: expandClip(inner, [...at, 'mask', 'clip'], [...origAt, 'mask', 'clip']) };
      }
    }
    return applyStyles(c, at, done);
  }

  // ------------------------------------------------------------------ repeat
  /**
   * Expand a clip list: styles/constants per clip, then "repeat" templates into N clips. Clips after
   * a repeat move to new indices; every expanded clip maps back to the clip the user wrote.
   */
  function expandList(list: unknown[], at: JsonPath, origAt: JsonPath): unknown[] {
    const out: unknown[] = [];
    list.forEach((c, j) => {
      const origPath = [...origAt, j];
      if (isPlainObject(c) && !keepByWhen(c, origPath)) return;
      const k0 = out.length;
      if (k0 !== j) prov.set([...at, k0], [origPath]);
      const e = expandClip(c, [...at, k0], origPath);
      if (!isPlainObject(e) || e.repeat === undefined) {
        out.push(e);
        return;
      }
      for (const cp of repeatCopies(e, [...origPath, 'repeat'])) {
        const k = out.length;
        if (k !== k0) prov.set([...at, k], [origPath]);
        out.push(cp);
      }
    });
    return out;
  }

  function repeatCopies(e: Record<string, any>, rpath: JsonPath): unknown[] {
    const r: any = e.repeat;
    const { repeat: _r, ...tmpl } = e;
    const bad = (path: JsonPath, msg: string) => {
      rep.error(path, msg);
      return [tmpl];
    };
    if (!isPlainObject(e.repeat)) return bad(rpath, `"repeat" must be an object like {"count": 12, "stagger": 0.1, "grid": {"columns": 4, "spacing": [300, 180]}}, got ${preview(r)}`);
    const allowed = ['count', 'stagger', 'offset', 'grid', 'vars', 'notes'];
    for (const k of Object.keys(r)) if (!allowed.includes(k)) return bad([...rpath, k], `unknown field "${k}"${didYouMean(k, allowed)}; allowed fields: ${allowed.join(', ')}`);
    const count = r.count;
    if (!Number.isInteger(count) || count < 1 || count > 1000) return bad([...rpath, 'count'], `"count" must be a whole number 1..1000, got ${preview(count)}`);
    if (r.stagger !== undefined && typeof r.stagger !== 'number') return bad([...rpath, 'stagger'], `"stagger" must be seconds per copy, got ${preview(r.stagger)}`);
    const pair = (v: any) => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number');
    if (r.offset !== undefined && !pair(r.offset)) return bad([...rpath, 'offset'], `"offset" must be [dx, dy] added per copy, got ${preview(r.offset)}`);
    if (r.grid !== undefined && (!isPlainObject(r.grid) || !Number.isInteger(r.grid.columns) || r.grid.columns < 1 || !pair(r.grid.spacing)))
      return bad([...rpath, 'grid'], `"grid" must be {"columns": 4, "spacing": [dx, dy]}, got ${preview(r.grid)}`);
    if (r.vars !== undefined && (!isPlainObject(r.vars) || !Object.values(r.vars).every((a) => Array.isArray(a) && a.length > 0)))
      return bad([...rpath, 'vars'], `"vars" must map field names to arrays of values (one per copy, repeating), got ${preview(r.vars)}`);
    const moves = r.offset !== undefined || r.grid !== undefined;
    if (moves && tmpl.position === undefined) return bad([...rpath], '"offset" / "grid" move the copies: give the template a "position"');
    const idTemplated = typeof tmpl.id === 'string' && /\{[in](?::\d+)?\}/.test(tmpl.id);
    const copies: unknown[] = [];
    for (let i = 0; i < count; i++) {
      const fill = (v: unknown): unknown => {
        if (typeof v === 'string')
          return v.replace(/\{([in])(?::(\d+))?\}/g, (_m, w: string, pad?: string) => {
            const n = String(w === 'i' ? i : i + 1);
            return pad ? n.padStart(parseInt(pad, 10), '0') : n;
          });
        if (Array.isArray(v)) return v.map(fill);
        if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'notes' ? x : fill(x)]));
        return v;
      };
      const cp = fill(clone(tmpl)) as Record<string, any>;
      if (typeof tmpl.id === 'string' && !idTemplated) cp.id = `${tmpl.id}-${i + 1}`;
      if (r.stagger) {
        if (cp.start === undefined || typeof cp.start === 'number') cp.start = Math.round(((cp.start ?? 0) + i * r.stagger) * 1e9) / 1e9;
        else rep.warn([...rpath, 'stagger'], `"stagger" is not applied to a "start" written as "${cp.start}"`);
      }
      if (moves) {
        let dx = (r.offset?.[0] ?? 0) * i;
        let dy = (r.offset?.[1] ?? 0) * i;
        if (r.grid) {
          dx += (i % r.grid.columns) * r.grid.spacing[0];
          dy += Math.floor(i / r.grid.columns) * r.grid.spacing[1];
        }
        const shift = (p: unknown) => (pair(p) ? [(p as number[])[0] + dx, (p as number[])[1] + dy] : p);
        cp.position = Array.isArray(cp.position) && cp.position.length && isPlainObject(cp.position[0]) ? cp.position.map((k: any) => ({ ...k, v: shift(k.v) })) : shift(cp.position);
      }
      for (const [k, arr] of Object.entries((r.vars ?? {}) as Record<string, unknown[]>)) cp[k] = clone(arr[i % arr.length]);
      copies.push(cp);
    }
    return copies;
  }

  // ------------------------------------------------------------------ the project
  const value: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'constants' || k === 'styles' || k === 'variants') value[k] = v;
    else if (k === 'tracks' && Array.isArray(v)) {
      const outTracks: unknown[] = [];
      v.forEach((t, origTi) => {
        if (!isPlainObject(t)) {
          outTracks.push(t);
          return;
        }
        if (!keepByWhen(t, ['tracks', origTi])) {
          if (Array.isArray(t.clips)) for (const c of t.clips) collectStyleNamesFromRaw(c, variantManagedStyles);
          return;
        }
        const ti = outTracks.length;
        if (ti !== origTi) prov.set(['tracks', ti], [['tracks', origTi]]);
        const tout: Record<string, unknown> = {};
        for (const [tk, tv] of Object.entries(t)) {
          if (tk === 'when') continue;
          if (tk === 'clips' && Array.isArray(tv)) tout.clips = expandList(tv, ['tracks', ti, 'clips'], ['tracks', origTi, 'clips']);
          else tout[tk] = NO_SUBST.has(tk) ? tv : substitute(tv, ['tracks', ti, tk], ['tracks', origTi, tk]);
        }
        outTracks.push(tout);
      });
      value.tracks = outTracks;
    } else value[k] = NO_SUBST.has(k) ? v : substitute(v, [k], [k]);
  }

  // unused definitions are probably mistakes (a typo in a reference is already an error)
  for (const name of Object.keys(styleDefs)) {
    if (!usedStyles.has(name) && !variantManagedStyles.has(name)) {
      // a style used only as a parent counts as used (styleFields marks it)
      rep.warn(['styles', name], `style "${name}" is never used`);
    }
  }
  for (const name of Object.keys(constDefs)) {
    if (!usedConstants.has(name) && !variantManagedConstants.has(name)) {
      rep.warn(['constants', name], `constant "$${name}" is never used`);
    }
  }
  return { value, prov, usedStyles, usedConstants };
}

function getPath(root: unknown, path: JsonPath): unknown {
  let cur: any = root;
  for (const p of path) cur = cur?.[p as any];
  return cur;
}
