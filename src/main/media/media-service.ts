import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Agent } from 'http';
import type { ChunkItemPayload, ChunkStudyItem } from '@shared/models/study-item';
import type { SessionFilter } from '@shared/models/session';
import type {
  ImportMediaRequest,
  ImportSubtitleRequest,
  MediaSource,
  MediaTaskProgress,
  TranscribeMediaRequest,
  WhisperModelId,
  WhisperRuntimeStatus,
  WordContextLookupResult,
} from '@shared/models/media';
import {
  cuesToChunkPayloads,
  exportChunksToSrt,
  mergeCuesIntoSentences,
  parseSrtOrVtt,
} from '@shared/engine/subtitle-parser';
import type { MediaRepository } from '../storage/repositories/media-repo';
import type { SettingsRepository } from '../storage/repositories/settings-repo';
import { AudioExtractor, detectMediaType } from './audio-extractor';
import { WhisperService } from './whisper-service';
import { GeminiService } from './gemini-service';

export class MediaService {
  private readonly mediaCacheDir: string;
  private readonly extractor: AudioExtractor;
  private readonly whisper: WhisperService;
  private readonly gemini: GeminiService;

  constructor(
    private readonly mediaRepo: MediaRepository,
    private readonly settingsRepo: SettingsRepository,
    userDataDir: string,
    private readonly onProgress: (progress: MediaTaskProgress) => void,
    proxyAgentResolver?: (targetUrl: string) => Promise<Agent | undefined>,
  ) {
    this.mediaCacheDir = path.join(userDataDir, 'media-cache');
    fs.mkdirSync(this.mediaCacheDir, { recursive: true });
    this.extractor = new AudioExtractor(path.join(userDataDir, 'media-tools'));
    this.whisper = new WhisperService(userDataDir, proxyAgentResolver);
    this.gemini = new GeminiService();
  }

  listSources(): MediaSource[] {
    return this.mediaRepo.listSources();
  }

  getSource(id: string): MediaSource | null {
    return this.mediaRepo.getSource(id);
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
    const mediaType = detectMediaType(filePath);
    const title = req.title?.trim() || path.basename(filePath, path.extname(filePath));
    const autoSubPath = req.subtitlePath?.trim() || this.findSiblingSubtitle(filePath);
    const cachedAudioPath = path.join(this.mediaCacheDir, `${mediaId}.m4a`);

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

    let source = this.mediaRepo.createSource({
      id: mediaId,
      title,
      filePath,
      audioPath: savedAudioPath,
      subtitlePath: autoSubPath,
      mediaType,
      durationMs,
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

  deleteMedia(id: string): void {
    const removed = this.mediaRepo.deleteSource(id);
    if (removed?.audioPath && removed.audioPath.startsWith(this.mediaCacheDir)) {
      fs.rmSync(removed.audioPath, { force: true });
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

    const shouldMerge = req.autoMergeSentences ?? this.settingsRepo.get().media.whisper.autoMergeSentences;
    const finalCues = shouldMerge ? mergeCuesIntoSentences(parsedCues) : parsedCues;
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
        const targetM4a = path.join(this.mediaCacheDir, `${source.id}.m4a`);
        const extracted = await this.extractor.extractCachedAudio(source.filePath, targetM4a);
        audioPath = extracted.audioPath;
        durationMs = Math.max(durationMs, extracted.durationMs);
        this.mediaRepo.updateSource(source.id, { audioPath, durationMs });
      }

      this.mediaRepo.updateSource(source.id, { transcriptStatus: 'transcribing' });

      if (req.engine === 'whisper-local') {
        const wavPath = path.join(this.mediaCacheDir, `${source.id}.16k.wav`);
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

          const rawCues = await this.whisper.transcribeWav(
            wavPath,
            source.id,
            {
              model: req.model ?? settings.whisper.model,
              language: req.language ?? settings.whisper.language,
              customBinaryPath: settings.whisper.customBinaryPath,
            },
            this.onProgress,
          );

          if (rawCues.length === 0) {
            throw new Error('本地 Whisper 未识别到有效语音内容，请确认视频包含清晰人声');
          }

          const finalCues = autoMerge ? mergeCuesIntoSentences(rawCues) : rawCues;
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
