import type { ListeningSessionConfig } from './session';
import type { CookieBrowser, SegmentationGranularity, WhisperModelId } from './media';

export type FloatingMode = 'pill' | 'card';

export type TtsEngineKind = 'kokoro' | 'edge' | 'openai';

export interface VoiceProfile {
  id: string;
  name: string;
  gender: 'female' | 'male';
  style: string;
  tagline: string;
  sampleSentence: string;
  recommended?: boolean;
}

export interface OpenAiTtsConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  voice: string;
  instructions: string;
}

export interface VoiceSettings {
  engine: TtsEngineKind;
  kokoroVoice: string;
  enUsVoice: string;
  enGbVoice: string;
  zhCnVoice: string;
  rotateUsHosts: boolean;
  rotatedUsVoiceIds: string[];
  preferHumanWordAudio: boolean;
  preferOffline: boolean;
  openai: OpenAiTtsConfig;
}

export interface FloatingWindowSettings {
  mode: FloatingMode;
  opacity: number; // 0.55..1.0
  visibleOnAllWorkspaces: boolean;
  pauseOnHide: boolean;
  x?: number;
  y?: number;
}

export interface ShortcutSettings {
  enabled: boolean;
  playPause: string;
  nextItem: string;
  prevItem: string;
  replayItem: string;
  markHard: string;
  toggleBlind: string;
  toggleFloating: string;
}

export interface GeminiConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface WhisperConfig {
  model: WhisperModelId;
  customBinaryPath: string;
  language: string;
  autoMergeSentences: boolean;
  segmentationGranularity: SegmentationGranularity;
}

export interface DownloaderConfig {
  customYtDlpPath: string;
  cookieBrowser: CookieBrowser;
  preferRemoteSubtitles: boolean;
  autoTranscribeAfterDownload: boolean;
  maxVideoHeight: number; // e.g. 720 or 1080
}

export interface MediaSettings {
  whisper: WhisperConfig;
  gemini: GeminiConfig;
  downloader: DownloaderConfig;
  customStorageDir: string;
  defaultChunkScriptId: string;
}

export const GEMINI_MODEL_OPTIONS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash（推荐 · 速度快且免费额度高）' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite（极速低延迟）' },
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash（稳定兼容）' },
] as const;

export interface AppSettings {
  voices: VoiceSettings;
  floating: FloatingWindowSettings;
  shortcuts: ShortcutSettings;
  media: MediaSettings;
  defaultBatchSize: number;
  defaultRepeatPerItem: number;
  defaultScriptId: string;
  lastSessionConfig?: ListeningSessionConfig;
}

export const KOKORO_PODCAST_VOICES: VoiceProfile[] = [
  {
    id: 'af_heart',
    name: 'Heart',
    gender: 'female',
    style: '温暖生活女主',
    tagline: 'Kokoro 顶级 A 级声线，呼吸自然、温和松弛，最像美式日常播客女主',
    sampleSentence: 'Daily ten-minute listening sessions help you build steady momentum without burning out.',
    recommended: true,
  },
  {
    id: 'am_michael',
    name: 'Michael',
    gender: 'male',
    style: '磁性科技男主',
    tagline: '清晰沉稳的美式男声，吐字利落、节奏自然，像硅谷科技播客主持人',
    sampleSentence: 'Every architectural choice involves a subtle trade-off between simplicity and flexibility.',
    recommended: true,
  },
  {
    id: 'af_bella',
    name: 'Bella',
    gender: 'female',
    style: '知性访谈女主',
    tagline: 'A- 级清晰女声，语调轻快有活力，适合跟读和美剧日常表达',
    sampleSentence: 'Give me ten minutes to figure out why the cache missed, and we can wrap this up.',
    recommended: true,
  },
  {
    id: 'am_fenrir',
    name: 'Fenrir',
    gender: 'male',
    style: '低沉沉稳播客',
    tagline: '厚实低沉的美式男声，耐听不刺耳，适合长时间办公磨耳朵',
    sampleSentence: 'Listening to spontaneous conversations trains your ear far better than textbook audio.',
    recommended: true,
  },
  {
    id: 'af_nicole',
    name: 'Nicole',
    gender: 'female',
    style: '温柔耳语伴学',
    tagline: '柔和轻声的近场麦克风质感，安静写代码时听极度舒适',
    sampleSentence: 'That explanation sort of makes sense, though I still have one quick question.',
  },
  {
    id: 'am_puck',
    name: 'Puck',
    gender: 'male',
    style: '轻松聊天男声',
    tagline: '自然生动的美式口语节奏，带点播客闲聊的轻松感',
    sampleSentence: 'I came across a great podcast episode about natural American English linking.',
  },
  {
    id: 'af_sarah',
    name: 'Sarah',
    gender: 'female',
    style: '明快标准美音',
    tagline: '吐字清晰、重音分明，适合雅思托福精听与听写',
    sampleSentence: 'We need to evaluate the technical feasibility before committing to the timeline.',
  },
  {
    id: 'am_echo',
    name: 'Echo',
    gender: 'male',
    style: '清晰职场男声',
    tagline: '平和干脆的美式男声，适合会议与工程表达练习',
    sampleSentence: 'Let us schedule a quick sync to ensure alignment across all teams before launch.',
  },
];

