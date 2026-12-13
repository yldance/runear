import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { app, ipcMain, protocol, session, shell } from 'electron';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { IPC_CHANNELS, type VoicePreviewRequest } from '@shared/ipc/channels';
import type { ListeningSessionConfig, LoopMode, SessionFilter } from '@shared/models/session';
import type { MasteryStatus, WordItemPayload } from '@shared/models/study-item';
import type { PlaybackScript, PlaybackStep } from '@shared/models/playback-script';
import type { AppSettings, FloatingMode } from '@shared/models/settings';
import { LocalDatabase } from './storage/database';
import { seedDatabaseIfEmpty } from './storage/seed-data';
import { WordbookRepository } from './storage/repositories/wordbook-repo';
import { ScriptRepository } from './storage/repositories/script-repo';
import { SettingsRepository } from './storage/repositories/settings-repo';
import { AudioService } from './audio/audio-service';
import { CatalogService, DEFAULT_CONTRIBUTE_URL } from './catalog/catalog-service';
import { WindowManager } from './windows/window-manager';
import { GlobalShortcutManager } from './shortcuts/shortcut-manager';
import { PlaybackCoordinator } from './playback/playback-coordinator';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'els-audio',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);

let db: LocalDatabase | null = null;
let windowManager: WindowManager | null = null;
const shortcutManager = new GlobalShortcutManager();

function registerAudioProtocol(audioService: AudioService): void {
  protocol.handle('els-audio', (request) => {
    const url = new URL(request.url);
    const fileName = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    const filePath = audioService.getCacheFilePath(fileName);

    if (!fs.existsSync(filePath)) {
      return new Response('Audio file not found', { status: 404 });
    }

    const stat = fs.statSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const contentType = ext === '.m4a' ? 'audio/mp4' : 'audio/mpeg';
    const rangeHeader = request.headers.get('range');

    if (rangeHeader) {
      const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
      if (match) {
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
        const chunkSize = end - start + 1;
        const nodeStream = fs.createReadStream(filePath, { start, end });
        const webStream = Readable.toWeb(nodeStream) as ReadableStream;
        return new Response(webStream, {
          status: 206,
          headers: {
            'Content-Type': contentType,
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkSize),
          },
        });
      }
    }

    const nodeStream = fs.createReadStream(filePath);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;
    return new Response(webStream, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(stat.size),
      },
    });
  });
}

