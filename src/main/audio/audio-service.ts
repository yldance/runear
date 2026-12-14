import type { Agent } from 'http';
import type { AudioSegment } from '@shared/models/session';
import type {
  AudioCacheStats,
  KokoroModelStatus,
  VoicePreviewRequest,
  WarmupProgress,
} from '@shared/ipc/channels';
import {
  DEFAULT_APP_SETTINGS,
  inferVoiceGender,
  resolveChineseVoiceId,
  type VoiceSettings,
} from '@shared/models/settings';
import type { AudioResolveResult, TtsAudioProvider, TtsSynthesisRequest } from './audio-provider';
import { AudioCacheStore } from './cache-store';
import { EdgeTtsProvider } from './edge-tts-provider';
import { HumanDictAudioProvider } from './human-dict-provider';
import { KokoroTtsProvider } from './kokoro-provider';
import { OpenAiTtsProvider } from './openai-tts-provider';
import { MacOsSayProvider } from './macos-say-provider';

function normalizeRateKey(rate: number | undefined): string {
  return Math.max(0.5, Math.min(2.0, Number((rate ?? 1.0).toFixed(2)))).toFixed(2);
}

/**
 * Cleans raw dictionary Chinese strings (e.g. "v. 取消，废除；抵消，对消；删去，划掉")
 * into natural spoken Mandarin ("取消，废除，抵消") so neural TTS sounds fluid rather than robotic.
 */
export function cleanChineseTextForTts(raw: string, isBriefMeaning = false): string {
  let text = raw
    .replace(/\[[^\]]*\]|【[^】]*】|<[^>]*>/g, ' ')
    // Remove leading or inline English part-of-speech abbreviations like "v.", "vt.", "n.", "adj."
    .replace(/(?:^|[\s;；/])(?:vt|vi|adj|adv|prep|conj|pron|num|int|art|abbr|aux|pl|v|n|a|ad)\.\s*/gi, '，')
    // Replace semicolons/slashes with natural comma pauses
    .replace(/[;；/|]+/g, '，')
    .replace(/[()（）]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/，\s*，+/g, '，')
    .replace(/^[\s，,、。]+|[\s，,、]+$/g, '')
    .trim();

  if (isBriefMeaning) {
    // Keep up to the first 3 core Chinese meanings so listening feels crisp and natural
    const clauses = text
      .split(/[，,、]+/)
      .map((c) => c.trim())
      .filter(Boolean);
    if (clauses.length > 3) {
      text = clauses.slice(0, 3).join('，');
    }
  }

  return text || raw.trim();
}

export class AudioService {
  private readonly cache: AudioCacheStore;
  private readonly kokoroProvider: KokoroTtsProvider | TtsAudioProvider | null;
  private readonly edgeProvider: TtsAudioProvider;
  private readonly openAiProvider: TtsAudioProvider;
  private readonly humanDictProvider: HumanDictAudioProvider;
  private readonly fallbackProvider: TtsAudioProvider;
  private readonly inflight = new Map<string, Promise<AudioResolveResult>>();
  private voiceSettings: VoiceSettings = structuredClone(DEFAULT_APP_SETTINGS.voices);
  private consecutiveEdgeFailures = 0;
  private edgeCooldownUntil = 0;

  constructor(
    cacheDir: string,
    providers?: {
      kokoro?: KokoroTtsProvider | TtsAudioProvider | null;
      edge?: TtsAudioProvider;
      edgeAgentResolver?: () => Promise<Agent | undefined>;
      openai?: TtsAudioProvider;
      humanDict?: HumanDictAudioProvider;
      fallback?: TtsAudioProvider;
    },
  ) {
    this.cache = new AudioCacheStore(cacheDir);
    this.kokoroProvider = providers?.kokoro ?? null;
    this.edgeProvider = providers?.edge ?? new EdgeTtsProvider(3500, providers?.edgeAgentResolver);
    this.openAiProvider = providers?.openai ?? new OpenAiTtsProvider(() => this.voiceSettings.openai);
    this.humanDictProvider = providers?.humanDict ?? new HumanDictAudioProvider(3500);
    this.fallbackProvider = providers?.fallback ?? new MacOsSayProvider();
  }

