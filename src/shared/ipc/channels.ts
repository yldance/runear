import type {
  ChunkItemPayload,
  ChunkStudyItem,
  CollectionKind,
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
import type {
  DeleteMediaResult,
  DownloaderRuntimeStatus,
  ImportMediaFromUrlRequest,
  ImportMediaFromUrlResult,
  ImportMediaRequest,
  ImportSubtitleRequest,
  MediaSource,
  MediaStorageStats,
  MediaTaskProgress,
  ResegmentMediaResult,
  SegmentationGranularity,
  SetStorageDirResult,
  TranscribeMediaRequest,
  WhisperModelId,
  WhisperRuntimeStatus,
  WordContextLookupResult,
} from '../models/media';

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
  AUDIO_KOKORO_GET_STATUS: 'audio:kokoro-get-status',
  AUDIO_KOKORO_PREPARE: 'audio:kokoro-prepare',
  AUDIO_KOKORO_STATUS: 'audio:kokoro-status',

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
  WINDOW_SET_FLOATING_CARD_SIZE: 'window:set-floating-card-size',
  WINDOW_SHOW_MAIN: 'window:show-main',
  WINDOW_QUIT_APP: 'window:quit-app',

  // Settings & Stats
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  STATS_GET_DAILY: 'stats:get-daily',

  // Online Wordbook Hub (Catalog)
  CATALOG_FETCH: 'catalog:fetch',
  CATALOG_INSTALL_PACK: 'catalog:install-pack',
  CATALOG_OPEN_REPO: 'catalog:open-repo',

  // Media / Video Intensive Listening (P1)
  MEDIA_PICK_FILE: 'media:pick-file',
  MEDIA_PICK_SUBTITLE: 'media:pick-subtitle',
  MEDIA_LIST_SOURCES: 'media:list-sources',
  MEDIA_GET_SOURCE: 'media:get-source',
  MEDIA_IMPORT: 'media:import',
  MEDIA_DELETE: 'media:delete',
  MEDIA_UPDATE_TITLE: 'media:update-title',
  MEDIA_IMPORT_SUBTITLE: 'media:import-subtitle',
  MEDIA_EXPORT_SRT: 'media:export-srt',
  MEDIA_LIST_SENTENCES: 'media:list-sentences',
  MEDIA_CREATE_SENTENCE: 'media:create-sentence',
  MEDIA_UPDATE_SENTENCE: 'media:update-sentence',
  MEDIA_DELETE_SENTENCE: 'media:delete-sentence',
  MEDIA_MERGE_SENTENCES: 'media:merge-sentences',
  MEDIA_SPLIT_SENTENCE: 'media:split-sentence',
  MEDIA_RESEGMENT: 'media:resegment',
  MEDIA_TRANSCRIBE: 'media:transcribe',
  MEDIA_ENHANCE_GEMINI: 'media:enhance-gemini',
  MEDIA_TEST_GEMINI: 'media:test-gemini',
  MEDIA_LOOKUP_WORD: 'media:lookup-word',
  MEDIA_GET_WHISPER_STATUS: 'media:get-whisper-status',
  MEDIA_DOWNLOAD_WHISPER_MODEL: 'media:download-whisper-model',
  MEDIA_INSTALL_WHISPER_BREW: 'media:install-whisper-brew',
  MEDIA_IMPORT_FROM_URL: 'media:import-from-url',
  MEDIA_CANCEL_URL_DOWNLOAD: 'media:cancel-url-download',
  MEDIA_GET_DOWNLOADER_STATUS: 'media:get-downloader-status',
  MEDIA_INSTALL_DOWNLOADER_BREW: 'media:install-downloader-brew',
  MEDIA_SLIM_TO_AUDIO: 'media:slim-to-audio',
  MEDIA_BATCH_SLIM: 'media:batch-slim',
  MEDIA_GET_STORAGE_STATS: 'media:get-storage-stats',
  MEDIA_PICK_STORAGE_DIR: 'media:pick-storage-dir',
  MEDIA_SET_STORAGE_DIR: 'media:set-storage-dir',
  MEDIA_OPEN_STORAGE_DIR: 'media:open-storage-dir',
  MEDIA_TOUCH_LAST_PLAYED: 'media:touch-last-played',
  MEDIA_TASK_PROGRESS: 'media:task-progress',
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

export interface KokoroModelStatus {
  state: 'not_downloaded' | 'downloading' | 'initializing' | 'ready' | 'error';
  progressPct: number;
  downloadedBytes: number;
  totalBytes: number;
  modelDir: string;
  mirrorName: string;
  error: string | null;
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
    getKokoroStatus: () => Promise<KokoroModelStatus>;
    prepareKokoro: () => Promise<KokoroModelStatus>;
    onKokoroStatus: (cb: (status: KokoroModelStatus) => void) => () => void;
  };
  wordbooks: {
    list: (kind?: CollectionKind) => Promise<CollectionWithStats[]>;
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
    setFloatingCardSize: (width: number | null, height: number | null) => Promise<void>;
    showMain: () => Promise<void>;
    quitApp: () => Promise<void>;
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
  media: {
    pickMediaFile: () => Promise<string | null>;
    pickSubtitleFile: () => Promise<string | null>;
    listSources: () => Promise<MediaSource[]>;
    getSource: (id: string) => Promise<MediaSource | null>;
    importMedia: (req: ImportMediaRequest) => Promise<MediaSource>;
    deleteMedia: (id: string, deleteLocalFile?: boolean) => Promise<DeleteMediaResult>;
    updateTitle: (id: string, title: string) => Promise<MediaSource>;
    importSubtitle: (req: ImportSubtitleRequest) => Promise<{ source: MediaSource; sentenceCount: number }>;
    exportSrt: (mediaSourceId: string) => Promise<{ savedPath: string | null }>;
    listSentences: (mediaSourceId: string, filter?: SessionFilter) => Promise<ChunkStudyItem[]>;
    createSentence: (mediaSourceId: string, payload: Omit<ChunkItemPayload, 'mediaSourceId'>) => Promise<ChunkStudyItem>;
    updateSentence: (itemId: string, patch: Partial<ChunkItemPayload>) => Promise<ChunkStudyItem>;
    deleteSentence: (itemId: string) => Promise<void>;
    mergeSentences: (firstItemId: string, secondItemId: string) => Promise<ChunkStudyItem>;
    splitSentence: (itemId: string, splitWordIndex: number) => Promise<[ChunkStudyItem, ChunkStudyItem]>;
    resegmentMedia: (
      mediaSourceId: string,
      granularity: SegmentationGranularity,
    ) => Promise<ResegmentMediaResult>;
    transcribe: (req: TranscribeMediaRequest) => Promise<{ source: MediaSource; sentenceCount: number }>;
    enhanceWithGemini: (mediaSourceId: string, onlyMissing?: boolean) => Promise<{ updatedCount: number; totalCount: number }>;
    testGeminiConnection: () => Promise<{ ok: boolean; message: string }>;
    lookupWordInContext: (word: string, sentence: string) => Promise<WordContextLookupResult>;
    getWhisperStatus: () => Promise<WhisperRuntimeStatus>;
    downloadWhisperModel: (modelId: WhisperModelId) => Promise<WhisperRuntimeStatus>;
    installWhisperViaBrew: () => Promise<WhisperRuntimeStatus>;
    importFromUrl: (req: ImportMediaFromUrlRequest) => Promise<ImportMediaFromUrlResult>;
    cancelUrlDownload: () => Promise<void>;
    getDownloaderStatus: () => Promise<DownloaderRuntimeStatus>;
    installDownloaderViaBrew: () => Promise<DownloaderRuntimeStatus>;
    slimToAudio: (mediaSourceId: string) => Promise<{ source: MediaSource; freedBytes: number }>;
    batchSlimToAudio: (mediaIds?: string[]) => Promise<{ slimmedCount: number; freedBytes: number }>;
    getStorageStats: () => Promise<MediaStorageStats>;
    pickStorageDir: () => Promise<string | null>;
    setStorageDir: (dirPath: string, migrateExisting?: boolean) => Promise<SetStorageDirResult>;
    openStorageDir: () => Promise<void>;
    touchLastPlayed: (mediaSourceId: string) => Promise<void>;
    onTaskProgress: (cb: (progress: MediaTaskProgress) => void) => () => void;
  };
}
