// Reason-code registry (validation, layout, brief, qc, timeline, license) and provenance owner
// attribution. Pure TypeScript (no Node builtins) so it can be shared between Node CLI and browser code.
import { expandProject } from './expand.ts';
import { getAt, pathToString, Reporter, type Issue, type JsonPath } from './errors.ts';
import { parseJsonc } from './jsonc.ts';
import { isPlainObject } from './schema-parts.ts';

export type ReasonSeverity = 'error' | 'warning';
export type ReasonCategory = 'validation' | 'layout' | 'brief' | 'qc' | 'timeline' | 'license';

export interface ReasonCodeDef {
  readonly code: string;
  readonly category: ReasonCategory;
  readonly severity: ReasonSeverity;
  readonly summary: string;
  /** Repo-relative path to the authoritative guide or reference doc under docs/ */
  readonly guideFile: string;
  /** Exact substring that must appear in guideFile (verified by test/reason-codes.test.ts) */
  readonly guideNeedle: string;
}

export const REASON_CODES = [
  // ---- validation
  {
    code: 'VAL_UNKNOWN_FIELD',
    category: 'validation',
    severity: 'error',
    summary: 'An unrecognized field name was written in the project JSON.',
    guideFile: 'docs/agent/loop.md',
    guideNeedle: 'unknown field',
  },
  {
    code: 'VAL_UNKNOWN_STYLE',
    category: 'validation',
    severity: 'error',
    summary: 'A clip or text run references a style name not defined under "styles".',
    guideFile: 'docs/agent/loop.md',
    guideNeedle: 'unknown style or constant',
  },
  {
    code: 'VAL_UNKNOWN_CONSTANT',
    category: 'validation',
    severity: 'error',
    summary: 'A "$name" reference names a constant not defined under "constants".',
    guideFile: 'docs/agent/loop.md',
    guideNeedle: 'unknown style or constant',
  },
  {
    code: 'VAL_MEDIA_SHORT',
    category: 'validation',
    severity: 'warning',
    summary: 'A media clip runs past the end of its source file and holds its last frame.',
    guideFile: 'docs/agent/loop.md',
    guideNeedle: 'holds the last frame',
  },
  {
    code: 'VAL_FONT_MISSING',
    category: 'validation',
    severity: 'warning',
    summary: 'A requested font family is neither in the project, the font store, nor installed locally.',
    guideFile: 'docs/fonts.md',
    guideNeedle: 'fallback face',
  },
  {
    code: 'VAL_FONT_INSTALLED_ONLY',
    category: 'validation',
    severity: 'warning',
    summary: 'A text clip relies on a machine-installed font not bundled in the project.',
    guideFile: 'docs/agent/choose.md',
    guideNeedle: 'Text uses the fonts of the machine',
  },
  {
    code: 'VAL_AUDIO_QUIET',
    category: 'validation',
    severity: 'warning',
    summary: 'The mixed audio loudness is outside the target range or lacks a loudness target.',
    guideFile: 'docs/agent/checklist.md',
    guideNeedle: '"audio": { "loudness": -14 }',
  },
  {
    code: 'VAL_AUDIO_PEAK',
    category: 'validation',
    severity: 'warning',
    summary: 'The audio mix exceeds the recommended true-peak ceiling.',
    guideFile: 'docs/agent/checklist.md',
    guideNeedle: 'true peak',
  },

  // ---- timeline
  {
    code: 'TL_TRANSITION_ADJACENCY',
    category: 'timeline',
    severity: 'error',
    summary: 'A transitionIn requires an earlier clip on the same track ending at this clip start.',
    guideFile: 'docs/agent/loop.md',
    guideNeedle: 'a transition needs a clip in the same track ending exactly where this clip starts',
  },
  {
    code: 'TL_KEYFRAME_ORDER',
    category: 'timeline',
    severity: 'error',
    summary: 'Keyframes on an animatable property are not in ascending time order.',
    guideFile: 'docs/schema.md',
    guideNeedle: 'Validation rules checked beyond field types',
  },
  {
    code: 'TL_PAST_DURATION',
    category: 'timeline',
    severity: 'warning',
    summary: 'A clip or lyric line extends beyond the project duration.',
    guideFile: 'docs/agent/checklist.md',
    guideNeedle: "nothing runs past the project's `duration`",
  },

  // ---- layout
  {
    code: 'LAYOUT_OUTSIDE_CANVAS',
    category: 'layout',
    severity: 'warning',
    summary: 'A visible clip or text box extends outside the canvas edges.',
    guideFile: 'docs/agent/loop.md',
    guideNeedle: 'text past an edge',
  },
  {
    code: 'LAYOUT_OVERLAP',
    category: 'layout',
    severity: 'warning',
    summary: 'Two visible non-scrim elements partially overlap on screen.',
    guideFile: 'docs/agent/checklist.md',
    guideNeedle: 'Nothing collides.',
  },
  {
    code: 'LAYOUT_LOW_CONTRAST',
    category: 'layout',
    severity: 'warning',
    summary: 'Text contrast against the picture behind it is too low to read cleanly.',
    guideFile: 'docs/agent/loop.md',
    guideNeedle: 'hard to read',
  },
  {
    code: 'LAYOUT_TEXT_TOO_BRIEF',
    category: 'layout',
    severity: 'warning',
    summary: 'A text clip stays on screen shorter than the minimum reading time for its word/CJK count.',
    guideFile: 'docs/agent/checklist.md',
    guideNeedle: 'titles stay long enough to be read twice',
  },
  {
    code: 'LAYOUT_TEXT_TOO_SMALL',
    category: 'layout',
    severity: 'warning',
    summary: 'Text glyph height is smaller than 0.024 × min(width, height) of the canvas.',
    guideFile: 'docs/agent/checklist.md',
    guideNeedle: 'Names too small.',
  },
  {
    code: 'LAYOUT_WRAP_OUTLIER',
    category: 'layout',
    severity: 'warning',
    summary: 'A subtitle or caption wraps to a line count that deviates from the median of its track/style.',
    guideFile: 'docs/agent/checklist.md',
    guideNeedle: 'Text that runs off the frame.',
  },

  // ---- brief
  {
    code: 'BRIEF_CANVAS_MISMATCH',
    category: 'brief',
    severity: 'error',
    summary: 'Project canvas width or height does not match the brief specification.',
    guideFile: 'docs/agent/fields.md',
    guideNeedle: '`canvas` `{ width, height, fps, background }`',
  },
  {
    code: 'BRIEF_FPS_MISMATCH',
    category: 'brief',
    severity: 'error',
    summary: 'Project frame rate (fps) does not match the brief specification.',
    guideFile: 'docs/agent/fields.md',
    guideNeedle: '`canvas` `{ width, height, fps, background }`',
  },
  {
    code: 'BRIEF_DURATION_MISMATCH',
    category: 'brief',
    severity: 'error',
    summary: 'Project duration is outside the required duration or tolerance from the brief.',
    guideFile: 'docs/agent/checklist.md',
    guideNeedle: "nothing runs past the project's `duration`",
  },
  {
    code: 'BRIEF_MISSING_TEXT',
    category: 'brief',
    severity: 'error',
    summary: 'A required quoted text string from the brief was not found in the project or layout.',
    guideFile: 'docs/agent/checklist.md',
    guideNeedle: 'Valid, no ignored warnings.',
  },

  // ---- qc
  {
    code: 'QC_NONDETERMINISTIC',
    category: 'qc',
    severity: 'error',
    summary: 'Rendered frames differed between ordered and shuffled browser passes.',
    guideFile: 'docs/agent/loop.md',
    guideNeedle: 'NOT deterministic',
  },
  {
    code: 'QC_FLASH_SAFETY',
    category: 'qc',
    severity: 'error',
    summary: 'Picture luminance or saturated red flashes exceed safe thresholds.',
    guideFile: 'docs/cli.md',
    guideNeedle: 'flash safety',
  },
  {
    code: 'QC_COLOR_CLIPPING',
    category: 'qc',
    severity: 'warning',
    summary: 'Video scope detected clipped highlights or crushed blacks.',
    guideFile: 'docs/agent/checklist.md',
    guideNeedle: 'clipped areas',
  },
  {
    code: 'QC_BLACK_COVER',
    category: 'qc',
    severity: 'warning',
    summary: 'Frame 0 opens with a fade-in or empty cover frame.',
    guideFile: 'docs/agent/checklist.md',
    guideNeedle: 'A black cover.',
  },

  // ---- license
  {
    code: 'LICENSE_MISSING_MEDIA',
    category: 'license',
    severity: 'warning',
    summary: 'A project media asset has no declared license entry in assets or meta.licenses.',
    guideFile: 'docs/hyperframes.md',
    guideNeedle: '## Licenses',
  },
  {
    code: 'LICENSE_MISSING_FONT',
    category: 'license',
    severity: 'warning',
    summary: 'A project-local font file has no accompanying license file or declared license.',
    guideFile: 'docs/fonts.md',
    guideNeedle: 'each keeps its own license',
  },
  {
    code: 'LICENSE_SYSTEM_FONT',
    category: 'license',
    severity: 'warning',
    summary: 'A clip uses an OS-installed font whose license usually prohibits redistribution.',
    guideFile: 'docs/agent/choose.md',
    guideNeedle: 'Text uses the fonts of the machine',
  },
  {
    code: 'LICENSE_MISSING_COMPONENT_NOTICE',
    category: 'license',
    severity: 'warning',
    summary: 'An imported HTML component is missing its LICENSE.md attribution notice.',
    guideFile: 'docs/hyperframes.md',
    guideNeedle: 'LICENSE.md',
  },
] as const satisfies readonly ReasonCodeDef[];

