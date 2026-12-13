import fs from 'fs';

export class HumanDictAudioProvider {
  readonly id = 'human-dict' as const;
  readonly extension = '.mp3' as const;
  readonly mimeType = 'audio/mpeg';

  constructor(private readonly timeoutMs = 4500) {}

  async fetchWordAudio(
    term: string,
    accent: 'en-US' | 'en-GB',
    outputFilePath: string,
  ): Promise<void> {
    const cleaned = term.trim();
    if (!cleaned || cleaned.length > 48) {
      throw new Error('Term not suitable for dictionary audio');
    }

    const typeParam = accent === 'en-GB' ? '1' : '2';
    const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(cleaned)}&type=${typeParam}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const tmpPath = `${outputFilePath}.${Date.now()}.tmp`;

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
