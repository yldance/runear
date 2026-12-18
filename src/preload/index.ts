import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type ElsApi,
  type KokoroModelStatus,
  type WarmupProgress,
} from '@shared/ipc/channels';
import type { PlayAudioCommand, PlaybackSnapshot } from '@shared/models/session';
import type { MediaTaskProgress } from '@shared/models/media';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

function subscribeVoid(channel: string, cb: () => void): () => void {
  const listener = (): void => cb();
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: ElsApi = {
  playback: {
    getSnapshot: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_GET_SNAPSHOT),
    startSession: (config, openFloating = true) =>
      ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_START_SESSION, config, openFloating),
    quickResumeLast: (openFloating = true) =>
      ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_QUICK_RESUME, openFloating),
    previewScript: (steps, sampleWord) =>
      ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_PREVIEW_SCRIPT, steps, sampleWord),
    togglePlay: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_TOGGLE_PLAY),
    pause: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_PAUSE),
    resume: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_RESUME),
    stop: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_STOP),
    next: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_NEXT),
    prev: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_PREV),
    nextGroup: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_NEXT_GROUP),
    prevGroup: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_PREV_GROUP),
    replayItem: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_REPLAY_ITEM),
    setLoopMode: (mode) => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_SET_LOOP_MODE, mode),
    setRate: (rate) => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_SET_RATE, rate),
    switchScript: (scriptId) => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_SWITCH_SCRIPT, scriptId),
    setBlindMode: (enabled) => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_SET_BLIND_MODE, enabled),
    markCurrent: (patch) => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_MARK_CURRENT, patch),
    onSnapshotUpdated: (cb: (snapshot: PlaybackSnapshot) => void) =>
      subscribe(IPC_CHANNELS.PLAYBACK_SNAPSHOT_UPDATED, cb),
  },
  audioHost: {
    onPlaySegment: (cb: (cmd: PlayAudioCommand) => void) =>
      subscribe(IPC_CHANNELS.AUDIO_PLAY_SEGMENT, cb),
    onPause: (cb) => subscribeVoid(IPC_CHANNELS.AUDIO_PAUSE, cb),
    onResume: (cb) => subscribeVoid(IPC_CHANNELS.AUDIO_RESUME, cb),
    onStop: (cb) => subscribeVoid(IPC_CHANNELS.AUDIO_STOP, cb),
    onSetRate: (cb: (rate: number) => void) => subscribe(IPC_CHANNELS.AUDIO_SET_RATE, cb),
    notifyEnded: (epoch, segmentId) =>
      ipcRenderer.send(IPC_CHANNELS.AUDIO_SEGMENT_ENDED, epoch, segmentId),
    notifyError: (epoch, segmentId, message) =>
      ipcRenderer.send(IPC_CHANNELS.AUDIO_SEGMENT_ERROR, epoch, segmentId, message),
    getCacheStats: () => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_GET_CACHE_STATS),
    clearCache: () => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_CLEAR_CACHE),
    previewVoice: (req) => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_PREVIEW_VOICE, req),
    warmupGroup: (config) => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_WARMUP_GROUP, config),
    cancelWarmup: () => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_CANCEL_WARMUP),
    onWarmupProgress: (cb: (progress: WarmupProgress) => void) =>
      subscribe(IPC_CHANNELS.AUDIO_WARMUP_PROGRESS, cb),
    getKokoroStatus: () => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_KOKORO_GET_STATUS),
    prepareKokoro: () => ipcRenderer.invoke(IPC_CHANNELS.AUDIO_KOKORO_PREPARE),
    onKokoroStatus: (cb: (status: KokoroModelStatus) => void) =>
      subscribe(IPC_CHANNELS.AUDIO_KOKORO_STATUS, cb),
  },
  wordbooks: {
    list: (kind) => ipcRenderer.invoke(IPC_CHANNELS.WORDBOOK_LIST, kind),
    create: (input) => ipcRenderer.invoke(IPC_CHANNELS.WORDBOOK_CREATE, input),
    update: (id, patch) => ipcRenderer.invoke(IPC_CHANNELS.WORDBOOK_UPDATE, id, patch),
    delete: (id) => ipcRenderer.invoke(IPC_CHANNELS.WORDBOOK_DELETE, id),
    setCurrentGroup: (collectionId, groupIndex) =>
      ipcRenderer.invoke(IPC_CHANNELS.WORDBOOK_SET_GROUP, collectionId, groupIndex),
    listItems: (collectionId, filter) =>
      ipcRenderer.invoke(IPC_CHANNELS.ITEM_LIST, collectionId, filter),
    createWord: (collectionId, payload) =>
      ipcRenderer.invoke(IPC_CHANNELS.ITEM_CREATE, collectionId, payload),
    updateWord: (itemId, payload) =>
      ipcRenderer.invoke(IPC_CHANNELS.ITEM_UPDATE, itemId, payload),
    deleteItem: (itemId) => ipcRenderer.invoke(IPC_CHANNELS.ITEM_DELETE, itemId),
    bulkImport: (collectionId, rawText, format) =>
      ipcRenderer.invoke(IPC_CHANNELS.ITEM_BULK_IMPORT, collectionId, rawText, format),
    updateMastery: (itemId, patch) =>
      ipcRenderer.invoke(IPC_CHANNELS.ITEM_UPDATE_MASTERY, itemId, patch),
    resetCollectionMastery: (collectionId) =>
      ipcRenderer.invoke(IPC_CHANNELS.ITEM_RESET_MASTERY, collectionId),
  },
  scripts: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_LIST),
    save: (script) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_SAVE, script),
    clone: (sourceId, newName) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_CLONE, sourceId, newName),
    delete: (id) => ipcRenderer.invoke(IPC_CHANNELS.SCRIPT_DELETE, id),
  },
  window: {
    showFloating: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SHOW_FLOATING),
    hideFloating: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_HIDE_FLOATING),
    setFloatingMode: (mode) => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_FLOATING_MODE, mode),
    setFloatingOpacity: (opacity) =>
      ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_FLOATING_OPACITY, opacity),
    setFloatingPopover: (expanded) =>
      ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_FLOATING_POPOVER, expanded),
    setFloatingCardSize: (width, height) =>
      ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SET_FLOATING_CARD_SIZE, width, height),
    showMain: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SHOW_MAIN),
    quitApp: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_QUIT_APP),
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
    update: (patch) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, patch),
  },
  stats: {
    getDaily: () => ipcRenderer.invoke(IPC_CHANNELS.STATS_GET_DAILY),
  },
  catalog: {
    fetch: (forceRefresh = false) => ipcRenderer.invoke(IPC_CHANNELS.CATALOG_FETCH, forceRefresh),
    installPack: (packId) => ipcRenderer.invoke(IPC_CHANNELS.CATALOG_INSTALL_PACK, packId),
    openContributeRepo: () => ipcRenderer.invoke(IPC_CHANNELS.CATALOG_OPEN_REPO),
  },
  media: {
    pickMediaFile: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_PICK_FILE),
    pickSubtitleFile: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_PICK_SUBTITLE),
    listSources: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_LIST_SOURCES),
    getSource: (id) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_GET_SOURCE, id),
    importMedia: (req) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_IMPORT, req),
    deleteMedia: (id, deleteLocalFile = true) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_DELETE, id, deleteLocalFile),
    updateTitle: (id, title) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_UPDATE_TITLE, id, title),
    importSubtitle: (req) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_IMPORT_SUBTITLE, req),
    exportSrt: (mediaSourceId) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_EXPORT_SRT, mediaSourceId),
    listSentences: (mediaSourceId, filter) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_LIST_SENTENCES, mediaSourceId, filter),
    createSentence: (mediaSourceId, payload) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_CREATE_SENTENCE, mediaSourceId, payload),
    updateSentence: (itemId, patch) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_UPDATE_SENTENCE, itemId, patch),
    deleteSentence: (itemId) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_DELETE_SENTENCE, itemId),
    mergeSentences: (firstItemId, secondItemId) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_MERGE_SENTENCES, firstItemId, secondItemId),
    splitSentence: (itemId, splitWordIndex) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_SPLIT_SENTENCE, itemId, splitWordIndex),
    resegmentMedia: (mediaSourceId, granularity) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_RESEGMENT, mediaSourceId, granularity),
    transcribe: (req) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_TRANSCRIBE, req),
    enhanceWithGemini: (mediaSourceId, onlyMissing = false) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_ENHANCE_GEMINI, mediaSourceId, onlyMissing),
    testGeminiConnection: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_TEST_GEMINI),
    lookupWordInContext: (word, sentence) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_LOOKUP_WORD, word, sentence),
    getWhisperStatus: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_GET_WHISPER_STATUS),
    downloadWhisperModel: (modelId) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_DOWNLOAD_WHISPER_MODEL, modelId),
    installWhisperViaBrew: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_INSTALL_WHISPER_BREW),
    importFromUrl: (req) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_IMPORT_FROM_URL, req),
    cancelUrlDownload: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_CANCEL_URL_DOWNLOAD),
    getDownloaderStatus: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_GET_DOWNLOADER_STATUS),
    installDownloaderViaBrew: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_INSTALL_DOWNLOADER_BREW),
    slimToAudio: (mediaSourceId) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_SLIM_TO_AUDIO, mediaSourceId),
    batchSlimToAudio: (mediaIds) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_BATCH_SLIM, mediaIds),
    getStorageStats: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_GET_STORAGE_STATS),
    pickStorageDir: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_PICK_STORAGE_DIR),
    setStorageDir: (dirPath, migrateExisting = true) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_SET_STORAGE_DIR, dirPath, migrateExisting),
    openStorageDir: () => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_OPEN_STORAGE_DIR),
    touchLastPlayed: (mediaSourceId) =>
      ipcRenderer.invoke(IPC_CHANNELS.MEDIA_TOUCH_LAST_PLAYED, mediaSourceId),
    onTaskProgress: (cb: (progress: MediaTaskProgress) => void) =>
      subscribe(IPC_CHANNELS.MEDIA_TASK_PROGRESS, cb),
  },
};

contextBridge.exposeInMainWorld('elsApi', api);
