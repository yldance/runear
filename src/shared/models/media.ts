export type MediaType = 'video' | 'audio';

export type MediaSourcePlatform =
  | 'local'
  | 'youtube'
  | 'bilibili'
  | 'douyin'
  | 'tiktok'
  | 'twitter'
  | 'xiaohongshu'
  | 'web';

export type CookieBrowser = 'none' | 'chrome' | 'edge' | 'safari' | 'firefox' | 'brave' | 'arc';

export type TranscriptStatus = 'none' | 'extracting' | 'transcribing' | 'ready' | 'failed';

export type TranscriptEngine = 'srt' | 'whisper-local' | 'gemini';

export type WhisperModelId = 'tiny.en' | 'base.en' | 'small.en' | 'base';

export interface WhisperModelSpec {
  id: WhisperModelId;
  fileName: string;
  label: string;
  sizeLabel: string;
  sizeBytes: number;
  description: string;
  recommended?: boolean;
  urls: string[];
}

export const WHISPER_MODELS: WhisperModelSpec[] = [
  {
    id: 'base.en',
    fileName: 'ggml-base.en.bin',
    label: 'Base English（推荐）',
    sizeLabel: '142 MB',
    sizeBytes: 147_951_465,
    description: '速度与精度最均衡，Apple Silicon 转 10 分钟英文视频仅约 10–15 秒',
    recommended: true,
    urls: [
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin',
      'https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin',
    ],
  },
  {
    id: 'small.en',
    fileName: 'ggml-small.en.bin',
    label: 'Small English（高精度）',
    sizeLabel: '466 MB',
    sizeBytes: 487_601_967,
    description: '对连读、口音与背景音乐容错更强，适合美剧和播客精听',
    urls: [
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin',
      'https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-small.en.bin',
    ],
  },
  {
    id: 'tiny.en',
    fileName: 'ggml-tiny.en.bin',
    label: 'Tiny English（极速轻量）',
    sizeLabel: '75 MB',
    sizeBytes: 77_704_715,
    description: '下载最快、内存占用最低，适合清晰演讲或快速预览',
    urls: [
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin',
      'https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-tiny.en.bin',
    ],
  },
  {
    id: 'base',
    fileName: 'ggml-base.bin',
    label: 'Base 多语言',
    sizeLabel: '142 MB',
    sizeBytes: 147_964_211,
    description: '支持中英混杂视频或其他语种，纯英文场景优先选 Base English',
    urls: [
      'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
      'https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    ],
  },
];

export interface MediaSource {
  id: string;
  title: string;
  filePath: string;
  audioPath?: string;
  subtitlePath?: string;
  thumbnailPath?: string;
  sourceUrl?: string;
  sourcePlatform?: MediaSourcePlatform;
  mediaType: MediaType;
  durationMs: number;
  fileSizeBytes: number;
  audioSizeBytes: number;
  isManagedFile: boolean;
  videoSlimmed: boolean;
  lastPlayedAt: number | null;
  collectionId: string;
  transcriptStatus: TranscriptStatus;
  transcriptError?: string;
  transcriptEngine?: TranscriptEngine;
  sentenceCount: number;
  hardCount: number;
  knownCount: number;
  starredCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface MediaStorageStats {
  storageDir: string;
  defaultStorageDir: string;
  isCustomStorageDir: boolean;
  totalSources: number;
  videoFileCount: number;
  slimmedCount: number;
  videoBytes: number;
  audioBytes: number;
  thumbBytes: number;
  totalManagedBytes: number;
  reclaimableBytes: number;
}

export interface DeleteMediaResult {
  deletedFiles: string[];
  failedFiles: string[];
}

export interface SetStorageDirResult {
  storageDir: string;
  isCustom: boolean;
  migratedFiles: number;
  stats: MediaStorageStats;
}

export interface WhisperRuntimeStatus {
  binaryFound: boolean;
  binaryPath: string | null;
  ffmpegFound: boolean;
  ffmpegPath: string | null;
  brewFound: boolean;
  swiftFound: boolean;
  modelsDir: string;
  installedModels: WhisperModelId[];
  activeModel: WhisperModelId;
}

export interface DownloaderRuntimeStatus {
  ytDlpFound: boolean;
  ytDlpPath: string | null;
  ffmpegFound: boolean;
  ffmpegPath: string | null;
  brewFound: boolean;
}

export interface MediaTaskProgress {
  mediaSourceId?: string;
  taskType:
    | 'import'
    | 'import_url'
    | 'transcribe'
    | 'ai_enhance'
    | 'download_model'
    | 'install_whisper'
    | 'install_ytdlp';
  stage: string;
  percent: number; // 0..100, or -1 for indeterminate
  message: string;
  done: boolean;
  error?: string;
}

export interface ImportMediaRequest {
  filePath: string;
  title?: string;
  subtitlePath?: string;
  sourceUrl?: string;
  sourcePlatform?: MediaSourcePlatform;
}

export interface ImportMediaFromUrlRequest {
  rawInput: string;
  title?: string;
  cookieBrowser?: CookieBrowser;
  autoTranscribe?: boolean;
  preferRemoteSubtitles?: boolean;
  audioOnly?: boolean;
  forceRedownload?: boolean;
}

export interface ImportMediaFromUrlResult {
  source: MediaSource;
  reusedExisting: boolean;
  subtitleSource: 'remote' | 'whisper-local' | 'none';
  sentenceCount: number;
}

export interface ImportSubtitleRequest {
  mediaSourceId: string;
  subtitlePath?: string;
  rawText?: string;
  autoMergeSentences?: boolean;
}

export interface TranscribeMediaRequest {
  mediaSourceId: string;
  engine: 'whisper-local' | 'gemini';
  model?: WhisperModelId;
  language?: string;
  autoMergeSentences?: boolean;
}

export interface WordContextLookupResult {
  term: string;
  phoneticUs?: string;
  phoneticUk?: string;
  partOfSpeech?: string;
  meaningZh: string;
  exampleEn: string;
  exampleZh?: string;
  pronunciationTip?: string;
}
