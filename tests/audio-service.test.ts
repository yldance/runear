import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioService, cleanChineseTextForTts } from '@main/audio/audio-service';
import type { TtsAudioProvider } from '@main/audio/audio-provider';
import type { HumanDictAudioProvider } from '@main/audio/human-dict-provider';
import { DEFAULT_APP_SETTINGS } from '@shared/models/settings';
import type { AudioSegment } from '@shared/models/session';

const tempDirs: string[] = [];

function createTempCacheDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'els-audio-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const sampleSentenceSegment: AudioSegment = {
  id: 'seg-ex-1',
  kind: 'tts',
  stepId: 's4',
  stepKind: 'example_en',
  stepLabel: '英文例句',
  displayText: 'Build resilient systems.',
  text: 'Build resilient systems.',
  language: 'en-US',
  accent: 'en-US',
  voice: 'en-US-AvaMultilingualNeural',
  rate: 0.95,
  repeatIndex: 1,
  repeatTotal: 1,
};

const sampleWordSegment: AudioSegment = {
  id: 'seg-w-1',
  kind: 'tts',
  stepId: 's1',
  stepKind: 'word_en',
  stepLabel: '美音单词',
  displayText: 'resilient',
  text: 'resilient',
  language: 'en-US',
  accent: 'en-US',
  voice: 'en-US-AvaMultilingualNeural',
  rate: 1.0,
  repeatIndex: 1,
  repeatTotal: 1,
};

