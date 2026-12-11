import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { AudioCacheStats } from '@shared/ipc/channels';

export class AudioCacheStore {
  constructor(private readonly cacheDir: string) {
    fs.mkdirSync(this.cacheDir, { recursive: true });
  }

  getCacheDir(): string {
    return this.cacheDir;
  }

  buildFileName(provider: string, voice: string, text: string, extension: string): string {
    const hash = crypto
      .createHash('sha256')
      .update(`${provider}|${voice}|${text.trim()}`)
      .digest('hex')
      .slice(0, 32);
    return `${provider}-${hash}${extension}`;
  }

  getFilePath(fileName: string): string {
    // Prevent path traversal
    const safeName = path.basename(fileName);
    return path.join(this.cacheDir, safeName);
  }

  has(fileName: string): boolean {
    const fullPath = this.getFilePath(fileName);
    if (!fs.existsSync(fullPath)) return false;
    try {
      const stat = fs.statSync(fullPath);
      return stat.size > 128;
    } catch {
      return false;
    }
  }

  getStats(): AudioCacheStats {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const entries = fs.readdirSync(this.cacheDir);
    let fileCount = 0;
    let totalBytes = 0;

    for (const entry of entries) {
      if (entry.endsWith('.tmp')) continue;
      const fullPath = path.join(this.cacheDir, entry);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isFile()) {
          fileCount++;
          totalBytes += stat.size;
        }
      } catch {
        // Ignore transient files
      }
    }

    return {
      fileCount,
      totalBytes,
      cacheDir: this.cacheDir,
    };
  }

  clear(): AudioCacheStats {
    if (fs.existsSync(this.cacheDir)) {
      for (const entry of fs.readdirSync(this.cacheDir)) {
        try {
          fs.unlinkSync(path.join(this.cacheDir, entry));
        } catch {
          // Ignore locked/transient files
        }
      }
    }
    return this.getStats();
  }
}