export type ReasonCode = (typeof REASON_CODES)[number]['code'];

export const REASON_CODE_MAP: ReadonlyMap<ReasonCode, ReasonCodeDef> = new Map(
  REASON_CODES.map((def) => [def.code, def]),
);

export function isRegisteredReasonCode(code: string): code is ReasonCode {
  return REASON_CODE_MAP.has(code as ReasonCode);
}

/** Map a validation/resolver/audio Issue message to a registered ReasonCode when applicable. */
export function classifyIssueCode(issue: Pick<Issue, 'severity' | 'path' | 'message'>): ReasonCode | undefined {
  const m = issue.message;
  if (/unknown field "/i.test(m)) return 'VAL_UNKNOWN_FIELD';
  if (/unknown style "/i.test(m)) return 'VAL_UNKNOWN_STYLE';
  if (/unknown constant "/i.test(m)) return 'VAL_UNKNOWN_CONSTANT';
  if (/keyframes must be in ascending time order/i.test(m)) return 'TL_KEYFRAME_ORDER';
  if (/transition needs a clip in the same track ending/i.test(m)) return 'TL_TRANSITION_ADJACENCY';
  if (/media is only .* long|holds? the last frame|past the end of its media/i.test(m)) return 'VAL_MEDIA_SHORT';
  if (/is not installed on this machine and not in the project's "fonts"/i.test(m)) return 'VAL_FONT_MISSING';
  if (/installed on this machine but not in the project/i.test(m)) return 'VAL_FONT_INSTALLED_ONLY';
  if (issue.path === 'audio' && /true peak|clipping|ceiling/i.test(m)) return 'VAL_AUDIO_PEAK';
  if (issue.path === 'audio' && /quiet|loud|lufs|loudness/i.test(m)) return 'VAL_AUDIO_QUIET';
  if (/after it ends|past the project(?:'s)? duration/i.test(m)) return 'TL_PAST_DURATION';
  return undefined;
}

// ------------------------------------------------------------------ Provenance owner attribution

export type ProvenanceOwnerKind = 'direct' | 'style' | 'constant' | 'repeat' | 'group';

export interface ProvenanceOwner {
  kind: ProvenanceOwnerKind;
  /** Source JSON path of the owning definition or clip (e.g. "styles.caption.fontSize", "tracks[0].clips[1]") */
  path: string;
  /** Optional symbolic key: style name, constant name, repeat template id, or group id */
  sourceKey?: string;
}

/** Parse a formatted JSON path like `tracks[0].clips[1].fontSize` or `fontMap["Inter"][0]` into path segments. */
export function parsePathString(pathStr: string): Array<string | number> {
  const out: Array<string | number> = [];
  if (!pathStr) return out;
  let i = 0;
  while (i < pathStr.length) {
    if (pathStr[i] === '.') {
      i++;
      continue;
    }
    if (pathStr[i] === '[') {
      const close = pathStr.indexOf(']', i + 1);
      if (close < 0) {
        out.push(pathStr.slice(i));
        break;
      }
      const raw = pathStr.slice(i + 1, close).trim();
      if (/^\d+$/.test(raw)) out.push(Number(raw));
      else if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
        try {
          out.push(JSON.parse(raw));
        } catch {
          out.push(raw.slice(1, -1));
        }
      } else out.push(raw);
      i = close + 1;
      continue;
    }
    let j = i;
    while (j < pathStr.length && pathStr[j] !== '.' && pathStr[j] !== '[') j++;
    const seg = pathStr.slice(i, j);
    if (seg) out.push(seg);
    i = j;
  }
  return out;
}

export interface OwnerResolver {
  /** Determine the provenance owner for an expanded or already-resolved JSON path. */
  ownerOf(path: string | JsonPath): ProvenanceOwner | undefined;
}

/**
 * Build a reusable provenance owner resolver from raw project JSONC text or parsed object.
 * Uses `expandProject()` once so every lookup is fast and consistent with `src/core/edit-ops.ts`.
 */
export function createOwnerResolver(rawOrText: string | unknown): OwnerResolver {
  let raw: unknown;
  if (typeof rawOrText === 'string') {
    try {
      raw = parseJsonc(rawOrText);
    } catch {
      raw = null;
    }
  } else {
    raw = rawOrText;
  }
  const ex = isPlainObject(raw) ? expandProject(raw, new Reporter(raw)) : null;

  const ownerOf = (inputPath: string | JsonPath): ProvenanceOwner | undefined => {
    const segs: JsonPath = typeof inputPath === 'string' ? parsePathString(inputPath) : inputPath;
    if (!segs.length) return undefined;

    // Non-project synthetic paths (e.g. "brief") still get direct attribution when non-empty,
    // while standard project paths resolve through expansion provenance.
    const resolved: PropertyKey[] = ex ? ex.prov.resolve(segs).path : [...segs];
    const resolvedStr = pathToString(resolved);

    if (resolved[0] === 'styles') {
      return {
        kind: 'style',
        path: resolvedStr,
        ...(resolved[1] !== undefined ? { sourceKey: String(resolved[1]) } : {}),
      };
    }
    if (resolved[0] === 'constants') {
      return {
        kind: 'constant',
        path: resolvedStr,
        ...(resolved[1] !== undefined ? { sourceKey: String(resolved[1]) } : {}),
      };
    }

    if (isPlainObject(raw)) {
      // Check if this clip or any ancestor clip along the resolved path is a `repeat` template.
      for (let n = resolved.length; n > 1; n--) {
        if (typeof resolved[n - 1] !== 'number' || resolved[n - 2] !== 'clips') continue;
        const clipPath = resolved.slice(0, n);
        const clipVal = getAt(raw, clipPath);
        if (isPlainObject(clipVal) && clipVal.repeat !== undefined) {
          return {
            kind: 'repeat',
            path: pathToString(clipPath),
            ...(typeof clipVal.id === 'string' ? { sourceKey: clipVal.id } : {}),
          };
        }
      }

      // Check if this path is inside a child of an enclosing `group` clip.
      // Find the innermost `clips[idx]` ancestor that has a subsequent `.clips` segment.
      let lastClipsIndex = -1;
      for (let k = 0; k < resolved.length - 1; k++) {
        if (resolved[k] === 'clips' && typeof resolved[k + 1] === 'number') lastClipsIndex = k;
      }
      if (lastClipsIndex > 2) {
        for (let k = lastClipsIndex - 2; k >= 2; k--) {
          if (resolved[k] === 'clips' && typeof resolved[k + 1] === 'number') {
            const groupPath = resolved.slice(0, k + 2);
            const groupVal = getAt(raw, groupPath);
            if (isPlainObject(groupVal) && groupVal.type === 'group') {
              return {
                kind: 'group',
                path: pathToString(groupPath),
                ...(typeof groupVal.id === 'string' ? { sourceKey: groupVal.id } : {}),
              };
            }
          }
        }
      }
    }

    return { kind: 'direct', path: resolvedStr };
  };

  return { ownerOf };
}

/** Convenience one-shot owner lookup from raw project text or object. */
export function resolveOwner(rawOrText: string | unknown, path: string | JsonPath): ProvenanceOwner | undefined {
  return createOwnerResolver(rawOrText).ownerOf(path);
}
