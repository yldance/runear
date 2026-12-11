import type { ListeningSessionConfig } from './session';

export type FloatingMode = 'pill' | 'card';

export interface VoiceSettings {
  enUsVoice: string;
  enGbVoice: string;
  zhCnVoice: string;
  preferOffline: boolean;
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

export const EDGE_VOICE_OPTIONS = {
  'en-US': [
    { id: 'en-US-AndrewNeural', label: 'Andrew (美音男声 · 自然播客)' },
    { id: 'en-US-AriaNeural', label: 'Aria (美音女声 · 清晰标准)' },
    { id: 'en-US-AvaNeural', label: 'Ava (美音女声 · 温暖流畅)' },
    { id: 'en-US-BrianNeural', label: 'Brian (美音男声 · 沉稳)' },
  ],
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

export const DEFAULT_APP_SETTINGS: AppSettings = {
  voices: {
    enUsVoice: 'en-US-AndrewNeural',
    enGbVoice: 'en-GB-SoniaNeural',
    zhCnVoice: 'zh-CN-XiaoxiaoNeural',
    preferOffline: false,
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
