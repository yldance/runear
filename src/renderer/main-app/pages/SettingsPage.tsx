import React, { useEffect, useState } from 'react';
import {
  Check,
  HardDrive,
  Keyboard,
  Loader2,
  Mic,
  PictureInPicture2,
  Shuffle,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  EDGE_VOICE_OPTIONS,
  OPENAI_PODCAST_VOICES,
  US_PODCAST_VOICES,
  type AppSettings,
  type TtsEngineKind,
  type VoiceProfile,
} from '@shared/models/settings';
import type { AudioCacheStats } from '@shared/ipc/channels';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SettingsPage: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [cacheStats, setCacheStats] = useState<AudioCacheStats | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const [previewStatus, setPreviewStatus] = useState<{ kind: 'ok' | 'fallback' | 'error'; text: string } | null>(null);

  useEffect(() => {
    void window.elsApi.settings.get().then(setSettings);
    void window.elsApi.audioHost.getCacheStats().then(setCacheStats);
  }, []);

  const updateSettings = async (patch: Partial<AppSettings>): Promise<void> => {
    const next = await window.elsApi.settings.update(patch);
    setSettings(next);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleClearCache = async (): Promise<void> => {
    const next = await window.elsApi.audioHost.clearCache();
    setCacheStats(next);
  };

  const handlePreviewVoice = async (engine: TtsEngineKind, profile: VoiceProfile): Promise<void> => {
    setPreviewStatus(null);
    setPreviewingVoiceId(profile.id);
    try {
      const res = await window.elsApi.audioHost.previewVoice({
        engine,
        voice: profile.id,
        language: 'en-US',
        text: profile.sampleSentence,
      });
      if (res.source === 'macos-say') {
        setPreviewStatus({
          kind: 'fallback',
          text: `当前网络直连微软语音超时，已临时降级为 macOS 离线${profile.gender === 'male' ? '男声 (Daniel)' : '女声 (Samantha)'}试听；可稍后重试、开启系统代理或配置 OpenAI 顶配播客语音。`,
        });
      } else {
        const srcLabel =
          res.source === 'openai-tts'
            ? 'OpenAI 顶配播客'
            : res.source === 'cache'
              ? '高清本地缓存'
              : 'Edge 96kbps 高清美音';
        setPreviewStatus({
          kind: 'ok',
          text: `正在播放 ${profile.name}（${profile.style} · ${srcLabel}）`,
        });
      }
    } catch (err) {
      setPreviewStatus({
        kind: 'error',
        text: `试听 ${profile.name} 失败：${(err as Error).message}`,
      });
    } finally {
      setPreviewingVoiceId((cur) => (cur === profile.id ? null : cur));
    }
  };

  const toggleRotatedHost = (voiceId: string): void => {
    if (!settings) return;
    const current = settings.voices.rotatedUsVoiceIds;
    const exists = current.includes(voiceId);
    // Keep at least 1 voice in rotation pool
    if (exists && current.length <= 1) return;
    const nextIds = exists ? current.filter((id) => id !== voiceId) : [...current, voiceId];
    void updateSettings({
      voices: { ...settings.voices, rotatedUsVoiceIds: nextIds },
    });
  };

  if (!settings) return null;

  const isOpenAi = settings.voices.engine === 'openai';

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {savedNotice && (
        <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/30 px-4 py-2 text-xs text-emerald-200">
          设置已自动保存并即时生效
        </div>
      )}

      {/* American Podcast Host Studio */}
      <section className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Mic className="w-4 h-4 text-indigo-300" />
              美式播客主播团（自然美音 · 96kbps 高清 · 原生神经语速）
            </div>
            <p className="text-[11px] text-slate-400">
              已消除前端变速机械失真，可直接点击 🔊 试听每位美式主播的真实语感，挑选最顺耳的声音。
            </p>
          </div>

          {/* Engine Toggle */}
          <div className="inline-flex rounded-xl bg-black/35 border border-white/10 p-1 text-xs">
            <button
              onClick={() =>
                void updateSettings({ voices: { ...settings.voices, engine: 'edge' } })
              }
              className={`px-3 py-1 rounded-lg font-medium transition ${
                !isOpenAi
                  ? 'bg-indigo-500 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              免费高清美音（推荐）
            </button>
            <button
              onClick={() =>
                void updateSettings({ voices: { ...settings.voices, engine: 'openai' } })
              }
              className={`px-3 py-1 rounded-lg font-medium flex items-center gap-1 transition ${
                isOpenAi
                  ? 'bg-indigo-500 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              OpenAI 顶配播客
            </button>
          </div>
        </div>

        {/* Realism Boost Toggles */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/4 border border-white/8 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.voices.preferHumanWordAudio}
              onChange={(e) =>
                void updateSettings({
                  voices: { ...settings.voices, preferHumanWordAudio: e.target.checked },
                })
              }
              className="accent-indigo-500 mt-0.5"
            />
            <div>
              <div className="font-medium text-slate-100">单词读音优先使用「真人母语录音」</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                单字播报走词典真人录音，例句走高清美式播客语音，听感更真实。
              </div>
            </div>
          </label>

          <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/4 border border-white/8 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.voices.rotateUsHosts}
              onChange={(e) =>
                void updateSettings({
                  voices: { ...settings.voices, rotateUsHosts: e.target.checked },
                })
              }
              className="accent-indigo-500 mt-0.5"
            />
            <div>
              <div className="font-medium text-slate-100 flex items-center gap-1.5">
                <Shuffle className="w-3.5 h-3.5 text-sky-300" />
                美式主播自动轮换（像多人播客）
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                每换一个单词自动切换不同美式男女主播，听久不腻、顺便适应多元美音。
              </div>
            </div>
          </label>
        </div>

        {previewStatus && (
          <div
            className={`rounded-xl px-3.5 py-2 text-xs border ${
              previewStatus.kind === 'ok'
                ? 'bg-emerald-500/12 border-emerald-400/25 text-emerald-200'
                : previewStatus.kind === 'fallback'
                  ? 'bg-amber-500/15 border-amber-400/30 text-amber-200'
                  : 'bg-rose-500/15 border-rose-500/30 text-rose-200'
            }`}
          >
            {previewStatus.text}
          </div>
        )}

        {/* OpenAI API Config (when OpenAI engine selected) */}
        {isOpenAi && (
          <div className="rounded-xl bg-black/25 border border-indigo-400/25 p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-indigo-200">OpenAI / 兼容 API 语音配置（本地缓存，同一句仅合成一次）</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">API Key *</span>
                <input
                  type="password"
                  value={settings.voices.openai.apiKey}
                  onChange={(e) =>
                    void updateSettings({
                      voices: {
                        ...settings.voices,
                        openai: { ...settings.voices.openai, apiKey: e.target.value },
                      },
                    })
                  }
                  placeholder="sk-..."
                  className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-400"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">Base URL（支持中转站）</span>
                <input
                  value={settings.voices.openai.baseUrl}
                  onChange={(e) =>
                    void updateSettings({
                      voices: {
                        ...settings.voices,
                        openai: { ...settings.voices.openai, baseUrl: e.target.value },
                      },
                    })
                  }
                  placeholder="https://api.openai.com/v1"
                  className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-indigo-400"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">语音模型</span>
                <select
                  value={settings.voices.openai.model}
                  onChange={(e) =>
                    void updateSettings({
                      voices: {
                        ...settings.voices,
                        openai: { ...settings.voices.openai, model: e.target.value },
                      },
                    })
                  }
                  className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100"
                >
                  <option value="gpt-4o-mini-tts" className="bg-slate-900">
                    gpt-4o-mini-tts（最自然 · 支持播客语气指令）
                  </option>
                  <option value="tts-1-hd" className="bg-slate-900">
                    tts-1-hd（高清）
                  </option>
                  <option value="tts-1" className="bg-slate-900">
                    tts-1（极速）
                  </option>
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">主播语气指令（仅 gpt-4o-mini-tts 生效）</span>
              <input
                value={settings.voices.openai.instructions}
                onChange={(e) =>
                  void updateSettings({
                    voices: {
                      ...settings.voices,
                      openai: { ...settings.voices.openai, instructions: e.target.value },
                    },
                  })
                }
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-200 focus:outline-none focus:border-indigo-400"
              />
            </label>
          </div>
        )}

        {/* Voice Profile Cards Grid */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>
              {isOpenAi
                ? '选择 OpenAI 美式播客主播（填好 Key 后即可点击 🔊 试听）'
                : settings.voices.rotateUsHosts
                  ? `勾选参与轮换的美式主播（已选 ${settings.voices.rotatedUsVoiceIds.length} 位），点卡片设为主主播`
                  : '点击卡片切换默认美式主播，点击 🔊 立即试听真实播客例句'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(isOpenAi ? OPENAI_PODCAST_VOICES : US_PODCAST_VOICES).map((profile) => {
              const isPrimary = isOpenAi
                ? settings.voices.openai.voice === profile.id
                : settings.voices.enUsVoice === profile.id;
              const isInRotation =
                !isOpenAi && settings.voices.rotatedUsVoiceIds.includes(profile.id);
              const isPreviewing = previewingVoiceId === profile.id;

              return (
                <div
                  key={profile.id}
                  onClick={() => {
                    if (isOpenAi) {
                      void updateSettings({
                        voices: {
                          ...settings.voices,
                          openai: { ...settings.voices.openai, voice: profile.id },
                        },
                      });
                    } else {
                      void updateSettings({
                        voices: { ...settings.voices, enUsVoice: profile.id },
                      });
                    }
                  }}
                  className={`p-3 rounded-xl border cursor-pointer transition flex flex-col justify-between gap-2 ${
                    isPrimary
                      ? 'bg-indigo-500/16 border-indigo-400/50'
                      : 'bg-white/[0.03] border-white/8 hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-white">{profile.name}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.2 rounded ${
                            profile.gender === 'female'
                              ? 'bg-pink-500/15 text-pink-200'
                              : 'bg-sky-500/15 text-sky-200'
                          }`}
                        >
                          {profile.gender === 'female' ? '女' : '男'}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-white/8 text-slate-300">
                          {profile.style}
                        </span>
                        {profile.recommended && (
                          <span className="text-[9.5px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-300">
                            推荐
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">
                        {profile.tagline}
                      </p>
                    </div>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handlePreviewVoice(isOpenAi ? 'openai' : 'edge', profile);
                      }}
                      title={`试听 ${profile.name}`}
                      className="shrink-0 flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/8 hover:bg-indigo-500/30 border border-white/10 text-[11px] text-slate-200 transition"
                    >
                      {isPreviewing ? (
                        <Loader2 className="w-3 h-3 animate-spin text-indigo-300" />
                      ) : (
                        <Volume2 className="w-3 h-3 text-indigo-300" />
                      )}
                      试听
                    </button>
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-white/6 text-[10.5px]">
                    <span className={isPrimary ? 'text-indigo-300 font-medium flex items-center gap-1' : 'text-slate-500'}>
                      {isPrimary ? (
                        <>
                          <Check className="w-3 h-3" /> 当前默认主主播
                        </>
                      ) : (
                        '点卡片设为主主播'
                      )}
                    </span>

                    {!isOpenAi && settings.voices.rotateUsHosts && (
                      <label
                        onClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-1.5 text-slate-300 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={isInRotation}
                          onChange={() => toggleRotatedHost(profile.id)}
                          className="accent-sky-400"
                        />
                        加入轮换
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Chinese Voice + Offline fallback */}
        <div className="pt-2 border-t border-white/8 flex flex-wrap items-center justify-between gap-3 text-xs">
          <label className="flex items-center gap-2 text-slate-300">
            <span className="text-slate-400">中文释义音色</span>
            <select
              value={settings.voices.zhCnVoice}
              onChange={(e) =>
                void updateSettings({
                  voices: { ...settings.voices, zhCnVoice: e.target.value },
                })
              }
              className="rounded-lg bg-black/30 border border-white/10 px-2.5 py-1 text-slate-100"
            >
              {EDGE_VOICE_OPTIONS['zh-CN'].map((v) => (
                <option key={v.id} value={v.id} className="bg-slate-900">
                  {v.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-slate-400 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.voices.preferOffline}
              onChange={(e) =>
                void updateSettings({
                  voices: { ...settings.voices, preferOffline: e.target.checked },
                })
              }
              className="accent-indigo-500"
            />
            <span>强制纯离线 macOS 语音（断网时默认也会自动兜底）</span>
          </label>
        </div>
      </section>

      {/* Floating Window Settings */}
      <section className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <PictureInPicture2 className="w-4 h-4 text-sky-300" />
          桌面悬浮窗行为
        </div>

        <div className="space-y-3 text-xs">
          <label className="flex items-center gap-2.5 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.floating.visibleOnAllWorkspaces}
              onChange={(e) =>
                void updateSettings({
                  floating: { ...settings.floating, visibleOnAllWorkspaces: e.target.checked },
                })
              }
              className="accent-indigo-500"
            />
            <span>跨桌面 / 全屏应用置顶（切换 macOS 全屏桌面时悬浮窗始终跟随）</span>
          </label>

          <label className="flex items-center gap-2.5 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.floating.pauseOnHide}
              onChange={(e) =>
                void updateSettings({
                  floating: { ...settings.floating, pauseOnHide: e.target.checked },
                })
              }
              className="accent-indigo-500"
            />
            <span>按老板键 (⌥H) 隐藏悬浮窗时同步暂停播放（取消勾选则隐藏后继续后台播放）</span>
          </label>

          <div className="flex items-center gap-4 pt-1">
            <span className="text-slate-400 w-24">默认透明度</span>
            <input
              type="range"
              min={0.55}
              max={1.0}
              step={0.01}
              value={settings.floating.opacity}
              onChange={(e) =>
                void updateSettings({
                  floating: { ...settings.floating, opacity: Number(e.target.value) },
                })
              }
              className="w-56 accent-indigo-400"
            />
            <span className="font-mono text-slate-200">
              {Math.round(settings.floating.opacity * 100)}%
            </span>
          </div>
        </div>
      </section>

      {/* Global Shortcuts */}
      <section className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Keyboard className="w-4 h-4 text-emerald-300" />
            全局快捷键（无需切换工作窗口即可操控）
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.shortcuts.enabled}
              onChange={(e) =>
                void updateSettings({
                  shortcuts: { ...settings.shortcuts, enabled: e.target.checked },
                })
              }
              className="accent-indigo-500"
            />
            启用
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
          {[
            ['播放 / 暂停', settings.shortcuts.playPause],
            ['下一个单词', settings.shortcuts.nextItem],
            ['上一个单词', settings.shortcuts.prevItem],
            ['重听当前词', settings.shortcuts.replayItem],
            ['标记模糊/难词', settings.shortcuts.markHard],
            ['切换盲听遮罩', settings.shortcuts.toggleBlind],
            ['显示/隐藏悬浮窗', settings.shortcuts.toggleFloating],
          ].map(([label, key]) => (
            <div
              key={label}
              className="flex items-center justify-between rounded-xl bg-white/4 border border-white/8 px-3 py-2"
            >
              <span className="text-slate-300">{label}</span>
              <kbd className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-black/40 border border-white/15 text-indigo-200">
                {key}
              </kbd>
            </div>
          ))}
        </div>
      </section>

      {/* Local Audio Cache */}
      <section className="rounded-2xl bg-[#141822] border border-white/8 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <HardDrive className="w-4 h-4 text-amber-300" />
            本地离线音频缓存
          </div>
          <p className="text-xs text-slate-400">
            {cacheStats
              ? `已缓存 ${cacheStats.fileCount} 条音频，占用 ${formatBytes(cacheStats.totalBytes)}（播过一次即可离线零延迟回放）`
              : '正在统计缓存...'}
          </p>
        </div>

        <button
          onClick={() => void handleClearCache()}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/6 hover:bg-rose-500/20 border border-white/10 hover:border-rose-400/30 text-xs text-slate-200 hover:text-rose-200 transition"
        >
          <Trash2 className="w-3.5 h-3.5" /> 清理缓存
        </button>
      </section>
    </div>
  );
};
