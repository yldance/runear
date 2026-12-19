import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Agent } from 'http';
import type { ChunkItemPayload, ChunkStudyItem } from '@shared/models/study-item';
import type { SessionFilter } from '@shared/models/session';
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
} from '@shared/models/media';
import {
  computeSplitSentence,
  cuesToChunkPayloads,
  exportChunksToSrt,
  parseSrtOrVtt,
  resegmentCues,
  segmentTimedWords,
  type RawSubtitleCue,
  type TimedWord,
} from '@shared/engine/subtitle-parser';
import { extractVideoUrlFromInput } from '@shared/engine/video-url-parser';
import type { MediaRepository } from '../storage/repositories/media-repo';
import type { SettingsRepository } from '../storage/repositories/settings-repo';
import { AudioExtractor, detectMediaType } from './audio-extractor';
import { WhisperService } from './whisper-service';
import { GeminiService } from './gemini-service';
import { OnlineVideoService } from './online-video-service';

function safeFileSize(filePath?: string): number {
  if (!filePath) return 0;
  try {
    return fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  } catch {
    return 0;
  }
}

function isPathInsideDir(filePath: string, rootDir: string): boolean {
  const resolvedFile = path.resolve(filePath);
  const resolvedRoot = path.resolve(rootDir);
  if (process.platform === 'darwin' || process.platform === 'win32') {
    const f = resolvedFile.toLowerCase();
    const r = resolvedRoot.toLowerCase();
    return f === r || f.startsWith(r + path.sep);
  }
  return resolvedFile === resolvedRoot || resolvedFile.startsWith(resolvedRoot + path.sep);
}

function expandHomeDir(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (trimmed === '~') return os.homedir();
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function moveFileSafely(srcPath: string, destPath: string): void {
  if (path.resolve(srcPath) === path.resolve(destPath)) return;
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  try {
    fs.renameSync(srcPath, destPath);
  } catch (err) {
    // Cross-device link (e.g. moving to external SSD/USB drive): copy + remove
    if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
      fs.copyFileSync(srcPath, destPath);
      fs.rmSync(srcPath, { force: true });
      return;
    }
    throw err;
  }
}

export class MediaService {
  private readonly defaultUserDataDir: string;
  private readonly defaultMediaLibraryDir: string;
  private readonly legacyAudioCacheDir: string;
  private readonly legacyThumbsDir: string;
  private readonly extractor: AudioExtractor;
  private readonly whisper: WhisperService;
  private readonly gemini: GeminiService;
  private readonly onlineVideo: OnlineVideoService;
  private readonly thumbBackfillInflight = new Set<string>();

  constructor(
    private readonly mediaRepo: MediaRepository,
    private readonly settingsRepo: SettingsRepository,
    userDataDir: string,
    private readonly onProgress: (progress: MediaTaskProgress) => void,
    proxyAgentResolver?: (targetUrl: string) => Promise<Agent | undefined>,
    proxyUrlResolver?: (targetUrl: string) => Promise<string | undefined>,
    private readonly trashFile?: (filePath: string) => Promise<void>,
  ) {
    this.defaultUserDataDir = userDataDir;
    this.defaultMediaLibraryDir = path.join(userDataDir, 'media-library');
    this.legacyAudioCacheDir = path.join(userDataDir, 'media-cache');
    this.legacyThumbsDir = path.join(userDataDir, 'media-thumbs');
    this.ensureStorageLayout(this.defaultMediaLibraryDir);
    this.extractor = new AudioExtractor(path.join(userDataDir, 'media-tools'));
    this.whisper = new WhisperService(userDataDir, proxyAgentResolver);
    this.gemini = new GeminiService();
    this.onlineVideo = new OnlineVideoService(userDataDir, proxyUrlResolver, proxyAgentResolver);
  }

  private ensureStorageLayout(rootDir: string): void {
    fs.mkdirSync(path.join(rootDir, 'videos'), { recursive: true });
    fs.mkdirSync(path.join(rootDir, 'audio'), { recursive: true });
    fs.mkdirSync(path.join(rootDir, 'thumbs'), { recursive: true });
  }

  getDefaultStorageRoot(): string {
    this.ensureStorageLayout(this.defaultMediaLibraryDir);
    return this.defaultMediaLibraryDir;
  }

  getActiveStorageRoot(): string {
    const custom = this.settingsRepo.get().media.customStorageDir?.trim();
    if (custom) {
      try {
        const resolved = path.resolve(expandHomeDir(custom));
        this.ensureStorageLayout(resolved);
        return resolved;
      } catch {
        // Fall back to default dedicated media-library folder if custom path is unavailable (e.g. unmounted drive)
      }
    }
    return this.getDefaultStorageRoot();
  }

