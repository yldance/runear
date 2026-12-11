import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from '@main/audio/audio-service';
import type { TtsAudioProvider } from '@main/audio/audio-provider';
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

const sampleSegment: AudioSegment = {
  id: 'seg-1',
  kind: 'tts',
  stepId: 's1',
  stepKind: 'word_en',
  stepLabel: '美音单词',
  displayText: 'resilient',
  text: 'resilient',
  language: 'en-US',
  accent: 'en-US',
  voice: 'en-US-AndrewNeural',
  rate: 1.0,
  repeatIndex: 1,
  repeatTotal: 1,
};

describe('AudioService', () => {
  it('synthesizes via Edge TTS once and serves subsequent hits directly from local disk cache', async () => {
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

    const first = await service.resolveTtsSegment(sampleSegment);
    expect(first.source).toBe('edge-tts');
    expect(edgeSynth).toHaveBeenCalledTimes(1);
    expect(fallbackSynth).toHaveBeenCalledTimes(0);

    const second = await service.resolveTtsSegment(sampleSegment);
    expect(second.source).toBe('cache');
    expect(second.fileName).toBe(first.fileName);
    expect(edgeSynth).toHaveBeenCalledTimes(1);

    expect(service.getCacheStats().fileCount).toBe(1);
    service.clearCache();
    expect(service.getCacheStats().fileCount).toBe(0);
  });

  it('automatically falls back to macOS offline provider when Edge TTS fails', async () => {
    const edge: TtsAudioProvider = {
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

    const service = new AudioService(createTempCacheDir(), { edge, fallback });

    const first = await service.resolveTtsSegment(sampleSegment);
    expect(first.source).toBe('macos-say');
    expect(fallback.synthesizeToFile).toHaveBeenCalledTimes(1);

    // Offline cache hit on retry while offline
    const second = await service.resolveTtsSegment(sampleSegment);
    expect(second.source).toBe('cache');
    expect(fallback.synthesizeToFile).toHaveBeenCalledTimes(1);
  });
});
