// Brief must-have assertion verifier (`--brief <brief.md | brief.json>`).
// Parses Markdown checklists (e.g. `## Must have` / `## 必达要求` / `## Requirements`) or JSON specs
// and verifies canvas dimensions, fps, duration, and required quoted text strings against a resolved
// project (text clips, lyric clips, HTML vars) and/or measured layout boxes.
import fs from 'node:fs';
import path from 'node:path';
import { allClips } from './resolve.ts';
import type { LayoutItem } from './layout-check.ts';
import type { ReasonCode } from './reason-codes.ts';
import type { RProject } from './types.ts';

export interface BriefSpec {
  source?: string;
  format: 'json' | 'markdown';
  width?: number;
  height?: number;
  fps?: number;
  duration?: number;
  /** Allowed absolute deviation in seconds (default 0.05s for exact, >=1s for approximate Markdown specs). */
  durationTolerance?: number;
  mustContainText: string[];
}

export interface BriefCheckItem {
  id: string;
  kind: 'canvas' | 'fps' | 'duration' | 'text';
  ok: boolean;
  code?: ReasonCode;
  expected: string;
  actual: string;
  message: string;
  matchedClips?: string[];
  seenInLayout?: boolean;
}

export interface BriefCheckResult {
  ok: boolean;
  source?: string;
  spec: BriefSpec;
  items: BriefCheckItem[];
  passed: number;
  failed: number;
}

const SECTION_HEADING_RE =
  /^(#{1,6})\s+(.+?)\s*$/;
const TARGET_HEADING_RE =
  /(?:must[\s-]?have|requirements?|specs?|specifications?|deliverables?|checklist|必达要求|必须要求|必须包含|硬性要求|规格要求|交付要求)/i;
const BULLET_RE = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+?)\s*$/;

function parseJsonBrief(content: string, source?: string): BriefSpec {
  const raw = JSON.parse(content) as Record<string, unknown>;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`brief JSON${source ? ` (${source})` : ''} must be an object`);
  }
  const num = (key: string): number | undefined => {
    const v = raw[key];
    if (v === undefined || v === null) return undefined;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`brief "${key}" must be a finite number`);
    return v;
  };
  let mustContainText: string[] = [];
  if (raw.mustContainText !== undefined) {
    if (!Array.isArray(raw.mustContainText) || !raw.mustContainText.every((x) => typeof x === 'string')) {
      throw new Error('brief "mustContainText" must be an array of strings');
    }
    mustContainText = raw.mustContainText.map((s) => s.trim()).filter(Boolean);
  }
  return {
    source,
    format: 'json',
    width: num('width'),
    height: num('height'),
    fps: num('fps'),
    duration: num('duration'),
    durationTolerance: num('durationTolerance'),
    mustContainText,
  };
}

/** Extract quoted required text strings from a Markdown bullet line. */
function extractQuotedStrings(line: string): string[] {
  const found: string[] = [];
  // Match "...", “...”, 「...」, 『...』
  const patterns = [
    /"((?:[^"\\]|\\.)+)"/g,
    /“([^”]+)”/g,
    /「([^」]+)」/g,
    /『([^』]+)』/g,
  ];
  for (const re of patterns) {
    for (const m of line.matchAll(re)) {
      const val = m[1].replace(/\\"/g, '"').trim();
      if (val && !found.includes(val)) found.push(val);
    }
  }
  return found;
}

