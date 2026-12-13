import { execFile } from 'child_process';
import fs from 'fs';
import type { TtsAudioProvider, TtsSynthesisRequest } from './audio-provider';

function pickMacVoice(language: 'en-US' | 'en-GB' | 'zh-CN', gender?: 'male' | 'female'): string {
  if (language === 'zh-CN') return 'Tingting';
  if (language === 'en-GB') return 'Daniel';
  // Respect requested gender for en-US offline fallback so male hosts never sound female
  return gender === 'male' ? 'Daniel' : 'Samantha';
}

export class MacOsSayProvider implements TtsAudioProvider {
  readonly id = 'macos-say' as const;
  readonly extension = '.m4a' as const;
  readonly mimeType = 'audio/mp4';

  async synthesizeToFile(request: TtsSynthesisRequest, outputFilePath: string): Promise<void> {
    if (process.platform !== 'darwin') {
      throw new Error('macOS native say fallback is only supported on macOS');
    }

    const macVoice = pickMacVoice(request.language, request.gender);
    const tmpPath = `${outputFilePath}.${Date.now()}.tmp.m4a`;

    try {
      await new Promise<void>((resolve, reject) => {
        execFile(
          '/usr/bin/say',
          ['-v', macVoice, '-o', tmpPath, '--data-format=aac', request.text],
          { timeout: 10000 },
          (error) => {
            if (error) {
              reject(error);
              return;
            }
            resolve();
          },
        );
      });

      if (!fs.existsSync(tmpPath) || fs.statSync(tmpPath).size < 128) {
        throw new Error('macOS say generated empty audio file');
      }
      fs.renameSync(tmpPath, outputFilePath);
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
}
