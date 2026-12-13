import type {
  CollectionWithStats,
  MasteryStatus,
  StudyCollection,
  StudyItem,
  WordItemPayload,
} from '../models/study-item';
import type { PlaybackScript, PlaybackStep } from '../models/playback-script';
import type {
  AudioSourceKind,
  DailyStudyStats,
  ListeningSessionConfig,
  LoopMode,
  PlayAudioCommand,
  PlaybackSnapshot,
  SessionFilter,
} from '../models/session';
import type { AppSettings, FloatingMode, TtsEngineKind } from '../models/settings';
import type { CatalogFetchResult, InstallPackResult } from '../models/catalog';

export const IPC_CHANNELS = {
  // Playback
  PLAYBACK_GET_SNAPSHOT: 'playback:get-snapshot',
  PLAYBACK_START_SESSION: 'playback:start-session',
  PLAYBACK_QUICK_RESUME: 'playback:quick-resume',
  PLAYBACK_PREVIEW_SCRIPT: 'playback:preview-script',
  PLAYBACK_TOGGLE_PLAY: 'playback:toggle-play',
  PLAYBACK_PAUSE: 'playback:pause',
  PLAYBACK_RESUME: 'playback:resume',
  PLAYBACK_STOP: 'playback:stop',
  PLAYBACK_NEXT: 'playback:next',
  PLAYBACK_PREV: 'playback:prev',
  PLAYBACK_NEXT_GROUP: 'playback:next-group',
  PLAYBACK_PREV_GROUP: 'playback:prev-group',
  PLAYBACK_REPLAY_ITEM: 'playback:replay-item',
  PLAYBACK_SET_LOOP_MODE: 'playback:set-loop-mode',
  PLAYBACK_SET_RATE: 'playback:set-rate',
  PLAYBACK_SWITCH_SCRIPT: 'playback:switch-script',
  PLAYBACK_SET_BLIND_MODE: 'playback:set-blind-mode',
  PLAYBACK_MARK_CURRENT: 'playback:mark-current',
  PLAYBACK_SNAPSHOT_UPDATED: 'playback:snapshot-updated',

  // Audio Host (Main <-> FloatingWindow AudioPlayerHost)
  AUDIO_PLAY_SEGMENT: 'audio:play-segment',
  AUDIO_PAUSE: 'audio:pause',
  AUDIO_RESUME: 'audio:resume',
  AUDIO_STOP: 'audio:stop',
  AUDIO_SET_RATE: 'audio:set-rate',
  AUDIO_SEGMENT_ENDED: 'audio:segment-ended',
  AUDIO_SEGMENT_ERROR: 'audio:segment-error',
  AUDIO_GET_CACHE_STATS: 'audio:get-cache-stats',
  AUDIO_CLEAR_CACHE: 'audio:clear-cache',
  AUDIO_PREVIEW_VOICE: 'audio:preview-voice',
  AUDIO_WARMUP_GROUP: 'audio:warmup-group',
  AUDIO_CANCEL_WARMUP: 'audio:cancel-warmup',
  AUDIO_WARMUP_PROGRESS: 'audio:warmup-progress',

  // Wordbooks & Study Items
  WORDBOOK_LIST: 'wordbook:list',
  WORDBOOK_CREATE: 'wordbook:create',
  WORDBOOK_UPDATE: 'wordbook:update',
  WORDBOOK_DELETE: 'wordbook:delete',
  WORDBOOK_SET_GROUP: 'wordbook:set-group',
  ITEM_LIST: 'item:list',
  ITEM_CREATE: 'item:create',
  ITEM_UPDATE: 'item:update',
  ITEM_DELETE: 'item:delete',
  ITEM_BULK_IMPORT: 'item:bulk-import',
  ITEM_UPDATE_MASTERY: 'item:update-mastery',
  ITEM_RESET_MASTERY: 'item:reset-mastery',

  // Playback Scripts
  SCRIPT_LIST: 'script:list',
  SCRIPT_SAVE: 'script:save',
  SCRIPT_CLONE: 'script:clone',
  SCRIPT_DELETE: 'script:delete',

  // Window & Floating Controls
  WINDOW_SHOW_FLOATING: 'window:show-floating',
  WINDOW_HIDE_FLOATING: 'window:hide-floating',
  WINDOW_SET_FLOATING_MODE: 'window:set-floating-mode',
  WINDOW_SET_FLOATING_OPACITY: 'window:set-floating-opacity',
  WINDOW_SET_FLOATING_POPOVER: 'window:set-floating-popover',
  WINDOW_SHOW_MAIN: 'window:show-main',

  // Settings & Stats
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  STATS_GET_DAILY: 'stats:get-daily',

  // Online Wordbook Hub (Catalog)
  CATALOG_FETCH: 'catalog:fetch',
  CATALOG_INSTALL_PACK: 'catalog:install-pack',
  CATALOG_OPEN_REPO: 'catalog:open-repo',
} as const;

export interface ImportWordsResult {
  importedCount: number;
  skippedCount: number;
  errors: string[];
}

