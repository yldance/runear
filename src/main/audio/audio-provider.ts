import type { AudioSourceKind } from '@shared/models/session';

export interface TtsSynthesisRequest {
  text: string;
  voice: string;
  language: 'en-US' | 'en-GB' | 'zh-CN';
  gender?: 'male' | 'female';
  rate?: number; // 0.6..1.5
}

export interface AudioResolveResult {
  filePath: string;
  fileName: string;
  mimeType: string;
  source: Exclude<AudioSourceKind, 'silence'>;
  /**
   * The underlying engine that originally produced this audio file (even when served from cache),
   * so the UI badge never misattributes a fallback file to the chosen podcast host.
   */
  provider?: 'kokoro-local' | 'human-dict' | 'openai-tts' | 'edge-tts' | 'macos-say';
  /**
   * True when the audio file was already synthesized at the requested rate
   * natively by the neural TTS engine (so HTML5 <audio> plays at 1.0x with zero DSP artifacts).
   */
  nativeRateApplied: boolean;
}

export interface TtsAudioProvider {
  readonly id: 'kokoro-local' | 'edge-tts' | 'openai-tts' | 'macos-say';
  readonly extension: '.wav' | '.mp3' | '.m4a';
  readonly mimeType: string;
  synthesizeToFile(request: TtsSynthesisRequest, outputFilePath: string): Promise<void>;
}
