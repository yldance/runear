import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { AudioExtractor } from '../src/main/media/audio-extractor';

describe('AudioExtractor (macOS native zero-ffmpeg pipeline)', () => {
  it.skipIf(process.platform !== 'darwin')(
    'probes duration, extracts cached M4A, and converts to 16kHz mono WAV',
    async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runear-extractor-test-'));
      try {
        const srcAiff = path.join(tmpDir, 'sample.aiff');
        const srcM4a = path.join(tmpDir, 'sample.m4a');
        const cachedM4a = path.join(tmpDir, 'cached.m4a');
        const whisperWav = path.join(tmpDir, 'whisper.16k.wav');

        execFileSync('/usr/bin/say', [
          '-v',
          'Samantha',
          '-o',
          srcAiff,
          'Hello, this is a RunEar listening test.',
        ]);
        execFileSync('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', srcAiff, srcM4a]);

        const extractor = new AudioExtractor(path.join(tmpDir, 'tools'));
        const probedMs = await extractor.probeDurationMs(srcM4a);
        expect(probedMs).toBeGreaterThan(1000);

        const extracted = await extractor.extractCachedAudio(srcM4a, cachedM4a);
        expect(fs.existsSync(extracted.audioPath)).toBe(true);
        expect(extracted.durationMs).toBeGreaterThan(1000);

        const wavPath = await extractor.extractWhisperWav(srcM4a, whisperWav, cachedM4a);
        expect(fs.existsSync(wavPath)).toBe(true);
        expect(fs.statSync(wavPath).size).toBeGreaterThan(32_000);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