export interface VoicePreviewRequest {
  engine: TtsEngineKind;
  voice: string;
  language: 'en-US' | 'en-GB' | 'zh-CN';
  text: string;
}

export interface VoicePreviewResult {
  source: Exclude<AudioSourceKind, 'silence'>;
  voiceName: string;
}

export interface WarmupProgress {
  completedItems: number;
  totalItems: number;
  completedSegments: number;
  totalSegments: number;
  currentTerm: string;
  cachedHits: number;
  synthesizedCount: number;
  fallbackCount: number;
  done: boolean;
  cancelled: boolean;
}

export interface AudioCacheStats {
  fileCount: number;
  totalBytes: number;
  cacheDir: string;
}

export interface ElsApi {
  playback: {
    getSnapshot: () => Promise<PlaybackSnapshot>;
    startSession: (config: ListeningSessionConfig, openFloating?: boolean) => Promise<PlaybackSnapshot>;
    quickResumeLast: (openFloating?: boolean) => Promise<PlaybackSnapshot>;
    previewScript: (steps: PlaybackStep[], sampleWord?: WordItemPayload) => Promise<void>;
    togglePlay: () => Promise<void>;
    pause: () => Promise<void>;
    resume: () => Promise<void>;
    stop: () => Promise<void>;
    next: () => Promise<void>;
    prev: () => Promise<void>;
    nextGroup: () => Promise<PlaybackSnapshot | null>;
    prevGroup: () => Promise<PlaybackSnapshot | null>;
    replayItem: () => Promise<void>;
    setLoopMode: (mode: LoopMode) => Promise<void>;
    setRate: (rate: number) => Promise<void>;
    switchScript: (scriptId: string) => Promise<void>;
    setBlindMode: (enabled: boolean) => Promise<void>;
    markCurrent: (patch: { masteryStatus?: MasteryStatus; isStarred?: boolean }) => Promise<void>;
    onSnapshotUpdated: (cb: (snapshot: PlaybackSnapshot) => void) => () => void;
  };
  audioHost: {
    onPlaySegment: (cb: (cmd: PlayAudioCommand) => void) => () => void;
    onPause: (cb: () => void) => () => void;
    onResume: (cb: () => void) => () => void;
    onStop: (cb: () => void) => () => void;
    onSetRate: (cb: (rate: number) => void) => () => void;
    notifyEnded: (epoch: number, segmentId: string) => void;
    notifyError: (epoch: number, segmentId: string, message: string) => void;
    getCacheStats: () => Promise<AudioCacheStats>;
    clearCache: () => Promise<AudioCacheStats>;
    previewVoice: (req: VoicePreviewRequest) => Promise<VoicePreviewResult>;
    warmupGroup: (config: ListeningSessionConfig) => Promise<WarmupProgress>;
    cancelWarmup: () => Promise<void>;
    onWarmupProgress: (cb: (progress: WarmupProgress) => void) => () => void;
  };
  wordbooks: {
    list: () => Promise<CollectionWithStats[]>;
    create: (input: { name: string; description: string }) => Promise<StudyCollection>;
    update: (id: string, patch: { name?: string; description?: string }) => Promise<StudyCollection>;
    delete: (id: string) => Promise<void>;
    setCurrentGroup: (collectionId: string, groupIndex: number) => Promise<void>;
    listItems: (collectionId: string, filter?: SessionFilter) => Promise<StudyItem[]>;
    createWord: (collectionId: string, payload: WordItemPayload) => Promise<StudyItem>;
    updateWord: (itemId: string, payload: WordItemPayload) => Promise<StudyItem>;
    deleteItem: (itemId: string) => Promise<void>;
    bulkImport: (collectionId: string, rawText: string, format: 'auto' | 'json' | 'csv' | 'text') => Promise<ImportWordsResult>;
    updateMastery: (itemId: string, patch: { masteryStatus?: MasteryStatus; isStarred?: boolean }) => Promise<StudyItem>;
    resetCollectionMastery: (collectionId: string) => Promise<void>;
  };
  scripts: {
    list: () => Promise<PlaybackScript[]>;
    save: (script: Omit<PlaybackScript, 'createdAt' | 'updatedAt'>) => Promise<PlaybackScript>;
    clone: (sourceId: string, newName?: string) => Promise<PlaybackScript>;
    delete: (id: string) => Promise<void>;
  };
  window: {
    showFloating: () => Promise<void>;
    hideFloating: () => Promise<void>;
    setFloatingMode: (mode: FloatingMode) => Promise<void>;
    setFloatingOpacity: (opacity: number) => Promise<void>;
    setFloatingPopover: (expanded: boolean) => Promise<void>;
    showMain: () => Promise<void>;
  };
  settings: {
    get: () => Promise<AppSettings>;
    update: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  };
  stats: {
    getDaily: () => Promise<DailyStudyStats>;
  };
  catalog: {
    fetch: (forceRefresh?: boolean) => Promise<CatalogFetchResult>;
    installPack: (packId: string) => Promise<InstallPackResult>;
    openContributeRepo: () => Promise<void>;
  };
}
