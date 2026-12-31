// Deterministic speech & interview analyzers and non-destructive JSON edit-plan generators.
// Pure functions only (zero I/O, zero randomness, MIT clean-room implementation).
import { joinWordsForDisplay, type TranscriptWord } from './transcript.ts';

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;

export interface CutRange {
  start: number;
  end: number;
  duration: number;
  reason: string;
}

export interface KeepRange {
  start: number;
  end: number;
  duration: number;
}

// ------------------------------------------------------------------ 1. Pause / Dead-air detection

export interface DetectPausesOptions {
  /** Minimum silent gap (seconds) to consider dead air. Default: 0.6 */
  minGapSec?: number;
  /** Natural breathing room (seconds) preserved across each cut. Default: 0.15 */
  keepPadSec?: number;
  /** Optional total media duration (seconds) to also detect trailing silence. */
  totalDurationSec?: number;
}

export interface PausePlan {
  minGapSec: number;
  keepPadSec: number;
  cuts: CutRange[];
  keptSegments: KeepRange[];
  stats: {
    pauseCount: number;
    totalRemovedSec: number;
    originalDurationSec: number;
    editedDurationSec: number;
  };
}

export function detectPauses(words: readonly TranscriptWord[], opts: DetectPausesOptions = {}): PausePlan {
  const minGapSec = Math.max(0.05, opts.minGapSec ?? 0.6);
  const keepPadSec = Math.max(0, opts.keepPadSec ?? 0.15);
  const sorted = [...words].sort((a, b) => a.start - b.start || a.end - b.end);

  if (sorted.length === 0) {
    return {
      minGapSec,
      keepPadSec,
      cuts: [],
      keptSegments: [],
      stats: { pauseCount: 0, totalRemovedSec: 0, originalDurationSec: opts.totalDurationSec ?? 0, editedDurationSec: opts.totalDurationSec ?? 0 },
    };
  }

  const cuts: CutRange[] = [];
  const halfPad = keepPadSec / 2;

  // Leading silence
  if (sorted[0].start >= minGapSec) {
    const cutEnd = r3(Math.max(0, sorted[0].start - halfPad));
    if (cutEnd > 0.01) {
      cuts.push({ start: 0, end: cutEnd, duration: cutEnd, reason: `leading silence (${r3(sorted[0].start)}s)` });
    }
  }

  // Internal gaps between consecutive words
  for (let i = 0; i < sorted.length - 1; i++) {
    const gapStart = sorted[i].end;
    const gapEnd = sorted[i + 1].start;
    const gap = gapEnd - gapStart;
    if (gap < minGapSec) continue;
    const cutStart = r3(gapStart + halfPad);
    const cutEnd = r3(gapEnd - halfPad);
    if (cutEnd - cutStart > 0.01) {
      cuts.push({
        start: cutStart,
        end: cutEnd,
        duration: r3(cutEnd - cutStart),
        reason: `pause (${r3(gap)}s gap between "${sorted[i].text}" and "${sorted[i + 1].text}")`,
      });
    }
  }

  const speechEnd = sorted[sorted.length - 1].end;
  const originalDurationSec = r3(Math.max(speechEnd, opts.totalDurationSec ?? speechEnd));

  // Trailing silence when totalDurationSec is given
  if (opts.totalDurationSec !== undefined && opts.totalDurationSec - speechEnd >= minGapSec) {
    const cutStart = r3(speechEnd + halfPad);
    const cutEnd = r3(opts.totalDurationSec);
    if (cutEnd - cutStart > 0.01) {
      cuts.push({ start: cutStart, end: cutEnd, duration: r3(cutEnd - cutStart), reason: `trailing silence (${r3(opts.totalDurationSec - speechEnd)}s)` });
    }
  }

  const mergedCuts = mergeCutRanges(cuts);
  const keptSegments = invertCuts(mergedCuts, 0, originalDurationSec);
  const totalRemovedSec = r3(mergedCuts.reduce((sum, c) => sum + c.duration, 0));
  const editedDurationSec = r3(Math.max(0, originalDurationSec - totalRemovedSec));

  return {
    minGapSec,
    keepPadSec,
    cuts: mergedCuts,
    keptSegments,
    stats: {
      pauseCount: mergedCuts.length,
      totalRemovedSec,
      originalDurationSec,
      editedDurationSec,
    },
  };
}

