// Pure TypeScript transcript parser for SRT, WebVTT (VTT), and word-level JSON transcripts.
// Clean-room MIT implementation with zero external dependencies.

export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
  speaker?: string;
  confidence?: number;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker?: string;
  words: TranscriptWord[];
}

export interface Transcript {
  format: 'srt' | 'vtt' | 'json';
  language?: string;
  words: TranscriptWord[];
  segments: TranscriptSegment[];
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;
const PUNCT_ONLY_RE = /^[\p{P}\p{S}]+$/u;

/**
 * Parse timestamp strings:
 * - HH:MM:SS,mmm or HH:MM:SS.mmm
 * - MM:SS.mmm or MM:SS,mmm
 */
export function parseTimestamp(raw: string): number | null {
  const s = raw.trim();
  const hms = /^(\d{1,3}):(\d{2}):(\d{2})[.,](\d{1,3})$/.exec(s);
  if (hms) {
    const h = Number(hms[1]);
    const m = Number(hms[2]);
    const sec = Number(hms[3]);
    const ms = Number(hms[4].padEnd(3, '0'));
    return r3(h * 3600 + m * 60 + sec + ms / 1000);
  }
  const msOnly = /^(\d{1,3}):(\d{2})[.,](\d{1,3})$/.exec(s);
  if (msOnly) {
    const m = Number(msOnly[1]);
    const sec = Number(msOnly[2]);
    const ms = Number(msOnly[3].padEnd(3, '0'));
    return r3(m * 60 + sec + ms / 1000);
  }
  return null;
}

/** Strip basic HTML/SRT/ASS inline styling tags while preserving readable text. */
function stripCueMarkup(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<\/?(?:i|b|u|c|font|ruby|rt|lang)(?:\.[^>]*)?(?:\s+[^>]*)?>/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Extract optional leading speaker label ("Host: hello" or "[Host] hello"). */
function extractSpeakerPrefix(raw: string): { speaker?: string; text: string } {
  const bracket = /^\[([^\]]{1,32})\]\s*(.+)$/.exec(raw);
  if (bracket) return { speaker: bracket[1].trim(), text: bracket[2].trim() };
  const colon = /^([A-Za-z0-9\u4e00-\u9fff _-]{1,24})[:：]\s+(.+)$/.exec(raw);
  if (colon && !/^https?$/i.test(colon[1])) return { speaker: colon[1].trim(), text: colon[2].trim() };
  return { text: raw };
}

/**
 * Tokenize a cue string into word-like tokens:
 * - Latin/numeric words stay whole (e.g. "don't", "v2.2")
 * - CJK characters become individual tokens so downstream ZH filler/retake matching works cleanly
 * - Trailing punctuation attaches to its preceding token when appropriate
 */
export function tokenizeSegmentText(text: string): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const tokens: string[] = [];
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (CJK_RE.test(ch)) {
      tokens.push(ch);
      i++;
      continue;
    }
    if (/[A-Za-z0-9]/.test(ch)) {
      let j = i + 1;
      while (j < clean.length && /[A-Za-z0-9'’._-]/.test(clean[j])) j++;
      let tok = clean.slice(i, j);
      // Trim trailing non-alphanumeric punctuation to attach separately only if needed
      let suffix = '';
      while (tok.length > 1 && /[.,!?;:]$/.test(tok)) {
        suffix = tok[tok.length - 1] + suffix;
        tok = tok.slice(0, -1);
      }
      tokens.push(tok + suffix);
      i = j;
      continue;
    }
    // Punctuation or symbol: attach to previous token if present, else emit standalone
    if (tokens.length > 0 && PUNCT_ONLY_RE.test(ch)) {
      tokens[tokens.length - 1] += ch;
    } else {
      tokens.push(ch);
    }
    i++;
  }
  return tokens;
}

/** Distribute a cue's [start, end] duration across tokens proportionally by character weight. */
function interpolateWords(text: string, start: number, end: number, speaker?: string): TranscriptWord[] {
  const tokens = tokenizeSegmentText(text);
  if (tokens.length === 0) return [];
  const span = Math.max(0.01, end - start);
  const weights = tokens.map((t) => Math.max(1, t.replace(/[\p{P}\p{S}]/gu, '').length || 1));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const words: TranscriptWord[] = [];
  let cursor = start;
  for (let i = 0; i < tokens.length; i++) {
    const dur = (span * weights[i]) / totalWeight;
    const wEnd = i === tokens.length - 1 ? Math.max(cursor + 0.001, end) : r3(cursor + dur);
    words.push({
      text: tokens[i],
      start: r3(cursor),
      end: r3(Math.max(cursor, wEnd)),
      ...(speaker ? { speaker } : {}),
    });
    cursor = wEnd;
  }
  return words;
}

/** Parse WebVTT inline word timestamps like `Hello <00:01.250>world <00:01.600>today`. */
function parseVttInlineTimedWords(rawText: string, cueStart: number, cueEnd: number, speaker?: string): TranscriptWord[] | null {
  const tagRe = /<(\d{1,3}:\d{2}(?::\d{2})?[.,]\d{1,3})>/g;
  if (!tagRe.test(rawText)) return null;
  tagRe.lastIndex = 0;
  const chunks: Array<{ start: number; text: string }> = [];
  let lastIdx = 0;
  let currentStart = cueStart;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(rawText)) !== null) {
    const piece = stripCueMarkup(rawText.slice(lastIdx, m.index));
    if (piece) chunks.push({ start: currentStart, text: piece });
    const ts = parseTimestamp(m[1]);
    if (ts !== null) currentStart = ts;
    lastIdx = tagRe.lastIndex;
  }
  const tail = stripCueMarkup(rawText.slice(lastIdx));
  if (tail) chunks.push({ start: currentStart, text: tail });
  if (chunks.length === 0) return null;

  const words: TranscriptWord[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const cStart = chunks[i].start;
    const cEnd = i + 1 < chunks.length ? Math.max(cStart, chunks[i + 1].start) : Math.max(cStart, cueEnd);
    words.push(...interpolateWords(chunks[i].text, cStart, cEnd, speaker));
  }
  return words;
}

