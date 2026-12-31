// Multi-variant matrix support for a single project.json:
//   - Top-level `variants`: named overrides for `constants`, `styles`, `canvas`, `fps`, `tags`
//   - Track / clip `when` predicates: filter tracks & clips per variant, tag, or constant value
//   - CLI `--set key=val` constant overrides
import { parseJsonc } from './jsonc.ts';
import { IDENT_RE, isPlainObject } from './schema-parts.ts';
import { didYouMean, preview } from './strings.ts';

export class VariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VariantError';
  }
}

export interface VariantCanvasOverride {
  width?: number;
  height?: number;
  fps?: number;
  background?: string;
}

export interface VariantDefinition {
  constants?: Record<string, unknown>;
  styles?: Record<string, Record<string, unknown>>;
  canvas?: VariantCanvasOverride;
  fps?: number;
  tags?: string[];
  notes?: string;
}

export type WhenScalar = string | number | boolean;
export type WhenPredicate = string | string[] | Record<string, WhenScalar | string[]>;

export interface VariantInfo {
  name: string;
  tags: string[];
  canvas?: VariantCanvasOverride;
  fps?: number;
  constants: string[];
  styles: string[];
}

export interface VariantContext {
  variant?: string;
  tags: Set<string>;
  constants: Record<string, unknown>;
}

export interface ApplyVariantTextResult {
  text: string;
  variant?: string;
  appliedOverrides: Record<string, unknown>;
  availableVariants: VariantInfo[];
}

/** Shared parseArgs options for `--variant <name>` and repeatable `--set k=v`. */
export const VARIANT_CLI_OPTIONS = {
  variant: { type: 'string' as const },
  set: { type: 'string' as const, multiple: true as const },
} as const;

const NUM_LITERAL_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

function cloneJson<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

/** Parse a single `--set` value string into a typed JSON value when unambiguous, else string. */
function parseSetValue(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  if (NUM_LITERAL_RE.test(raw)) {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  if (raw.startsWith('[') || raw.startsWith('{') || raw.startsWith('"')) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

/** Parse repeatable `--set key=val` CLI arguments into a plain constant override object. */
export function parseSetOverrides(entries?: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!entries || entries.length === 0) return out;
  for (const entry of entries) {
    const eq = entry.indexOf('=');
    if (eq <= 0) {
      throw new VariantError(`invalid --set "${entry}": expected key=value (e.g. --set lang=zh or --set title="Hello")`);
    }
    const key = entry.slice(0, eq).trim();
    if (!IDENT_RE.test(key)) {
      throw new VariantError(`invalid --set key "${key}": constant names must be identifiers (letters, digits, _ and -, not starting with a digit)`);
    }
    out[key] = parseSetValue(entry.slice(eq + 1));
  }
  return out;
}

/** Validate the structural shape of a `when` predicate. Returns an error message or null if valid. */
export function validateWhenPredicate(value: unknown): string | null {
  if (typeof value === 'string') {
    if (!value.trim()) return `"when" string predicate must not be empty`;
    return null;
  }
  if (Array.isArray(value)) {
    if (!value.every((item) => typeof item === 'string' && item.trim().length > 0)) {
      return `"when" array must contain non-empty strings (variant names, tags, or "!name"), got ${preview(value)}`;
    }
    return null;
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number') continue;
      if (Array.isArray(v) && v.every((item) => typeof item === 'string')) continue;
      return `"when.${k}" must be a string, boolean, number, or string array, got ${preview(v)}`;
    }
    return null;
  }
  return `"when" must be a string, string array, or predicate object (e.g. "vertical", ["reels", "tiktok"], {"lang": "zh"}), got ${preview(value)}`;
}