// ------------------------------------------------------------------ 2. Filler detection (EN + ZH)

export const DEFAULT_EN_FILLERS = [
  'um',
  'umm',
  'uh',
  'uhh',
  'er',
  'erm',
  'ah',
  'ahh',
  'hmm',
  'hm',
  'like',
  'you know',
  'i mean',
] as const;

export const DEFAULT_ZH_FILLERS = [
  '嗯',
  '呃',
  '额',
  '那个',
  '就是说',
  '然后呢',
  '怎么说呢',
] as const;

export interface DetectFillersOptions {
  lang?: 'auto' | 'en' | 'zh';
  extraWords?: string[];
  /** Optional tiny safety margin subtracted from each side of a cut (seconds). Default: 0 */
  padSec?: number;
}

export interface FillerMatch {
  phrase: string;
  matchedText: string;
  wordIndices: number[];
  start: number;
  end: number;
  duration: number;
  speaker?: string;
}

export interface FillerPlan {
  lang: 'auto' | 'en' | 'zh';
  matches: FillerMatch[];
  cuts: CutRange[];
  stats: {
    fillerCount: number;
    totalRemovedSec: number;
    byPhrase: Record<string, number>;
  };
}

function normalizeToken(text: string): string {
  return text
    .toLowerCase()
    .replace(/^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu, '')
    .trim();
}

interface PhrasePattern {
  canonical: string;
  tokens: string[];
  compact: string;
  isCjk: boolean;
}

