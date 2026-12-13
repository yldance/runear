import fs from 'fs';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import type { TtsAudioProvider, TtsSynthesisRequest } from './audio-provider';

function toProsodyRate(rate: number | undefined): string | undefined {
  if (!rate || Math.abs(rate - 1.0) < 0.02) return undefined;
  const pct = Math.round((Math.max(0.5, Math.min(2.0, rate)) - 1.0) * 100);
  if (pct === 0) return undefined;
  return pct > 0 ? `+${pct}%` : `${pct}%`;
}

export class EdgeTtsProvider implements TtsAudioProvider {
  readonly id = 'edge-tts' as const;
  readonly extension = '.mp3' as const;
  readonly mimeType = 'audio/mpeg';

  constructor(private readonly timeoutMs = 8000) {}

  async synthesizeToFile(request: TtsSynthesisRequest, outputFilePath: string): Promise<void> {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.synthesizeOnce(request, outputFilePath);
        return;
      } catch (err) {
        lastError = err as Error;
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }
    throw lastError ?? new Error('Edge TTS synthesis failed');
  }

  private async synthesizeOnce(request: TtsSynthesisRequest, outputFilePath: string): Promise<void> {
    const tts = new MsEdgeTTS({
      connectionTimeoutMs: this.timeoutMs,
      synthesisTimeoutMs: this.timeoutMs,
    });

    const tmpPath = `${outputFilePath}.${Date.now()}.tmp`;

    try {
      // 96kbps HD MP3 eliminates the low-bitrate metallic compression of 48kbps
      await tts.setMetadata(request.voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      const prosodyRate = toProsodyRate(request.rate);
      const { audioStream } = tts.toStream(
        request.text,
        prosodyRate ? { rate: prosodyRate } : undefined,
      );

      await new Promise<void>((resolve, reject) => {
        const chunks: Buffer[] = [];
        const timer = setTimeout(() => {
          audioStream.destroy();
          reject(new Error(`Edge TTS timed out after ${this.timeoutMs}ms`));
        }, this.timeoutMs + 1000);

        audioStream.on('data', (chunk: Buffer) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });

        audioStream.on('end', () => {
          clearTimeout(timer);
          const merged = Buffer.concat(chunks);
          if (merged.length < 128) {
            reject(new Error('Edge TTS returned empty audio stream'));
            return;
          }
          try {
            fs.writeFileSync(tmpPath, merged);
            fs.renameSync(tmpPath, outputFilePath);
            resolve();
          } catch (err) {
            reject(err);
          }
        });

        audioStream.on('error', (err: Error) => {
          clearTimeout(timer);
          reject(err);
        });
      });
    } finally {
      try {
        tts.close();
      } catch {
        // Ignore close errors
      }
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  }
}