/** Return constant names referenced by a `when` predicate so unused-constant checks count them as used. */
export function collectWhenConstantRefs(predicate: unknown): string[] {
  const refs: string[] = [];
  if (typeof predicate === 'string') {
    const raw = predicate.trim().replace(/^!/, '').trim();
    const eq = raw.indexOf('=');
    if (eq > 0) {
      const k = raw.slice(0, eq).trim();
      if (k !== 'variant' && k !== 'tag' && k !== 'tags' && IDENT_RE.test(k)) refs.push(k);
    } else if (IDENT_RE.test(raw)) {
      refs.push(raw);
    }
    return refs;
  }
  if (Array.isArray(predicate)) {
    for (const item of predicate) refs.push(...collectWhenConstantRefs(item));
    return refs;
  }
  if (isPlainObject(predicate)) {
    for (const k of Object.keys(predicate)) {
      if (k !== 'variant' && k !== 'tag' && k !== 'tags' && IDENT_RE.test(k)) refs.push(k);
    }
  }
  return refs;
}

function matchStringToken(token: string, ctx: VariantContext): boolean {
  const s = token.trim();
  if (!s) return false;
  if (s.startsWith('!')) return !matchStringToken(s.slice(1), ctx);
  const eq = s.indexOf('=');
  if (eq > 0) {
    const key = s.slice(0, eq).trim();
    const expected = s.slice(eq + 1).trim();
    if (key === 'variant') return ctx.variant === expected;
    if (key === 'tag' || key === 'tags') return ctx.tags.has(expected);
    const actual = ctx.constants[key];
    return actual !== undefined && String(actual) === expected;
  }
  if (ctx.variant !== undefined && ctx.variant === s) return true;
  if (ctx.tags.has(s)) return true;
  if (ctx.constants[s] === true) return true;
  return false;
}

function matchExpectedScalar(actual: unknown, expected: WhenScalar | string[]): boolean {
  if (typeof expected === 'boolean') return Boolean(actual) === expected;
  if (typeof expected === 'number') return actual === expected;
  if (typeof expected === 'string') {
    if (expected.startsWith('!')) {
      const target = expected.slice(1);
      return actual === undefined || String(actual) !== target;
    }
    return actual !== undefined && String(actual) === expected;
  }
  if (Array.isArray(expected)) {
    return expected.some((item) => matchExpectedScalar(actual, item));
  }
  return false;
}

/** Evaluate whether a track or clip `when` predicate matches the active variant context. */
export function matchesWhen(predicate: WhenPredicate, ctx: VariantContext): boolean {
  if (typeof predicate === 'string') return matchStringToken(predicate, ctx);
  if (Array.isArray(predicate)) return predicate.some((item) => matchStringToken(item, ctx));
  if (isPlainObject(predicate)) {
    for (const [k, expected] of Object.entries(predicate)) {
      if (k === 'variant') {
        const actual = ctx.variant ?? (typeof ctx.constants.variant === 'string' ? ctx.constants.variant : undefined);
        if (!matchExpectedScalar(actual, expected)) return false;
      } else if (k === 'tag' || k === 'tags') {
        if (typeof expected === 'string') {
          const ok = expected.startsWith('!') ? !ctx.tags.has(expected.slice(1)) : ctx.tags.has(expected);
          if (!ok) return false;
        } else if (Array.isArray(expected)) {
          const ok = expected.some((t) => (t.startsWith('!') ? !ctx.tags.has(t.slice(1)) : ctx.tags.has(t)));
          if (!ok) return false;
        } else if (typeof expected === 'boolean') {
          if ((ctx.tags.size > 0) !== expected) return false;
        } else {
          return false;
        }
      } else {
        if (!matchExpectedScalar(ctx.constants[k], expected)) return false;
      }
    }
    return true;
  }
  return false;
}