function compilePhrasePatterns(phrases: readonly string[]): PhrasePattern[] {
  const seen = new Set<string>();
  const patterns: PhrasePattern[] = [];
  for (const raw of phrases) {
    const clean = normalizeToken(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    const isCjk = CJK_RE.test(clean);
    const tokens = isCjk
      ? [...clean.replace(/\s+/g, '')]
      : clean.split(/\s+/).map(normalizeToken).filter(Boolean);
    if (tokens.length === 0) continue;
    patterns.push({
      canonical: clean,
      tokens,
      compact: tokens.join(''),
      isCjk,
    });
  }
  // Longest phrases first so "就是说" / "you know" match before shorter sub-tokens
  patterns.sort((a, b) => b.compact.length - a.compact.length || b.tokens.length - a.tokens.length);
  return patterns;
}

export function detectFillers(words: readonly TranscriptWord[], opts: DetectFillersOptions = {}): FillerPlan {
  const lang = opts.lang ?? 'auto';
  const padSec = Math.max(0, opts.padSec ?? 0);
  const sorted = [...words].sort((a, b) => a.start - b.start || a.end - b.end);

  const phraseList: string[] = [];
  if (lang === 'en' || lang === 'auto') phraseList.push(...DEFAULT_EN_FILLERS);
  if (lang === 'zh' || lang === 'auto') phraseList.push(...DEFAULT_ZH_FILLERS);
  if (opts.extraWords?.length) phraseList.push(...opts.extraWords);

  const patterns = compilePhrasePatterns(phraseList);
  const normTokens = sorted.map((w) => normalizeToken(w.text));
  const matches: FillerMatch[] = [];
  const used = new Set<number>();

  for (let i = 0; i < sorted.length; i++) {
    if (used.has(i) || !normTokens[i]) continue;
    let matched: { pat: PhrasePattern; endIdx: number } | null = null;

    for (const pat of patterns) {
      // Exact single-token match (works for "um", "嗯", OR pre-grouped CJK token "就是说")
      if (normTokens[i] === pat.compact) {
        matched = { pat, endIdx: i };
        break;
      }
      // Multi-token consecutive match (works for ["you", "know"] AND split CJK ["就", "是", "说"])
      if (pat.tokens.length > 1 && i + pat.tokens.length <= sorted.length) {
        let ok = true;
        for (let k = 0; k < pat.tokens.length; k++) {
          if (used.has(i + k) || normTokens[i + k] !== pat.tokens[k]) {
            ok = false;
            break;
          }
          // Do not bridge across speaker changes or large silent gaps (> 0.6s)
          if (k > 0) {
            const prev = sorted[i + k - 1];
            const cur = sorted[i + k];
            if (prev.speaker !== cur.speaker || cur.start - prev.end > 0.6) {
              ok = false;
              break;
            }
          }
        }
        if (ok) {
          matched = { pat, endIdx: i + pat.tokens.length - 1 };
          break;
        }
      }
    }

    if (matched) {
      const indices: number[] = [];
      for (let idx = i; idx <= matched.endIdx; idx++) {
        used.add(idx);
        indices.push(idx);
      }
      const start = sorted[i].start;
      const end = sorted[matched.endIdx].end;
      const slice = indices.map((idx) => sorted[idx]);
      matches.push({
        phrase: matched.pat.canonical,
        matchedText: joinWordsForDisplay(slice),
        wordIndices: indices,
        start: r3(start),
        end: r3(end),
        duration: r3(Math.max(0, end - start)),
        ...(sorted[i].speaker ? { speaker: sorted[i].speaker } : {}),
      });
      i = matched.endIdx;
    }
  }

  const byPhrase: Record<string, number> = {};
  const cuts: CutRange[] = [];
  for (const m of matches) {
    byPhrase[m.phrase] = (byPhrase[m.phrase] ?? 0) + 1;
    const cStart = r3(Math.max(0, m.start + padSec));
    const cEnd = r3(Math.max(cStart, m.end - padSec));
    if (cEnd - cStart > 0.005) {
      cuts.push({ start: cStart, end: cEnd, duration: r3(cEnd - cStart), reason: `filler "${m.phrase}"` });
    }
  }

  const mergedCuts = mergeCutRanges(cuts);
  const totalRemovedSec = r3(mergedCuts.reduce((s, c) => s + c.duration, 0));

  return {
    lang,
    matches,
    cuts: mergedCuts,
    stats: {
      fillerCount: matches.length,
      totalRemovedSec,
      byPhrase,
    },
  };
}

// ------------------------------------------------------------------ 3. Retake / False-start detection

export interface DetectRetakesOptions {
  /** Minimum matching opening tokens for a restart. Default: 2 */
  minPhraseWords?: number;
  /** Maximum time distance (seconds) between false start and retake. Default: 6.0 */
  maxGapSec?: number;
  /** Maximum tokens in the discarded false-start attempt. Default: 14 */
  maxFalseStartWords?: number;
}

export interface RetakeCandidate {
  discardStart: number;
  discardEnd: number;
  discardText: string;
  discardWordRange: [number, number];
  keptStart: number;
  keptEnd: number;
  keptText: string;
  keptWordRange: [number, number];
  matchedPrefix: string;
  speaker?: string;
  reason: string;
}

export interface RetakePlan {
  retakes: RetakeCandidate[];
  cuts: CutRange[];
  stats: {
    retakeCount: number;
    totalRemovedSec: number;
  };
}

export function detectRetakes(words: readonly TranscriptWord[], opts: DetectRetakesOptions = {}): RetakePlan {
  const minPhraseWords = Math.max(2, opts.minPhraseWords ?? 2);
  const maxGapSec = Math.max(0.5, opts.maxGapSec ?? 6.0);
  const maxFalseStartWords = Math.max(minPhraseWords, opts.maxFalseStartWords ?? 14);
  const sorted = [...words].sort((a, b) => a.start - b.start || a.end - b.end);
  const norm = sorted.map((w) => normalizeToken(w.text));

  const retakes: RetakeCandidate[] = [];
  const cuts: CutRange[] = [];

  let i = 0;
  while (i < sorted.length) {
    if (!norm[i]) {
      i++;
      continue;
    }
    let found: RetakeCandidate | null = null;

    // Look ahead for a restarted take starting with the same normalized prefix
    const maxJ = Math.min(sorted.length - minPhraseWords, i + maxFalseStartWords);
    for (let j = i + minPhraseWords; j <= maxJ; j++) {
      if (sorted[j].start - sorted[j - 1].end > maxGapSec) break;
      if (sorted[j].speaker !== sorted[i].speaker) break;
      if (norm[j] !== norm[i]) continue;

      // Measure how many consecutive tokens match starting at i and j
      let matchLen = 0;
      while (
        i + matchLen < j &&
        j + matchLen < sorted.length &&
        norm[i + matchLen] &&
        norm[i + matchLen] === norm[j + matchLen] &&
        sorted[j + matchLen].speaker === sorted[i].speaker
      ) {
        matchLen++;
      }

      // Require >= minPhraseWords matching tokens (or >= 3 characters if CJK)
      const matchedSlice = sorted.slice(i, i + matchLen);
      const matchedStr = joinWordsForDisplay(matchedSlice);
      const isCjkPrefix = CJK_RE.test(matchedStr);
      const minNeeded = isCjkPrefix ? Math.max(3, minPhraseWords) : minPhraseWords;
      if (matchLen < minNeeded) continue;

      const discardSlice = sorted.slice(i, j);
      // Estimate end of kept sentence/clause
      let keptEndIdx = Math.min(sorted.length - 1, j + matchLen - 1);
      while (
        keptEndIdx + 1 < sorted.length &&
        keptEndIdx - j < 20 &&
        sorted[keptEndIdx + 1].speaker === sorted[j].speaker &&
        sorted[keptEndIdx + 1].start - sorted[keptEndIdx].end < 1.2 &&
        !/[.!?。！？]$/.test(sorted[keptEndIdx].text)
      ) {
        keptEndIdx++;
      }
      const keptSlice = sorted.slice(j, keptEndIdx + 1);

      found = {
        discardStart: r3(discardSlice[0].start),
        discardEnd: r3(sorted[j].start),
        discardText: joinWordsForDisplay(discardSlice),
        discardWordRange: [i, j - 1],
        keptStart: r3(keptSlice[0].start),
        keptEnd: r3(keptSlice[keptSlice.length - 1].end),
        keptText: joinWordsForDisplay(keptSlice),
        keptWordRange: [j, keptEndIdx],
        matchedPrefix: matchedStr,
        ...(sorted[i].speaker ? { speaker: sorted[i].speaker } : {}),
        reason: `repeated prefix "${matchedStr}" (${matchLen} tokens)`,
      };

      retakes.push(found);
      if (found.discardEnd > found.discardStart) {
        cuts.push({
          start: found.discardStart,
          end: found.discardEnd,
          duration: r3(found.discardEnd - found.discardStart),
          reason: `retake false start: "${found.discardText}"`,
        });
      }
      i = j;
      break;
    }

    if (!found) i++;
  }

  const mergedCuts = mergeCutRanges(cuts);
  const totalRemovedSec = r3(mergedCuts.reduce((s, c) => s + c.duration, 0));

  return {
    retakes,
    cuts: mergedCuts,
    stats: {
      retakeCount: retakes.length,
      totalRemovedSec,
    },
  };
}

// ------------------------------------------------------------------ 4. Caption clips (valid ave text clips)

export interface BuildCaptionsOptions {
  maxCharsPerLine?: number;
  maxLines?: number;
  track?: string;
  style?: string;
  maxDurationSec?: number;
  minDurationSec?: number;
  maxGapSec?: number;
  canvasWidth?: number;
  canvasHeight?: number;
  speakerPrefix?: boolean;
}

export interface AveCaptionClip {
  id: string;
  type: 'text';
  style: string;
  start: number;
  end: number;
  text: string;
}

export interface CaptionPlan {
  track: string;
  style: string;
  styleDef: Record<string, unknown>;
  clips: AveCaptionClip[];
  stats: {
    clipCount: number;
    totalDurationSec: number;
    maxLineChars: number;
  };
}

/** Wrap a list of words into at most `maxLines` lines, each <= `maxCharsPerLine` characters. */
function wrapCaptionWords(words: readonly TranscriptWord[], maxCharsPerLine: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const t = w.text.trim();
    if (!t) continue;
    if (!current) {
      current = t;
      continue;
    }
    const prevCh = current[current.length - 1];
    const nextCh = t[0];
    const sep = (CJK_RE.test(prevCh) && CJK_RE.test(nextCh)) || /^[,.;:!?，。！？；：、)]/.test(nextCh) ? '' : ' ';
    const candidate = current + sep + t;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      lines.push(current);
      current = t;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function buildCaptionClips(words: readonly TranscriptWord[], opts: BuildCaptionsOptions = {}): CaptionPlan {
  const maxCharsPerLine = Math.max(8, Math.floor(opts.maxCharsPerLine ?? 32));
  const maxLines = Math.max(1, Math.floor(opts.maxLines ?? 2));
  const track = opts.track ?? 'captions';
  const style = opts.style ?? 'caption';
  const maxDurationSec = Math.max(0.5, opts.maxDurationSec ?? 4.5);
  const minDurationSec = Math.max(0.1, opts.minDurationSec ?? 0.35);
  const maxGapSec = Math.max(0.1, opts.maxGapSec ?? 0.8);
  const W = opts.canvasWidth ?? 1920;
  const H = opts.canvasHeight ?? 1080;
  const speakerPrefix = Boolean(opts.speakerPrefix);

  const sorted = [...words].sort((a, b) => a.start - b.start || a.end - b.end);
  const groups: TranscriptWord[][] = [];
  let buf: TranscriptWord[] = [];

  const flush = () => {
    if (buf.length > 0) {
      groups.push(buf);
      buf = [];
    }
  };

  for (const w of sorted) {
    if (buf.length === 0) {
      buf.push(w);
      continue;
    }
    const first = buf[0];
    const prev = buf[buf.length - 1];
    const speakerChanged = prev.speaker !== w.speaker;
    const largeGap = w.start - prev.end > maxGapSec;
    const tooLong = w.end - first.start > maxDurationSec;
    const sentenceEnd = /[.!?。！？]$/.test(prev.text);

    const candidateLines = wrapCaptionWords([...buf, w], maxCharsPerLine);
    const exceedsLines = candidateLines.length > maxLines;

    if (speakerChanged || largeGap || tooLong || exceedsLines || (sentenceEnd && candidateLines.length >= maxLines)) {
      flush();
    }
    buf.push(w);
  }
  flush();

  const clips: AveCaptionClip[] = [];
  let maxLineChars = 0;

  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const start = r3(Math.max(0, g[0].start));
    const nextStart = i + 1 < groups.length ? groups[i + 1][0].start : Infinity;
    let end = r3(Math.max(g[g.length - 1].end, start + minDurationSec));
    if (end > nextStart && nextStart > start + 0.05) {
      end = r3(nextStart);
    }
    if (end <= start) end = r3(start + 0.1);

    const lines = wrapCaptionWords(g, maxCharsPerLine).slice(0, maxLines);
    if (speakerPrefix && g[0].speaker && lines.length > 0) {
      lines[0] = `${g[0].speaker}: ${lines[0]}`;
    }
    for (const l of lines) maxLineChars = Math.max(maxLineChars, l.length);

    clips.push({
      id: `${track}-${i + 1}`,
      type: 'text',
      style,
      start,
      end,
      text: lines.join('\n'),
    });
  }

  const vertical = H > W;
  const fontSize = Math.round(vertical ? W * 0.048 : H * 0.046);
  const styleDef: Record<string, unknown> = {
    position: [Math.round(W / 2), Math.round(H * (vertical ? 0.8 : 0.88))],
    anchor: [0.5, 1],
    align: 'center',
    maxWidth: Math.round(W * 0.82),
    fontSize,
    fontWeight: 700,
    color: '#ffffff',
    lineHeight: 1.3,
    background: {
      color: 'rgba(0, 0, 0, 0.65)',
      padding: [Math.round(fontSize * 0.25), Math.round(fontSize * 0.45)],
      radius: Math.round(fontSize * 0.2),
    },
    shadow: { color: '#000000aa', blur: 6, offsetY: 2 },
  };

  const totalDurationSec = r3(clips.reduce((s, c) => s + (c.end - c.start), 0));

  return {
    track,
    style,
    styleDef,
    clips,
    stats: {
      clipCount: clips.length,
      totalDurationSec,
      maxLineChars,
    },
  };
}