  getKokoroStatus(): KokoroModelStatus {
    if (this.kokoroProvider && this.kokoroProvider instanceof KokoroTtsProvider) {
      return this.kokoroProvider.getStatus();
    }
    return {
      state: 'not_downloaded',
      progressPct: 0,
      downloadedBytes: 0,
      totalBytes: 92_400_000,
      modelDir: '',
      mirrorName: '',
      error: null,
    };
  }

  async prepareKokoroModel(): Promise<KokoroModelStatus> {
    if (this.kokoroProvider && this.kokoroProvider instanceof KokoroTtsProvider) {
      return this.kokoroProvider.prepareModel();
    }
    return this.getKokoroStatus();
  }

  prewarmKokoroIfInstalled(): void {
    if (this.kokoroProvider && this.kokoroProvider instanceof KokoroTtsProvider) {
      this.kokoroProvider.prewarmIfInstalled();
    }
  }

  onKokoroStatusChange(listener: (status: KokoroModelStatus) => void): () => void {
    if (this.kokoroProvider && this.kokoroProvider instanceof KokoroTtsProvider) {
      return this.kokoroProvider.onStatusChange(listener);
    }
    return () => {};
  }

  async dispose(): Promise<void> {
    if (this.kokoroProvider && this.kokoroProvider instanceof KokoroTtsProvider) {
      await this.kokoroProvider.dispose();
    }
  }

  updateVoiceSettings(voices: VoiceSettings): void {
    this.voiceSettings = structuredClone(voices);
  }

