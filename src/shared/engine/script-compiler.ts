import { isWordStudyItem, type StudyItem } from '../models/study-item';
import { WORD_STEP_META, type EnglishAccent, type PlaybackScript, type PlaybackStep } from '../models/playback-script';
import type { AudioSegment } from '../models/session';
import type { VoiceSettings } from '../models/settings';

function clampRate(rate: number): number {
  return Math.max(0.5, Math.min(2.0, Number(rate.toFixed(2))));
}

function clampRepeat(repeat: number): number {
  return Math.max(1, Math.min(10, Math.floor(repeat || 1)));
}

function clampDuration(ms: number | undefined, fallback = 500): number {
  if (ms === undefined || Number.isNaN(ms)) return fallback;
  return Math.max(0, Math.min(10000, Math.floor(ms)));
}

function resolveEnglishVoice(
  accent: EnglishAccent | undefined,
  voices: VoiceSettings,
  usVoiceOverride?: string,
): {
  language: 'en-US' | 'en-GB';
  accent: EnglishAccent;
  voice: string;
} {
  const chosen: EnglishAccent = accent === 'en-GB' ? 'en-GB' : 'en-US';
  return {
    language: chosen,
    accent: chosen,
    voice: chosen === 'en-GB' ? voices.enGbVoice : usVoiceOverride || voices.enUsVoice,
  };
}

function buildSpellingText(term: string): string {
  const cleaned = term.trim();
  const letters = cleaned
    .split('')
    .map((ch) => {
      if (ch === ' ') return 'space';
      if (ch === '-') return 'hyphen';
      return ch;
    })
    .filter(Boolean);
  return letters.join(', ');
}

function resolveWordStepContent(
  step: PlaybackStep,
  item: Extract<StudyItem, { itemType: 'word' }>,
  voices: VoiceSettings,
  usVoiceOverride?: string,
): {
  text: string;
  displayText: string;
  stepLabel: string;
  language: 'en-US' | 'en-GB' | 'zh-CN';
  accent?: EnglishAccent;
  voice: string;
} | null {
  const { payload } = item;
  switch (step.kind) {
    case 'word_en': {
      const text = payload.term.trim();
      if (!text) return null;
      const v = resolveEnglishVoice(step.accent, voices, usVoiceOverride);
      const phonetic = v.accent === 'en-GB' ? payload.phoneticUk || payload.phoneticUs : payload.phoneticUs || payload.phoneticUk;
      return {
        text,
        displayText: phonetic ? `${text}  ${phonetic}` : text,
        stepLabel: v.accent === 'en-GB' ? '英音单词' : '美音单词',
        language: v.language,
        accent: v.accent,
        voice: v.voice,
      };
    }
    case 'spelling': {
      const text = payload.term.trim();
      if (!text) return null;
      const v = resolveEnglishVoice(step.accent, voices, usVoiceOverride);
      return {
        text: buildSpellingText(text),
        displayText: text.split('').join(' · '),
        stepLabel: '逐字母拼读',
        language: v.language,
        accent: v.accent,
        voice: v.voice,
      };
    }
    case 'meaning_zh': {
      const text = payload.meaningZh.trim();
      if (!text) return null;
      return {
        text,
        displayText: payload.partOfSpeech ? `${payload.partOfSpeech} ${text}` : text,
        stepLabel: '中文释义',
        language: 'zh-CN',
        voice: voices.zhCnVoice,
      };
    }
    case 'meaning_en': {
      const text = payload.meaningEn?.trim() ?? '';
      if (!text) return null;
      const v = resolveEnglishVoice(step.accent, voices, usVoiceOverride);
      return {
        text,
        displayText: text,
        stepLabel: '英文释义',
        language: v.language,
        accent: v.accent,
        voice: v.voice,
      };
    }
    case 'example_en': {
      const text = payload.exampleEn?.trim() ?? '';
      if (!text) return null;
      const v = resolveEnglishVoice(step.accent, voices, usVoiceOverride);
      return {
        text,
        displayText: text,
        stepLabel: v.accent === 'en-GB' ? '英音例句' : '英文例句',
        language: v.language,
        accent: v.accent,
        voice: v.voice,
      };
    }
    case 'example_zh': {
      const text = payload.exampleZh?.trim() ?? '';
      if (!text) return null;
      return {
        text,
        displayText: text,
        stepLabel: '例句翻译',
        language: 'zh-CN',
        voice: voices.zhCnVoice,
      };
    }
    case 'pause':
      return null;
  }
}

