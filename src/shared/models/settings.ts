import type { ListeningSessionConfig } from './session';

export type FloatingMode = 'pill' | 'card';

export type TtsEngineKind = 'edge' | 'openai';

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

export interface AppSettings {
  voices: VoiceSettings;
  floating: FloatingWindowSettings;
  shortcuts: ShortcutSettings;
  defaultBatchSize: number;
  defaultRepeatPerItem: number;
  defaultScriptId: string;
  lastSessionConfig?: ListeningSessionConfig;
}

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
    { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 (中文女声 · 自然)' },
    { id: 'zh-CN-YunxiNeural', label: '云希 (中文男声 · 温和)' },
    { id: 'zh-CN-XiaoyiNeural', label: '晓伊 (中文女声 · 清晰)' },
  ],
} as const;

export const DEFAULT_OPENAI_INSTRUCTIONS =
  'Speak like a warm, natural American podcast host with relaxed conversational cadence and clear pronunciation.';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  voices: {
    engine: 'edge',
    enUsVoice: 'en-US-AvaMultilingualNeural',
    enGbVoice: 'en-GB-SoniaNeural',
    zhCnVoice: 'zh-CN-XiaoxiaoNeural',
    rotateUsHosts: false,
    rotatedUsVoiceIds: [
      'en-US-AvaMultilingualNeural',
      'en-US-AndrewMultilingualNeural',
      'en-US-EmmaMultilingualNeural',
      'en-US-BrianMultilingualNeural',
    ],
    preferHumanWordAudio: true,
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
  defaultBatchSize: 20,
  defaultRepeatPerItem: 2,
  defaultScriptId: 'builtin-classic',
};

export function findVoiceDisplayName(voiceId: string): string {
  const us = US_PODCAST_VOICES.find((v) => v.id === voiceId);
  if (us) return us.name;
  const oa = OPENAI_PODCAST_VOICES.find((v) => v.id === voiceId);
  if (oa) return oa.name;
  if (voiceId.includes('Sonia')) return 'Sonia';
  if (voiceId.includes('Ryan')) return 'Ryan';
  if (voiceId.includes('Libby')) return 'Libby';
  if (voiceId.includes('Xiaoxiao')) return '晓晓';
  if (voiceId.includes('Yunxi')) return '云希';
  if (voiceId.includes('Xiaoyi')) return '晓伊';
  return voiceId;
}