/** Parse a duration expression from a Markdown bullet line. */
function parseMarkdownDuration(line: string): { duration: number; tolerance?: number } | null {
  // Range: "15-20s", "15–20 s", "15~20秒"
  const rangeM = /\b(\d+(?:\.\d+)?)\s*(?:[-–—~]|to)\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds|秒)\b/i.exec(line);
  if (rangeM) {
    const lo = parseFloat(rangeM[1]);
    const hi = parseFloat(rangeM[2]);
    if (hi >= lo && hi > 0) {
      return { duration: (lo + hi) / 2, tolerance: Math.round(((hi - lo) / 2) * 1000) / 1000 };
    }
  }

  // Explicit tolerance: "30s ± 1s", "30 +/- 0.5s", "duration: 30s ± 2"
  const tolM =
    /(?:duration|length|时长|总时长|片长)?[^\d]*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds|秒)?\s*(?:±|\+\/-|\+-)\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds|秒)?/i.exec(
      line,
    );
  if (tolM && /(?:duration|length|时长|总时长|片长|s\b|sec|秒)/i.test(line)) {
    return { duration: parseFloat(tolM[1]), tolerance: parseFloat(tolM[2]) };
  }

  // Approximate: "~30s", "≈30秒", "about 30s", "around 15 seconds", "约 30 秒"
  const approxM = /(?:~|≈|约\s*|about\s+|around\s+|approx\.?\s+)(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds|秒)\b/i.exec(line);
  if (approxM) {
    const d = parseFloat(approxM[1]);
    return { duration: d, tolerance: Math.max(1, Math.round(d * 0.1 * 100) / 100) };
  }

  // Labeled m:ss: "duration: 0:30" or "时长 1:05"
  const mssM = /(?:duration|length|时长|总时长|片长)\s*[:：=]?\s*(\d+):(\d{2}(?:\.\d+)?)\b/i.exec(line);
  if (mssM) {
    const d = parseInt(mssM[1], 10) * 60 + parseFloat(mssM[2]);
    return { duration: d };
  }

  // Labeled seconds: "duration: 15s", "duration 15", "时长：12.5秒"
  const labeledM = /(?:duration|length|时长|总时长|片长)\s*[:：=]?\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds|秒)?\b/i.exec(line);
  if (labeledM) {
    return { duration: parseFloat(labeledM[1]) };
  }

  // Standalone seconds in a bullet that does not look like a quoted-text-only item without duration words:
  // e.g. "- 15s" or "- 1920x1080, 30fps, 15s"
  const bareSec = /(?:^|[\s,(（，])(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds|秒)(?=$|[\s,)）,.，;；])/i.exec(line);
  if (bareSec) {
    return { duration: parseFloat(bareSec[1]) };
  }

  return null;
}

function parseMarkdownBrief(content: string, source?: string): BriefSpec {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const sectionBullets: string[] = [];
  const allBullets: string[] = [];
  let inTargetSection = false;
  let targetLevel = 0;
  let sawTargetHeading = false;

  for (const line of lines) {
    const hm = SECTION_HEADING_RE.exec(line);
    if (hm) {
      const level = hm[1].length;
      const title = hm[2];
      if (TARGET_HEADING_RE.test(title)) {
        inTargetSection = true;
        targetLevel = level;
        sawTargetHeading = true;
      } else if (inTargetSection && level <= targetLevel) {
        inTargetSection = false;
      }
      continue;
    }
    const bm = BULLET_RE.exec(line);
    if (bm) {
      allBullets.push(bm[1]);
      if (inTargetSection) sectionBullets.push(bm[1]);
    }
  }

  const bullets = sawTargetHeading && sectionBullets.length > 0 ? sectionBullets : allBullets;
  let width: number | undefined;
  let height: number | undefined;
  let fps: number | undefined;
  let duration: number | undefined;
  let durationTolerance: number | undefined;
  const mustContainText: string[] = [];

  for (const b of bullets) {
    // Strip quoted text before scanning for numeric specs so quoted copy like `"60fps"` doesn't spoof specs
    const quoted = extractQuotedStrings(b);
    for (const q of quoted) if (!mustContainText.includes(q)) mustContainText.push(q);
    const unquoted = b
      .replace(/"(?:[^"\\]|\\.)*"/g, ' ')
      .replace(/“[^”]*”/g, ' ')
      .replace(/「[^」]*」/g, ' ')
      .replace(/『[^』]*』/g, ' ');

    if (width === undefined || height === undefined) {
      const dim = /\b(\d{2,5})\s*[x×X]\s*(\d{2,5})\b/.exec(unquoted);
      if (dim) {
        const w = parseInt(dim[1], 10);
        const h = parseInt(dim[2], 10);
        if (w >= 16 && w <= 8192 && h >= 16 && h <= 8192) {
          width = w;
          height = h;
        }
      } else {
        const wm = /(?:width|宽|宽度)\s*[:：=]?\s*(\d{2,5})\b/i.exec(unquoted);
        const hm2 = /(?:height|高|高度)\s*[:：=]?\s*(\d{2,5})\b/i.exec(unquoted);
        if (wm && width === undefined) width = parseInt(wm[1], 10);
        if (hm2 && height === undefined) height = parseInt(hm2[1], 10);
      }
    }

    if (fps === undefined) {
      const fm =
        /\b(\d+(?:\.\d+)?)\s*fps\b/i.exec(unquoted) ??
        /(?:fps|帧率)\s*[:：=]?\s*(\d+(?:\.\d+)?)\b/i.exec(unquoted);
      if (fm) fps = parseFloat(fm[1]);
    }

    if (duration === undefined) {
      const dm = parseMarkdownDuration(unquoted);
      if (dm) {
        duration = dm.duration;
        if (dm.tolerance !== undefined) durationTolerance = dm.tolerance;
      }
    }
  }

  return {
    source,
    format: 'markdown',
    width,
    height,
    fps,
    duration,
    durationTolerance,
    mustContainText,
  };
}