// ------------------------------------------------------------------ 5. J-cut & L-cut timing plan

export interface JLInputClip {
  id: string;
  src: string;
  start: number;
  end: number;
  in?: number;
  speed?: number;
  volume?: number;
  speaker?: string;
}

export interface BuildJLCutsOptions {
  /** Seconds incoming audio leads ahead of the visual cut (J-cut). Default: 0.35 */
  leadSec?: number;
  /** Seconds outgoing audio lingers past the visual cut (L-cut). Default: 0.35 */
  lagSec?: number;
  /** 'j' = all J-cuts, 'l' = all L-cuts, 'auto' = alternate J/L cuts across boundaries. Default: 'auto' */
  mode?: 'auto' | 'j' | 'l';
  /** Equal-power audio crossfade duration (seconds) at overlaps. Default: 0.08 */
  crossfadeSec?: number;
}

export interface JLTransitionEntry {
  cutIndex: number;
  between: [string, string];
  cutTime: number;
  kind: 'j-cut' | 'l-cut';
  offsetSec: number;
  audioStart: number;
  audioEnd: number;
}

export interface AveDetachedAudioClip {
  id: string;
  type: 'audio';
  src: string;
  start: number;
  end: number;
  in: number;
  speed?: number;
  volume?: number;
  fadeIn?: number;
  fadeOut?: number;
}