/** List all variants declared in a raw project object. */
export function listVariants(rawProject: unknown): VariantInfo[] {
  if (!isPlainObject(rawProject) || !isPlainObject(rawProject.variants)) return [];
  const out: VariantInfo[] = [];
  for (const [name, def] of Object.entries(rawProject.variants)) {
    if (!isPlainObject(def)) continue;
    const tags = Array.isArray(def.tags) ? def.tags.filter((t): t is string => typeof t === 'string') : [];
    const canvas = isPlainObject(def.canvas) ? (cloneJson(def.canvas) as VariantCanvasOverride) : undefined;
    const fps = typeof def.fps === 'number' ? def.fps : canvas?.fps;
    const constants = isPlainObject(def.constants) ? Object.keys(def.constants) : [];
    const styles = isPlainObject(def.styles) ? Object.keys(def.styles) : [];
    out.push({ name, tags, ...(canvas ? { canvas } : {}), ...(fps !== undefined ? { fps } : {}), constants, styles });
  }
  return out;
}

function filterClipList(clips: unknown[], ctx: VariantContext, pathPrefix: string): unknown[] {
  const out: unknown[] = [];
  clips.forEach((item, idx) => {
    if (!isPlainObject(item)) {
      out.push(item);
      return;
    }
    if (item.when !== undefined) {
      const errMsg = validateWhenPredicate(item.when);
      if (errMsg) throw new VariantError(`${pathPrefix}[${idx}].when: ${errMsg}`);
      if (!matchesWhen(item.when as WhenPredicate, ctx)) return;
    }
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item)) {
      if (k === 'when') continue;
      if (k === 'clips' && item.type === 'group' && Array.isArray(v)) {
        copy.clips = filterClipList(v, ctx, `${pathPrefix}[${idx}].clips`);
      } else if (k === 'mask' && isPlainObject(v) && isPlainObject(v.clip)) {
        const inner = v.clip;
        if (inner.when !== undefined) {
          const errMsg = validateWhenPredicate(inner.when);
          if (errMsg) throw new VariantError(`${pathPrefix}[${idx}].mask.clip.when: ${errMsg}`);
          if (!matchesWhen(inner.when as WhenPredicate, ctx)) continue;
        }
        const { when: _w, ...cleanInner } = inner;
        copy.mask = { ...v, clip: cleanInner };
      } else {
        copy[k] = v;
      }
    }
    out.push(copy);
  });
  return out;
}

/**
 * Apply a named variant and/or `--set` constant overrides to a raw project object.
 * Returns a new project object without mutating the input; tracks and clips with `when`
 * predicates are filtered cleanly and `when` is stripped from kept nodes.
 */
