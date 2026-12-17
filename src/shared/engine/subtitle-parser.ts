import type { ChunkItemPayload } from '../models/study-item';

export interface RawSubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface SentenceMergeOptions {
  maxGapMs?: number;
  maxDurationMs?: number;
  maxChars?: number;
}

const TIMESTAMP_RE =
  /(\d{1,2}:)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d{1,2}:)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;

function parseTimestampParts(
  hoursPart: string | undefined,
  minutesStr: string,
  secondsStr: string,
  millisStr: string,
): number {
  const hours = hoursPart ? Number(hoursPart.replace(':', '')) : 0;
  const minutes = Number(minutesStr);
  const seconds = Number(secondsStr);
  const millis = Number(millisStr.padEnd(3, '0').slice(0, 3));
  return Math.max(0, Math.round(((hours * 3600 + minutes * 60 + seconds) * 1000) + millis));
}

export function cleanSubtitleText(raw: string): string {
  return raw
    .replace(/\{\\[^}]*\}/g, '') // Strip ASS/SSA style tags like {\an8}
    .replace(/<[^>]+>/g, '') // Strip HTML/WebVTT tags like <i>, <c.color>
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parse both SRT and WebVTT subtitle content into millisecond-accurate cues.
 */
export function parseSrtOrVtt(raw: string): RawSubtitleCue[] {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: RawSubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    // Skip WebVTT header / NOTE / STYLE / REGION blocks
    if (/^(WEBVTT|NOTE|STYLE|REGION)\b/i.test(lines[0])) continue;

    const tsLineIndex = lines.findIndex((l) => TIMESTAMP_RE.test(l));
    if (tsLineIndex < 0) continue;

    const match = lines[tsLineIndex].match(TIMESTAMP_RE);
    if (!match) continue;

    const startMs = parseTimestampParts(match[1], match[2], match[3], match[4]);
    const endMs = parseTimestampParts(match[5], match[6], match[7], match[8]);
    const text = cleanSubtitleText(lines.slice(tsLineIndex + 1).join(' '));

    if (!text || endMs <= startMs) continue;
    // Ignore pure sound-effect markers like [Music] or (Applause)
    if (/^[\[(（【][^\]）)】]{1,24}[\])）】]$/.test(text)) continue;

    cues.push({ startMs, endMs, text });
  }

  return cues.sort((a, b) => a.startMs - b.startMs);
}

