import React, { useEffect, useState } from 'react';
import { HardDrive, Keyboard, PictureInPicture2, Trash2, Volume2 } from 'lucide-react';
import { EDGE_VOICE_OPTIONS, type AppSettings } from '@shared/models/settings';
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

  if (!settings) return null;

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {savedNotice && (
        <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/30 px-4 py-2 text-xs text-emerald-200">
          设置已自动保存并即时生效
        </div>
      )}

      {/* Voice Settings */}
      <section className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Volume2 className="w-4 h-4 text-indigo-300" />
          语音引擎与人声配置（Edge Neural TTS + macOS 离线兜底）
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <label className="space-y-1.5">
            <span className="text-slate-400">美式英语 (en-US)</span>
            <select
              value={settings.voices.enUsVoice}
              onChange={(e) =>
                void updateSettings({
                  voices: { ...settings.voices, enUsVoice: e.target.value },
                })
              }
              className="w-full rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-slate-100"
            >
              {EDGE_VOICE_OPTIONS['en-US'].map((v) => (
                <option key={v.id} value={v.id} className="bg-slate-900">
                  {v.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5">
            <span className="text-slate-400">英式英语 (en-GB)</span>
            <select
              value={settings.voices.enGbVoice}
              onChange={(e) =>
                void updateSettings({
                  voices: { ...settings.voices, enGbVoice: e.target.value },
                })
              }
              className="w-full rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-slate-100"
            >
              {EDGE_VOICE_OPTIONS['en-GB'].map((v) => (
                <option key={v.id} value={v.id} className="bg-slate-900">
                  {v.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1.5">
            <span className="text-slate-400">中文播报 (zh-CN)</span>
            <select
              value={settings.voices.zhCnVoice}
              onChange={(e) =>
                void updateSettings({
                  voices: { ...settings.voices, zhCnVoice: e.target.value },
                })
              }
              className="w-full rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-slate-100"
            >
              {EDGE_VOICE_OPTIONS['zh-CN'].map((v) => (
                <option key={v.id} value={v.id} className="bg-slate-900">
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="flex items-center gap-2.5 text-xs text-slate-300 pt-1 cursor-pointer">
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
          <span>强制优先使用纯离线 macOS 系统语音（断网环境下默认也会自动降级）</span>
        </label>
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
