import fs from 'fs';
import type { OpenAiTtsConfig } from '@shared/models/settings';
import type { TtsAudioProvider, TtsSynthesisRequest } from './audio-provider';

export class OpenAiTtsProvider implements TtsAudioProvider {
  readonly id = 'openai-tts' as const;
  readonly extension = '.mp3' as const;
  readonly mimeType = 'audio/mpeg';

  constructor(
    private getConfig: () => OpenAiTtsConfig,
    private readonly timeoutMs = 15000,
  ) {}

  async synthesizeToFile(request: TtsSynthesisRequest, outputFilePath: string): Promise<void> {
    const cfg = this.getConfig();
    const apiKey = cfg.apiKey?.trim();
    if (!apiKey) {
      throw new Error('OpenAI TTS API Key 未配置');
    }

    const baseUrl = (cfg.baseUrl?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const model = cfg.model?.trim() || 'gpt-4o-mini-tts';
    const voice = request.voice?.trim() || cfg.voice || 'coral';
    const speed = Math.max(0.5, Math.min(2.0, Number((request.rate ?? 1.0).toFixed(2))));

    const body: Record<string, unknown> = {
      model,
      voice,
      input: request.text,
      response_format: 'mp3',
      speed,
    };

    if (model.includes('gpt-4o-mini-tts') && cfg.instructions?.trim()) {
      body.instructions = cfg.instructions.trim();
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const tmpPath = `${outputFilePath}.${Date.now()}.tmp`;

    try {
      const res = await fetch(`${baseUrl}/audio/speech`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`OpenAI TTS HTTP ${res.status}: ${errText.slice(0, 140)}`);
      }

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 256) {
        throw new Error('OpenAI TTS returned empty audio');
      }

      fs.writeFileSync(tmpPath, buf);
      fs.renameSync(tmpPath, outputFilePath);
    } finally {
      clearTimeout(timer);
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