const ABBREVIATION_END_RE =
  /(?:^|[\s([{"'“‘])(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|U\.S|U\.K|a\.m|p\.m|No|Fig|Inc|Ltd|Co|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.$/i;

const SPECIAL_WHISPER_TOKEN_RE = /^\[_[^\]]+\]$/;
const SOUND_EFFECT_RE = /^[\[(（【♪][^\]）)】♪]{1,32}[\])）】♪]$/;
const CLOSING_PUNCT_ONLY_RE = /^["'”’)\]]+$/;
const ATTACH_PUNCT_EVEN_IF_SPACED_RE = /^[.,?!;:。？！，；：”’)\]]+$/;
const CLAUSE_STARTERS = new Set([
  'and',
  'but',
  'so',
  'because',
  'which',
  'while',
  'when',
  'that',
  'then',
  'although',
  'though',
  'however',
  'where',
]);

interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

interface WhisperJsonToken {
  text?: string;
  offsets?: { from?: number; to?: number };
}

interface WhisperJsonEntry {
  timestamps?: { from?: string; to?: string };
  offsets?: { from?: number; to?: number };
  text?: string;
  tokens?: WhisperJsonToken[];
}

function endsWithSentencePunctuation(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (ABBREVIATION_END_RE.test(trimmed)) return false;
  // Don't treat bare ellipsis alone unless handled explicitly; standard . ? ! 。 ？ ！ end sentences
  if (/\.\.\.["'”’)\]]*$/.test(trimmed)) return false;
  return /[.?!。？！]["'”’)\]]*$/.test(trimmed);
}

function endsWithSoftPausePunctuation(text: string): boolean {
  return /[,;:，；：—–-]["'”’)\]]*$/.test(text.trim());
}

function startsNewSpeakerTurn(text: string): boolean {
  return /^(?:[-–—]\s+|>>\s*|[A-Z][a-zA-Z0-9 ]{0,18}:\s+)/.test(text.trim());
}

function spokenWeight(text: string): number {
  const core = text.replace(/\s+/g, '').length;
  const pauseBonus = (text.match(/[,;:，；：]/g)?.length ?? 0) * 2;
  return Math.max(1, core + pauseBonus);
}

/**
 * Split a cue that packs multiple sentences into individual sentence cues,
 * distributing timestamps proportionally across its span.
 */
export function splitCueAtSentenceBoundaries(cue: RawSubtitleCue): RawSubtitleCue[] {
  const text = cleanSubtitleText(cue.text);
  if (!text) return [];

  const parts: string[] = [];
  let startIdx = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== '.' && ch !== '?' && ch !== '!' && ch !== '。' && ch !== '？' && ch !== '！') {
      continue;
    }

    // Skip ellipsis "..."
    if (ch === '.' && (text[i + 1] === '.' || text[i - 1] === '.')) {
      continue;
    }
    // Skip decimals / version numbers like 3.5 or v1.2
    if (ch === '.' && /\d/.test(text[i - 1] ?? '') && /\d/.test(text[i + 1] ?? '')) {
      continue;
    }

    // Consume trailing closing quotes/brackets immediately attached to punctuation
    let endIdx = i + 1;
    while (endIdx < text.length && /["'”’)\]]/.test(text[endIdx])) {
      endIdx += 1;
    }

    // For ASCII punctuation, require whitespace (or end-of-string) after it
    const isCjkPunct = ch === '。' || ch === '？' || ch === '！';
    if (!isCjkPunct && endIdx < text.length && !/\s/.test(text[endIdx])) {
      continue;
    }

    const candidate = text.slice(startIdx, endIdx).trim();
    if (!candidate) continue;
    if (ch === '.' && ABBREVIATION_END_RE.test(candidate)) {
      continue;
    }

    parts.push(candidate);
    // Advance past whitespace to start of next sentence
    while (endIdx < text.length && /\s/.test(text[endIdx])) {
      endIdx += 1;
    }
    startIdx = endIdx;
    i = endIdx - 1;
  }

  const tail = text.slice(startIdx).trim();
  if (tail) {
    parts.push(tail);
  }

  if (parts.length <= 1) {
    return [{ startMs: cue.startMs, endMs: cue.endMs, text }];
  }

  const totalDuration = Math.max(200, cue.endMs - cue.startMs);
  const weights = parts.map(spokenWeight);
  const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;

  const result: RawSubtitleCue[] = [];
  let cursorMs = cue.startMs;

  for (let i = 0; i < parts.length; i++) {
    const isLast = i === parts.length - 1;
    const sliceMs = isLast
      ? cue.endMs - cursorMs
      : Math.max(120, Math.round((weights[i] / totalWeight) * totalDuration));
    const segEnd = isLast ? cue.endMs : Math.min(cue.endMs, cursorMs + sliceMs);
    result.push({
      startMs: Math.round(cursorMs),
      endMs: Math.max(Math.round(cursorMs) + 120, Math.round(segEnd)),
      text: parts[i],
    });
    cursorMs = segEnd;
  }

  return result;
}

function buildWordsFromWhisperEntries(entries: WhisperJsonEntry[]): TimedWord[] {
  const words: TimedWord[] = [];

  for (const entry of entries) {
    const segText = cleanSubtitleText(String(entry.text ?? ''));
    if (!segText || SOUND_EFFECT_RE.test(segText)) continue;

    let segStart = entry.offsets?.from;
    let segEnd = entry.offsets?.to;
    if (typeof segStart !== 'number' || typeof segEnd !== 'number') {
      const fromStr = entry.timestamps?.from ?? '';
      const toStr = entry.timestamps?.to ?? '';
      const m = `${fromStr} --> ${toStr}`.match(TIMESTAMP_RE);
      if (!m) continue;
      segStart = parseTimestampParts(m[1], m[2], m[3], m[4]);
      segEnd = parseTimestampParts(m[5], m[6], m[7], m[8]);
    }
    if (segEnd <= segStart) continue;

    const rawTokens = (entry.tokens ?? []).filter((t) => {
      const raw = String(t.text ?? '');
      const trimmed = raw.trim();
      if (!trimmed) return false;
      if (SPECIAL_WHISPER_TOKEN_RE.test(trimmed)) return false;
      if (SOUND_EFFECT_RE.test(trimmed)) return false;
      return true;
    });

    if (rawTokens.length === 0) continue;

    const segWords: TimedWord[] = [];
    for (const tok of rawTokens) {
      const raw = String(tok.text ?? '');
      const trimmed = raw.trim();
      if (!trimmed) continue;

      const rawFrom = typeof tok.offsets?.from === 'number' ? tok.offsets.from : segStart;
      const rawTo = typeof tok.offsets?.to === 'number' ? tok.offsets.to : rawFrom;
      const startMs = Math.max(segStart, Math.min(segEnd, Math.round(rawFrom)));
      const endMs = Math.max(startMs, Math.min(segEnd, Math.round(rawTo)));

      const startsWithSpace = /^\s/.test(raw);
      const isPunctAttach = ATTACH_PUNCT_EVEN_IF_SPACED_RE.test(trimmed);

      if (segWords.length > 0 && (!startsWithSpace || isPunctAttach)) {
        const prev = segWords[segWords.length - 1];
        prev.text += trimmed;
        prev.endMs = Math.max(prev.endMs, endMs);
      } else {
        segWords.push({ text: trimmed, startMs, endMs });
      }
    }

    // Ensure monotonic timestamps inside segment (handles any zero-width token artifacts)
    const segSpan = Math.max(1, segEnd - segStart);
    const hasVaryingTimestamps =
      segWords.length <= 1 ||
      segWords.some((w, idx) => idx > 0 && w.startMs > segWords[0].startMs);

    if (!hasVaryingTimestamps && segWords.length > 1) {
      const weights = segWords.map((w) => spokenWeight(w.text));
      const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
      let cursor = segStart;
      for (let i = 0; i < segWords.length; i++) {
        const nextCursor =
          i === segWords.length - 1
            ? segEnd
            : Math.min(segEnd, cursor + Math.round((weights[i] / totalWeight) * segSpan));
        segWords[i].startMs = cursor;
        segWords[i].endMs = Math.max(cursor, nextCursor);
        cursor = nextCursor;
      }
    } else {
      for (let i = 0; i < segWords.length; i++) {
        if (i > 0 && segWords[i].startMs < segWords[i - 1].startMs) {
          segWords[i].startMs = segWords[i - 1].endMs;
        }
        if (segWords[i].endMs < segWords[i].startMs) {
          segWords[i].endMs = segWords[i].startMs;
        }
      }
    }

    for (const w of segWords) {
      // If the very first token of this segment is bare punctuation/subword continuing previous word
      if (words.length > 0 && CLOSING_PUNCT_ONLY_RE.test(w.text)) {
        words[words.length - 1].text += w.text;
        words[words.length - 1].endMs = Math.max(words[words.length - 1].endMs, w.endMs);
      } else {
        words.push(w);
      }
    }
  }

  return words;
}

function findBestSoftBreakIndex(words: TimedWord[]): number {
  const minPrefix = 4;
  const maxIdx = words.length - 3;
  if (maxIdx < minPrefix) return -1;

  // 1. Prefer last comma / semicolon / colon / dash
  for (let i = maxIdx; i >= minPrefix; i--) {
    if (endsWithSoftPausePunctuation(words[i].text)) {
      return i;
    }
  }

  // 2. Prefer longest audible inter-word pause >= 260ms
  let bestGapIdx = -1;
  let bestGapMs = 260;
  for (let i = minPrefix; i <= maxIdx; i++) {
    const gap = words[i + 1].startMs - words[i].endMs;
    if (gap > bestGapMs) {
      bestGapMs = gap;
      bestGapIdx = i;
    }
  }
  if (bestGapIdx >= 0) return bestGapIdx;

  // 3. Prefer breaking right before a conjunction / clause starter
  for (let i = maxIdx; i >= minPrefix; i--) {
    const nextLower = words[i + 1].text.replace(/[^a-z]/gi, '').toLowerCase();
    if (CLAUSE_STARTERS.has(nextLower)) {
      return i;
    }
  }

  return maxIdx;
}

function segmentTimedWordsIntoSentences(words: TimedWord[]): RawSubtitleCue[] {
  if (words.length === 0) return [];

  const PAUSE_SPLIT_MS = 1000;
  const MAX_RUNON_CHARS = 128;
  const MAX_RUNON_DURATION_MS = 8_500;

  const rawCues: RawSubtitleCue[] = [];
  let buf: TimedWord[] = [];

  const flushSlice = (slice: TimedWord[]): void => {
    if (slice.length === 0) return;
    const text = cleanSubtitleText(slice.map((w) => w.text).join(' '));
    if (!text || SOUND_EFFECT_RE.test(text)) return;
    const startMs = Math.max(0, slice[0].startMs);
    const endMs = Math.max(startMs + 200, slice[slice.length - 1].endMs);
    rawCues.push({ startMs, endMs, text });
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = words[i + 1];

    if (buf.length > 0) {
      const prev = buf[buf.length - 1];
      const gapMs = w.startMs - prev.endMs;
      if (gapMs >= PAUSE_SPLIT_MS && buf.length >= 3) {
        flushSlice(buf);
        buf = [];
      }
    }

    buf.push(w);

    // Wait if next token is a standalone closing quote/bracket
    if (next && CLOSING_PUNCT_ONLY_RE.test(next.text)) {
      continue;
    }

    // 1. Flush immediately on true sentence-ending punctuation (. ? ! 。 ？ ！)
    if (endsWithSentencePunctuation(w.text)) {
      flushSlice(buf);
      buf = [];
      continue;
    }

    // 2. Ellipsis ends sentence when sentence already has substance and next starts anew or pauses
    if (
      /\.\.\.["'”’)\]]*$/.test(w.text) &&
      buf.length >= 4 &&
      (!next || /^[A-Z]/.test(next.text) || next.startMs - w.endMs >= 400)
    ) {
      flushSlice(buf);
      buf = [];
      continue;
    }

    // 3. Soft safety cap for long unpunctuated run-on speech (break at comma/pause/conjunction)
    const curTextLen = buf.reduce((acc, item) => acc + item.text.length + 1, 0);
    const curDurationMs = buf[buf.length - 1].endMs - buf[0].startMs;
    if (buf.length >= 8 && (curTextLen >= MAX_RUNON_CHARS || curDurationMs >= MAX_RUNON_DURATION_MS)) {
      const splitIdx = findBestSoftBreakIndex(buf);
      if (splitIdx >= 0) {
        flushSlice(buf.slice(0, splitIdx + 1));
        buf = buf.slice(splitIdx + 1);
      }
    }
  }

  flushSlice(buf);

  // Add gentle non-overlapping breath padding so A-B loop playback never clips start/end consonants
  return rawCues.map((cue, idx) => {
    const prevEnd = idx > 0 ? rawCues[idx - 1].endMs : 0;
    const nextStart = idx < rawCues.length - 1 ? rawCues[idx + 1].startMs : Number.MAX_SAFE_INTEGER;
    const paddedStart = Math.max(prevEnd, Math.max(0, cue.startMs - 40));
    const paddedEnd = Math.min(nextStart, cue.endMs + 60);
    return {
      startMs: Math.round(paddedStart),
      endMs: Math.max(Math.round(paddedStart) + 200, Math.round(paddedEnd)),
      text: cue.text,
    };
  });
}

/**
 * Parse whisper.cpp JSON output (`whisper-cli -ojf` token-level or legacy `-oj` segment-level).
 * When full token timestamps are present, re-segments directly into exact sentence-level cues
 * so multi-sentence blocks and mid-sentence breaks ("...You can | see here...") are eliminated.
 */
export function parseWhisperJson(rawJson: string): RawSubtitleCue[] {
  const parsed = JSON.parse(rawJson) as {
    transcription?: WhisperJsonEntry[];
  };

  const list = parsed.transcription ?? [];
  const hasTokenTimestamps = list.some(
    (entry) => Array.isArray(entry.tokens) && entry.tokens.length > 0,
  );

  if (hasTokenTimestamps) {
    const words = buildWordsFromWhisperEntries(list);
    if (words.length > 0) {
      return segmentTimedWordsIntoSentences(words);
    }
  }

  const cues: RawSubtitleCue[] = [];

  for (const entry of list) {
    const text = cleanSubtitleText(String(entry.text ?? ''));
    if (!text) continue;
    if (SOUND_EFFECT_RE.test(text)) continue;

    let startMs = entry.offsets?.from;
    let endMs = entry.offsets?.to;

    if (typeof startMs !== 'number' || typeof endMs !== 'number') {
      const fromStr = entry.timestamps?.from ?? '';
      const toStr = entry.timestamps?.to ?? '';
      const m = `${fromStr} --> ${toStr}`.match(TIMESTAMP_RE);
      if (!m) continue;
      startMs = parseTimestampParts(m[1], m[2], m[3], m[4]);
      endMs = parseTimestampParts(m[5], m[6], m[7], m[8]);
    }

    if (endMs <= startMs) continue;
    cues.push({ startMs: Math.max(0, Math.round(startMs)), endMs: Math.round(endMs), text });
  }

  return cues.sort((a, b) => a.startMs - b.startMs);
}

/**
 * Normalize cues into natural, complete sentences suitable for sentence-by-sentence
 * intensive listening: first splits any multi-sentence blocks at punctuation boundaries,
 * then heals incomplete fragments split across adjacent cues.
 */
export function mergeCuesIntoSentences(
  cues: RawSubtitleCue[],
  options?: SentenceMergeOptions,
): RawSubtitleCue[] {
  if (cues.length === 0) return [];

  const maxGapMs = options?.maxGapMs ?? 750;
  const maxDurationMs = options?.maxDurationMs ?? 9_500;
  const maxChars = options?.maxChars ?? 155;

  // Step 1: Split any multi-sentence cues so dangling tail fragments ("...You can")
  // are separated from earlier complete sentences and can cleanly merge forward.
  const expanded: RawSubtitleCue[] = [];
  for (const cue of cues) {
    expanded.push(...splitCueAtSentenceBoundaries(cue));
  }
  if (expanded.length === 0) return [];

  // Step 2: Merge fragmented cues until sentence punctuation, speaker change, or safety limits.
  const merged: RawSubtitleCue[] = [];
  let current: RawSubtitleCue = { ...expanded[0] };

  for (let i = 1; i < expanded.length; i++) {
    const next = expanded[i];
    // Deduplicate identical consecutive rolling captions
    if (
      next.text.toLowerCase() === current.text.toLowerCase() &&
      next.startMs - current.endMs < 500
    ) {
      current.endMs = Math.max(current.endMs, next.endMs);
      continue;
    }

    const gapMs = next.startMs - current.endMs;
    const combinedDuration = next.endMs - current.startMs;
    const combinedText = `${current.text} ${next.text}`.replace(/\s+/g, ' ').trim();

    const shouldMerge =
      !endsWithSentencePunctuation(current.text) &&
      !startsNewSpeakerTurn(next.text) &&
      gapMs <= maxGapMs &&
      combinedDuration <= maxDurationMs &&
      combinedText.length <= maxChars;

    if (shouldMerge) {
      current = {
        startMs: current.startMs,
        endMs: Math.max(current.endMs, next.endMs),
        text: combinedText,
      };
    } else {
      merged.push(current);
      current = { ...next };
    }
  }

  merged.push(current);
  return merged;
}

export function cuesToChunkPayloads(
  mediaSourceId: string,
  cues: RawSubtitleCue[],
): ChunkItemPayload[] {
  return cues.map((cue) => ({
    mediaSourceId,
    startMs: Math.max(0, Math.round(cue.startMs)),
    endMs: Math.max(Math.round(cue.startMs) + 200, Math.round(cue.endMs)),
    transcript: cue.text.trim(),
    translationZh: undefined,
    linkingNotes: [],
    tags: [],
  }));
}

export function formatMsDisplay(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const totalSec = Math.floor(safe / 1000);
  const tenths = Math.floor((safe % 1000) / 100);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function formatSrtTimestamp(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const hours = Math.floor(safe / 3_600_000);
  const mins = Math.floor((safe % 3_600_000) / 60_000);
  const secs = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis).padStart(3, '0')}`;
}

export function exportChunksToSrt(chunks: ChunkItemPayload[], includeTranslation = true): string {
  return chunks
    .map((chunk, idx) => {
      const lines = [
        String(idx + 1),
        `${formatSrtTimestamp(chunk.startMs)} --> ${formatSrtTimestamp(chunk.endMs)}`,
        chunk.transcript.trim(),
      ];
      if (includeTranslation && chunk.translationZh?.trim()) {
        lines.push(chunk.translationZh.trim());
      }
      return lines.join('\n');
    })
    .join('\n\n');
}