  setPreferOffline(preferOffline: boolean): void {
    this.voiceSettings.preferOffline = preferOffline;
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

  async resolveVoicePreview(req: VoicePreviewRequest): Promise<AudioResolveResult> {
    const text = req.text.trim();
    if (!text) throw new Error('试听文本为空');

    // Explicit manual voice audition always tests fresh connectivity
    this.consecutiveEdgeFailures = 0;
    this.edgeCooldownUntil = 0;

    if (req.language === 'zh-CN') {
      const activeEnVoice =
        this.voiceSettings.engine === 'kokoro'
          ? this.voiceSettings.kokoroVoice
          : this.voiceSettings.engine === 'openai'
            ? this.voiceSettings.openai.voice
            : this.voiceSettings.enUsVoice;
      const zhVoice = resolveChineseVoiceId(req.voice, activeEnVoice);
      return this.resolveViaEdgeWithFallback(
        {
          text: cleanChineseTextForTts(text, false),
          voice: zhVoice,
          language: 'zh-CN',
          gender: inferVoiceGender(zhVoice),
          rate: 1.0,
        },
        false,
      );
    }

    const gender = inferVoiceGender(req.voice);
    if (req.engine === 'kokoro' && this.kokoroProvider) {
      return this.resolveViaKokoro(
        {
          text,
          voice: req.voice,
          language: req.language,
          gender,
          rate: 1.0,
        },
        true,
      );
    }

    if (req.engine === 'openai') {
      return this.resolveViaOpenAi({
        text,
        voice: req.voice,
        language: req.language,
        gender,
        rate: 1.0,
      });
    }

    return this.resolveViaEdgeWithFallback(
      {
        text,
        voice: req.voice,
        language: req.language,
        gender,
        rate: 1.0,
      },
      false, // Manual voice audition should not silently swap to Youdao neutral voice
    );
  }

  async resolveTtsSegment(segment: AudioSegment, highPriority = true): Promise<AudioResolveResult> {
    if (segment.kind !== 'tts' || !segment.text || !segment.voice || !segment.language) {
      throw new Error(`Invalid TTS segment: ${segment.id}`);
    }

    // 1. Optional real human studio dictionary audio for single-word pronunciation
    // Off by default in v0.5.0 so chosen male/female host stays 100% consistent across words & examples.
    if (
      !this.voiceSettings.preferOffline &&
      this.voiceSettings.preferHumanWordAudio &&
      segment.stepKind === 'word_en' &&
      (segment.language === 'en-US' || segment.language === 'en-GB')
    ) {
      const humanResult = await this.tryResolveHumanAudio(segment.text, segment.language);
      if (humanResult) return humanResult;
    }

    const req: TtsSynthesisRequest = {
      text: segment.text,
      voice: segment.voice,
      language: segment.language,
      gender: inferVoiceGender(segment.voice),
      rate: segment.rate,
    };

    // 2. Local offline Kokoro-82M neural engine (default in v0.5.0)
    if (this.voiceSettings.engine === 'kokoro') {
      if (segment.language === 'zh-CN') {
        // Use natural 96kbps neural Chinese (云希 / 晓晓) with cleaned Mandarin phrasing,
        // cached locally on disk and automatically falling back if offline.
        return this.resolveNaturalChinese(req, segment.stepKind === 'meaning_zh');
      }
      if (!this.voiceSettings.preferOffline || this.isKokoroReady()) {
        if (this.kokoroProvider) {
          try {
            const kokoroVoice = /^[ab][fm]_/i.test(segment.voice)
              ? segment.voice
              : segment.language === 'en-GB'
                ? req.gender === 'male'
                  ? 'bm_george'
                  : 'bf_emma'
                : this.voiceSettings.kokoroVoice || 'af_heart';
            return await this.resolveViaKokoro({ ...req, voice: kokoroVoice }, highPriority);
          } catch (err) {
            console.warn(
              '[AudioService] Kokoro local synthesis failed, falling back:',
              (err as Error).message,
            );
          }
        }
      }
      // Graceful fallback if Kokoro model isn't available yet (e.g. offline first launch)
      return this.resolveOfflineOrFastFallback(req);
    }

    // 3. Optional OpenAI Podcast TTS (if selected and API key provided)
    if (
      !this.voiceSettings.preferOffline &&
      this.voiceSettings.engine === 'openai' &&
      this.voiceSettings.openai.apiKey.trim()
    ) {
      try {
        const openaiVoice =
          segment.language === 'en-US' || segment.language === 'en-GB'
            ? segment.voice.startsWith('en-')
              ? this.voiceSettings.openai.voice
              : segment.voice
            : this.voiceSettings.openai.voice;
        return await this.resolveViaOpenAi({ ...req, voice: openaiVoice });
      } catch (err) {
        console.warn('[AudioService] OpenAI TTS failed, falling back to Edge HD:', (err as Error).message);
      }
    }

    // 4. Edge HD 96kbps Neural TTS -> fast direct natural dict audio -> macOS offline fallback
    const finalReq =
      req.language === 'zh-CN'
        ? {
            ...req,
            text: cleanChineseTextForTts(req.text, segment.stepKind === 'meaning_zh'),
            voice: resolveChineseVoiceId(req.voice, this.voiceSettings.enUsVoice),
          }
        : req;
    return this.resolveViaEdgeWithFallback(finalReq, true);
  }

  private isKokoroReady(): boolean {
    if (!this.kokoroProvider) return false;
    if (this.kokoroProvider instanceof KokoroTtsProvider) {
      return this.kokoroProvider.isInstalled();
    }
    return true;
  }

  private async resolveViaKokoro(
    req: TtsSynthesisRequest,
    highPriority: boolean,
  ): Promise<AudioResolveResult> {
    if (!this.kokoroProvider) {
      throw new Error('Kokoro 本地引擎未初始化');
    }

    const rateKey = normalizeRateKey(req.rate);
    const fileName = this.cache.buildFileName(
      'kokoro',
      `${req.voice}|${req.language}|${rateKey}`,
      req.text,
      this.kokoroProvider.extension,
    );
    const filePath = this.cache.getFilePath(fileName);

    if (this.cache.has(fileName)) {
      return {
        filePath,
        fileName,
        mimeType: this.kokoroProvider.mimeType,
        source: 'cache',
        provider: 'kokoro-local',
        nativeRateApplied: true,
      };
    }

    const dedupeKey = `kokoro:${req.voice}:${req.language}:${rateKey}:${req.text}`;
    const existing = this.inflight.get(dedupeKey);
    if (existing) return existing;

    const task = (async (): Promise<AudioResolveResult> => {
      if (this.kokoroProvider instanceof KokoroTtsProvider) {
        await this.kokoroProvider.synthesizeToFile(req, filePath, highPriority);
      } else {
        await this.kokoroProvider!.synthesizeToFile(req, filePath);
      }
      return {
        filePath,
        fileName,
        mimeType: this.kokoroProvider!.mimeType,
        source: 'kokoro-local',
        provider: 'kokoro-local',
        nativeRateApplied: true,
      };
    })().finally(() => {
      this.inflight.delete(dedupeKey);
    });

    this.inflight.set(dedupeKey, task);
    return task;
  }

  private async resolveNaturalChinese(
    req: TtsSynthesisRequest,
    isBriefMeaning: boolean,
  ): Promise<AudioResolveResult> {
    const cleanedText = cleanChineseTextForTts(req.text, isBriefMeaning);
    const zhVoice = resolveChineseVoiceId(req.voice, this.voiceSettings.kokoroVoice);
    return this.resolveViaEdgeWithFallback(
      {
        ...req,
        text: cleanedText,
        voice: zhVoice,
        gender: inferVoiceGender(zhVoice),
      },
      true,
    );
  }

  private async resolveOfflineOrFastFallback(req: TtsSynthesisRequest): Promise<AudioResolveResult> {
    // Only use Youdao single-word fallback when voice gender is female (or Chinese);
    // for male hosts, go straight to male macOS offline fallback so male never turns female.
    if (!this.voiceSettings.preferOffline && (req.language === 'zh-CN' || req.gender !== 'male')) {
      const fastDict = await this.tryResolveHumanAudio(req.text, req.language);
      if (fastDict) return fastDict;
    }
    return this.resolveMacOsOffline(req);
  }

  private async resolveMacOsOffline(req: TtsSynthesisRequest): Promise<AudioResolveResult> {
    const genderKey = req.gender ?? inferVoiceGender(req.voice);
    const offlineFileName = this.cache.buildFileName(
      this.fallbackProvider.id,
      `${req.language}|${genderKey}`,
      req.text,
      this.fallbackProvider.extension,
    );
    const offlinePath = this.cache.getFilePath(offlineFileName);
    if (this.cache.has(offlineFileName)) {
      return {
        filePath: offlinePath,
        fileName: offlineFileName,
        mimeType: this.fallbackProvider.mimeType,
        source: 'cache',
        provider: 'macos-say',
        nativeRateApplied: false,
      };
    }
    await this.fallbackProvider.synthesizeToFile(req, offlinePath);
    return {
      filePath: offlinePath,
      fileName: offlineFileName,
      mimeType: this.fallbackProvider.mimeType,
      source: 'macos-say',
      provider: 'macos-say',
      nativeRateApplied: false,
    };
  }

  private async tryResolveHumanAudio(
    text: string,
    language: 'en-US' | 'en-GB' | 'zh-CN',
  ): Promise<AudioResolveResult | null> {
    const normalized = text.trim();
    if (!normalized) return null;

    const cacheKeyText = language === 'zh-CN' ? normalized : normalized.toLowerCase();
    const fileName = this.cache.buildFileName(
      this.humanDictProvider.id,
      language,
      cacheKeyText,
      this.humanDictProvider.extension,
    );
    const filePath = this.cache.getFilePath(fileName);

    if (this.cache.has(fileName)) {
      return {
        filePath,
        fileName,
        mimeType: this.humanDictProvider.mimeType,
        source: 'cache',
        provider: 'human-dict',
        nativeRateApplied: false,
      };
    }

    const dedupeKey = `human:${language}:${cacheKeyText}`;
    const existing = this.inflight.get(dedupeKey);
    if (existing) {
      try {
        return await existing;
      } catch {
        return null;
      }
    }

    const task = (async (): Promise<AudioResolveResult> => {
      if (language === 'zh-CN') {
        await this.humanDictProvider.fetchChineseAudio(normalized, filePath);
      } else {
        await this.humanDictProvider.fetchWordAudio(normalized, language, filePath);
      }
      return {
        filePath,
        fileName,
        mimeType: this.humanDictProvider.mimeType,
        source: 'human-dict',
        provider: 'human-dict',
        nativeRateApplied: false,
      };
    })().finally(() => {
      this.inflight.delete(dedupeKey);
    });

    this.inflight.set(dedupeKey, task);
    try {
      return await task;
    } catch {
      return null;
    }
  }

  private async resolveViaOpenAi(req: TtsSynthesisRequest): Promise<AudioResolveResult> {
    const model = this.voiceSettings.openai.model || 'gpt-4o-mini-tts';
    const rateKey = normalizeRateKey(req.rate);
    const fileName = this.cache.buildFileName(
      'openai-tts',
      `${model}|${req.voice}|${rateKey}`,
      req.text,
      this.openAiProvider.extension,
    );
    const filePath = this.cache.getFilePath(fileName);

    if (this.cache.has(fileName)) {
      return {
        filePath,
        fileName,
        mimeType: this.openAiProvider.mimeType,
        source: 'cache',
        nativeRateApplied: true,
      };
    }

    const dedupeKey = `openai:${model}:${req.voice}:${rateKey}:${req.text}`;
    const existing = this.inflight.get(dedupeKey);
    if (existing) return existing;

    const task = (async (): Promise<AudioResolveResult> => {
      await this.openAiProvider.synthesizeToFile(req, filePath);
      return {
        filePath,
        fileName,
        mimeType: this.openAiProvider.mimeType,
        source: 'openai-tts',
        nativeRateApplied: true,
      };
    })().finally(() => {
      this.inflight.delete(dedupeKey);
    });

    this.inflight.set(dedupeKey, task);
    return task;
  }

  private async resolveViaEdgeWithFallback(
    req: TtsSynthesisRequest,
    allowFastDictFallback: boolean,
  ): Promise<AudioResolveResult> {
    const rateKey = normalizeRateKey(req.rate);
    const edgeFileName = this.cache.buildFileName(
      'edge96',
      `${req.voice}|${rateKey}`,
      req.text,
      this.edgeProvider.extension,
    );
    const genderKey = req.gender ?? inferVoiceGender(req.voice);
    const offlineFileName = this.cache.buildFileName(
      this.fallbackProvider.id,
      `${req.language}|${genderKey}`,
      req.text,
      this.fallbackProvider.extension,
    );

    if (!this.voiceSettings.preferOffline && this.cache.has(edgeFileName)) {
      return {
        filePath: this.cache.getFilePath(edgeFileName),
        fileName: edgeFileName,
        mimeType: this.edgeProvider.mimeType,
        source: 'cache',
        provider: 'edge-tts',
        nativeRateApplied: true,
      };
    }

    if (this.voiceSettings.preferOffline && this.cache.has(offlineFileName)) {
      return {
        filePath: this.cache.getFilePath(offlineFileName),
        fileName: offlineFileName,
        mimeType: this.fallbackProvider.mimeType,
        source: 'cache',
        provider: 'macos-say',
        nativeRateApplied: false,
      };
    }

    const dedupeKey = `${this.voiceSettings.preferOffline ? 'offline' : 'edge96'}:${req.voice}:${rateKey}:${req.text}`;
    const existingPromise = this.inflight.get(dedupeKey);
    if (existingPromise) return existingPromise;

    const task = this.synthesizeEdgeOrFallback(
      req,
      edgeFileName,
      offlineFileName,
      allowFastDictFallback,
    ).finally(() => {
      this.inflight.delete(dedupeKey);
    });
    this.inflight.set(dedupeKey, task);
    return task;
  }

  private async synthesizeEdgeOrFallback(
    req: TtsSynthesisRequest,
    edgeFileName: string,
    offlineFileName: string,
    allowFastDictFallback: boolean,
  ): Promise<AudioResolveResult> {
    const inEdgeCooldown = Date.now() < this.edgeCooldownUntil;

    if (!this.voiceSettings.preferOffline && !inEdgeCooldown) {
      const edgePath = this.cache.getFilePath(edgeFileName);
      try {
        await this.edgeProvider.synthesizeToFile(req, edgePath);
        this.consecutiveEdgeFailures = 0;
        this.edgeCooldownUntil = 0;
        return {
          filePath: edgePath,
          fileName: edgeFileName,
          mimeType: this.edgeProvider.mimeType,
          source: 'edge-tts',
          provider: 'edge-tts',
          nativeRateApplied: true,
        };
      } catch (err) {
        this.consecutiveEdgeFailures += 1;
        if (this.consecutiveEdgeFailures >= 2) {
          // Circuit-breaker: avoid repeated timeouts when Edge TTS is unreachable on current network
          this.edgeCooldownUntil = Date.now() + 120_000;
        }
        console.warn('[AudioService] Edge TTS failed, using fast fallback:', (err as Error).message);
      }
    }

    // Fast natural online fallback (Youdao ~150ms direct in China) before robotic macOS offline say
    if (!this.voiceSettings.preferOffline && allowFastDictFallback) {
      const fastDict = await this.tryResolveHumanAudio(req.text, req.language);
      if (fastDict) return fastDict;
    }

    const offlinePath = this.cache.getFilePath(offlineFileName);
    if (this.cache.has(offlineFileName)) {
      return {
        filePath: offlinePath,
        fileName: offlineFileName,
        mimeType: this.fallbackProvider.mimeType,
        source: 'cache',
        provider: 'macos-say',
        nativeRateApplied: false,
      };
    }

    await this.fallbackProvider.synthesizeToFile(req, offlinePath);
    return {
      filePath: offlinePath,
      fileName: offlineFileName,
      mimeType: this.fallbackProvider.mimeType,
      source: 'macos-say',
      provider: 'macos-say',
      nativeRateApplied: false,
    };
  }

  prefetchSegments(
    segments: AudioSegment[],
    concurrency = 2,
    shouldContinue: () => boolean = () => true,
  ): void {
    const ttsSegments = segments.filter((s) => s.kind === 'tts');
    if (ttsSegments.length === 0) return;

    // For local Kokoro ONNX, run 1 background prefetch worker so CPU stays cool and playback stays instant
    const effectiveConcurrency = this.voiceSettings.engine === 'kokoro' ? 1 : concurrency;

    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < ttsSegments.length && shouldContinue()) {
        const seg = ttsSegments[cursor++];
        try {
          await this.resolveTtsSegment(seg, false);
        } catch {
          // Non-fatal prefetch error
        }
      }
    };

