import fs from 'fs';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import type { TtsAudioProvider, TtsSynthesisRequest } from './audio-provider';

export class EdgeTtsProvider implements TtsAudioProvider {
  readonly id = 'edge-tts' as const;
  readonly extension = '.mp3' as const;
  readonly mimeType = 'audio/mpeg';

  constructor(private readonly timeoutMs = 6000) {}

  async synthesizeToFile(request: TtsSynthesisRequest, outputFilePath: string): Promise<void> {
    const tts = new MsEdgeTTS({
      connectionTimeoutMs: this.timeoutMs,
      synthesisTimeoutMs: this.timeoutMs,
    });

    const tmpPath = `${outputFilePath}.${Date.now()}.tmp`;

    try {
      await tts.setMetadata(request.voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(request.text);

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