  private getActiveDownloadsDir(): string {
    const dir = path.join(this.getActiveStorageRoot(), 'videos');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private getActiveAudioCacheDir(): string {
    const dir = path.join(this.getActiveStorageRoot(), 'audio');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private getActiveThumbsDir(): string {
    const dir = path.join(this.getActiveStorageRoot(), 'thumbs');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  private isManagedDownloadPath(filePath?: string): boolean {
    if (!filePath) return false;
    const activeRoot = this.getActiveStorageRoot();
    const roots = [
      path.join(activeRoot, 'videos'),
      path.join(activeRoot, 'media-downloads'),
      path.join(this.defaultMediaLibraryDir, 'videos'),
      path.join(this.defaultUserDataDir, 'media-downloads'),
      this.onlineVideo.getDownloadsDir(),
    ];
    return roots.some((root) => isPathInsideDir(filePath, root));
  }

  private isManagedAudioPath(filePath?: string): boolean {
    if (!filePath) return false;
    const activeRoot = this.getActiveStorageRoot();
    const roots = [
      path.join(activeRoot, 'audio'),
      path.join(activeRoot, 'media-cache'),
      path.join(this.defaultMediaLibraryDir, 'audio'),
      this.legacyAudioCacheDir,
    ];
    return roots.some((root) => isPathInsideDir(filePath, root));
  }

  private isManagedThumbPath(filePath?: string): boolean {
    if (!filePath) return false;
    const activeRoot = this.getActiveStorageRoot();
    const roots = [
      path.join(activeRoot, 'thumbs'),
      path.join(activeRoot, 'media-thumbs'),
      path.join(this.defaultMediaLibraryDir, 'thumbs'),
      this.legacyThumbsDir,
    ];
    return roots.some((root) => isPathInsideDir(filePath, root));
  }

  private isInternalAppManagedPath(filePath?: string): boolean {
    if (!filePath) return false;
    return (
      this.isManagedDownloadPath(filePath) ||
      this.isManagedAudioPath(filePath) ||
      this.isManagedThumbPath(filePath) ||
      isPathInsideDir(filePath, path.join(this.defaultUserDataDir, 'samples'))
    );
  }

  private hydrateSource(src: MediaSource): MediaSource {
    const isManagedFile = this.isManagedDownloadPath(src.filePath);
    let fileSizeBytes = src.fileSizeBytes;
    let audioSizeBytes = src.audioSizeBytes;

    // Backfill accurate sizes for legacy records imported before size tracking
    if (fileSizeBytes === 0 && !src.videoSlimmed && fs.existsSync(src.filePath)) {
      fileSizeBytes = safeFileSize(src.filePath);
      if (fileSizeBytes > 0) {
        this.mediaRepo.updateSource(src.id, { fileSizeBytes });
      }
    }
    if (audioSizeBytes === 0 && src.audioPath && fs.existsSync(src.audioPath)) {
      audioSizeBytes = safeFileSize(src.audioPath);
      if (audioSizeBytes > 0) {
        this.mediaRepo.updateSource(src.id, { audioSizeBytes });
      }
    }

    // Lazily generate cover thumbnail for existing videos without blocking UI
    if (
      src.mediaType === 'video' &&
      !src.videoSlimmed &&
      (!src.thumbnailPath || !fs.existsSync(src.thumbnailPath)) &&
      fs.existsSync(src.filePath) &&
      !this.thumbBackfillInflight.has(src.id)
    ) {
      this.thumbBackfillInflight.add(src.id);
      const outThumb = path.join(this.getActiveThumbsDir(), `${src.id}.jpg`);
      void this.extractor
        .extractThumbnail(src.filePath, outThumb)
        .then((saved) => {
          if (saved) {
            this.mediaRepo.updateSource(src.id, { thumbnailPath: saved });
          }
        })
        .catch(() => {})
        .finally(() => {
          this.thumbBackfillInflight.delete(src.id);
        });
    }

    return {
      ...src,
      fileSizeBytes,
      audioSizeBytes,
      isManagedFile,
    };
  }

  listSources(): MediaSource[] {
    return this.mediaRepo.listSources().map((s) => this.hydrateSource(s));
  }

  getSource(id: string): MediaSource | null {
    const src = this.mediaRepo.getSource(id);
    return src ? this.hydrateSource(src) : null;
  }

  touchLastPlayed(id: string): void {
    this.mediaRepo.touchLastPlayed(id);
  }

  resolveThumbFilePath(id: string): string | null {
    const src = this.mediaRepo.getSource(id);
    if (!src?.thumbnailPath) return null;
    return fs.existsSync(src.thumbnailPath) ? src.thumbnailPath : null;
  }

  resolveVideoFilePath(id: string): string | null {
    const src = this.mediaRepo.getSource(id);
    if (!src) return null;
    if (fs.existsSync(src.filePath)) return src.filePath;
    if (src.audioPath && fs.existsSync(src.audioPath)) return src.audioPath;
    return null;
  }

  resolveAudioFilePath(id: string): string | null {
    const src = this.mediaRepo.getSource(id);
    if (!src) return null;
    if (src.audioPath && fs.existsSync(src.audioPath)) return src.audioPath;
    if (fs.existsSync(src.filePath)) return src.filePath;
    return null;
  }

  buildVideoUrl(mediaSourceId: string): string {
    return `els-media://video/${encodeURIComponent(mediaSourceId)}`;
  }

  buildAudioUrl(mediaSourceId: string): string {
    return `els-media://audio/${encodeURIComponent(mediaSourceId)}`;
  }

  private findSiblingSubtitle(mediaPath: string): string | undefined {
    const dir = path.dirname(mediaPath);
    const stem = path.basename(mediaPath, path.extname(mediaPath));
    const candidates = [
      path.join(dir, `${stem}.srt`),
      path.join(dir, `${stem}.vtt`),
      path.join(dir, `${stem}.en.srt`),
      path.join(dir, `${stem}.en.vtt`),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return undefined;
  }

  async importMedia(req: ImportMediaRequest): Promise<MediaSource> {
    const filePath = req.filePath.trim();
    if (!filePath || !fs.existsSync(filePath)) {
      throw new Error('找不到所选视频或音频文件');
    }

    const mediaId = `media-${crypto.randomUUID().slice(0, 10)}`;
    let mediaType = detectMediaType(filePath);
    if (mediaType === 'video' && (await this.extractor.hasVideoStream(filePath)) === false) {
      mediaType = 'audio';
    }
    const title = req.title?.trim() || path.basename(filePath, path.extname(filePath));
    const autoSubPath = req.subtitlePath?.trim() || this.findSiblingSubtitle(filePath);
    const cachedAudioPath = path.join(this.getActiveAudioCacheDir(), `${mediaId}.m4a`);
    const thumbPath = path.join(this.getActiveThumbsDir(), `${mediaId}.jpg`);

    this.onProgress({
      mediaSourceId: mediaId,
      taskType: 'import',
      stage: 'extracting',
      percent: 25,
      message: `正在导入「${title}」并提取本地轻量音轨...`,
      done: false,
    });

    let durationMs = 0;
    let savedAudioPath: string | undefined;
    try {
      const extracted = await this.extractor.extractCachedAudio(filePath, cachedAudioPath);
      durationMs = extracted.durationMs;
      savedAudioPath = extracted.audioPath;
    } catch (err) {
      // Non-fatal: still allow importing video so user can watch/import SRT even without audio extraction
      console.warn('[MediaService] Audio extraction deferred:', (err as Error).message);
      durationMs = await this.extractor.probeDurationMs(filePath);
    }

    const savedThumbPath =
      mediaType === 'video' ? await this.extractor.extractThumbnail(filePath, thumbPath) : null;

    let source = this.mediaRepo.createSource({
      id: mediaId,
      title,
      filePath,
      audioPath: savedAudioPath,
      subtitlePath: autoSubPath,
      thumbnailPath: savedThumbPath ?? undefined,
      sourceUrl: req.sourceUrl,
      sourcePlatform: req.sourcePlatform ?? 'local',
      mediaType,
      durationMs,
      fileSizeBytes: safeFileSize(filePath),
      audioSizeBytes: safeFileSize(savedAudioPath),
    });

    if (autoSubPath && fs.existsSync(autoSubPath)) {
      try {
        const autoMerge = this.settingsRepo.get().media.whisper.autoMergeSentences;
        const imported = this.importSubtitle({
          mediaSourceId: source.id,
          subtitlePath: autoSubPath,
          autoMergeSentences: autoMerge,
        });
        source = imported.source;
      } catch (err) {
        console.warn('[MediaService] Auto-subtitle parse skipped:', (err as Error).message);
      }
    }

    this.onProgress({
      mediaSourceId: source.id,
      taskType: 'import',
      stage: 'done',
      percent: 100,
      message:
        source.sentenceCount > 0
          ? `已导入「${title}」，并自动匹配同名字幕（共 ${source.sentenceCount} 句）`
          : `已导入「${title}」，可点击「本地 Whisper 识别」或「导入字幕」生成逐句时间轴`,
      done: true,
    });

    return source;
  }

  private getWordsCachePath(mediaSourceId: string, audioPath?: string): string {
    if (audioPath) {
      const sibling = path.join(path.dirname(audioPath), `${mediaSourceId}.words.json`);
      if (fs.existsSync(sibling)) return sibling;
    }
    const active = path.join(this.getActiveAudioCacheDir(), `${mediaSourceId}.words.json`);
    if (fs.existsSync(active)) return active;
    const legacy = path.join(this.legacyAudioCacheDir, `${mediaSourceId}.words.json`);
    if (fs.existsSync(legacy)) return legacy;
    return active;
  }

  private saveWordsCache(mediaSourceId: string, words: TimedWord[]): void {
    if (words.length === 0) return;
    try {
      const target = path.join(this.getActiveAudioCacheDir(), `${mediaSourceId}.words.json`);
      fs.writeFileSync(target, JSON.stringify(words), 'utf8');
    } catch (err) {
      console.warn(`[MediaService] Failed to cache word timings for ${mediaSourceId}:`, (err as Error).message);
    }
  }

  private loadWordsCache(mediaSourceId: string, audioPath?: string): TimedWord[] | null {
    const cachePath = this.getWordsCachePath(mediaSourceId, audioPath);
    if (!fs.existsSync(cachePath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      return Array.isArray(parsed) && parsed.length > 0 ? (parsed as TimedWord[]) : null;
    } catch {
      return null;
    }
  }

  async deleteMedia(id: string, deleteLocalFile = true): Promise<DeleteMediaResult> {
    const removed = this.mediaRepo.deleteSource(id);
    const deletedFiles: string[] = [];
    const failedFiles: string[] = [];
    if (!removed) return { deletedFiles, failedFiles };

    // Safety guard: avoid deleting a file path if another source record still points to it
    const remainingSources = this.mediaRepo.listSources();
    const stillReferenced = new Set<string>();
    for (const s of remainingSources) {
      if (s.filePath) stillReferenced.add(path.resolve(s.filePath));
      if (s.audioPath) stillReferenced.add(path.resolve(s.audioPath));
      if (s.subtitlePath) stillReferenced.add(path.resolve(s.subtitlePath));
      if (s.thumbnailPath) stillReferenced.add(path.resolve(s.thumbnailPath));
    }

    const handled = new Set<string>();
    const removeFile = async (targetPath: string | undefined, preferTrash: boolean): Promise<void> => {
      if (!targetPath) return;
      const resolved = path.resolve(targetPath);
      if (handled.has(resolved) || stillReferenced.has(resolved)) return;
      handled.add(resolved);
      if (!fs.existsSync(resolved)) return;

      try {
        if (preferTrash && this.trashFile) {
          try {
            await this.trashFile(resolved);
            deletedFiles.push(resolved);
            return;
          } catch {
            // Fall through to direct unlink if Trash fails (e.g. external/network volume)
          }
        }
        fs.rmSync(resolved, { force: true });
        deletedFiles.push(resolved);
      } catch (err) {
        console.warn(`[MediaService] Failed to delete file ${resolved}:`, (err as Error).message);
        failedFiles.push(resolved);
      }
    };

    // Always remove internal extracted audio, word-timing cache, cover thumbnail, and managed subtitles
    if (removed.audioPath && this.isManagedAudioPath(removed.audioPath)) {
      await removeFile(removed.audioPath, false);
    }
    const wordsCache = this.getWordsCachePath(removed.id, removed.audioPath);
    if (fs.existsSync(wordsCache)) {
      await removeFile(wordsCache, false);
    }
    if (removed.thumbnailPath && this.isManagedThumbPath(removed.thumbnailPath)) {
      await removeFile(removed.thumbnailPath, false);
    }
    if (removed.subtitlePath && this.isInternalAppManagedPath(removed.subtitlePath)) {
      await removeFile(removed.subtitlePath, false);
    }

    // Delete the source video/audio file on disk when requested (default: true)
    if (deleteLocalFile && removed.filePath) {
      const isManaged = this.isInternalAppManagedPath(removed.filePath);
      await removeFile(removed.filePath, !isManaged);
    }

    return { deletedFiles, failedFiles };
  }

  /**
   * Validate, persist, and optionally migrate existing managed media files to a new storage directory.
   * Passing an empty string resets storage back to the dedicated default `media-library` folder.
   */
  setStorageDir(rawDirPath: string, migrateExisting = true): SetStorageDirResult {
    const trimmed = rawDirPath.trim();
    const isCustom = trimmed.length > 0;
    const targetRoot = isCustom
      ? path.resolve(expandHomeDir(trimmed))
      : path.resolve(this.defaultMediaLibraryDir);

    // Ensure directory structure exists and is writable before saving setting
    try {
      this.ensureStorageLayout(targetRoot);
      const probe = path.join(targetRoot, `.runear-write-probe-${Date.now()}`);
      fs.writeFileSync(probe, 'ok', 'utf8');
      fs.rmSync(probe, { force: true });
    } catch (err) {
      throw new Error(
        `无法写入目标目录「${targetRoot}」：${(err as Error).message}。请检查 macOS 文件夹权限或换选其他目录。`,
      );
    }

    const prevRoot = this.getActiveStorageRoot();
    const prevSettings = this.settingsRepo.get();
    this.settingsRepo.update({
      media: {
        ...prevSettings.media,
        customStorageDir: isCustom ? targetRoot : '',
      },
    });

    let migratedFiles = 0;
    if (migrateExisting) {
      const targetVideosDir = path.join(targetRoot, 'videos');
      const targetAudioDir = path.join(targetRoot, 'audio');
      const targetThumbsDir = path.join(targetRoot, 'thumbs');
      const isFromPrevVideos = (p: string): boolean =>
        this.isManagedDownloadPath(p) ||
        isPathInsideDir(p, path.join(prevRoot, 'videos')) ||
        isPathInsideDir(p, path.join(prevRoot, 'media-downloads'));
      const isFromPrevAudio = (p: string): boolean =>
        this.isManagedAudioPath(p) ||
        isPathInsideDir(p, path.join(prevRoot, 'audio')) ||
        isPathInsideDir(p, path.join(prevRoot, 'media-cache'));
      const isFromPrevThumbs = (p: string): boolean =>
        this.isManagedThumbPath(p) ||
        isPathInsideDir(p, path.join(prevRoot, 'thumbs')) ||
        isPathInsideDir(p, path.join(prevRoot, 'media-thumbs'));

      const sources = this.mediaRepo.listSources();
      for (const src of sources) {
        const patch: Parameters<MediaRepository['updateSource']>[1] = {};

        // Migrate managed video/download file
        if (
          src.filePath &&
          !src.videoSlimmed &&
          fs.existsSync(src.filePath) &&
          isFromPrevVideos(src.filePath) &&
          !isPathInsideDir(src.filePath, targetVideosDir)
        ) {
          const dest = path.join(targetVideosDir, path.basename(src.filePath));
          try {
            moveFileSafely(src.filePath, dest);
            patch.filePath = dest;
            migratedFiles += 1;
          } catch (err) {
            console.warn(`[MediaService] Skip migrating video ${src.filePath}:`, (err as Error).message);
          }
        }

        // Migrate managed audio cache (and companion word-timing cache if present)
        if (
          src.audioPath &&
          fs.existsSync(src.audioPath) &&
          isFromPrevAudio(src.audioPath) &&
          !isPathInsideDir(src.audioPath, targetAudioDir)
        ) {
          const dest = path.join(targetAudioDir, path.basename(src.audioPath));
          try {
            const audioWasPrimary = src.filePath === src.audioPath;
            const prevWordsCache = path.join(path.dirname(src.audioPath), `${src.id}.words.json`);
            moveFileSafely(src.audioPath, dest);
            patch.audioPath = dest;
            if (audioWasPrimary) patch.filePath = dest;
            migratedFiles += 1;
            if (fs.existsSync(prevWordsCache)) {
              moveFileSafely(prevWordsCache, path.join(targetAudioDir, `${src.id}.words.json`));
            }
          } catch (err) {
            console.warn(`[MediaService] Skip migrating audio ${src.audioPath}:`, (err as Error).message);
          }
        }

        // Migrate managed thumbnail
        if (
          src.thumbnailPath &&
          fs.existsSync(src.thumbnailPath) &&
          isFromPrevThumbs(src.thumbnailPath) &&
          !isPathInsideDir(src.thumbnailPath, targetThumbsDir)
        ) {
          const dest = path.join(targetThumbsDir, path.basename(src.thumbnailPath));
          try {
            moveFileSafely(src.thumbnailPath, dest);
            patch.thumbnailPath = dest;
            migratedFiles += 1;
          } catch (err) {
            console.warn(`[MediaService] Skip migrating thumb ${src.thumbnailPath}:`, (err as Error).message);
          }
        }

        // Migrate managed downloaded subtitle
        if (
          src.subtitlePath &&
          fs.existsSync(src.subtitlePath) &&
          isFromPrevVideos(src.subtitlePath) &&
          !isPathInsideDir(src.subtitlePath, targetVideosDir)
        ) {
          const dest = path.join(targetVideosDir, path.basename(src.subtitlePath));
          try {
            moveFileSafely(src.subtitlePath, dest);
            patch.subtitlePath = dest;
            migratedFiles += 1;
          } catch (err) {
            console.warn(`[MediaService] Skip migrating subtitle ${src.subtitlePath}:`, (err as Error).message);
          }
        }

        if (Object.keys(patch).length > 0) {
          this.mediaRepo.updateSource(src.id, patch);
        }
      }
    }

    return {
      storageDir: this.getActiveStorageRoot(),
      isCustom: Boolean(this.settingsRepo.get().media.customStorageDir?.trim()),
      migratedFiles,
      stats: this.getStorageStats(),
    };
  }

  /**
   * Slim a video source to audio-only mode: removes the large managed MP4 file
   * (~95% space saved) while preserving the lightweight M4A original audio track,
   * cover thumbnail, all subtitles, translations, linking notes, and SRS mastery!
   */
  async slimToAudioOnly(id: string): Promise<{ source: MediaSource; freedBytes: number }> {
    const existing = this.getSource(id);
    if (!existing) throw new Error('找不到对应视频记录');

    // Ensure lightweight M4A audio exists before touching video
    let audioPath = existing.audioPath;
    if (!audioPath || !fs.existsSync(audioPath)) {
      if (!fs.existsSync(existing.filePath)) {
        throw new Error('原视频与音频缓存均不存在，无法瘦身');
      }
      const targetM4a = path.join(this.getActiveAudioCacheDir(), `${existing.id}.m4a`);
      const extracted = await this.extractor.extractCachedAudio(existing.filePath, targetM4a);
      audioPath = extracted.audioPath;
    }

    let freedBytes = 0;
    if (
      this.isManagedDownloadPath(existing.filePath) &&
      existing.filePath !== audioPath &&
      fs.existsSync(existing.filePath)
    ) {
      freedBytes = safeFileSize(existing.filePath);
      fs.rmSync(existing.filePath, { force: true });
    }

    const updated = this.mediaRepo.updateSource(existing.id, {
      filePath: audioPath,
      audioPath,
      mediaType: 'audio',
      fileSizeBytes: 0,
      audioSizeBytes: safeFileSize(audioPath),
      videoSlimmed: true,
    });

    return { source: this.hydrateSource(updated), freedBytes };
  }

  async batchSlimToAudio(mediaIds?: string[]): Promise<{ slimmedCount: number; freedBytes: number }> {
    const all = this.listSources();
    const targets = all.filter((s) => {
      if (s.videoSlimmed || !s.isManagedFile || s.mediaType !== 'video') return false;
      if (mediaIds && mediaIds.length > 0) return mediaIds.includes(s.id);
      return true;
    });

    let slimmedCount = 0;
    let freedBytes = 0;
    for (const target of targets) {
      try {
        const res = await this.slimToAudioOnly(target.id);
        slimmedCount += 1;
        freedBytes += res.freedBytes;
      } catch (err) {
        console.warn(`[MediaService] Failed to slim ${target.id}:`, (err as Error).message);
      }
    }

    return { slimmedCount, freedBytes };
  }

  getStorageStats(): MediaStorageStats {
    const sources = this.listSources();
    let videoFileCount = 0;
    let slimmedCount = 0;
    let videoBytes = 0;
    let audioBytes = 0;
    let thumbBytes = 0;
    let reclaimableBytes = 0;

    for (const src of sources) {
      if (src.videoSlimmed) slimmedCount += 1;
      const aBytes = safeFileSize(src.audioPath);
      const tBytes = safeFileSize(src.thumbnailPath);
      audioBytes += aBytes;
      thumbBytes += tBytes;

      if (!src.videoSlimmed && src.mediaType === 'video' && src.isManagedFile) {
        const vBytes = safeFileSize(src.filePath);
        if (vBytes > 0) {
          videoFileCount += 1;
          videoBytes += vBytes;
          reclaimableBytes += vBytes;
        }
      }
    }

    const activeDir = this.getActiveStorageRoot();
    const defaultDir = this.getDefaultStorageRoot();

    return {
      storageDir: activeDir,
      defaultStorageDir: defaultDir,
      isCustomStorageDir: path.resolve(activeDir) !== path.resolve(defaultDir),
      totalSources: sources.length,
      videoFileCount,
      slimmedCount,
      videoBytes,
      audioBytes,
      thumbBytes,
      totalManagedBytes: videoBytes + audioBytes + thumbBytes,
      reclaimableBytes,
    };
  }

  getDownloaderStatus(): DownloaderRuntimeStatus {
    const cfg = this.settingsRepo.get().media.downloader;
    return this.onlineVideo.getRuntimeStatus(cfg.customYtDlpPath);
  }

  async installDownloaderViaBrew(): Promise<DownloaderRuntimeStatus> {
    return this.onlineVideo.installYtDlpViaBrew(this.onProgress);
  }

  cancelUrlDownload(): void {
    this.onlineVideo.cancelActiveDownload();
  }

  async importFromUrl(req: ImportMediaFromUrlRequest): Promise<ImportMediaFromUrlResult> {
    const parsed = extractVideoUrlFromInput(req.rawInput);
    if (!parsed) {
      throw new Error('未识别到有效视频链接，请粘贴包含 https:// 的 YouTube、B站或抖音链接/分享文本');
    }

    // Reuse already-downloaded video for the same URL unless forced or previous file is missing audio/video
    if (!req.forceRedownload) {
      const existing = this.mediaRepo.findSourceByUrl(parsed.url);
      if (existing && fs.existsSync(existing.filePath)) {
        const hasValidAudio =
          Boolean(existing.audioPath && fs.existsSync(existing.audioPath)) ||
          (await this.extractor.hasAudioStream(existing.filePath)) !== false;
        const needsVideo = !req.audioOnly && !existing.videoSlimmed;
        const hasValidVideo =
          !needsVideo || (await this.extractor.hasVideoStream(existing.filePath)) !== false;

        if (hasValidAudio && hasValidVideo) {
          this.onProgress({
            mediaSourceId: existing.id,
            taskType: 'import_url',
            stage: 'done',
            percent: 100,
            message: `该链接已保存在本地视频库中，直接打开「${existing.title}」（无需重复下载）`,
            done: true,
          });
          return {
            source: existing,
            reusedExisting: true,
            subtitleSource: existing.sentenceCount > 0 ? 'remote' : 'none',
            sentenceCount: existing.sentenceCount,
          };
        }

        // Previous download was incomplete (missing audio or video track); remove broken entry so fresh DASH merge replaces it
        await this.deleteMedia(existing.id, true);
      }
    }

    const mediaSettings = this.settingsRepo.get().media;
    const downloaderCfg = mediaSettings.downloader;
    const preferRemoteSubtitles = req.preferRemoteSubtitles ?? downloaderCfg.preferRemoteSubtitles;
    const autoTranscribe = req.autoTranscribe ?? downloaderCfg.autoTranscribeAfterDownload;
    const cookieBrowser = req.cookieBrowser ?? downloaderCfg.cookieBrowser;

    try {
      const downloaded = await this.onlineVideo.downloadFromUrl(
        {
          rawInput: req.rawInput,
          customTitle: req.title,
          customYtDlpPath: downloaderCfg.customYtDlpPath,
          cookieBrowser,
          preferRemoteSubtitles,
          audioOnly: req.audioOnly,
          maxVideoHeight: downloaderCfg.maxVideoHeight,
          targetDownloadsDir: this.getActiveDownloadsDir(),
        },
        this.onProgress,
      );

      this.onProgress({
        taskType: 'import_url',
        stage: 'importing',
        percent: 90,
        message: `下载完成，正在导入「${downloaded.title}」到本地库...`,
        done: false,
      });

      let source = await this.importMedia({
        filePath: downloaded.filePath,
        title: downloaded.title,
        subtitlePath: downloaded.subtitlePath,
        sourceUrl: downloaded.sourceUrl,
        sourcePlatform: downloaded.platform,
      });

      if (downloaded.durationMs > 0 && source.durationMs === 0) {
        source = this.mediaRepo.updateSource(source.id, { durationMs: downloaded.durationMs });
      }

      let subtitleSource: 'remote' | 'whisper-local' | 'none' =
        source.sentenceCount > 0 ? 'remote' : 'none';

      // Auto-transcribe locally with Whisper if no platform English subtitle was grabbed
      if (source.sentenceCount === 0 && autoTranscribe) {
        const whisperStatus = this.getWhisperStatus();
        if (
          whisperStatus.binaryFound &&
          whisperStatus.installedModels.includes(whisperStatus.activeModel)
        ) {
          const transcribed = await this.transcribe({
            mediaSourceId: source.id,
            engine: 'whisper-local',
            model: whisperStatus.activeModel,
          });
          source = transcribed.source;
          subtitleSource = 'whisper-local';
        }
      }

      this.onProgress({
        mediaSourceId: source.id,
        taskType: 'import_url',
        stage: 'done',
        percent: 100,
        message:
          source.sentenceCount > 0
            ? `已解析导入「${source.title}」（共 ${source.sentenceCount} 句，已永久保存本地）！`
            : `已下载导入「${source.title}」，点击「本地 Whisper 识别」即可生成逐句时间轴`,
        done: true,
      });

      return {
        source,
        reusedExisting: false,
        subtitleSource,
        sentenceCount: source.sentenceCount,
      };
    } catch (err) {
      const msg = (err as Error).message || '链接解析失败';
      this.onProgress({
        taskType: 'import_url',
        stage: 'error',
        percent: 0,
        message: msg,
        done: true,
        error: msg,
      });
      throw err;
    }
  }

  updateTitle(id: string, title: string): MediaSource {
    return this.mediaRepo.updateSource(id, { title });
  }

  importSubtitle(req: ImportSubtitleRequest): { source: MediaSource; sentenceCount: number } {
    const existing = this.mediaRepo.getSource(req.mediaSourceId);
    if (!existing) throw new Error('找不到对应视频记录');

    let raw = req.rawText ?? '';
    let subtitlePath = existing.subtitlePath;
    if (req.subtitlePath?.trim()) {
      if (!fs.existsSync(req.subtitlePath)) {
        throw new Error('找不到所选字幕文件');
      }
      raw = fs.readFileSync(req.subtitlePath, 'utf8');
      subtitlePath = req.subtitlePath;
    }

    const parsedCues = parseSrtOrVtt(raw);
    if (parsedCues.length === 0) {
      throw new Error('未能从字幕文件中解析出有效时间轴，请检查是否为标准 SRT 或 VTT 格式');
    }

    const whisperCfg = this.settingsRepo.get().media.whisper;
    const shouldMerge = req.autoMergeSentences ?? whisperCfg.autoMergeSentences;
    const granularity = whisperCfg.segmentationGranularity ?? 'standard';
    const finalCues = shouldMerge ? resegmentCues(parsedCues, granularity) : parsedCues;
    const payloads = cuesToChunkPayloads(existing.id, finalCues);

    this.mediaRepo.replaceSentences(existing.id, payloads);
    const maxEndMs = finalCues.reduce((acc, c) => Math.max(acc, c.endMs), existing.durationMs);
    const updated = this.mediaRepo.updateSource(existing.id, {
      subtitlePath,
      durationMs: Math.max(existing.durationMs, maxEndMs),
      transcriptStatus: 'ready',
      transcriptError: null,
      transcriptEngine: 'srt',
    });

    return { source: updated, sentenceCount: payloads.length };
  }

  buildSrtContent(mediaSourceId: string): { title: string; content: string } {
    const source = this.mediaRepo.getSource(mediaSourceId);
    if (!source) throw new Error('找不到对应视频');
    const items = this.mediaRepo.listSentences(mediaSourceId, 'all');
    return {
      title: source.title,
      content: exportChunksToSrt(
        items.map((i) => i.payload),
        true,
      ),
    };
  }

  listSentences(mediaSourceId: string, filter: SessionFilter = 'all'): ChunkStudyItem[] {
    return this.mediaRepo.listSentences(mediaSourceId, filter);
  }

  createSentence(
    mediaSourceId: string,
    payload: Omit<ChunkItemPayload, 'mediaSourceId'>,
  ): ChunkStudyItem {
    return this.mediaRepo.createSentence(mediaSourceId, payload);
  }

  updateSentence(itemId: string, patch: Partial<ChunkItemPayload>): ChunkStudyItem {
    return this.mediaRepo.updateSentence(itemId, patch);
  }

  deleteSentence(itemId: string): void {
    this.mediaRepo.deleteSentence(itemId);
  }

  mergeSentences(firstItemId: string, secondItemId: string): ChunkStudyItem {
    return this.mediaRepo.mergeSentences(firstItemId, secondItemId);
  }

  splitSentence(itemId: string, splitWordIndex: number): [ChunkStudyItem, ChunkStudyItem] {
    const existing = this.mediaRepo.getChunk(itemId);
    if (!existing) throw new Error('找不到要拆分的句子');
    const source = this.mediaRepo.getSource(existing.payload.mediaSourceId);
    const cachedWords = this.loadWordsCache(existing.payload.mediaSourceId, source?.audioPath) ?? undefined;
    const { leftText, rightText, splitMs } = computeSplitSentence(
      existing.payload.transcript,
      existing.payload.startMs,
      existing.payload.endMs,
      splitWordIndex,
      cachedWords,
    );
    return this.mediaRepo.splitSentence(itemId, leftText, rightText, splitMs);
  }

  /**
   * Instantly (<100ms) re-segment an already-transcribed media source into the chosen
   * granularity ('fine' | 'standard' | 'chunk') using cached word-level timestamps when
   * available, or re-grouping existing sentence cues otherwise. Preserves translations,
   * linking notes, stars, and mastery for unchanged sentences.
   */
  resegmentMedia(
    mediaSourceId: string,
    granularity: SegmentationGranularity,
  ): ResegmentMediaResult {
    const source = this.mediaRepo.getSource(mediaSourceId);
    if (!source) throw new Error('找不到对应视频记录');

    const existingItems = this.mediaRepo.listSentences(mediaSourceId, 'all');
    const cachedWords = this.loadWordsCache(mediaSourceId, source.audioPath);

    let nextCues: RawSubtitleCue[];
    let usedWordCache = false;
    if (cachedWords && cachedWords.length > 0) {
      nextCues = segmentTimedWords(cachedWords, granularity);
      usedWordCache = true;
    } else {
      if (existingItems.length === 0) {
        throw new Error('该视频暂无字幕句子，请先点击「本地 Whisper 识别」或「导入字幕」');
      }
      const existingCues: RawSubtitleCue[] = existingItems.map((item) => ({
        startMs: item.payload.startMs,
        endMs: item.payload.endMs,
        text: item.payload.transcript,
      }));
      nextCues = resegmentCues(existingCues, granularity);
    }

    // Preserve translations, linking notes, stars, and mastery for sentences whose text didn't change
    const prevPayloadByKey = new Map<
      string,
      { translationZh?: string; linkingNotes: string[]; tags: string[] }
    >();
    const prevMetaByKey = new Map<string, { masteryStatus: string; isStarred: boolean }>();
    for (const item of existingItems) {
      const key = item.payload.transcript.trim().toLowerCase();
      if (!key) continue;
      prevPayloadByKey.set(key, {
        translationZh: item.payload.translationZh,
        linkingNotes: item.payload.linkingNotes,
        tags: item.payload.tags,
      });
      prevMetaByKey.set(key, {
        masteryStatus: item.masteryStatus,
        isStarred: item.isStarred,
      });
    }

    const payloads = cuesToChunkPayloads(mediaSourceId, nextCues).map((p) => {
      const prev = prevPayloadByKey.get(p.transcript.trim().toLowerCase());
      if (!prev) return p;
      return {
        ...p,
        translationZh: prev.translationZh,
        linkingNotes: prev.linkingNotes,
        tags: prev.tags,
      };
    });

    this.mediaRepo.replaceSentences(mediaSourceId, payloads, prevMetaByKey);

    // Persist chosen granularity as the new default preference
    const curSettings = this.settingsRepo.get();
    this.settingsRepo.update({
      media: {
        ...curSettings.media,
        whisper: {
          ...curSettings.media.whisper,
          segmentationGranularity: granularity,
        },
      },
    });

    const updated = this.getSource(mediaSourceId)!;
    return {
      source: updated,
      sentenceCount: payloads.length,
      granularity,
      usedWordCache,
    };
  }

  getWhisperStatus(): WhisperRuntimeStatus {
    const cfg = this.settingsRepo.get().media.whisper;
    return this.whisper.getRuntimeStatus(cfg.model, cfg.customBinaryPath);
  }

  async downloadWhisperModel(modelId: WhisperModelId): Promise<WhisperRuntimeStatus> {
    await this.whisper.downloadModel(modelId, this.onProgress);
    const cur = this.settingsRepo.get();
    this.settingsRepo.update({
      media: {
        ...cur.media,
        whisper: { ...cur.media.whisper, model: modelId },
      },
    });
    return this.getWhisperStatus();
  }

  async installWhisperViaBrew(): Promise<WhisperRuntimeStatus> {
    await this.whisper.installWhisperViaBrew(this.onProgress);
    return this.getWhisperStatus();
  }

  async transcribe(req: TranscribeMediaRequest): Promise<{ source: MediaSource; sentenceCount: number }> {
    const source = this.mediaRepo.getSource(req.mediaSourceId);
    if (!source) throw new Error('找不到对应视频记录');

    const settings = this.settingsRepo.get().media;
    const autoMerge = req.autoMergeSentences ?? settings.whisper.autoMergeSentences;

    this.mediaRepo.updateSource(source.id, {
      transcriptStatus: 'extracting',
      transcriptError: null,
    });

    try {
      // Ensure cached lightweight M4A exists for floating playback & audio pipelines
      let audioPath = source.audioPath;
      let durationMs = source.durationMs;
      if (!audioPath || !fs.existsSync(audioPath)) {
        this.onProgress({
          mediaSourceId: source.id,
          taskType: 'transcribe',
          stage: 'extracting',
          percent: 8,
          message: '正在从视频中提取本地音轨...',
          done: false,
        });
        const targetM4a = path.join(this.getActiveAudioCacheDir(), `${source.id}.m4a`);
        const extracted = await this.extractor.extractCachedAudio(source.filePath, targetM4a);
        audioPath = extracted.audioPath;
        durationMs = Math.max(durationMs, extracted.durationMs);
        this.mediaRepo.updateSource(source.id, { audioPath, durationMs });
      }

      this.mediaRepo.updateSource(source.id, { transcriptStatus: 'transcribing' });

      if (req.engine === 'whisper-local') {
        const wavPath = path.join(this.getActiveAudioCacheDir(), `${source.id}.16k.wav`);
        try {
          this.onProgress({
            mediaSourceId: source.id,
            taskType: 'transcribe',
            stage: 'extracting',
            percent: 12,
            message: '正在转换 16kHz 单声道 WAV 供本地 Whisper 识别...',
            done: false,
          });

          await this.extractor.extractWhisperWav(source.filePath, wavPath, audioPath);

          const { cues: rawCues, words } = await this.whisper.transcribeWavDetailed(
            wavPath,
            source.id,
            {
              model: req.model ?? settings.whisper.model,
              language: req.language ?? settings.whisper.language,
              customBinaryPath: settings.whisper.customBinaryPath,
            },
            this.onProgress,
          );

          if (rawCues.length === 0 && words.length === 0) {
            throw new Error('本地 Whisper 未识别到有效语音内容，请确认视频包含清晰人声');
          }

          if (words.length > 0) {
            this.saveWordsCache(source.id, words);
          }

          const granularity = req.granularity ?? settings.whisper.segmentationGranularity ?? 'standard';
          const finalCues =
            words.length > 0
              ? autoMerge
                ? segmentTimedWords(words, granularity)
                : rawCues
              : autoMerge
                ? resegmentCues(rawCues, granularity)
                : rawCues;
          const payloads = cuesToChunkPayloads(source.id, finalCues);
          this.mediaRepo.replaceSentences(source.id, payloads);

          const maxEndMs = finalCues.reduce((acc, c) => Math.max(acc, c.endMs), durationMs);
          const updated = this.mediaRepo.updateSource(source.id, {
            durationMs: Math.max(durationMs, maxEndMs),
            transcriptStatus: 'ready',
            transcriptError: null,
            transcriptEngine: 'whisper-local',
          });

          this.onProgress({
            mediaSourceId: source.id,
            taskType: 'transcribe',
            stage: 'done',
            percent: 100,
            message: `本地 Whisper 识别完成！共生成 ${payloads.length} 句并永久保存，后续可随时离线复听。`,
            done: true,
          });

          return { source: updated, sentenceCount: payloads.length };
        } finally {
          // Remove temporary large 16kHz WAV after transcription; compact M4A stays cached
          fs.rmSync(wavPath, { force: true });
        }
      }

      // Gemini direct multimodal audio transcription
      const geminiCues = await this.gemini.transcribeAudioDirect(
        settings.gemini,
        source.id,
        audioPath,
        this.onProgress,
      );

      const payloads: ChunkItemPayload[] = geminiCues.map((c) => ({
        mediaSourceId: source.id,
        startMs: c.startMs,
        endMs: c.endMs,
        transcript: c.text,
        translationZh: c.translationZh,
        linkingNotes: c.linkingNotes ?? [],
        tags: [],
      }));

      this.mediaRepo.replaceSentences(source.id, payloads);
      const maxEndMs = geminiCues.reduce((acc, c) => Math.max(acc, c.endMs), durationMs);
      const updated = this.mediaRepo.updateSource(source.id, {
        durationMs: Math.max(durationMs, maxEndMs),
        transcriptStatus: 'ready',
        transcriptError: null,
        transcriptEngine: 'gemini',
      });

      this.onProgress({
        mediaSourceId: source.id,
        taskType: 'transcribe',
        stage: 'done',
        percent: 100,
        message: `Gemini 识别与翻译完成！共生成 ${payloads.length} 句并永久保存，后续无需重新生成。`,
        done: true,
      });

      return { source: updated, sentenceCount: payloads.length };
    } catch (err) {
      const msg = (err as Error).message || '转写失败';
      this.mediaRepo.updateSource(source.id, {
        transcriptStatus: 'failed',
        transcriptError: msg,
      });
      this.onProgress({
        mediaSourceId: source.id,
        taskType: 'transcribe',
        stage: 'error',
        percent: 0,
        message: msg,
        done: true,
        error: msg,
      });
      throw err;
    }
  }

  async enhanceWithGemini(
    mediaSourceId: string,
    onlyMissing = false,
  ): Promise<{ updatedCount: number; totalCount: number }> {
    const allSentences = this.mediaRepo.listSentences(mediaSourceId, 'all');
    if (allSentences.length === 0) {
      throw new Error('请先生成或导入英文字幕，再进行 Gemini 中文翻译与连读标注');
    }

    const targets = onlyMissing
      ? allSentences.filter((s) => !s.payload.translationZh?.trim() || s.payload.linkingNotes.length === 0)
      : allSentences;

    if (targets.length === 0) {
      this.onProgress({
        mediaSourceId,
        taskType: 'ai_enhance',
        stage: 'done',
        percent: 100,
        message: '所有句子都已有翻译和连读标注，无需重复调用 API！',
        done: true,
      });
      return { updatedCount: 0, totalCount: allSentences.length };
    }

    const config = this.settingsRepo.get().media.gemini;
    try {
      const enhanced = await this.gemini.enhanceSentences(
        config,
        mediaSourceId,
        targets,
        this.onProgress,
      );
      const updatedCount = this.mediaRepo.batchApplyEnhancements(enhanced);
      return { updatedCount, totalCount: allSentences.length };
    } catch (err) {
      const msg = (err as Error).message || 'Gemini 增强失败';
      this.onProgress({
        mediaSourceId,
        taskType: 'ai_enhance',
        stage: 'error',
        percent: 0,
        message: msg,
        done: true,
        error: msg,
      });
      throw err;
    }
  }

  async testGeminiConnection(): Promise<{ ok: boolean; message: string }> {
    return this.gemini.testConnection(this.settingsRepo.get().media.gemini);
  }

  async lookupWordInContext(word: string, sentence: string): Promise<WordContextLookupResult> {
    return this.gemini.lookupWordInContext(this.settingsRepo.get().media.gemini, word, sentence);
  }
}
