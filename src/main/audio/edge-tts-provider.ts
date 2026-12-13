import fs from 'fs';
import type { Agent } from 'http';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import type { TtsAudioProvider, TtsSynthesisRequest } from './audio-provider';

function toProsodyRate(rate: number | undefined): string | undefined {
  if (!rate || Math.abs(rate - 1.0) < 0.02) return undefined;
  const pct = Math.round((Math.max(0.5, Math.min(2.0, rate)) - 1.0) * 100);
  if (pct === 0) return undefined;
  return pct > 0 ? `+${pct}%` : `${pct}%`;
}

/**
 * Reuses a persistent WebSocket connection to Microsoft Edge Neural TTS
 * so voice switches and consecutive words skip the 2–5s TLS/WS handshake overhead.
 */
export class EdgeTtsProvider implements TtsAudioProvider {
  readonly id = 'edge-tts' as const;
  readonly extension = '.mp3' as const;
  readonly mimeType = 'audio/mpeg';

  private sharedClient: MsEdgeTTS | null = null;
  private activeVoice: string | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private serialQueue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly timeoutMs = 6000,
    private readonly agentResolver?: () => Promise<Agent | undefined>,
  ) {}

  async synthesizeToFile(request: TtsSynthesisRequest, outputFilePath: string): Promise<void> {
    // Serialize over the shared persistent WebSocket to avoid concurrent metadata races
    const run = this.serialQueue.then(() => this.synthesizeSerialized(request, outputFilePath));
    this.serialQueue = run.catch(() => {});
    return run;
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.dropClient();
    }, 90_000);
  }

  private dropClient(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.sharedClient) {
      try {
        this.sharedClient.close();
      } catch {
        // Ignore close errors
      }
      this.sharedClient = null;
      this.activeVoice = null;
    }
  }

  private async ensureClient(voice: string): Promise<MsEdgeTTS> {
    if (!this.sharedClient) {
      const agent = this.agentResolver ? await this.agentResolver() : undefined;
      this.sharedClient = new MsEdgeTTS({
        agent,
        connectionTimeoutMs: this.timeoutMs,
        synthesisTimeoutMs: this.timeoutMs,
      });
      this.activeVoice = null;
    }

    if (this.activeVoice !== voice) {
      await this.sharedClient.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      this.activeVoice = voice;
    }
    return this.sharedClient;
  }

  private async synthesizeSerialized(
    request: TtsSynthesisRequest,
    outputFilePath: string,
  ): Promise<void> {
    const tmpPath = `${outputFilePath}.${Date.now()}.tmp`;

    // If the shared socket was already open and dropped unexpectedly, retry once with a fresh socket
    const hadExistingClient = this.sharedClient !== null;

    try {
      await this.performSynthesis(request, tmpPath, outputFilePath);
      this.resetIdleTimer();
    } catch (err) {
      this.dropClient();
      if (hadExistingClient) {
        await this.performSynthesis(request, tmpPath, outputFilePath);
        this.resetIdleTimer();
        return;
      }
      throw err;
    } finally {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  }

  private async performSynthesis(
    request: TtsSynthesisRequest,
    tmpPath: string,
    outputFilePath: string,
  ): Promise<void> {
    const tts = await this.ensureClient(request.voice);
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
      }, this.timeoutMs + 800);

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
  }
}
