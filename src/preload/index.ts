import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS, type ElsApi, type WarmupProgress } from '@shared/ipc/channels';
import type { PlayAudioCommand, PlaybackSnapshot } from '@shared/models/session';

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
  },
  wordbooks: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.WORDBOOK_LIST),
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
    showMain: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_SHOW_MAIN),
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
};

contextBridge.exposeInMainWorld('elsApi', api);