/**
 * Pure compiler converting a StudyItem + PlaybackScript into an ordered sequence
 * of executable AudioSegments (TTS utterances + explicit silence gaps).
 */
export function compileStudyItem(
  item: StudyItem,
  script: PlaybackScript,
  globalRate: number,
  voices: VoiceSettings,
  usVoiceOverride?: string,
): AudioSegment[] {
  const segments: AudioSegment[] = [];
  let seq = 0;

  if (!isWordStudyItem(item)) {
    // Reserved for P1 ChunkItem compilation (media_slice segments)
    return segments;
  }

  for (const step of script.steps) {
    if (!step.enabled) continue;

    if (step.kind === 'pause') {
      const durationMs = clampDuration(step.durationMs, WORD_STEP_META.pause.defaultDurationMs ?? 1000);
      if (durationMs > 0) {
        segments.push({
          id: `${item.id}:${step.id}:pause:${seq++}`,
          kind: 'silence',
          stepId: step.id,
          stepKind: 'pause',
          stepLabel: `停顿 ${(durationMs / 1000).toFixed(1)}s`,
          displayText: '回忆 / 默念跟读...',
          rate: 1.0,
          durationMs,
          repeatIndex: 1,
          repeatTotal: 1,
        });
      }
      continue;
    }

    const content = resolveWordStepContent(step, item, voices, usVoiceOverride);
    if (!content) continue;

    const repeatTotal = clampRepeat(step.repeat);
    const effectiveRate = clampRate(step.rate * globalRate);
    const pauseAfterMs = clampDuration(step.pauseAfterMs, 0);

    for (let r = 1; r <= repeatTotal; r++) {
      segments.push({
        id: `${item.id}:${step.id}:r${r}:${seq++}`,
        kind: 'tts',
        stepId: step.id,
        stepKind: step.kind,
        stepLabel: repeatTotal > 1 ? `${content.stepLabel} ${r}/${repeatTotal}` : content.stepLabel,
        displayText: content.displayText,
        text: content.text,
        language: content.language,
        accent: content.accent,
        voice: content.voice,
        rate: effectiveRate,
        repeatIndex: r,
        repeatTotal,
      });

      if (pauseAfterMs > 0) {
        segments.push({
          id: `${item.id}:${step.id}:gap${r}:${seq++}`,
          kind: 'silence',
          stepId: step.id,
          stepKind: step.kind,
          stepLabel: content.stepLabel,
          displayText: content.displayText,
          rate: 1.0,
          durationMs: pauseAfterMs,
          repeatIndex: r,
          repeatTotal,
        });
      }
    }
  }

  // Fallback: if all enabled steps produced nothing (e.g. only example steps enabled on a word without examples),
  // speak the word term once so the session never gets stuck in an empty loop.
  if (segments.length === 0 && item.payload.term.trim()) {
    const v = resolveEnglishVoice('en-US', voices, usVoiceOverride);
    segments.push({
      id: `${item.id}:fallback:0`,
      kind: 'tts',
      stepId: 'fallback',
      stepKind: 'word_en',
      stepLabel: '美音单词',
      displayText: item.payload.term.trim(),
      text: item.payload.term.trim(),
      language: v.language,
      accent: v.accent,
      voice: v.voice,
      rate: clampRate(globalRate),
      repeatIndex: 1,
      repeatTotal: 1,
    });
  }

  return segments;
}