export interface JLCutPlan {
  mode: 'auto' | 'j' | 'l';
  leadSec: number;
  lagSec: number;
  transitions: JLTransitionEntry[];
  videoClips: Array<JLInputClip & { muted: true }>;
  audioClips: AveDetachedAudioClip[];
  stats: {
    cutCount: number;
    jCuts: number;
    lCuts: number;
  };
}

export function buildJLCuts(clips: readonly JLInputClip[], opts: BuildJLCutsOptions = {}): JLCutPlan {
  const leadSec = Math.max(0, opts.leadSec ?? 0.35);
  const lagSec = Math.max(0, opts.lagSec ?? 0.35);
  const mode = opts.mode ?? 'auto';
  const crossfadeSec = Math.max(0, opts.crossfadeSec ?? 0.08);

  const sorted = [...clips].sort((a, b) => a.start - b.start || a.end - b.end);
  const videoClips = sorted.map((c) => ({ ...c, muted: true as const }));
  const audioClips: AveDetachedAudioClip[] = sorted.map((c, idx) => ({
    id: `${c.id || `clip-${idx + 1}`}-audio`,
    type: 'audio',
    src: c.src,
    start: r3(c.start),
    end: r3(c.end),
    in: r3(c.in ?? 0),
    ...(c.speed !== undefined ? { speed: c.speed } : {}),
    ...(c.volume !== undefined ? { volume: c.volume } : {}),
  }));

  const transitions: JLTransitionEntry[] = [];
  let jCuts = 0;
  let lCuts = 0;

  for (let i = 0; i < sorted.length - 1; i++) {
    const outClip = sorted[i];
    const inClip = sorted[i + 1];
    const outAudio = audioClips[i];
    const inAudio = audioClips[i + 1];

    // Only apply J/L cut at adjacent or near-adjacent editorial cuts (gap <= 0.1s)
    if (Math.abs(inClip.start - outClip.end) > 0.1) continue;

    const cutTime = r3(inClip.start);
    const desiredKind: 'j-cut' | 'l-cut' =
      mode === 'j' ? 'j-cut' : mode === 'l' ? 'l-cut' : i % 2 === 0 ? 'j-cut' : 'l-cut';

    const inSpeed = inClip.speed ?? 1;
    const outSpeed = outClip.speed ?? 1;

    if (desiredKind === 'j-cut') {
      // Incoming audio starts earlier (leadSec before visual cut), bounded by source in >= 0 and outgoing clip duration
      const maxLeadBySource = (inAudio.in ?? 0) / inSpeed;
      const maxLeadByPrev = Math.max(0, (outClip.end - outClip.start) * 0.45);
      const actualLead = r3(Math.min(leadSec, maxLeadBySource, maxLeadByPrev, inAudio.start));

      if (actualLead > 0.01) {
        inAudio.start = r3(inAudio.start - actualLead);
        inAudio.in = r3(Math.max(0, inAudio.in - actualLead * inSpeed));
        outAudio.end = r3(Math.max(outAudio.start + 0.05, cutTime - actualLead + crossfadeSec));
        if (crossfadeSec > 0) {
          outAudio.fadeOut = r3(Math.min(crossfadeSec, (outAudio.end - outAudio.start) * 0.5));
          inAudio.fadeIn = r3(Math.min(crossfadeSec, (inAudio.end - inAudio.start) * 0.5));
        }
        jCuts++;
        transitions.push({
          cutIndex: i,
          between: [outClip.id, inClip.id],
          cutTime,
          kind: 'j-cut',
          offsetSec: actualLead,
          audioStart: inAudio.start,
          audioEnd: outAudio.end,
        });
        continue;
      }
      // Fall back to L-cut if incoming clip starts at in=0 and mode is 'auto'
      if (mode !== 'auto') continue;
    }

    // L-cut: outgoing audio continues past visual cut by lagSec
    const maxLagByNext = Math.max(0, (inClip.end - inClip.start) * 0.45);
    const actualLag = r3(Math.min(lagSec, maxLagByNext));
    if (actualLag > 0.01) {
      outAudio.end = r3(cutTime + actualLag);
      const trimIn = Math.max(0, actualLag - crossfadeSec);
      inAudio.start = r3(cutTime + trimIn);
      inAudio.in = r3(inAudio.in + trimIn * inSpeed);
      if (crossfadeSec > 0) {
        outAudio.fadeOut = r3(Math.min(crossfadeSec, (outAudio.end - outAudio.start) * 0.5));
        inAudio.fadeIn = r3(Math.min(crossfadeSec, (inAudio.end - inAudio.start) * 0.5));
      }
      // Keep outSpeed referenced cleanly for speed-aware validation
      void outSpeed;
      lCuts++;
      transitions.push({
        cutIndex: i,
        between: [outClip.id, inClip.id],
        cutTime,
        kind: 'l-cut',
        offsetSec: actualLag,
        audioStart: inAudio.start,
        audioEnd: outAudio.end,
      });
    }
  }

  return {
    mode,
    leadSec,
    lagSec,
    transitions,
    videoClips,
    audioClips,
    stats: {
      cutCount: transitions.length,
      jCuts,
      lCuts,
    },
  };
}