export function parseSrt(input: string): Transcript {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n{2,}/);
  const segments: TranscriptSegment[] = [];
  const words: TranscriptWord[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length < 2) continue;

    let timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const timeLine = lines[timeIdx];
    const parts = timeLine.split('-->');
    if (parts.length !== 2) continue;
    const start = parseTimestamp(parts[0].trim());
    const end = parseTimestamp(parts[1].trim().split(/\s+/)[0]);
    if (start === null || end === null || end < start) continue;

    const rawBody = lines.slice(timeIdx + 1).join(' ');
    const cleaned = stripCueMarkup(rawBody);
    if (!cleaned) continue;
    const { speaker, text: body } = extractSpeakerPrefix(cleaned);
    const segWords = interpolateWords(body, start, end, speaker);
    segments.push({ start, end, text: body, ...(speaker ? { speaker } : {}), words: segWords });
    words.push(...segWords);
  }

  segments.sort((a, b) => a.start - b.start || a.end - b.end);
  words.sort((a, b) => a.start - b.start || a.end - b.end);
  return { format: 'srt', words, segments };
}

export function parseVtt(input: string): Transcript {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = text.split(/\n{2,}/);
  const segments: TranscriptSegment[] = [];
  const words: TranscriptWord[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length === 0) continue;
    if (/^(?:WEBVTT|NOTE|STYLE|REGION)\b/i.test(lines[0])) continue;

    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx < 0) continue;
    const parts = lines[timeIdx].split('-->');
    if (parts.length !== 2) continue;
    const start = parseTimestamp(parts[0].trim());
    const end = parseTimestamp(parts[1].trim().split(/\s+/)[0]);
    if (start === null || end === null || end < start) continue;

    const rawBody = lines.slice(timeIdx + 1).join(' ');
    // Detect VTT voice span: <v Speaker Name>text</v>
    let speaker: string | undefined;
    let bodyWithoutVoice = rawBody;
    const voiceMatch = /^<v(?:\.[^>\s]+)?\s+([^>]+)>([\s\S]*?)(?:<\/v>)?$/i.exec(rawBody.trim());
    if (voiceMatch) {
      speaker = voiceMatch[1].trim();
      bodyWithoutVoice = voiceMatch[2];
    }

    const inlineWords = parseVttInlineTimedWords(bodyWithoutVoice, start, end, speaker);
    const cleaned = stripCueMarkup(bodyWithoutVoice.replace(/<\d{1,3}:\d{2}(?::\d{2})?[.,]\d{1,3}>/g, ''));
    if (!cleaned) continue;

    let finalText = cleaned;
    if (!speaker) {
      const extracted = extractSpeakerPrefix(cleaned);
      speaker = extracted.speaker;
      finalText = extracted.text;
    }

    const segWords = inlineWords ?? interpolateWords(finalText, start, end, speaker);
    segments.push({ start, end, text: finalText, ...(speaker ? { speaker } : {}), words: segWords });
    words.push(...segWords);
  }

  segments.sort((a, b) => a.start - b.start || a.end - b.end);
  words.sort((a, b) => a.start - b.start || a.end - b.end);
  return { format: 'vtt', words, segments };
}

