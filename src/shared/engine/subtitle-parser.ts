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

/**
 * Parse whisper.cpp JSON output (`whisper-cli -oj`).
 */
export function parseWhisperJson(rawJson: string): RawSubtitleCue[] {
  const parsed = JSON.parse(rawJson) as {
    transcription?: Array<{
      timestamps?: { from?: string; to?: string };
      offsets?: { from?: number; to?: number };
      text?: string;
    }>;
  };

  const list = parsed.transcription ?? [];
  const cues: RawSubtitleCue[] = [];

  for (const entry of list) {
    const text = cleanSubtitleText(String(entry.text ?? ''));
    if (!text) continue;
    if (/^[\[(（【][^\]）)】]{1,24}[\])）】]$/.test(text)) continue;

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

function endsWithSentencePunctuation(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  // Ignore common abbreviations like "Mr.", "Dr.", "U.S.", "e.g."
  if (/(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e)\.$/i.test(trimmed)) {
    return false;
  }
  return /[.?!。？！]["'”’)\]]*$/.test(trimmed);
}

function startsNewSpeakerTurn(text: string): boolean {
  return /^(?:[-–—]\s+|>>\s*|[A-Z][a-zA-Z0-9 ]{0,18}:\s+)/.test(text.trim());
}

/**
 * Merge fragmented subtitle cues into natural, complete sentences suitable for
 * sentence-by-sentence intensive listening.
 */
export function mergeCuesIntoSentences(
  cues: RawSubtitleCue[],
  options?: SentenceMergeOptions,
): RawSubtitleCue[] {
  if (cues.length === 0) return [];

  const maxGapMs = options?.maxGapMs ?? 650;
  const maxDurationMs = options?.maxDurationMs ?? 13_000;
  const maxChars = options?.maxChars ?? 220;

  const merged: RawSubtitleCue[] = [];
  let current: RawSubtitleCue = { ...cues[0] };

  for (let i = 1; i < cues.length; i++) {
    const next = cues[i];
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