// ------------------------------------------------------------------ 6. Ripple-cut transform helper

export interface EditableTrackClip {
  id?: string;
  type: string;
  src?: string;
  start?: number;
  end?: number;
  duration?: number;
  in?: number;
  speed?: number;
  [key: string]: unknown;
}

export interface RippleCutResult {
  clips: EditableTrackClip[];
  removedSec: number;
  originalClipCount: number;
  newClipCount: number;
}

/** Merge overlapping or adjacent cut ranges into sorted disjoint intervals. */
export function mergeCutRanges(cuts: readonly CutRange[]): CutRange[] {
  const valid = cuts
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (valid.length === 0) return [];
  const merged: CutRange[] = [{ ...valid[0], start: r3(valid[0].start), end: r3(valid[0].end), duration: r3(valid[0].end - valid[0].start) }];
  for (let i = 1; i < valid.length; i++) {
    const cur = valid[i];
    const prev = merged[merged.length - 1];
    if (cur.start <= prev.end + 0.005) {
      prev.end = r3(Math.max(prev.end, cur.end));
      prev.duration = r3(prev.end - prev.start);
      prev.reason = `${prev.reason}; ${cur.reason}`;
    } else {
      merged.push({ ...cur, start: r3(cur.start), end: r3(cur.end), duration: r3(cur.end - cur.start) });
    }
  }
  return merged;
}