describe('AudioService', () => {
  it('synthesizes sentence via Edge HD with native rate and serves subsequent hits from disk cache', async () => {
    const edgeSynth = vi.fn(async (_req, outPath: string) => {
      fs.writeFileSync(outPath, Buffer.alloc(512, 1));
    });
    const fallbackSynth = vi.fn(async (_req, outPath: string) => {
      fs.writeFileSync(outPath, Buffer.alloc(512, 2));
    });

    const edge: TtsAudioProvider = {
      id: 'edge-tts',
      extension: '.mp3',
      mimeType: 'audio/mpeg',
      synthesizeToFile: edgeSynth,
    };
    const fallback: TtsAudioProvider = {
      id: 'macos-say',
      extension: '.m4a',
      mimeType: 'audio/mp4',
      synthesizeToFile: fallbackSynth,
    };

    const service = new AudioService(createTempCacheDir(), { edge, fallback });
    service.updateVoiceSettings({
      ...DEFAULT_APP_SETTINGS.voices,
      engine: 'edge',
    });

    const first = await service.resolveTtsSegment(sampleSentenceSegment);
    expect(first.source).toBe('edge-tts');
    expect(first.nativeRateApplied).toBe(true);
    expect(edgeSynth).toHaveBeenCalledTimes(1);
    expect(fallbackSynth).toHaveBeenCalledTimes(0);

    const second = await service.resolveTtsSegment(sampleSentenceSegment);
    expect(second.source).toBe('cache');
    expect(second.nativeRateApplied).toBe(true);
    expect(second.fileName).toBe(first.fileName);
    expect(edgeSynth).toHaveBeenCalledTimes(1);

    expect(service.getCacheStats().fileCount).toBe(1);
    service.clearCache();
    expect(service.getCacheStats().fileCount).toBe(0);
  });

  it('prefers real human dictionary audio for single-word pronunciation when enabled', async () => {
    const humanFetch = vi.fn(async (_term, _accent, outPath: string) => {
      fs.writeFileSync(outPath, Buffer.alloc(2048, 7));
    });
    const edgeSynth = vi.fn(async (_req, outPath: string) => {
      fs.writeFileSync(outPath, Buffer.alloc(512, 1));
    });

    const humanDict = {
      id: 'human-dict',
      extension: '.mp3',
      mimeType: 'audio/mpeg',
      fetchWordAudio: humanFetch,
    } as unknown as HumanDictAudioProvider;

    const edge: TtsAudioProvider = {
      id: 'edge-tts',
      extension: '.mp3',
      mimeType: 'audio/mpeg',
      synthesizeToFile: edgeSynth,
    };

    const service = new AudioService(createTempCacheDir(), { edge, humanDict });
    service.updateVoiceSettings({
      ...DEFAULT_APP_SETTINGS.voices,
      engine: 'edge',
      preferHumanWordAudio: true,
    });

    const first = await service.resolveTtsSegment(sampleWordSegment);
    expect(first.source).toBe('human-dict');
    expect(first.nativeRateApplied).toBe(false);
    expect(humanFetch).toHaveBeenCalledTimes(1);
    expect(edgeSynth).toHaveBeenCalledTimes(0);

    // Second play hits local cache
    const second = await service.resolveTtsSegment(sampleWordSegment);
    expect(second.source).toBe('cache');
    expect(humanFetch).toHaveBeenCalledTimes(1);
  });

  it('uses OpenAI TTS when configured and falls back cleanly to macOS offline when all online providers fail', async () => {
    const openAiSynth = vi.fn(async (_req, outPath: string) => {
      fs.writeFileSync(outPath, Buffer.alloc(512, 9));
    });
    const failingEdge: TtsAudioProvider = {
      id: 'edge-tts',
      extension: '.mp3',
      mimeType: 'audio/mpeg',
      synthesizeToFile: vi.fn(async () => {
        throw new Error('Network offline');
      }),
    };
    const fallback: TtsAudioProvider = {
      id: 'macos-say',
      extension: '.m4a',
      mimeType: 'audio/mp4',
      synthesizeToFile: vi.fn(async (_req, outPath: string) => {
        fs.writeFileSync(outPath, Buffer.alloc(512, 3));
      }),
    };

    const failingHumanDict = {
      id: 'human-dict',
      extension: '.mp3',
      mimeType: 'audio/mpeg',
      fetchWordAudio: vi.fn(async () => {
        throw new Error('Offline');
      }),
      fetchChineseAudio: vi.fn(async () => {
        throw new Error('Offline');
      }),
    } as unknown as HumanDictAudioProvider;

    const service = new AudioService(createTempCacheDir(), {
      edge: failingEdge,
      humanDict: failingHumanDict,
      openai: {
        id: 'openai-tts',
        extension: '.mp3',
        mimeType: 'audio/mpeg',
        synthesizeToFile: openAiSynth,
      },
      fallback,
    });

    // With OpenAI enabled & API key present -> uses OpenAI
    service.updateVoiceSettings({
      ...DEFAULT_APP_SETTINGS.voices,
      engine: 'openai',
      openai: { ...DEFAULT_APP_SETTINGS.voices.openai, apiKey: 'sk-test-key' },
    });
    const openAiRes = await service.resolveTtsSegment(sampleSentenceSegment);
    expect(openAiRes.source).toBe('openai-tts');
    expect(openAiRes.nativeRateApplied).toBe(true);

    // Switch back to Edge (failing) -> falls back to macOS say
    service.updateVoiceSettings({
      ...DEFAULT_APP_SETTINGS.voices,
      engine: 'edge',
    });
    const offlineRes = await service.resolveTtsSegment({
      ...sampleSentenceSegment,
      text: 'Offline fallback check.',
    });
    expect(offlineRes.source).toBe('macos-say');
    expect(fallback.synthesizeToFile).toHaveBeenCalledTimes(1);
  });

  it('warms up an entire group with progress reporting and hits cache on second warmup', async () => {
    const edgeSynth = vi.fn(async (_req, outPath: string) => {
      fs.writeFileSync(outPath, Buffer.alloc(512, 5));
    });
    const edge: TtsAudioProvider = {
      id: 'edge-tts',
      extension: '.mp3',
      mimeType: 'audio/mpeg',
      synthesizeToFile: edgeSynth,
    };

    const service = new AudioService(createTempCacheDir(), { edge });
    service.updateVoiceSettings({
      ...DEFAULT_APP_SETTINGS.voices,
      engine: 'edge',
    });
    const events: number[] = [];

    const batch = [
      { term: 'resilient', segments: [{ ...sampleSentenceSegment, id: 'a', text: 'First sentence.' }] },
      { term: 'mitigate', segments: [{ ...sampleSentenceSegment, id: 'b', text: 'Second sentence.' }] },
    ];

    const firstPass = await service.warmupGroupItems(
      batch,
      (p) => events.push(p.completedItems),
      () => false,
    );
    expect(firstPass.done).toBe(true);
    expect(firstPass.cancelled).toBe(false);
    expect(firstPass.completedItems).toBe(2);
    expect(firstPass.synthesizedCount).toBe(2);
    expect(firstPass.cachedHits).toBe(0);
    expect(events).toEqual([0, 1, 2, 2]);

    const secondPass = await service.warmupGroupItems(
      batch,
      () => {},
      () => false,
    );
    expect(secondPass.cachedHits).toBe(2);
    expect(secondPass.synthesizedCount).toBe(0);
    expect(edgeSynth).toHaveBeenCalledTimes(2);
  });

  it('uses local Kokoro-82M for English with consistent male voice, and 96kbps neural Chinese with cleaned phrasing', async () => {
    const kokoroSynth = vi.fn(async (_req, outPath: string) => {
      fs.writeFileSync(outPath, Buffer.alloc(1024, 4));
    });
    const edgeSynth = vi.fn(async (_req, outPath: string) => {
      fs.writeFileSync(outPath, Buffer.alloc(1024, 5));
    });
    const zhFetch = vi.fn(async (_text, outPath: string) => {
      fs.writeFileSync(outPath, Buffer.alloc(1024, 6));
    });

    const kokoro: TtsAudioProvider = {
      id: 'kokoro-local',
      extension: '.wav',
      mimeType: 'audio/wav',
      synthesizeToFile: kokoroSynth,
    };
    const edge: TtsAudioProvider = {
      id: 'edge-tts',
      extension: '.mp3',
      mimeType: 'audio/mpeg',
      synthesizeToFile: edgeSynth,
    };
    const humanDict = {
      id: 'human-dict',
      extension: '.mp3',
      mimeType: 'audio/mpeg',
      fetchWordAudio: vi.fn(async () => {
        throw new Error('Human word audio should be off by default');
      }),
      fetchChineseAudio: zhFetch,
    } as unknown as HumanDictAudioProvider;

    const service = new AudioService(createTempCacheDir(), { kokoro, edge, humanDict });
    service.updateVoiceSettings({
      ...DEFAULT_APP_SETTINGS.voices,
      engine: 'kokoro',
      kokoroVoice: 'am_michael',
      zhCnVoice: 'auto',
    });

    // Single word uses selected male Kokoro voice (not female Youdao word audio)
    const wordRes = await service.resolveTtsSegment({
      ...sampleWordSegment,
      voice: 'am_michael',
    });
    expect(wordRes.source).toBe('kokoro-local');
    expect(wordRes.mimeType).toBe('audio/wav');
    expect(wordRes.nativeRateApplied).toBe(true);
    expect(kokoroSynth).toHaveBeenCalledWith(
      expect.objectContaining({ voice: 'am_michael', gender: 'male', text: 'resilient' }),
      expect.stringMatching(/\.wav$/),
    );

    // Second play hits local WAV cache
    const cachedWord = await service.resolveTtsSegment({
      ...sampleWordSegment,
      voice: 'am_michael',
    });
    expect(cachedWord.source).toBe('cache');
    expect(kokoroSynth).toHaveBeenCalledTimes(1);

    // Chinese meaning uses 96kbps neural voice (paired to male 云希) with POS abbreviations cleaned
    const zhRes = await service.resolveTtsSegment({
      id: 'seg-zh-1',
      kind: 'tts',
      stepId: 's2',
      stepKind: 'meaning_zh',
      stepLabel: '中文释义',
      displayText: 'v. 取消，废除；抵消，对消；删去，划掉',
      text: 'v. 取消，废除；抵消，对消；删去，划掉',
      language: 'zh-CN',
      voice: 'auto',
      rate: 1.0,
      repeatIndex: 1,
      repeatTotal: 1,
    });
    expect(zhRes.source).toBe('edge-tts');
    expect(edgeSynth).toHaveBeenCalledWith(
      expect.objectContaining({
        voice: 'zh-CN-YunxiNeural',
        text: '取消，废除，抵消',
      }),
      expect.stringMatching(/\.mp3$/),
    );
    expect(cleanChineseTextForTts('vt. [计] 缓存；暂存；n. 高速缓冲存储器', true)).toBe('缓存，暂存，高速缓冲存储器');
  });
});
