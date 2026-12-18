import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } from 'electron';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { IPC_CHANNELS, type VoicePreviewRequest } from '@shared/ipc/channels';
import type { ListeningSessionConfig, LoopMode, SessionFilter } from '@shared/models/session';
import type {
  ChunkItemPayload,
  CollectionKind,
  MasteryStatus,
  WordItemPayload,
} from '@shared/models/study-item';
import type {
  ImportMediaFromUrlRequest,
  ImportMediaRequest,
  ImportSubtitleRequest,
  SegmentationGranularity,
  TranscribeMediaRequest,
  WhisperModelId,
} from '@shared/models/media';
import type { PlaybackScript, PlaybackStep } from '@shared/models/playback-script';
import type { AppSettings, FloatingMode } from '@shared/models/settings';
import { LocalDatabase } from './storage/database';
import { seedDatabaseIfEmpty } from './storage/seed-data';
import { WordbookRepository } from './storage/repositories/wordbook-repo';
import { ScriptRepository } from './storage/repositories/script-repo';
import { SettingsRepository } from './storage/repositories/settings-repo';
import { MediaRepository } from './storage/repositories/media-repo';
import { AudioService } from './audio/audio-service';
import { KokoroTtsProvider } from './audio/kokoro-provider';
import { MediaService } from './media/media-service';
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
  {
    scheme: 'els-media',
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
let activeAudioService: AudioService | null = null;
const shortcutManager = new GlobalShortcutManager();

function guessMediaMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.mp4':
    case '.m4v':
      return 'video/mp4';
    case '.mov':
      return 'video/quicktime';
    case '.webm':
      return 'video/webm';
    case '.mkv':
      return 'video/x-matroska';
    case '.m4a':
    case '.aac':
      return 'audio/mp4';
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.ogg':
      return 'audio/ogg';
    case '.flac':
      return 'audio/flac';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.png':
      return 'image/png';
    case '.webp':
      return 'image/webp';
    default:
      return 'application/octet-stream';
  }
}

function serveFileWithRange(request: Request, filePath: string, contentType: string): Response {
  if (!fs.existsSync(filePath)) {
    return new Response('Media file not found', { status: 404 });
  }

  const stat = fs.statSync(filePath);
  const rangeHeader = request.headers.get('range');

  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start > end || start >= stat.size) {
        return new Response('Requested Range Not Satisfiable', {
          status: 416,
          headers: { 'Content-Range': `bytes */${stat.size}` },
        });
      }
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
}

function registerAudioProtocol(audioService: AudioService): void {
  protocol.handle('els-audio', (request) => {
    const url = new URL(request.url);
    const fileName = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    const filePath = audioService.getCacheFilePath(fileName);
    const ext = path.extname(filePath).toLowerCase();
    const contentType =
      ext === '.wav' ? 'audio/wav' : ext === '.m4a' ? 'audio/mp4' : 'audio/mpeg';
    return serveFileWithRange(request, filePath, contentType);
  });
}