export const US_PODCAST_VOICES: VoiceProfile[] = [
  {
    id: 'en-US-AvaMultilingualNeural',
    name: 'Ava',
    gender: 'female',
    style: '温暖生活播客',
    tagline: '新一代 Multilingual 声线，自然松弛、呼吸感强，最像美式日常播客女主',
    sampleSentence: 'Daily ten-minute listening sessions help you build steady momentum without burning out.',
    recommended: true,
  },
  {
    id: 'en-US-AndrewMultilingualNeural',
    name: 'Andrew',
    gender: 'male',
    style: '科技访谈男主',
    tagline: '新一代 Multilingual 声线，自然流畅、吐字清晰，像硅谷科技播客主持人',
    sampleSentence: 'Every architectural choice involves a subtle trade-off between simplicity and flexibility.',
    recommended: true,
  },
  {
    id: 'en-US-EmmaMultilingualNeural',
    name: 'Emma',
    gender: 'female',
    style: '明快知性访谈',
    tagline: '新一代 Multilingual 声线，语调灵动有活力，适合跟读和美剧日常表达',
    sampleSentence: 'Give me ten minutes to figure out why the cache missed, and we can wrap this up.',
    recommended: true,
  },
  {
    id: 'en-US-BrianMultilingualNeural',
    name: 'Brian',
    gender: 'male',
    style: '低沉磁性播客',
    tagline: '新一代 Multilingual 声线，沉稳耐听不刺耳，适合长时间办公磨耳朵',
    sampleSentence: 'Listening to spontaneous conversations trains your ear far better than textbook audio.',
    recommended: true,
  },
  {
    id: 'en-US-JennyNeural',
    name: 'Jenny',
    gender: 'female',
    style: '亲切美剧对话',
    tagline: '偏日常美剧口语感，语气温和自然',
    sampleSentence: 'That explanation sort of makes sense, though I still have one quick question.',
  },
  {
    id: 'en-US-SteffanNeural',
    name: 'Steffan',
    gender: 'male',
    style: '清晰商业访谈',
    tagline: '字正腔圆、节奏干脆，适合职场与雅思托福精听',
    sampleSentence: 'Let us schedule a quick sync to ensure alignment across all teams before launch.',
  },
  {
    id: 'en-US-GuyNeural',
    name: 'Guy',
    gender: 'male',
    style: '轻松聊天男声',
    tagline: '带点美式脱口秀的轻松节奏，听感不死板',
    sampleSentence: 'I came across a great podcast episode about natural American English linking.',
  },
  {
    id: 'en-US-AriaNeural',
    name: 'Aria',
    gender: 'female',
    style: '标准新闻播报',
    tagline: '标准清晰的美式播音腔，重音分明',
    sampleSentence: 'We need to evaluate the technical feasibility before committing to the timeline.',
  },
];

export const OPENAI_PODCAST_VOICES: VoiceProfile[] = [
  {
    id: 'coral',
    name: 'Coral',
    gender: 'female',
    style: '温暖美式女主',
    tagline: '极度自然的美式对话质感，情绪与连读最接近真人播客',
    sampleSentence: 'Daily ten-minute listening sessions help you build steady momentum.',
    recommended: true,
  },
  {
    id: 'ash',
    name: 'Ash',
    gender: 'male',
    style: '硅谷播客男主',
    tagline: '放松、低沉而富有真实气息的美式男声',
    sampleSentence: 'Every architectural choice involves a subtle trade-off between simplicity and flexibility.',
    recommended: true,
  },
  {
    id: 'sage',
    name: 'Sage',
    gender: 'female',
    style: '知性叙事女声',
    tagline: '温和克制、节奏舒适，适合长时间精听与办公背景',
    sampleSentence: 'Listening to spontaneous conversations trains your ear far better than textbooks.',
    recommended: true,
  },
  {
    id: 'ballad',
    name: 'Ballad',
    gender: 'male',
    style: '故事感磁性男声',
    tagline: '语调起伏自然有表现力，像有声书与深度访谈主播',
    sampleSentence: 'Give me ten minutes to figure out why the cache missed.',
  },
  {
    id: 'nova',
    name: 'Nova',
    gender: 'female',
    style: '明快现代女声',
    tagline: '清晰明亮、节奏轻快的美式日常语音',
    sampleSentence: 'The setup process is surprisingly straightforward once you follow the guide.',
  },
  {
    id: 'echo',
    name: 'Echo',
    gender: 'male',
    style: '温润自然男声',
    tagline: '平和稳重、不抢注意力的美式男声',
    sampleSentence: 'Let us wrap up with the next steps before the hour ends.',
  },
];

