import type { StudyItemType } from './study-item';

export type WordStepKind =
  | 'word_en'
  | 'spelling'
  | 'meaning_zh'
  | 'meaning_en'
  | 'example_en'
  | 'example_zh'
  | 'pause';

export type ChunkStepKind = 'chunk_audio' | 'chunk_zh' | 'pause';

export type PlaybackStepKind = WordStepKind | ChunkStepKind;

export type EnglishAccent = 'en-US' | 'en-GB';

export interface PlaybackStep {
  id: string;
  kind: PlaybackStepKind;
  enabled: boolean;
  repeat: number; // 1..5
  rate: number; // 0.6..1.5
  accent?: EnglishAccent;
  pauseAfterMs: number; // 0..5000
  durationMs?: number; // Used when kind === 'pause'
}

export interface PlaybackScript {
  id: string;
  name: string;
  description: string;
  itemType: StudyItemType;
  isBuiltin: boolean;
  steps: PlaybackStep[];
  createdAt: number;
  updatedAt: number;
}

export interface StepKindMeta {
  kind: PlaybackStepKind;
  label: string;
  shortLabel: string;
  description: string;
  supportsAccent: boolean;
  isPause: boolean;
  defaultPauseAfterMs: number;
  defaultDurationMs?: number;
}

export const WORD_STEP_META: Record<WordStepKind, StepKindMeta> = {
  word_en: {
    kind: 'word_en',
    label: '单词读音',
    shortLabel: '单词',
    description: '朗读当前英文单词（可选美音或英音）',
    supportsAccent: true,
    isPause: false,
    defaultPauseAfterMs: 450,
  },
  spelling: {
    kind: 'spelling',
    label: '逐字母拼读',
    shortLabel: '拼读',
    description: '逐个字母朗读拼写，强化拼写记忆',
    supportsAccent: true,
    isPause: false,
    defaultPauseAfterMs: 500,
  },
  meaning_zh: {
    kind: 'meaning_zh',
    label: '中文释义',
    shortLabel: '释义',
    description: '朗读核心中文含义',
    supportsAccent: false,
    isPause: false,
    defaultPauseAfterMs: 550,
  },
  meaning_en: {
    kind: 'meaning_en',
    label: '英文释义',
    shortLabel: '英释',
    description: '朗读英英解释（若词条包含英文释义）',
    supportsAccent: true,
    isPause: false,
    defaultPauseAfterMs: 600,
  },
  example_en: {
    kind: 'example_en',
    label: '英文例句',
    shortLabel: '例句',
    description: '朗读场景例句，训练语境听感',
    supportsAccent: true,
    isPause: false,
    defaultPauseAfterMs: 650,
  },
  example_zh: {
    kind: 'example_zh',
    label: '例句翻译',
    shortLabel: '句译',
    description: '朗读例句的中文翻译',
    supportsAccent: false,
    isPause: false,
    defaultPauseAfterMs: 600,
  },
  pause: {
    kind: 'pause',
    label: '静音停顿',
    shortLabel: '停顿',
    description: '留白静音，给大脑回忆释义或默念跟读的时间',
    supportsAccent: false,
    isPause: true,
    defaultPauseAfterMs: 0,
    defaultDurationMs: 1000,
  },
};

export const CHUNK_STEP_META: Record<ChunkStepKind, StepKindMeta> = {
  chunk_audio: {
    kind: 'chunk_audio',
    label: '视频原声切片',
    shortLabel: '原声',
    description: '播放视频/音频当前句子的真实原声片段（支持 0.65x~1.25x 无变调变速）',
    supportsAccent: false,
    isPause: false,
    defaultPauseAfterMs: 500,
  },
  chunk_zh: {
    kind: 'chunk_zh',
    label: '中文翻译朗读',
    shortLabel: '中译',
    description: '朗读当前句子的中文翻译（若已生成或填写中文翻译）',
    supportsAccent: false,
    isPause: false,
    defaultPauseAfterMs: 550,
  },
  pause: {
    kind: 'pause',
    label: '静音留白',
    shortLabel: '跟读',
    description: '留白静音，方便跟读模仿或回忆句意',
    supportsAccent: false,
    isPause: true,
    defaultPauseAfterMs: 0,
    defaultDurationMs: 1800,
  },
};

export const ALL_STEP_META: Record<PlaybackStepKind, StepKindMeta> = {
  ...WORD_STEP_META,
  ...CHUNK_STEP_META,
  pause: WORD_STEP_META.pause,
};

export function createDefaultStep(kind: PlaybackStepKind, id: string): PlaybackStep {
  const meta = ALL_STEP_META[kind];
  return {
    id,
    kind,
    enabled: true,
    repeat: 1,
    rate: 1.0,
    accent: meta.supportsAccent ? 'en-US' : undefined,
    pauseAfterMs: meta.defaultPauseAfterMs,
    durationMs: meta.defaultDurationMs,
  };
}