function validateWord(raw: any, idx: number, fallbackSpeaker?: string): TranscriptWord {
  if (!raw || typeof raw !== 'object') throw new Error(`transcript word[${idx}] must be an object`);
  const text = typeof raw.text === 'string' ? raw.text.trim() : typeof raw.word === 'string' ? raw.word.trim() : '';
  if (!text) throw new Error(`transcript word[${idx}] is missing non-empty "text"`);
  const start = Number(raw.start);
  const end = Number(raw.end);
  if (!Number.isFinite(start) || start < 0) throw new Error(`transcript word[${idx}].start must be a number >= 0`);
  if (!Number.isFinite(end) || end < start) throw new Error(`transcript word[${idx}].end must be a number >= start`);
  const speaker = typeof raw.speaker === 'string' && raw.speaker.trim() ? raw.speaker.trim() : fallbackSpeaker;
  const confidence = raw.confidence !== undefined ? Number(raw.confidence) : undefined;
  if (confidence !== undefined && !Number.isFinite(confidence)) {
    throw new Error(`transcript word[${idx}].confidence must be a finite number`);
  }
  return {
    text,
    start: r3(start),
    end: r3(end),
    ...(speaker ? { speaker } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
  };
}

export function parseTranscriptJson(input: string | unknown): Transcript {
  const data: any = typeof input === 'string' ? JSON.parse(input.replace(/^\uFEFF/, '')) : input;
  if (!data || (typeof data !== 'object' && !Array.isArray(data))) {
    throw new Error('JSON transcript must be an object with { words: [...] } or an array of words');
  }

  const language = typeof data?.language === 'string' ? data.language : undefined;
  let words: TranscriptWord[] = [];
  const segments: TranscriptSegment[] = [];

  if (Array.isArray(data)) {
    words = data.map((w, i) => validateWord(w, i));
  } else if (Array.isArray(data.words)) {
    words = data.words.map((w: unknown, i: number) => validateWord(w, i));
  } else if (Array.isArray(data.segments)) {
    for (let si = 0; si < data.segments.length; si++) {
      const seg = data.segments[si];
      if (!seg || typeof seg !== 'object') throw new Error(`transcript segments[${si}] must be an object`);
      const speaker = typeof seg.speaker === 'string' ? seg.speaker.trim() : undefined;
      if (Array.isArray(seg.words) && seg.words.length > 0) {
        const segWords = seg.words.map((w: unknown, wi: number) => validateWord(w, wi, speaker));
        const sStart = Number.isFinite(Number(seg.start)) ? r3(Number(seg.start)) : segWords[0].start;
        const sEnd = Number.isFinite(Number(seg.end)) ? r3(Number(seg.end)) : segWords[segWords.length - 1].end;
        const segText = typeof seg.text === 'string' && seg.text.trim() ? seg.text.trim() : joinWordsForDisplay(segWords);
        segments.push({ start: sStart, end: sEnd, text: segText, ...(speaker ? { speaker } : {}), words: segWords });
        words.push(...segWords);
      } else if (typeof seg.text === 'string' && seg.text.trim()) {
        const sStart = Number(seg.start);
        const sEnd = Number(seg.end);
        if (!Number.isFinite(sStart) || !Number.isFinite(sEnd) || sEnd < sStart) {
          throw new Error(`transcript segments[${si}] needs valid start/end timestamps`);
        }
        const segWords = interpolateWords(seg.text.trim(), sStart, sEnd, speaker);
        segments.push({ start: r3(sStart), end: r3(sEnd), text: seg.text.trim(), ...(speaker ? { speaker } : {}), words: segWords });
        words.push(...segWords);
      }
    }
  } else {
    throw new Error('JSON transcript must contain a "words" array (or "segments" array)');
  }

  words.sort((a, b) => a.start - b.start || a.end - b.end);

  if (segments.length === 0 && words.length > 0) {
    // Synthesize sentence/speaker segments when only flat words were supplied
    let current: TranscriptWord[] = [];
    const flush = () => {
      if (!current.length) return;
      segments.push({
        start: current[0].start,
        end: current[current.length - 1].end,
        text: joinWordsForDisplay(current),
        ...(current[0].speaker ? { speaker: current[0].speaker } : {}),
        words: current,
      });
      current = [];
    };
    for (const w of words) {
      const prev = current[current.length - 1];
      if (prev && (prev.speaker !== w.speaker || w.start - prev.end > 1.2 || /[.!?。！？]$/.test(prev.text))) {
        flush();
      }
      current.push(w);
    }
    flush();
  }

  return { format: 'json', ...(language ? { language } : {}), words, segments };
}

/** Join tokens cleanly: spaces between Latin words, no extra spaces between adjacent CJK tokens. */
export function joinWordsForDisplay(words: ReadonlyArray<{ text: string }>): string {
  let out = '';
  for (const w of words) {
    const t = w.text.trim();
    if (!t) continue;
    if (!out) {
      out = t;
      continue;
    }
    const prevCh = out[out.length - 1];
    const nextCh = t[0];
    const bothCjk = CJK_RE.test(prevCh) && CJK_RE.test(nextCh);
    const nextPunct = /^[,.;:!?，。！？；：、)]/.test(nextCh);
    out += bothCjk || nextPunct ? t : ' ' + t;
  }
  return out;
}

export function detectTranscriptFormat(content: string, filename?: string): 'srt' | 'vtt' | 'json' {
  if (filename) {
    const lower = filename.toLowerCase();
    if (lower.endsWith('.json')) return 'json';
    if (lower.endsWith('.vtt')) return 'vtt';
    if (lower.endsWith('.srt')) return 'srt';
  }
  const trimmed = content.replace(/^\uFEFF/, '').trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 'json';
  if (/^WEBVTT\b/i.test(trimmed)) return 'vtt';
  return 'srt';
}

export function parseTranscript(content: string, format: 'srt' | 'vtt' | 'json' | 'auto' = 'auto', filename?: string): Transcript {
  const resolved = format === 'auto' ? detectTranscriptFormat(content, filename) : format;
  if (resolved === 'json') return parseTranscriptJson(content);
  if (resolved === 'vtt') return parseVtt(content);
  return parseSrt(content);
}