export const EDGE_VOICE_OPTIONS = {
  'en-US': US_PODCAST_VOICES.map((v) => ({ id: v.id, label: `${v.name} · ${v.style}` })),
  'en-GB': [
    { id: 'en-GB-SoniaNeural', label: 'Sonia (英音女声 · 伦敦标准)' },
    { id: 'en-GB-RyanNeural', label: 'Ryan (英音男声 · 清晰优雅)' },
    { id: 'en-GB-LibbyNeural', label: 'Libby (英音女声 · 轻快)' },
  ],
  'zh-CN': [
    { id: 'auto', label: '智能跟随英语主播（男配云希 / 女配晓晓 · 推荐）' },
    { id: 'zh-CN-YunxiNeural', label: '云希（自然温暖男声 · 推荐）' },
    { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓（自然温暖女声 · 推荐）' },
    { id: 'zh-CN-YunjianNeural', label: '云健（沉稳播客男声）' },
    { id: 'zh-CN-XiaoyiNeural', label: '晓伊（柔和知性女声）' },
  ],
} as const;

export const DEFAULT_OPENAI_INSTRUCTIONS =
  'Speak like a warm, natural American podcast host with relaxed conversational cadence and clear pronunciation.';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  voices: {
    engine: 'kokoro',
    kokoroVoice: 'af_heart',
    enUsVoice: 'en-US-AvaMultilingualNeural',
    enGbVoice: 'en-GB-SoniaNeural',
    zhCnVoice: 'auto',
    rotateUsHosts: false,
    rotatedUsVoiceIds: [
      'en-US-AvaMultilingualNeural',
      'en-US-AndrewMultilingualNeural',
      'en-US-EmmaMultilingualNeural',
      'en-US-BrianMultilingualNeural',
    ],
    preferHumanWordAudio: false,
    preferOffline: false,
    openai: {
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini-tts',
      voice: 'coral',
      instructions: DEFAULT_OPENAI_INSTRUCTIONS,
    },
  },
  floating: {
    mode: 'card',
    opacity: 0.94,
    visibleOnAllWorkspaces: true,
    pauseOnHide: false,
  },
  shortcuts: {
    enabled: true,
    playPause: 'Option+Space',
    nextItem: 'Option+Right',
    prevItem: 'Option+Left',
    replayItem: 'Option+R',
    markHard: 'Option+M',
    toggleBlind: 'Option+B',
    toggleFloating: 'Option+H',
  },
  media: {
    whisper: {
      model: 'base.en',
      customBinaryPath: '',
      language: 'en',
      autoMergeSentences: true,
      segmentationGranularity: 'standard',
    },
    gemini: {
      apiKey: '',
      baseUrl: 'https://generativelanguage.googleapis.com',
      model: 'gemini-2.5-flash',
    },
    downloader: {
      customYtDlpPath: '',
      cookieBrowser: 'none',
      preferRemoteSubtitles: true,
      autoTranscribeAfterDownload: true,
      maxVideoHeight: 720,
    },
    customStorageDir: '',
    defaultChunkScriptId: 'builtin-chunk-intensive',
  },
  defaultBatchSize: 20,
  defaultRepeatPerItem: 2,
  defaultScriptId: 'builtin-classic',
};

export function inferVoiceGender(voiceId: string): 'male' | 'female' {
  const ko = KOKORO_PODCAST_VOICES.find((v) => v.id === voiceId);
  if (ko) return ko.gender;
  const us = US_PODCAST_VOICES.find((v) => v.id === voiceId);
  if (us) return us.gender;
  const oa = OPENAI_PODCAST_VOICES.find((v) => v.id === voiceId);
  if (oa) return oa.gender;
  if (/^[ab]m_|Andrew|Brian|Steffan|Guy|Ryan|Yunxi|Yunjian|Ash|Ballad|Echo|Onyx|Michael|Fenrir|Puck/i.test(voiceId)) {
    return 'male';
  }
  return 'female';
}

export function resolveChineseVoiceId(zhCnVoice: string, englishVoiceId?: string): string {
  if (!zhCnVoice || zhCnVoice === 'auto') {
    return inferVoiceGender(englishVoiceId || '') === 'male'
      ? 'zh-CN-YunxiNeural'
      : 'zh-CN-XiaoxiaoNeural';
  }
  return zhCnVoice;
}

export function findVoiceDisplayName(voiceId: string): string {
  const ko = KOKORO_PODCAST_VOICES.find((v) => v.id === voiceId);
  if (ko) return ko.name;
  const us = US_PODCAST_VOICES.find((v) => v.id === voiceId);
  if (us) return us.name;
  const oa = OPENAI_PODCAST_VOICES.find((v) => v.id === voiceId);
  if (oa) return oa.name;
  if (voiceId === 'bm_george') return 'George';
  if (voiceId === 'bf_emma') return 'Emma';
  if (voiceId.includes('Sonia')) return 'Sonia';
  if (voiceId.includes('Ryan')) return 'Ryan';
  if (voiceId.includes('Libby')) return 'Libby';
  if (voiceId.includes('Xiaoxiao')) return '晓晓';
  if (voiceId.includes('Yunxi')) return '云希';
  if (voiceId.includes('Yunjian')) return '云健';
  if (voiceId.includes('Xiaoyi')) return '晓伊';
  if (voiceId === 'auto') return '智能中文';
  return voiceId;
}
