import type { AudioSegment } from '@shared/models/session';
import type { AudioCacheStats } from '@shared/ipc/channels';
import type { AudioResolveResult, TtsAudioProvider, TtsSynthesisRequest } from './audio-provider';
import { AudioCacheStore } from './cache-store';
import { EdgeTtsProvider } from './edge-tts-provider';
import { MacOsSayProvider } from './macos-say-provider';

export class AudioService {
  private readonly cache: AudioCacheStore;
  private readonly edgeProvider: TtsAudioProvider;
  private readonly fallbackProvider: TtsAudioProvider;
  private readonly inflight = new Map<string, Promise<AudioResolveResult>>();
  private preferOffline = false;

  constructor(
    cacheDir: string,
    providers?: { edge?: TtsAudioProvider; fallback?: TtsAudioProvider },
  ) {
    this.cache = new AudioCacheStore(cacheDir);
    this.edgeProvider = providers?.edge ?? new EdgeTtsProvider(6000);
    this.fallbackProvider = providers?.fallback ?? new MacOsSayProvider();
  }

  setPreferOffline(preferOffline: boolean): void {
    this.preferOffline = preferOffline;
  }

  getCacheFilePath(fileName: string): string {
    return this.cache.getFilePath(fileName);
  }

  buildMediaUrl(fileName: string): string {
    return `els-audio://local/${encodeURIComponent(fileName)}`;
  }

  getCacheStats(): AudioCacheStats {
    return this.cache.getStats();
  }

  clearCache(): AudioCacheStats {
    return this.cache.clear();
  }

  async resolveTtsSegment(segment: AudioSegment): Promise<AudioResolveResult> {
    if (segment.kind !== 'tts' || !segment.text || !segment.voice || !segment.language) {
      throw new Error(`Invalid TTS segment: ${segment.id}`);
    }

    const req: TtsSynthesisRequest = {
      text: segment.text,
      voice: segment.voice,
      language: segment.language,
    };

    const edgeFileName = this.cache.buildFileName(
      this.edgeProvider.id,
      req.voice,
      req.text,
      this.edgeProvider.extension,
    );
    const offlineFileName = this.cache.buildFileName(
      this.fallbackProvider.id,
      req.language,
      req.text,
      this.fallbackProvider.extension,
    );

    // 1. Always prefer existing cached Edge Neural TTS audio (instant & offline!)
    if (!this.preferOffline && this.cache.has(edgeFileName)) {
      return {
        filePath: this.cache.getFilePath(edgeFileName),
        fileName: edgeFileName,
        mimeType: this.edgeProvider.mimeType,
        source: 'cache',
      };
    }

    if (this.preferOffline && this.cache.has(offlineFileName)) {
      return {
        filePath: this.cache.getFilePath(offlineFileName),
        fileName: offlineFileName,
        mimeType: this.fallbackProvider.mimeType,
        source: 'cache',
      };
    }

    const dedupeKey = `${this.preferOffline ? 'offline' : 'edge'}:${req.voice}:${req.text}`;
    const existingPromise = this.inflight.get(dedupeKey);
    if (existingPromise) return existingPromise;

    const task = this.synthesizeWithFallback(req, edgeFileName, offlineFileName).finally(() => {
      this.inflight.delete(dedupeKey);
    });
    this.inflight.set(dedupeKey, task);
    return task;
  }

  private async synthesizeWithFallback(
    req: TtsSynthesisRequest,
    edgeFileName: string,
    offlineFileName: string,
  ): Promise<AudioResolveResult> {
    if (!this.preferOffline) {
      const edgePath = this.cache.getFilePath(edgeFileName);
      try {
        await this.edgeProvider.synthesizeToFile(req, edgePath);
        return {
          filePath: edgePath,
          fileName: edgeFileName,
          mimeType: this.edgeProvider.mimeType,
          source: 'edge-tts',
        };
      } catch (err) {
        console.warn('[AudioService] Edge TTS failed, falling back to macOS say:', (err as Error).message);
      }
    }

    // Fallback to macOS native offline speech (also cached!)
    const offlinePath = this.cache.getFilePath(offlineFileName);
    if (this.cache.has(offlineFileName)) {
      return {
        filePath: offlinePath,
        fileName: offlineFileName,
        mimeType: this.fallbackProvider.mimeType,
        source: 'cache',
      };
    }

    await this.fallbackProvider.synthesizeToFile(req, offlinePath);
    return {
      filePath: offlinePath,
      fileName: offlineFileName,
      mimeType: this.fallbackProvider.mimeType,
      source: 'macos-say',
    };
  }

  /**
   * Fire-and-forget background prefetcher for upcoming words in the queue.
   */
  prefetchSegments(segments: AudioSegment[], concurrency = 2): void {
    const ttsSegments = segments.filter((s) => s.kind === 'tts');
    if (ttsSegments.length === 0) return;

    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < ttsSegments.length) {
        const seg = ttsSegments[cursor++];
        try {
          await this.resolveTtsSegment(seg);
        } catch {
          // Prefetch errors are non-fatal; playback will retry or fallback if needed
        }
      }
    };

    const workerCount = Math.min(concurrency, ttsSegments.length);
    for (let i = 0; i < workerCount; i++) {
      void worker();
    }
  }
}