/** Parse a brief specification from Markdown or JSON text. */
export function parseBrief(content: string, source?: string): BriefSpec {
  const trimmed = content.trim();
  const isJson = (source && /\.jsonc?$/i.test(source)) || trimmed.startsWith('{');
  if (isJson) return parseJsonBrief(content, source);
  return parseMarkdownBrief(content, source);
}

/** Load and parse a brief file (`brief.md` or `brief.json`) from disk. */
export function loadBrief(filePath: string): BriefSpec {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) throw new Error(`brief file not found: ${abs}`);
  const content = fs.readFileSync(abs, 'utf8');
  return parseBrief(content, abs);
}

// ------------------------------------------------------------------ Text extraction & matching

const normWs = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Strip LRC timestamps and inline lyric markup so required text strings match lyric lines cleanly. */
function cleanLyricText(raw: string): string {
  return raw
    .replace(/\[\d+:\d+(?:[.:]\d+)?\]/g, ' ')
    .replace(/\[[a-z]+:[^\]]*\]/gi, ' ')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\//g, ' ');
}

interface TextCandidate {
  clipId: string;
  text: string;
  fromLayout: boolean;
}

function collectProjectTextCandidates(
  project: RProject,
  layoutFrames?: Array<{ frame: number; time: number; items: LayoutItem[] }>,
): TextCandidate[] {
  const out: TextCandidate[] = [];
  const projDir = project.file ? path.dirname(path.resolve(project.file)) : '';

  const visitProject = (p: RProject, dir: string) => {
    for (const { clip } of allClips(p)) {
      if (clip.type === 'text') {
        const raw = Array.isArray(clip.props.text)
          ? clip.props.text.map((r: unknown) => (typeof r === 'string' ? r : String((r as any)?.text ?? ''))).join('')
          : String(clip.props.text ?? '');
        if (raw) out.push({ clipId: clip.id, text: raw, fromLayout: false });
      } else if (clip.type === 'lyricMotion') {
        const parts: string[] = [];
        if (typeof clip.props.title === 'string') parts.push(clip.props.title);
        if (typeof clip.props.artist === 'string') parts.push(clip.props.artist);
        if (typeof clip.props.lyrics === 'string') parts.push(cleanLyricText(clip.props.lyrics));
        if (typeof clip.props.lyricsFile === 'string' && dir) {
          const lf = path.resolve(dir, clip.props.lyricsFile);
          if (fs.existsSync(lf)) {
            try {
              parts.push(cleanLyricText(fs.readFileSync(lf, 'utf8')));
            } catch {
              /* ignore unreadable file */
            }
          }
        }
        if (parts.length) out.push({ clipId: clip.id, text: parts.join('\n'), fromLayout: false });
      } else if (clip.type === 'html') {
        const parts: string[] = [];
        if (clip.props.vars && typeof clip.props.vars === 'object') {
          for (const v of Object.values(clip.props.vars as Record<string, unknown>)) {
            if (typeof v === 'string') parts.push(v);
          }
        }
        if (typeof clip.props.html === 'string') {
          parts.push(clip.props.html.replace(/<[^>]+>/g, ' '));
        }
        if (parts.length) out.push({ clipId: clip.id, text: parts.join('\n'), fromLayout: false });
      }
    }
    for (const comp of Object.values(p.comps ?? {})) {
      visitProject(comp, comp.file ? path.dirname(path.resolve(comp.file)) : dir);
    }
  };

  visitProject(project, projDir);

  if (layoutFrames) {
    for (const fr of layoutFrames) {
      for (const it of fr.items) {
        if (it.group || it.opacity < 0.05 || !it.text) continue;
        out.push({ clipId: it.id, text: it.text, fromLayout: true });
      }
    }
  }

  return out;
}