export function invertCuts(cuts: readonly CutRange[], from: number, to: number): KeepRange[] {
  const kept: KeepRange[] = [];
  let cursor = from;
  for (const c of cuts) {
    if (c.end <= cursor) continue;
    if (c.start >= to) break;
    if (c.start > cursor) {
      kept.push({ start: r3(cursor), end: r3(c.start), duration: r3(c.start - cursor) });
    }
    cursor = Math.max(cursor, c.end);
  }
  if (cursor < to) {
    kept.push({ start: r3(cursor), end: r3(to), duration: r3(to - cursor) });
  }
  return kept;
}

/**
 * Non-destructively split & ripple-shift media clips on a track around the given timeline `cuts`,
 * adjusting `in`, `start`, and `end` so the resulting track stays valid in ave.
 */
export function applyCutsToTrackClips(clips: readonly EditableTrackClip[], cuts: readonly CutRange[]): RippleCutResult {
  const merged = mergeCutRanges(cuts);
  if (merged.length === 0) {
    return {
      clips: clips.map((c) => ({ ...c })),
      removedSec: 0,
      originalClipCount: clips.length,
      newClipCount: clips.length,
    };
  }

  const out: EditableTrackClip[] = [];
  let totalRemoved = 0;

  // Helper: cumulative removed time strictly before timeline time `t`
  const shiftBefore = (t: number): number => {
    let shift = 0;
    for (const c of merged) {
      if (c.end <= t) shift += c.end - c.start;
      else if (c.start < t) shift += t - c.start;
      else break;
    }
    return shift;
  };

  for (let ci = 0; ci < clips.length; ci++) {
    const clip = clips[ci];
    if (typeof clip.start !== 'number') {
      out.push({ ...clip });
      continue;
    }
    const cStart = clip.start;
    const cEnd = typeof clip.end === 'number' ? clip.end : typeof clip.duration === 'number' ? cStart + clip.duration : null;
    if (cEnd === null || cEnd <= cStart) {
      out.push({ ...clip });
      continue;
    }

    const pieces = invertCuts(merged, cStart, cEnd);
    const clipKeptDur = pieces.reduce((s, p) => s + p.duration, 0);
    totalRemoved += Math.max(0, cEnd - cStart - clipKeptDur);

    const baseIn = typeof clip.in === 'number' ? clip.in : 0;
    const speed = typeof clip.speed === 'number' ? clip.speed : 1;
    const baseId = clip.id ?? `clip-${ci + 1}`;

    pieces.forEach((piece, pi) => {
      if (piece.duration < 0.02) return;
      const offsetIntoClip = piece.start - cStart;
      const shiftedStart = r3(Math.max(0, piece.start - shiftBefore(piece.start)));
      const shiftedEnd = r3(shiftedStart + piece.duration);
      const next: EditableTrackClip = { ...clip };
      delete next.duration;
      next.id = pieces.length === 1 ? baseId : `${baseId}-p${pi + 1}`;
      next.start = shiftedStart;
      next.end = shiftedEnd;
      if (clip.type === 'video' || clip.type === 'audio') {
        next.in = r3(baseIn + offsetIntoClip * speed);
      }
      out.push(next);
    });
  }

  return {
    clips: out,
    removedSec: r3(totalRemoved),
    originalClipCount: clips.length,
    newClipCount: out.length,
  };
}
