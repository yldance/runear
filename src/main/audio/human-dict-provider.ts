import fs from 'fs';

export class HumanDictAudioProvider {
  readonly id = 'human-dict' as const;
  readonly extension = '.mp3' as const;
  readonly mimeType = 'audio/mpeg';

  constructor(private readonly timeoutMs = 3500) {}

  async fetchWordAudio(
    term: string,
    accent: 'en-US' | 'en-GB',
    outputFilePath: string,
  ): Promise<void> {
    const cleaned = term.trim();
    if (!cleaned || cleaned.length > 120) {
      throw new Error('Text too long for dictionary audio');
    }

    const typeParam = accent === 'en-GB' ? '1' : '2';
    const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(cleaned)}&type=${typeParam}`;
    await this.downloadMp3(url, outputFilePath);
  }

  async fetchChineseAudio(text: string, outputFilePath: string): Promise<void> {
    const cleaned = text.trim();
    if (!cleaned || cleaned.length > 80) {
      throw new Error('Chinese text too long for fast dict audio');
    }

    const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(cleaned)}&le=zh`;
    await this.downloadMp3(url, outputFilePath);
  }

  private async downloadMp3(url: string, outputFilePath: string): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const tmpPath = `${outputFilePath}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;

    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Dictionary audio HTTP ${res.status}`);
      }
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('audio')) {
        throw new Error(`Unexpected content-type: ${contentType}`);
      }

      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 1024) {
        throw new Error('Dictionary audio too small');
      }

      fs.writeFileSync(tmpPath, buf);
      fs.renameSync(tmpPath, outputFilePath);
    } finally {
      clearTimeout(timer);
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore cleanup error
        }
      }
    }
  }
}