/** Verify a resolved project (and optional measured layout frames) against a parsed BriefSpec. */
export function checkBrief(
  project: RProject,
  brief: BriefSpec,
  opts: { layoutFrames?: Array<{ frame: number; time: number; items: LayoutItem[] }> } = {},
): BriefCheckResult {
  const items: BriefCheckItem[] = [];

  if (brief.width !== undefined || brief.height !== undefined) {
    const expW = brief.width ?? project.width;
    const expH = brief.height ?? project.height;
    const ok = project.width === expW && project.height === expH;
    const expected = `${brief.width ?? '*'}x${brief.height ?? '*'}`;
    const actual = `${project.width}x${project.height}`;
    items.push({
      id: 'canvas',
      kind: 'canvas',
      ok,
      ...(ok ? {} : { code: 'BRIEF_CANVAS_MISMATCH' as const }),
      expected,
      actual,
      message: ok
        ? `canvas ${actual} matches brief (${expected})`
        : `canvas ${actual} does not match brief requirement ${expected}`,
    });
  }

  if (brief.fps !== undefined) {
    const ok = Math.abs(project.fps - brief.fps) <= 0.01;
    const expected = `${brief.fps} fps`;
    const actual = `${project.fps} fps`;
    items.push({
      id: 'fps',
      kind: 'fps',
      ok,
      ...(ok ? {} : { code: 'BRIEF_FPS_MISMATCH' as const }),
      expected,
      actual,
      message: ok
        ? `fps ${actual} matches brief (${expected})`
        : `fps ${actual} does not match brief requirement ${expected}`,
    });
  }

  if (brief.duration !== undefined) {
    const tol = brief.durationTolerance ?? 0.05;
    const diff = Math.abs(project.duration - brief.duration);
    const ok = diff <= tol + 1e-9;
    const expected = tol > 0.05 ? `${brief.duration}s (±${tol}s)` : `${brief.duration}s`;
    const actual = `${+project.duration.toFixed(3)}s`;
    items.push({
      id: 'duration',
      kind: 'duration',
      ok,
      ...(ok ? {} : { code: 'BRIEF_DURATION_MISMATCH' as const }),
      expected,
      actual,
      message: ok
        ? `duration ${actual} matches brief (${expected})`
        : `duration ${actual} does not match brief requirement ${expected} (off by ${diff.toFixed(2)}s)`,
    });
  }

  if (brief.mustContainText.length > 0) {
    const candidates = collectProjectTextCandidates(project, opts.layoutFrames);
    brief.mustContainText.forEach((needle, idx) => {
      const needleNorm = normWs(needle);
      const matched = new Set<string>();
      let seenInLayout = false;
      for (const c of candidates) {
        if (c.text.includes(needle) || (needleNorm && normWs(c.text).includes(needleNorm))) {
          matched.add(c.clipId);
          if (c.fromLayout) seenInLayout = true;
        }
      }
      const ok = matched.size > 0;
      const matchedClips = [...matched];
      items.push({
        id: `text:${idx + 1}`,
        kind: 'text',
        ok,
        ...(ok ? {} : { code: 'BRIEF_MISSING_TEXT' as const }),
        expected: `"${needle}"`,
        actual: ok ? `found in clip(s): ${matchedClips.join(', ')}` : 'not found',
        message: ok
          ? `required text "${needle}" found in ${matchedClips.join(', ')}`
          : `required text "${needle}" was not found in any text/lyric/HTML clip${opts.layoutFrames ? ' or measured layout box' : ''}`,
        matchedClips,
        ...(opts.layoutFrames ? { seenInLayout } : {}),
      });
    });
  }

  const passed = items.filter((i) => i.ok).length;
  const failed = items.length - passed;
  return {
    ok: failed === 0,
    source: brief.source,
    spec: brief,
    items,
    passed,
    failed,
  };
}
