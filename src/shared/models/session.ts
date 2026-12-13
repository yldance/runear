import type { MasteryStatus, StudyItem } from './study-item';
import type { EnglishAccent, WordStepKind } from './playback-script';

export type SessionFilter = 'all' | 'unmastered' | 'hard' | 'starred';

export type SessionOrder = 'sequential' | 'random';

export type LoopMode = 'once' | 'loop_list' | 'loop_single';

export interface ListeningSessionConfig {
  collectionId: string;
  filter: SessionFilter;
  batchSize: number | 'all';
  order: SessionOrder;
  loopMode: LoopMode;
  repeatPerItem: number; // 1..10
  scriptId: string;
  globalRate: number; // 0.6..1.5
  hardWordBoost: boolean;
  blindMode: boolean;
  removeKnownFromLoop: boolean;
}

export type AudioSourceKind =
  | 'cache'
  | 'human-dict'
  | 'openai-tts'
  | 'edge-tts'
  | 'macos-say'
  | 'media-slice'
  | 'silence';

export interface AudioSegment {
  id: string;
  kind: 'tts' | 'silence' | 'media_slice';
  stepId: string;
  stepKind: WordStepKind;
  stepLabel: string;
  displayText: string;
  text?: string;
  language?: 'en-US' | 'en-GB' | 'zh-CN';
  accent?: EnglishAccent;
  voice?: string;
  rate: number;
  durationMs?: number;
  repeatIndex: number;
  repeatTotal: number;
}

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'finished';

export interface ActiveStepSummary {
  stepId: string;
  kind: WordStepKind;
  shortLabel: string;
  active: boolean;
  completed: boolean;
}

export interface PlaybackSnapshot {
  status: PlaybackStatus;
  sessionConfig: ListeningSessionConfig | null;
  collectionName: string;
  scriptId: string;
  scriptName: string;
  currentItem: StudyItem | null;
  currentIndex: number; // 0-based
  queueLength: number;
  currentItemRepeat: number; // 1-based
  totalItemRepeats: number;
  activeStepId: string | null;
  activeStepKind: WordStepKind | null;
  activeStepLabel: string;
  activeDisplayText: string;
  activeSteps: ActiveStepSummary[];
  activeSegmentIndex: number;
  totalSegments: number;
  loopMode: LoopMode;
  globalRate: number;
  blindMode: boolean;
  isBlindTemporarilyRevealed: boolean;
  audioSource: AudioSourceKind | null;
  activeHostName: string;
  lastError: string | null;
}

export interface DailyStudyStats {
  todayDate: string;
  todayListens: number;
  totalWords: number;
  knownWords: number;
  hardWords: number;
  starredWords: number;
  streakDays: number;
}

export interface PlayAudioCommand {
  epoch: number;
  segmentId: string;
  audioUrl: string;
  playbackRate: number;
}

export interface MarkItemRequest {
  itemId: string;
  masteryStatus?: MasteryStatus;
  isStarred?: boolean;
}
