import type { AudioSourceKind } from '@shared/models/session';

export interface TtsSynthesisRequest {
  text: string;
  voice: string;
  language: 'en-US' | 'en-GB' | 'zh-CN';
}

export interface AudioResolveResult {
  filePath: string;
  fileName: string;
  mimeType: string;
  source: Exclude<AudioSourceKind, 'silence'>;
}

export interface TtsAudioProvider {
  readonly id: 'edge-tts' | 'macos-say';
  readonly extension: '.mp3' | '.m4a';
  readonly mimeType: string;
  synthesizeToFile(request: TtsSynthesisRequest, outputFilePath: string): Promise<void>;
}