async function bootstrap(): Promise<void> {
  const userDataDir = app.getPath('userData');
  const dbPath = path.join(userDataDir, 'els.sqlite');
  const audioCacheDir = path.join(userDataDir, 'audio-cache');

  // Seamless one-time migration from legacy "english-listening-studio" userData folder
  const legacyDir = path.join(app.getPath('appData'), 'english-listening-studio');
  const legacyDbPath = path.join(legacyDir, 'els.sqlite');
  if (!fs.existsSync(dbPath) && fs.existsSync(legacyDbPath)) {
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.copyFileSync(legacyDbPath, dbPath);
    } catch (err) {
      console.warn('[Bootstrap] Failed to migrate legacy database:', (err as Error).message);
    }
  }

  db = await LocalDatabase.open(dbPath);
  seedDatabaseIfEmpty(db);

  const wordbooks = new WordbookRepository(db);
  const scripts = new ScriptRepository(db);
  const settingsRepo = new SettingsRepository(db);
  const initialSettings = settingsRepo.get();

  const resolveEdgeProxyAgent = async (): Promise<import('http').Agent | undefined> => {
    try {
      const proxyStr = await session.defaultSession.resolveProxy('https://speech.platform.bing.com');
      const match = proxyStr.match(/(?:PROXY|HTTPS)\s+([^;\s]+)/i);
      if (match?.[1]) {
        const proxyUrl = match[1].includes('://') ? match[1] : `http://${match[1]}`;
        return new HttpsProxyAgent(proxyUrl) as unknown as import('http').Agent;
      }
    } catch {
      // Fall back to direct connection
    }
    return undefined;
  };

  const audioService = new AudioService(audioCacheDir, {
    edgeAgentResolver: resolveEdgeProxyAgent,
  });
  audioService.updateVoiceSettings(initialSettings.voices);
  registerAudioProtocol(audioService);

  const catalogService = new CatalogService(wordbooks, { cacheDir: userDataDir });

  let coordinator: PlaybackCoordinator | null = null;

  windowManager = new WindowManager(
    initialSettings.floating,
    (x, y) => {
      const cur = settingsRepo.get();
      settingsRepo.update({ floating: { ...cur.floating, x, y } });
    },
    (visible) => {
      if (!visible && settingsRepo.get().floating.pauseOnHide) {
        void coordinator?.pause();
      }
    },
  );

  coordinator = new PlaybackCoordinator(wordbooks, scripts, settingsRepo, audioService, windowManager);

  const registerShortcutsFromSettings = (settings: AppSettings): void => {
    shortcutManager.register(settings.shortcuts, {
      playPause: () => void coordinator?.togglePlay(),
      nextItem: () => void coordinator?.next(),
      prevItem: () => void coordinator?.prev(),
      replayItem: () => void coordinator?.replayItem(),
      markHard: () => void coordinator?.toggleCurrentHard(),
      toggleBlind: () => coordinator?.toggleBlindRevealOrMode(),
      toggleFloating: () => void windowManager?.toggleFloating(),
    });
  };

  registerShortcutsFromSettings(initialSettings);

  windowManager.initTray({
    onTogglePlay: () => void coordinator?.togglePlay(),
    onNext: () => void coordinator?.next(),
    onToggleFloating: () => void windowManager?.toggleFloating(),
    onOpenMain: () => void windowManager?.showMainWindow(),
  });

  // --- Playback IPC ---
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_GET_SNAPSHOT, () => coordinator!.getSnapshot());
  ipcMain.handle(
    IPC_CHANNELS.PLAYBACK_START_SESSION,
    (_e, config: ListeningSessionConfig, openFloating = true) =>
      coordinator!.startSession(config, openFloating),
  );
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_QUICK_RESUME, (_e, openFloating = true) =>
    coordinator!.quickResumeLast(openFloating),
  );
  ipcMain.handle(
    IPC_CHANNELS.PLAYBACK_PREVIEW_SCRIPT,
    (_e, steps: PlaybackStep[], sampleWord?: WordItemPayload) =>
      coordinator!.previewScript(steps, sampleWord),
  );
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_TOGGLE_PLAY, () => coordinator!.togglePlay());
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_PAUSE, () => coordinator!.pause());
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_RESUME, () => coordinator!.resume());
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_STOP, () => coordinator!.stop());
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_NEXT, () => coordinator!.next());
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_PREV, () => coordinator!.prev());
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_NEXT_GROUP, () => coordinator!.nextGroup());
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_PREV_GROUP, () => coordinator!.prevGroup());
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_REPLAY_ITEM, () => coordinator!.replayItem());
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_SET_LOOP_MODE, (_e, mode: LoopMode) =>
    coordinator!.setLoopMode(mode),
  );
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_SET_RATE, (_e, rate: number) => coordinator!.setRate(rate));
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_SWITCH_SCRIPT, (_e, scriptId: string) =>
    coordinator!.switchScript(scriptId),
  );
  ipcMain.handle(IPC_CHANNELS.PLAYBACK_SET_BLIND_MODE, (_e, enabled: boolean) =>
    coordinator!.setBlindMode(enabled),
  );
  ipcMain.handle(
    IPC_CHANNELS.PLAYBACK_MARK_CURRENT,
    (_e, patch: { masteryStatus?: MasteryStatus; isStarred?: boolean }) =>
      coordinator!.markCurrent(patch),
  );

  // --- Audio Host IPC ---
  ipcMain.on(IPC_CHANNELS.AUDIO_SEGMENT_ENDED, (_e, epoch: number, segmentId: string) => {
    coordinator!.onAudioSegmentEnded(epoch, segmentId);
  });
  ipcMain.on(
    IPC_CHANNELS.AUDIO_SEGMENT_ERROR,
    (_e, epoch: number, segmentId: string, message: string) => {
      coordinator!.onAudioSegmentError(epoch, segmentId, message);
    },
  );
  ipcMain.handle(IPC_CHANNELS.AUDIO_GET_CACHE_STATS, () => audioService.getCacheStats());
  ipcMain.handle(IPC_CHANNELS.AUDIO_CLEAR_CACHE, () => audioService.clearCache());
  ipcMain.handle(IPC_CHANNELS.AUDIO_PREVIEW_VOICE, (_e, req: VoicePreviewRequest) =>
    coordinator!.previewVoice(req),
  );
  ipcMain.handle(IPC_CHANNELS.AUDIO_WARMUP_GROUP, (_e, config: ListeningSessionConfig) =>
    coordinator!.warmupGroup(config),
  );
  ipcMain.handle(IPC_CHANNELS.AUDIO_CANCEL_WARMUP, () => {
    coordinator!.cancelWarmup();
  });

  // --- Wordbooks & Items IPC ---
  ipcMain.handle(IPC_CHANNELS.WORDBOOK_LIST, () => wordbooks.listCollections());
  ipcMain.handle(IPC_CHANNELS.WORDBOOK_CREATE, (_e, input: { name: string; description: string }) =>
    wordbooks.createCollection(input),
  );
  ipcMain.handle(
    IPC_CHANNELS.WORDBOOK_UPDATE,
    (_e, id: string, patch: { name?: string; description?: string }) =>
      wordbooks.updateCollection(id, patch),
  );
  ipcMain.handle(IPC_CHANNELS.WORDBOOK_DELETE, (_e, id: string) => wordbooks.deleteCollection(id));
  ipcMain.handle(IPC_CHANNELS.WORDBOOK_SET_GROUP, (_e, collectionId: string, groupIndex: number) =>
    wordbooks.setCollectionGroupIndex(collectionId, groupIndex),
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_LIST, (_e, collectionId: string, filter?: SessionFilter) =>
    wordbooks.listItems(collectionId, filter),
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_CREATE, (_e, collectionId: string, payload: WordItemPayload) =>
    wordbooks.createWord(collectionId, payload),
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_UPDATE, (_e, itemId: string, payload: WordItemPayload) =>
    wordbooks.updateWord(itemId, payload),
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_DELETE, (_e, itemId: string) => wordbooks.deleteItem(itemId));
  ipcMain.handle(
    IPC_CHANNELS.ITEM_BULK_IMPORT,
    (_e, collectionId: string, rawText: string, format: 'auto' | 'json' | 'csv' | 'text') =>
      wordbooks.bulkImportWords(collectionId, rawText, format),
  );
  ipcMain.handle(
    IPC_CHANNELS.ITEM_UPDATE_MASTERY,
    (_e, itemId: string, patch: { masteryStatus?: MasteryStatus; isStarred?: boolean }) =>
      wordbooks.updateMastery(itemId, patch),
  );
  ipcMain.handle(IPC_CHANNELS.ITEM_RESET_MASTERY, (_e, collectionId: string) =>
    wordbooks.resetCollectionMastery(collectionId),
  );

  // --- Playback Scripts IPC ---
  ipcMain.handle(IPC_CHANNELS.SCRIPT_LIST, () => scripts.list());
  ipcMain.handle(
    IPC_CHANNELS.SCRIPT_SAVE,
    async (_e, script: Omit<PlaybackScript, 'createdAt' | 'updatedAt'>) => {
      const saved = scripts.save(script);
      await coordinator!.onScriptUpdated(saved);
      return saved;
    },
  );
  ipcMain.handle(IPC_CHANNELS.SCRIPT_CLONE, (_e, sourceId: string, newName?: string) =>
    scripts.clone(sourceId, newName),
  );
  ipcMain.handle(IPC_CHANNELS.SCRIPT_DELETE, (_e, id: string) => scripts.delete(id));

  // --- Window Controls IPC ---
  ipcMain.handle(IPC_CHANNELS.WINDOW_SHOW_FLOATING, () => windowManager!.showFloating());
  ipcMain.handle(IPC_CHANNELS.WINDOW_HIDE_FLOATING, () => windowManager!.hideFloating());
  ipcMain.handle(IPC_CHANNELS.WINDOW_SET_FLOATING_MODE, (_e, mode: FloatingMode) => {
    windowManager!.setFloatingMode(mode);
    const cur = settingsRepo.get();
    settingsRepo.update({ floating: { ...cur.floating, mode } });
  });
  ipcMain.handle(IPC_CHANNELS.WINDOW_SET_FLOATING_OPACITY, (_e, opacity: number) => {
    windowManager!.setFloatingOpacity(opacity);
    const cur = settingsRepo.get();
    settingsRepo.update({ floating: { ...cur.floating, opacity } });
  });
  ipcMain.handle(IPC_CHANNELS.WINDOW_SET_FLOATING_POPOVER, (_e, expanded: boolean) => {
    windowManager!.setFloatingPopover(expanded);
  });
  ipcMain.handle(IPC_CHANNELS.WINDOW_SHOW_MAIN, () => {
    windowManager!.showMainWindow();
  });

  // --- Settings & Stats IPC ---
  ipcMain.handle(IPC_CHANNELS.SETTINGS_GET, () => settingsRepo.get());
  ipcMain.handle(IPC_CHANNELS.SETTINGS_UPDATE, (_e, patch: Partial<AppSettings>) => {
    const next = settingsRepo.update(patch);
    if (patch.voices) {
      audioService.updateVoiceSettings(next.voices);
    }
    if (patch.floating) {
      if (patch.floating.opacity !== undefined) {
        windowManager!.setFloatingOpacity(next.floating.opacity);
      }
      if (patch.floating.visibleOnAllWorkspaces !== undefined) {
        windowManager!.setFloatingAllWorkspaces(next.floating.visibleOnAllWorkspaces);
      }
    }
    if (patch.shortcuts) {
      registerShortcutsFromSettings(next);
    }
    return next;
  });
  ipcMain.handle(IPC_CHANNELS.STATS_GET_DAILY, () => wordbooks.getDailyStats());

  // --- Online Wordbook Hub IPC ---
  ipcMain.handle(IPC_CHANNELS.CATALOG_FETCH, (_e, forceRefresh = false) =>
    catalogService.fetchCatalog(forceRefresh),
  );
  ipcMain.handle(IPC_CHANNELS.CATALOG_INSTALL_PACK, (_e, packId: string) =>
    catalogService.installPack(packId),
  );
  ipcMain.handle(IPC_CHANNELS.CATALOG_OPEN_REPO, async () => {
    await shell.openExternal(DEFAULT_CONTRIBUTE_URL);
  });

  // Show main studio window on launch
  windowManager.showMainWindow();
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    windowManager?.showMainWindow();
  });

  app.whenReady().then(() => {
    void bootstrap();
  });

  app.on('activate', () => {
    windowManager?.showMainWindow();
  });

  app.on('window-all-closed', () => {
    // Keep alive in macOS tray/floating lifecycle
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('before-quit', () => {
    shortcutManager.unregisterAll();
    windowManager?.destroyAll();
    db?.close();
  });
}
