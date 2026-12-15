import {
  DEFAULT_APP_SETTINGS,
  inferVoiceGender,
  type AppSettings,
} from '@shared/models/settings';
import type { LocalDatabase } from '../database';

const SETTINGS_KEY = 'app_settings';

export class SettingsRepository {
  constructor(private db: LocalDatabase) {}

  get(): AppSettings {
    const row = this.db.get<{ value_json: string }>('SELECT value_json FROM settings WHERE key = ?', [
      SETTINGS_KEY,
    ]);
    if (!row) return structuredClone(DEFAULT_APP_SETTINGS);

    try {
      const saved = JSON.parse(row.value_json) as Partial<AppSettings>;
      const mergedVoices = {
        ...DEFAULT_APP_SETTINGS.voices,
        ...(saved.voices ?? {}),
        openai: {
          ...DEFAULT_APP_SETTINGS.voices.openai,
          ...(saved.voices?.openai ?? {}),
        },
      };
      // Seamless upgrade from legacy non-multilingual default voice to AvaMultilingualNeural
      if (mergedVoices.enUsVoice === 'en-US-AndrewNeural' && !saved.voices?.engine) {
        mergedVoices.enUsVoice = DEFAULT_APP_SETTINGS.voices.enUsVoice;
      }
      // Seamless upgrade from v0.4.x Edge default to v0.5.0 local offline Kokoro-82M neural engine
      // Preserves user's OpenAI config if they set an API key, and maps prior male/female host preference.
      if (!saved.voices?.kokoroVoice) {
        const hadOpenAiKey =
          saved.voices?.engine === 'openai' && Boolean(saved.voices?.openai?.apiKey?.trim());
        const prevGender = inferVoiceGender(
          saved.lastSessionConfig?.usVoiceId || saved.voices?.enUsVoice || '',
        );
        mergedVoices.kokoroVoice = prevGender === 'male' ? 'am_michael' : 'af_heart';
        if (!hadOpenAiKey) {
          mergedVoices.engine = 'kokoro';
          mergedVoices.preferHumanWordAudio = false;
        }
      }
      // Seamless one-time upgrade of legacy hardcoded 'zh-CN-XiaoxiaoNeural' default to 'auto'
      // so male English hosts (e.g. Michael/Fenrir) automatically pair with natural male Chinese (云希).
      const rawVoices = saved.voices as Record<string, unknown> | undefined;
      if (!rawVoices?.zhAutoMigrated && mergedVoices.zhCnVoice === 'zh-CN-XiaoxiaoNeural') {
        mergedVoices.zhCnVoice = 'auto';
      }
      const mergedMedia = {
        ...DEFAULT_APP_SETTINGS.media,
        ...(saved.media ?? {}),
        whisper: {
          ...DEFAULT_APP_SETTINGS.media.whisper,
          ...(saved.media?.whisper ?? {}),
        },
        gemini: {
          ...DEFAULT_APP_SETTINGS.media.gemini,
          ...(saved.media?.gemini ?? {}),
        },
        downloader: {
          ...DEFAULT_APP_SETTINGS.media.downloader,
          ...(saved.media?.downloader ?? {}),
        },
      };
      return {
        ...DEFAULT_APP_SETTINGS,
        ...saved,
        voices: mergedVoices,
        floating: { ...DEFAULT_APP_SETTINGS.floating, ...(saved.floating ?? {}) },
        shortcuts: { ...DEFAULT_APP_SETTINGS.shortcuts, ...(saved.shortcuts ?? {}) },
        media: mergedMedia,
      };
    } catch {
      return structuredClone(DEFAULT_APP_SETTINGS);
    }
  }

  update(patch: Partial<AppSettings>): AppSettings {
    const current = this.get();
    const merged: AppSettings = {
      ...current,
      ...patch,
      voices: {
        ...current.voices,
        ...(patch.voices ?? {}),
        openai: {
          ...current.voices.openai,
          ...(patch.voices?.openai ?? {}),
        },
      },
      floating: { ...current.floating, ...(patch.floating ?? {}) },
      shortcuts: { ...current.shortcuts, ...(patch.shortcuts ?? {}) },
      media: {
        ...current.media,
        ...(patch.media ?? {}),
        whisper: {
          ...current.media.whisper,
          ...(patch.media?.whisper ?? {}),
        },
        gemini: {
          ...current.media.gemini,
          ...(patch.media?.gemini ?? {}),
        },
        downloader: {
          ...current.media.downloader,
          ...(patch.media?.downloader ?? {}),
        },
      },
    };

    const now = Date.now();
    const persisted = {
      ...merged,
      voices: {
        ...merged.voices,
        zhAutoMigrated: true,
      },
    };
    this.db.run(
      `INSERT INTO settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      [SETTINGS_KEY, JSON.stringify(persisted), now],
    );
    return merged;
  }
}