    const workerCount = Math.min(effectiveConcurrency, ttsSegments.length);
    for (let i = 0; i < workerCount; i++) {
      void worker();
    }
  }

  /**
   * Concurrent, segment-granular warmup so progress ticks smoothly within 200ms
   * and a 30-word group finishes quickly without blocking active playback.
   */
  async warmupGroupItems(
    items: Array<{ term: string; segments: AudioSegment[] }>,
    onProgress: (progress: WarmupProgress) => void,
    isCancelled: () => boolean,
    concurrency = 4,
  ): Promise<WarmupProgress> {
    const prepared = items.map((entry) => ({
      term: entry.term,
      ttsSegments: entry.segments.filter((s) => s.kind === 'tts'),
      remaining: 0,
    }));
    prepared.forEach((p) => {
      p.remaining = p.ttsSegments.length;
    });

    const flatTasks: Array<{ itemIdx: number; term: string; seg: AudioSegment }> = [];
    prepared.forEach((p, itemIdx) => {
      for (const seg of p.ttsSegments) {
        flatTasks.push({ itemIdx, term: p.term, seg });
      }
    });

    const totalItems = prepared.length;
    const totalSegments = flatTasks.length;

    const progress: WarmupProgress = {
      completedItems: prepared.filter((p) => p.remaining === 0).length,
      totalItems,
      completedSegments: 0,
      totalSegments,
      currentTerm: prepared[0]?.term ?? '',
      cachedHits: 0,
      synthesizedCount: 0,
      fallbackCount: 0,
      done: false,
      cancelled: false,
    };

    onProgress({ ...progress });

    // 2 workers in Kokoro mode allows Chinese segments to fetch in parallel while Kokoro runs in worker thread
    const effectiveConcurrency = this.voiceSettings.engine === 'kokoro' ? 2 : concurrency;

    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < flatTasks.length) {
        if (isCancelled()) return;
        const task = flatTasks[cursor++];
        progress.currentTerm = task.term;

        try {
          const res = await this.resolveTtsSegment(task.seg, false);
          if (res.source === 'cache') progress.cachedHits += 1;
          else if (res.source === 'macos-say') progress.fallbackCount += 1;
          else progress.synthesizedCount += 1;
        } catch {
          // Non-fatal individual segment error
        }

        progress.completedSegments += 1;
        prepared[task.itemIdx].remaining -= 1;
        if (prepared[task.itemIdx].remaining === 0) {
          progress.completedItems += 1;
        }
        onProgress({ ...progress });
      }
    };

    const workerCount = Math.min(effectiveConcurrency, Math.max(1, flatTasks.length));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    progress.cancelled = isCancelled();
    progress.done = true;
    onProgress({ ...progress });
    return progress;
  }
}
