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

interface VoiceSlot {
  client: MsEdgeTTS | null;
  idleTimer: NodeJS.Timeout | null;
  queue: Promise<unknown>;
}

/**
 * Maintains isolated per-voice persistent WebSockets to Microsoft Edge Neural TTS
 * with a snappy 3.5s connection deadline so en-US and zh-CN never block each other
 * and unreachable networks fail fast instead of freezing the UI.
 */
export class EdgeTtsProvider implements TtsAudioProvider {
  readonly id = 'edge-tts' as const;
  readonly extension = '.mp3' as const;
  readonly mimeType = 'audio/mpeg';

  private readonly slots = new Map<string, VoiceSlot>();

  constructor(
    private readonly timeoutMs = 3500,
    private readonly agentResolver?: () => Promise<Agent | undefined>,
  ) {}

  async synthesizeToFile(request: TtsSynthesisRequest, outputFilePath: string): Promise<void> {
    const slot = this.getOrCreateSlot(request.voice);
    const run = slot.queue.then(() => this.synthesizeInSlot(slot, request, outputFilePath));
    slot.queue = run.catch(() => {});
    return run;
  }

  private getOrCreateSlot(voice: string): VoiceSlot {
    let slot = this.slots.get(voice);
    if (!slot) {
      slot = { client: null, idleTimer: null, queue: Promise.resolve() };
      this.slots.set(voice, slot);
    }
    return slot;
  }

  private resetIdleTimer(slot: VoiceSlot): void {
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    slot.idleTimer = setTimeout(() => {
      this.dropSlotClient(slot);
    }, 60_000);
  }

  private dropSlotClient(slot: VoiceSlot): void {
    if (slot.idleTimer) {
      clearTimeout(slot.idleTimer);
      slot.idleTimer = null;
    }
    if (slot.client) {
      try {
        slot.client.close();
      } catch {
        // Ignore close errors
      }
      slot.client = null;
    }
  }

  private async ensureSlotClient(slot: VoiceSlot, voice: string): Promise<MsEdgeTTS> {
    if (!slot.client) {
      const agent = this.agentResolver ? await this.agentResolver() : undefined;
      const client = new MsEdgeTTS({
        agent,
        connectionTimeoutMs: this.timeoutMs,
        synthesisTimeoutMs: this.timeoutMs + 1500,
      });
      await client.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
      slot.client = client;
    }
    return slot.client;
  }

  private async synthesizeInSlot(
    slot: VoiceSlot,
    request: TtsSynthesisRequest,
    outputFilePath: string,
  ): Promise<void> {
    const tmpPath = `${outputFilePath}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
    const hadExistingClient = slot.client !== null;

    try {
      await this.performSynthesis(slot, request, tmpPath, outputFilePath);
      this.resetIdleTimer(slot);
    } catch (err) {
      this.dropSlotClient(slot);
      if (hadExistingClient) {
        // Only retry once if an already-open socket dropped unexpectedly
        await this.performSynthesis(slot, request, tmpPath, outputFilePath);
        this.resetIdleTimer(slot);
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
    slot: VoiceSlot,
    request: TtsSynthesisRequest,
    tmpPath: string,
    outputFilePath: string,
  ): Promise<void> {
    const tts = await this.ensureSlotClient(slot, request.voice);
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
      }, this.timeoutMs + 1500);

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