function registerMediaProtocol(mediaService: MediaService): void {
  protocol.handle('els-media', (request) => {
    const url = new URL(request.url);
    const kind = url.hostname; // 'video' | 'audio' | 'thumb'
    const mediaId = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    const filePath =
      kind === 'thumb'
        ? mediaService.resolveThumbFilePath(mediaId)
        : kind === 'audio'
          ? mediaService.resolveAudioFilePath(mediaId)
          : mediaService.resolveVideoFilePath(mediaId);
    if (!filePath) {
      return new Response('Media source not found', { status: 404 });
    }
    return serveFileWithRange(request, filePath, guessMediaMimeType(filePath));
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
  const mediaRepo = new MediaRepository(db);
  const initialSettings = settingsRepo.get();

  const resolveProxyUrlForUrl = async (targetUrl: string): Promise<string | undefined> => {
    try {
      const proxyStr = await session.defaultSession.resolveProxy(targetUrl);
      const match = proxyStr.match(/(?:PROXY|HTTPS|SOCKS5?)\s+([^;\s]+)/i);
      if (match?.[1]) {
        const scheme = /^SOCKS5/i.test(match[0])
          ? 'socks5://'
          : /^SOCKS/i.test(match[0])
            ? 'socks://'
            : 'http://';
        return match[1].includes('://') ? match[1] : `${scheme}${match[1]}`;
      }
    } catch {
      // Fall back to direct connection
    }
    return undefined;
  };

  const resolveProxyAgentForUrl = async (
    targetUrl: string,
  ): Promise<import('http').Agent | undefined> => {
    const proxyUrl = await resolveProxyUrlForUrl(targetUrl);
    if (proxyUrl && proxyUrl.startsWith('http')) {
      return new HttpsProxyAgent(proxyUrl) as unknown as import('http').Agent;
    }
    return undefined;
  };

  const resolveEdgeProxyAgent = (): Promise<import('http').Agent | undefined> =>
    resolveProxyAgentForUrl('https://speech.platform.bing.com');

  const modelsDir = path.join(userDataDir, 'models');
  const kokoroProvider = new KokoroTtsProvider(modelsDir, {
    fetchImpl: (input, init) => net.fetch(input as string, init as RequestInit),
  });

  const audioService = new AudioService(audioCacheDir, {
    kokoro: kokoroProvider,
    edgeAgentResolver: resolveEdgeProxyAgent,
  });
  activeAudioService = audioService;
  audioService.updateVoiceSettings(initialSettings.voices);
  audioService.prewarmKokoroIfInstalled();
  registerAudioProtocol(audioService);

  const mediaService = new MediaService(
    mediaRepo,
    settingsRepo,
    userDataDir,
    (progress) => {
      windowManager?.broadcastToAll(IPC_CHANNELS.MEDIA_TASK_PROGRESS, progress);
    },
    resolveProxyAgentForUrl,
    resolveProxyUrlForUrl,
    (targetPath) => shell.trashItem(targetPath),
  );
  registerMediaProtocol(mediaService);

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

  audioService.onKokoroStatusChange((kokoroStatus) => {
    windowManager?.broadcastToAll(IPC_CHANNELS.AUDIO_KOKORO_STATUS, kokoroStatus);
  });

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
  ipcMain.handle(IPC_CHANNELS.AUDIO_KOKORO_GET_STATUS, () => audioService.getKokoroStatus());
  ipcMain.handle(IPC_CHANNELS.AUDIO_KOKORO_PREPARE, () => audioService.prepareKokoroModel());

  // --- Wordbooks & Items IPC ---
  ipcMain.handle(IPC_CHANNELS.WORDBOOK_LIST, (_e, kind?: CollectionKind) =>
    wordbooks.listCollections(kind),
  );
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
  ipcMain.handle(
    IPC_CHANNELS.WINDOW_SET_FLOATING_CARD_SIZE,
    (_e, width: number | null, height: number | null) => {
      windowManager!.setFloatingCardSize(width, height);
    },
  );
  ipcMain.handle(IPC_CHANNELS.WINDOW_SHOW_MAIN, () => {
    windowManager!.showMainWindow();
  });
  ipcMain.handle(IPC_CHANNELS.WINDOW_QUIT_APP, () => {
    windowManager?.setQuitting(true);
    app.quit();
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

  const showOpenDialogForMain = async (
    options: Electron.OpenDialogOptions,
  ): Promise<Electron.OpenDialogReturnValue> => {
    const parent = windowManager?.getMainWindow() ?? BrowserWindow.getFocusedWindow();
    if (parent && !parent.isDestroyed()) {
      if (parent.isMinimized()) parent.restore();
      parent.show();
      parent.focus();
      app.focus({ steal: true });
      return dialog.showOpenDialog(parent, options);
    }
    app.focus({ steal: true });
    return dialog.showOpenDialog(options);
  };

  // --- Media / Video Intensive Listening IPC ---
  ipcMain.handle(IPC_CHANNELS.MEDIA_PICK_FILE, async () => {
    const res = await showOpenDialogForMain({
      title: '选择本地视频或音频文件',
      properties: ['openFile'],
      filters: [
        {
          name: '视频与音频',
          extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'm4a', 'mp3', 'wav', 'aac'],
        },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });
  ipcMain.handle(IPC_CHANNELS.MEDIA_PICK_SUBTITLE, async () => {
    const res = await showOpenDialogForMain({
      title: '选择 SRT 或 VTT 字幕文件',
      properties: ['openFile'],
      filters: [
        { name: '字幕文件', extensions: ['srt', 'vtt'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });
  ipcMain.handle(IPC_CHANNELS.MEDIA_LIST_SOURCES, () => mediaService.listSources());
  ipcMain.handle(IPC_CHANNELS.MEDIA_GET_SOURCE, (_e, id: string) => mediaService.getSource(id));
  ipcMain.handle(IPC_CHANNELS.MEDIA_IMPORT, (_e, req: ImportMediaRequest) =>
    mediaService.importMedia(req),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_DELETE, async (_e, id: string, deleteLocalFile = true) => {
    const existing = mediaService.getSource(id);
    if (
      existing &&
      coordinator?.getSnapshot().currentItem?.collectionId === existing.collectionId
    ) {
      await coordinator.stop();
    }
    return mediaService.deleteMedia(id, deleteLocalFile);
  });
  ipcMain.handle(IPC_CHANNELS.MEDIA_UPDATE_TITLE, (_e, id: string, title: string) =>
    mediaService.updateTitle(id, title),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_IMPORT_SUBTITLE, (_e, req: ImportSubtitleRequest) =>
    mediaService.importSubtitle(req),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_EXPORT_SRT, async (_e, mediaSourceId: string) => {
    const { title, content } = mediaService.buildSrtContent(mediaSourceId);
    const safeName = title.replace(/[\\/:*?"<>|]/g, '_') || 'subtitles';
    const res = await dialog.showSaveDialog({
      title: '导出精听字幕 (.srt)',
      defaultPath: `${safeName}.srt`,
      filters: [{ name: 'SRT 字幕', extensions: ['srt'] }],
    });
    if (res.canceled || !res.filePath) return { savedPath: null };
    fs.writeFileSync(res.filePath, content, 'utf8');
    return { savedPath: res.filePath };
  });
  ipcMain.handle(IPC_CHANNELS.MEDIA_LIST_SENTENCES, (_e, mediaSourceId: string, filter?: SessionFilter) =>
    mediaService.listSentences(mediaSourceId, filter),
  );
  ipcMain.handle(
    IPC_CHANNELS.MEDIA_CREATE_SENTENCE,
    (_e, mediaSourceId: string, payload: Omit<ChunkItemPayload, 'mediaSourceId'>) =>
      mediaService.createSentence(mediaSourceId, payload),
  );
  ipcMain.handle(
    IPC_CHANNELS.MEDIA_UPDATE_SENTENCE,
    (_e, itemId: string, patch: Partial<ChunkItemPayload>) =>
      mediaService.updateSentence(itemId, patch),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_DELETE_SENTENCE, (_e, itemId: string) =>
    mediaService.deleteSentence(itemId),
  );
  ipcMain.handle(
    IPC_CHANNELS.MEDIA_MERGE_SENTENCES,
    (_e, firstItemId: string, secondItemId: string) =>
      mediaService.mergeSentences(firstItemId, secondItemId),
  );
  ipcMain.handle(
    IPC_CHANNELS.MEDIA_SPLIT_SENTENCE,
    (_e, itemId: string, splitWordIndex: number) =>
      mediaService.splitSentence(itemId, splitWordIndex),
  );
  ipcMain.handle(
    IPC_CHANNELS.MEDIA_RESEGMENT,
    (_e, mediaSourceId: string, granularity: SegmentationGranularity) =>
      mediaService.resegmentMedia(mediaSourceId, granularity),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_TRANSCRIBE, (_e, req: TranscribeMediaRequest) =>
    mediaService.transcribe(req),
  );
  ipcMain.handle(
    IPC_CHANNELS.MEDIA_ENHANCE_GEMINI,
    (_e, mediaSourceId: string, onlyMissing = false) =>
      mediaService.enhanceWithGemini(mediaSourceId, onlyMissing),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_TEST_GEMINI, () => mediaService.testGeminiConnection());
  ipcMain.handle(IPC_CHANNELS.MEDIA_LOOKUP_WORD, (_e, word: string, sentence: string) =>
    mediaService.lookupWordInContext(word, sentence),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_GET_WHISPER_STATUS, () => mediaService.getWhisperStatus());
  ipcMain.handle(IPC_CHANNELS.MEDIA_DOWNLOAD_WHISPER_MODEL, (_e, modelId: WhisperModelId) =>
    mediaService.downloadWhisperModel(modelId),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_INSTALL_WHISPER_BREW, () =>
    mediaService.installWhisperViaBrew(),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_IMPORT_FROM_URL, (_e, req: ImportMediaFromUrlRequest) =>
    mediaService.importFromUrl(req),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_CANCEL_URL_DOWNLOAD, () => {
    mediaService.cancelUrlDownload();
  });
  ipcMain.handle(IPC_CHANNELS.MEDIA_GET_DOWNLOADER_STATUS, () =>
    mediaService.getDownloaderStatus(),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_INSTALL_DOWNLOADER_BREW, () =>
    mediaService.installDownloaderViaBrew(),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_SLIM_TO_AUDIO, (_e, mediaSourceId: string) =>
    mediaService.slimToAudioOnly(mediaSourceId),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_BATCH_SLIM, (_e, mediaIds?: string[]) =>
    mediaService.batchSlimToAudio(mediaIds),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_GET_STORAGE_STATS, () => mediaService.getStorageStats());
  ipcMain.handle(IPC_CHANNELS.MEDIA_PICK_STORAGE_DIR, async () => {
    const activeDir = mediaService.getActiveStorageRoot();
    const defaultPath = fs.existsSync(activeDir) ? activeDir : app.getPath('documents');
    const res = await showOpenDialogForMain({
      title: '选择视频与音频媒体库存储目录',
      message: '请选择用于存放 RunEar 视频与轻音轨的文件夹',
      buttonLabel: '设为存储目录',
      defaultPath,
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    });
    return res.canceled || res.filePaths.length === 0 ? null : res.filePaths[0];
  });
  ipcMain.handle(
    IPC_CHANNELS.MEDIA_SET_STORAGE_DIR,
    (_e, dirPath: string, migrateExisting = true) =>
      mediaService.setStorageDir(dirPath, migrateExisting),
  );
  ipcMain.handle(IPC_CHANNELS.MEDIA_OPEN_STORAGE_DIR, async () => {
    const targetDir = mediaService.getActiveStorageRoot();
    const errMsg = await shell.openPath(targetDir);
    if (errMsg) {
      throw new Error(`无法打开目录「${targetDir}」：${errMsg}`);
    }
  });
  ipcMain.handle(IPC_CHANNELS.MEDIA_TOUCH_LAST_PLAYED, (_e, mediaSourceId: string) => {
    mediaService.touchLastPlayed(mediaSourceId);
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
    void activeAudioService?.dispose();
    windowManager?.destroyAll();
    db?.close();
  });
}