export function applyVariant<T = Record<string, unknown>>(
  rawProject: T,
  variantName?: string,
  overrides?: Record<string, unknown> | readonly string[],
): T {
  if (!isPlainObject(rawProject)) return rawProject;
  const out = cloneJson(rawProject) as Record<string, unknown>;
  const parsedOverrides = Array.isArray(overrides)
    ? parseSetOverrides(overrides)
    : isPlainObject(overrides)
      ? cloneJson(overrides)
      : {};

  let variantDef: VariantDefinition | undefined;
  const activeVariant = variantName && variantName.trim() ? variantName.trim() : undefined;
  if (activeVariant !== undefined) {
    const rawVariants = isPlainObject(out.variants) ? out.variants : undefined;
    const names = rawVariants ? Object.keys(rawVariants) : [];
    if (!rawVariants || !(activeVariant in rawVariants) || !isPlainObject(rawVariants[activeVariant])) {
      throw new VariantError(
        names.length
          ? `unknown variant "${activeVariant}"${didYouMean(activeVariant, names)}; defined variants: ${names.join(', ')}`
          : `unknown variant "${activeVariant}"; this project defines no "variants"`,
      );
    }
    variantDef = rawVariants[activeVariant] as VariantDefinition;
  }

  // Merge constants: base -> variant -> CLI --set overrides
  const hasConstants = isPlainObject(out.constants) || isPlainObject(variantDef?.constants) || Object.keys(parsedOverrides).length > 0;
  const mergedConstants: Record<string, unknown> = {
    ...(isPlainObject(out.constants) ? out.constants : {}),
    ...(isPlainObject(variantDef?.constants) ? cloneJson(variantDef!.constants) : {}),
    ...parsedOverrides,
  };
  if (hasConstants) out.constants = mergedConstants;

  // Merge styles: style-by-style shallow merge so a variant can override select style fields
  if (isPlainObject(variantDef?.styles)) {
    const baseStyles: Record<string, unknown> = isPlainObject(out.styles) ? { ...out.styles } : {};
    for (const [sname, sdef] of Object.entries(variantDef.styles)) {
      if (isPlainObject(baseStyles[sname]) && isPlainObject(sdef)) {
        baseStyles[sname] = { ...(baseStyles[sname] as Record<string, unknown>), ...cloneJson(sdef) };
      } else {
        baseStyles[sname] = cloneJson(sdef);
      }
    }
    out.styles = baseStyles;
  }

  // Merge canvas & fps overrides
  if (isPlainObject(out.canvas)) {
    const canvas = out.canvas as Record<string, unknown>;
    if (isPlainObject(variantDef?.canvas)) {
      if (variantDef.canvas.width !== undefined) canvas.width = variantDef.canvas.width;
      if (variantDef.canvas.height !== undefined) canvas.height = variantDef.canvas.height;
      if (variantDef.canvas.fps !== undefined) canvas.fps = variantDef.canvas.fps;
      if (variantDef.canvas.background !== undefined) canvas.background = variantDef.canvas.background;
    }
    if (variantDef?.fps !== undefined) canvas.fps = variantDef.fps;
  }

  // Filter tracks & clips using `when` predicates
  const tags = new Set<string>(Array.isArray(variantDef?.tags) ? variantDef.tags.filter((t): t is string => typeof t === 'string') : []);
  const ctx: VariantContext = { variant: activeVariant, tags, constants: mergedConstants };
  if (Array.isArray(out.tracks)) {
    const filteredTracks: unknown[] = [];
    out.tracks.forEach((track, ti) => {
      if (!isPlainObject(track)) {
        filteredTracks.push(track);
        return;
      }
      if (track.when !== undefined) {
        const errMsg = validateWhenPredicate(track.when);
        if (errMsg) throw new VariantError(`tracks[${ti}].when: ${errMsg}`);
        if (!matchesWhen(track.when as WhenPredicate, ctx)) return;
      }
      const nextTrack: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(track)) {
        if (k === 'when') continue;
        if (k === 'clips' && Array.isArray(v)) {
          nextTrack.clips = filterClipList(v, ctx, `tracks[${ti}].clips`);
        } else {
          nextTrack[k] = v;
        }
      }
      filteredTracks.push(nextTrack);
    });
    out.tracks = filteredTracks;
  }

  return out as T;
}

/**
 * Convenience helper for CLI commands (`info`, `validate`, `render`): parses JSONC text, applies
 * optional `--variant` and `--set` overrides, and returns JSON text ready for `loadProject(file, [], text)`.
 */
export function applyVariantText(
  jsoncText: string,
  variantName?: string,
  overrides?: Record<string, unknown> | readonly string[],
): ApplyVariantTextResult {
  const raw = parseJsonc(jsoncText);
  const availableVariants = listVariants(raw);
  const appliedOverrides = Array.isArray(overrides)
    ? parseSetOverrides(overrides)
    : isPlainObject(overrides)
      ? cloneJson(overrides)
      : {};
  const activeVariant = variantName && variantName.trim() ? variantName.trim() : undefined;
  const transformed = activeVariant !== undefined || Object.keys(appliedOverrides).length > 0
    ? applyVariant(raw, activeVariant, appliedOverrides)
    : raw;
  return {
    text: JSON.stringify(transformed),
    variant: activeVariant,
    appliedOverrides,
    availableVariants,
  };
}
