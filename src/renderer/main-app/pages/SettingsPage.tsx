import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  DownloadCloud,
  Film,
  Globe,
  HardDrive,
  Keyboard,
  Loader2,
  Mic,
  PictureInPicture2,
  Sparkles,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  EDGE_VOICE_OPTIONS,
  GEMINI_MODEL_OPTIONS,
  KOKORO_PODCAST_VOICES,
  OPENAI_PODCAST_VOICES,
  US_PODCAST_VOICES,
  type AppSettings,
  type TtsEngineKind,
  type VoiceProfile,
} from '@shared/models/settings';
import {
  SEGMENTATION_GRANULARITY_OPTIONS,
  WHISPER_MODELS,
  type CookieBrowser,
  type DownloaderRuntimeStatus,
  type MediaStorageStats,
  type MediaTaskProgress,
  type SegmentationGranularity,
  type WhisperModelId,
  type WhisperRuntimeStatus,
} from '@shared/models/media';
import type { PlaybackScript } from '@shared/models/playback-script';
import type { AudioCacheStats, KokoroModelStatus } from '@shared/ipc/channels';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const SettingsPage: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [cacheStats, setCacheStats] = useState<AudioCacheStats | null>(null);
  const [kokoroStatus, setKokoroStatus] = useState<KokoroModelStatus | null>(null);
  const [whisperStatus, setWhisperStatus] = useState<WhisperRuntimeStatus | null>(null);
  const [downloaderStatus, setDownloaderStatus] = useState<DownloaderRuntimeStatus | null>(null);
  const [mediaStorageStats, setMediaStorageStats] = useState<MediaStorageStats | null>(null);
  const [storageDirInput, setStorageDirInput] = useState('');
  const [storageBusy, setStorageBusy] = useState(false);
  const [storageFeedback, setStorageFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [chunkScripts, setChunkScripts] = useState<PlaybackScript[]>([]);
  const [mediaProgress, setMediaProgress] = useState<MediaTaskProgress | null>(null);
  const [mediaBusy, setMediaBusy] = useState<string | null>(null);
  const [geminiTestResult, setGeminiTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [previewingVoiceId, setPreviewingVoiceId] = useState<string | null>(null);
  const [previewStatus, setPreviewStatus] = useState<{ kind: 'ok' | 'fallback' | 'error'; text: string } | null>(null);

  useEffect(() => {
    void window.elsApi.settings.get().then(setSettings);
    void window.elsApi.audioHost.getCacheStats().then(setCacheStats);
    void window.elsApi.audioHost.getKokoroStatus().then(setKokoroStatus);
    void window.elsApi.media.getWhisperStatus().then(setWhisperStatus);
    void window.elsApi.media.getDownloaderStatus().then(setDownloaderStatus);
    void window.elsApi.media.getStorageStats().then((stats) => {
      setMediaStorageStats(stats);
      setStorageDirInput(stats.storageDir);
    });
    void window.elsApi.scripts
      .list()
      .then((list) => setChunkScripts(list.filter((s) => s.itemType === 'chunk')));
    const unsubMedia = window.elsApi.media.onTaskProgress((p) => {
      if (
        p.taskType === 'download_model' ||
        p.taskType === 'install_whisper' ||
        p.taskType === 'install_ytdlp'
      ) {
        setMediaProgress(p);
      }
    });
    const unsubKokoro = window.elsApi.audioHost.onKokoroStatus(setKokoroStatus);
    return () => {
      unsubMedia();
      unsubKokoro();
    };
  }, []);

  const handleInstallDownloader = async (): Promise<void> => {
    setMediaBusy('install-downloader');
    try {
      const next = await window.elsApi.media.installDownloaderViaBrew();
      setDownloaderStatus(next);
    } catch (err) {
      setMediaProgress({
        taskType: 'install_ytdlp',
        stage: 'error',
        percent: 0,
        message: (err as Error).message,
        done: true,
        error: (err as Error).message,
      });
    } finally {
      setMediaBusy(null);
    }
  };

  const handleInstallWhisper = async (): Promise<void> => {
    setMediaBusy('install-whisper');
    try {
      const next = await window.elsApi.media.installWhisperViaBrew();
      setWhisperStatus(next);
    } catch (err) {
      setMediaProgress({
        taskType: 'install_whisper',
        stage: 'error',
        percent: 0,
        message: (err as Error).message,
        done: true,
        error: (err as Error).message,
      });
    } finally {
      setMediaBusy(null);
    }
  };

  const handleDownloadModel = async (modelId: WhisperModelId): Promise<void> => {
    setMediaBusy(`download-${modelId}`);
    try {
      const next = await window.elsApi.media.downloadWhisperModel(modelId);
      setWhisperStatus(next);
      setSettings(await window.elsApi.settings.get());
    } catch (err) {
      setMediaProgress({
        taskType: 'download_model',
        stage: 'error',
        percent: 0,
        message: (err as Error).message,
        done: true,
        error: (err as Error).message,
      });
    } finally {
      setMediaBusy(null);
    }
  };

  const handleTestGemini = async (): Promise<void> => {
    setMediaBusy('test-gemini');
    setGeminiTestResult(null);
    try {
      const res = await window.elsApi.media.testGeminiConnection();
      setGeminiTestResult(res);
    } finally {
      setMediaBusy(null);
    }
  };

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
          text: `当前网络直连微软语音超时，已临时降级为 macOS 离线${profile.gender === 'male' ? '男声 (Daniel)' : '女声 (Samantha)'}试听；推荐切换为「本地 Kokoro」获得 0 超时自然美音。`,
        });
      } else {
        const srcLabel =
          res.source === 'kokoro-local'
            ? 'Kokoro 本地神经美音'
            : res.source === 'openai-tts'
              ? 'OpenAI 顶配播客'
              : res.source === 'cache'
                ? '本地高清缓存'
                : 'Edge 96kbps 云端美音';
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

  const applyMediaStorageDir = async (targetDir: string, migrateExisting = true): Promise<void> => {
    setStorageBusy(true);
    setStorageFeedback(null);
    try {
      const res = await window.elsApi.media.setStorageDir(targetDir, migrateExisting);
      setMediaStorageStats(res.stats);
      setStorageDirInput(res.storageDir);
      setSettings(await window.elsApi.settings.get());
      setStorageFeedback({
        kind: 'ok',
        text: res.isCustom
          ? `视频存储目录已更新为：${res.storageDir}${res.migratedFiles > 0 ? `（已自动迁移 ${res.migratedFiles} 个已有媒体文件）` : ''}`
          : `已恢复默认专属存储目录：${res.storageDir}${res.migratedFiles > 0 ? `（已迁移 ${res.migratedFiles} 个已有媒体文件）` : ''}`,
      });
    } catch (err) {
      const msg = ((err as Error).message || '更改存储目录失败').replace(
        /^Error invoking remote method '[^']+':\s*(Error:\s*)?/,
        '',
      );
      setStorageFeedback({ kind: 'error', text: msg });
    } finally {
      setStorageBusy(false);
    }
  };

  const handlePickStorageDir = async (): Promise<void> => {
    setStorageFeedback(null);
    try {
      const picked = await window.elsApi.media.pickStorageDir();
      if (!picked) return;
      await applyMediaStorageDir(picked, true);
    } catch (err) {
      const msg = ((err as Error).message || '打开文件夹选择器失败').replace(
        /^Error invoking remote method '[^']+':\s*(Error:\s*)?/,
        '',
      );
      setStorageFeedback({ kind: 'error', text: msg });
    }
  };

  const handleOpenStorageDir = async (): Promise<void> => {
    setStorageFeedback(null);
    try {
      await window.elsApi.media.openStorageDir();
    } catch (err) {
      const msg = ((err as Error).message || '打开目录失败').replace(
        /^Error invoking remote method '[^']+':\s*(Error:\s*)?/,
        '',
      );
      setStorageFeedback({ kind: 'error', text: msg });
    }
  };

  if (!settings) return null;

  const isKokoro = settings.voices.engine === 'kokoro';
  const isOpenAi = settings.voices.engine === 'openai';
  const isEdge = settings.voices.engine === 'edge';
  const activeVoicePool = isKokoro
    ? KOKORO_PODCAST_VOICES
    : isOpenAi
      ? OPENAI_PODCAST_VOICES
      : US_PODCAST_VOICES;

  const handlePrepareKokoro = async (): Promise<void> => {
    const next = await window.elsApi.audioHost.prepareKokoro();
    setKokoroStatus(next);
  };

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
              美式播客主播团（100% 本地神经语音 · 零网络卡顿）
            </div>
            <p className="text-[11px] text-slate-400">
              默认搭载开源 Kokoro-82M 本地离线神经模型，不依赖微软云端接口、永不超时，男女美式播客声线随时试听切换。
            </p>
          </div>

          {/* Engine Toggle */}
          <div className="inline-flex rounded-xl bg-black/35 border border-white/10 p-1 text-xs">
            <button
              onClick={() =>
                void updateSettings({ voices: { ...settings.voices, engine: 'kokoro' } })
              }
              className={`px-3 py-1 rounded-lg font-medium flex items-center gap-1 transition ${
                isKokoro
                  ? 'bg-emerald-500 text-slate-950 font-semibold shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Cpu className="w-3 h-3" />
              本地 Kokoro（推荐）
            </button>
            <button
              onClick={() =>
                void updateSettings({ voices: { ...settings.voices, engine: 'edge' } })
              }
              className={`px-3 py-1 rounded-lg font-medium transition ${
                isEdge
                  ? 'bg-indigo-500 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Edge 云端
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
              OpenAI 顶配
            </button>
          </div>
        </div>

        {/* Kokoro Local Model Status Card */}
        {isKokoro && kokoroStatus && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs space-y-2 ${
              kokoroStatus.state === 'ready'
                ? 'bg-emerald-500/10 border-emerald-400/25'
                : kokoroStatus.state === 'error'
                  ? 'bg-rose-500/12 border-rose-400/30'
                  : 'bg-sky-500/10 border-sky-400/25'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {kokoroStatus.state === 'ready' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                ) : kokoroStatus.state === 'downloading' || kokoroStatus.state === 'initializing' ? (
                  <Loader2 className="w-4 h-4 text-sky-300 animate-spin shrink-0" />
                ) : (
                  <DownloadCloud className="w-4 h-4 text-sky-300 shrink-0" />
                )}
                <span className="text-slate-100">
                  {kokoroStatus.state === 'ready'
                    ? `Kokoro-82M 本地神经语音引擎已就绪（${formatBytes(kokoroStatus.totalBytes)} · 100% 离线运行，无网络超时）`
                    : kokoroStatus.state === 'downloading'
                      ? `正在从 ${kokoroStatus.mirrorName || '高速镜像'} 下载 Kokoro-82M 本地模型：${kokoroStatus.progressPct}%（${formatBytes(kokoroStatus.downloadedBytes)} / ${formatBytes(kokoroStatus.totalBytes)}）`
                      : kokoroStatus.state === 'initializing'
                        ? '模型下载完成，正在加载本地 ONNX 推理引擎…'
                        : kokoroStatus.state === 'error'
                          ? `本地模型准备失败：${kokoroStatus.error}`
                          : '首次使用需下载一次 ~88 MB 本地神经语音模型（约 20 秒），之后永久 100% 离线畅听'}
                </span>
              </div>

              {(kokoroStatus.state === 'not_downloaded' || kokoroStatus.state === 'error') && (
                <button
                  onClick={() => void handlePrepareKokoro()}
                  className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold transition"
                >
                  立即下载模型
                </button>
              )}
            </div>

            {(kokoroStatus.state === 'downloading' || kokoroStatus.state === 'initializing') && (
              <div className="h-1.5 w-full rounded-full bg-black/35 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-all duration-200"
                  style={{ width: `${kokoroStatus.progressPct}%` }}
                />
              </div>
            )}
          </div>
        )}

        {/* Realism Boost Toggle */}
        <div className="text-xs">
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
              <div className="font-medium text-slate-100">单词读音覆盖为「在线词典录音」（默认关闭）</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                保持关闭时，单词与例句全程统一由你选定的美式男/女主播发声；开启后单字将改用词典女声录音（可能与男主播声音不一致）。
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
              {isKokoro
                ? '点击卡片设为默认本地美式主播，点击 🔊 立即本地离线试听（4 位女主 + 4 位男主，每次开练前也可随时切换）'
                : isOpenAi
                  ? '选择默认 OpenAI 美式播客主播（填好 Key 后点击 🔊 试听，开练前也可随时切换）'
                  : '点击卡片设为默认 Edge 云端主播，点击 🔊 试听（国内直连若不稳定建议切回「本地 Kokoro」）'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {activeVoicePool.map((profile) => {
              const isPrimary = isKokoro
                ? settings.voices.kokoroVoice === profile.id
                : isOpenAi
                  ? settings.voices.openai.voice === profile.id
                  : settings.voices.enUsVoice === profile.id;
              const isPreviewing = previewingVoiceId === profile.id;

              return (
                <div
                  key={profile.id}
                  onClick={() => {
                    if (isKokoro) {
                      void updateSettings({
                        voices: { ...settings.voices, kokoroVoice: profile.id },
                      });
                    } else if (isOpenAi) {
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
                        void handlePreviewVoice(settings.voices.engine, profile);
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
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Chinese Voice + Offline fallback */}
        <div className="pt-2 border-t border-white/8 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-300">
            <span className="text-slate-400">中文释义音色（96kbps 自然神经语音）</span>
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
            <button
              onClick={() => {
                setPreviewingVoiceId('zh-preview');
                setPreviewStatus(null);
                void window.elsApi.audioHost
                  .previewVoice({
                    engine: 'edge',
                    voice: settings.voices.zhCnVoice,
                    language: 'zh-CN',
                    text: '取消，废除，抵消；每天十分钟磨耳朵，让英语听力像呼吸一样自然。',
                  })
                  .then((res) => {
                    setPreviewStatus({
                      kind: res.source === 'macos-say' ? 'fallback' : 'ok',
                      text:
                        res.source === 'macos-say'
                          ? '当前网络无法连接高清中文神经语音，已降级为系统离线中文。'
                          : `正在试听中文音色：${res.voiceName}（96kbps 自然神经中文）`,
                    });
                  })
                  .catch((err) => {
                    setPreviewStatus({ kind: 'error', text: `中文试听失败：${(err as Error).message}` });
                  })
                  .finally(() => {
                    setPreviewingVoiceId((cur) => (cur === 'zh-preview' ? null : cur));
                  });
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/8 hover:bg-indigo-500/30 border border-white/10 text-[11px] text-slate-200 transition"
            >
              {previewingVoiceId === 'zh-preview' ? (
                <Loader2 className="w-3 h-3 animate-spin text-indigo-300" />
              ) : (
                <Volume2 className="w-3 h-3 text-indigo-300" />
              )}
              试听中文
            </button>
          </div>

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

      {/* Video Intensive Listening Engine (Local Whisper + Optional Gemini AI) */}
      <section className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-4">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Film className="w-4 h-4 text-emerald-300" />
            视频精听引擎（本地 Whisper 离线转写 + 可选 Gemini AI 翻译与连读标注）
          </div>
          <p className="text-[11px] text-slate-400">
            每个视频仅需识别与翻译一次，结果永久写入本地 SQLite，后续打开或推送悬浮窗 100% 离线零成本复用。
          </p>
        </div>

        {/* Live download / install progress */}
        {mediaProgress && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs border space-y-1.5 ${
              mediaProgress.error
                ? 'bg-rose-500/15 border-rose-500/30 text-rose-200'
                : mediaProgress.done
                  ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-200'
                  : 'bg-indigo-500/12 border-indigo-400/30 text-indigo-100'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5">
                {!mediaProgress.done && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {mediaProgress.message}
              </span>
              {!mediaProgress.done && mediaProgress.percent >= 0 && (
                <span className="font-mono">{mediaProgress.percent}%</span>
              )}
            </div>
            {!mediaProgress.done && (
              <div className="h-1.5 w-full rounded-full bg-black/40 overflow-hidden">
                <div
                  className={`h-full bg-gradient-to-r from-emerald-400 to-indigo-400 transition-all ${
                    mediaProgress.percent < 0 ? 'w-1/2 animate-pulse' : ''
                  }`}
                  style={mediaProgress.percent >= 0 ? { width: `${mediaProgress.percent}%` } : undefined}
                />
              </div>
            )}
          </div>
        )}

        {/* Local Whisper.cpp Config */}
        <div className="rounded-xl bg-black/25 border border-white/8 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-slate-100">
              <Cpu className="w-4 h-4 text-emerald-300" />
              本地 Whisper.cpp 离线转写（高精度时间戳 · 0 费用）
              {whisperStatus?.binaryFound ? (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/18 text-emerald-300 border border-emerald-400/30 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> 已安装
                </span>
              ) : (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/18 text-amber-300 border border-amber-400/30 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> 未安装
                </span>
              )}
            </div>

            {!whisperStatus?.binaryFound && whisperStatus?.brewFound && (
              <button
                disabled={mediaBusy !== null}
                onClick={() => void handleInstallWhisper()}
                className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold flex items-center gap-1 transition"
              >
                {mediaBusy === 'install-whisper' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Download className="w-3 h-3" />
                )}
                一键 Homebrew 安装 whisper-cpp
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">
                whisper-cli 路径（留空则自动探测 Homebrew / PATH）
              </span>
              <input
                value={settings.media.whisper.customBinaryPath}
                onChange={(e) => {
                  const val = e.target.value;
                  void updateSettings({
                    media: {
                      ...settings.media,
                      whisper: { ...settings.media.whisper, customBinaryPath: val },
                    },
                  }).then(() => window.elsApi.media.getWhisperStatus().then(setWhisperStatus));
                }}
                placeholder={whisperStatus?.binaryPath || '/opt/homebrew/bin/whisper-cli'}
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100 font-mono text-[11px] focus:outline-none focus:border-emerald-400"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">悬浮窗视频精听默认播报模板</span>
              <select
                value={settings.media.defaultChunkScriptId}
                onChange={(e) =>
                  void updateSettings({
                    media: { ...settings.media, defaultChunkScriptId: e.target.value },
                  })
                }
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100"
              >
                {chunkScripts.map((cs) => (
                  <option key={cs.id} value={cs.id} className="bg-slate-900">
                    {cs.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.media.whisper.autoMergeSentences}
              onChange={(e) =>
                void updateSettings({
                  media: {
                    ...settings.media,
                    whisper: { ...settings.media.whisper, autoMergeSentences: e.target.checked },
                  },
                })
              }
              className="accent-emerald-500"
            />
            <span>自动智能断句与短句合并（按标点、停顿与舒适时长自动切句，不再出现碎句或跨句截断）</span>
          </label>

          {/* Default Segmentation Granularity Preset */}
          <div className="space-y-1.5 pt-1">
            <div className="text-[11px] text-slate-400">
              默认精听断句粒度（也可在「视频精听」页面随时 0.1 秒无损切换）
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {SEGMENTATION_GRANULARITY_OPTIONS.map((opt) => {
                const active =
                  (settings.media.whisper.segmentationGranularity ?? 'standard') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      void updateSettings({
                        media: {
                          ...settings.media,
                          whisper: {
                            ...settings.media.whisper,
                            segmentationGranularity: opt.id as SegmentationGranularity,
                          },
                        },
                      })
                    }
                    className={`text-left p-2.5 rounded-xl border transition ${
                      active
                        ? 'bg-emerald-500/14 border-emerald-400/40 text-emerald-100'
                        : 'bg-white/[0.03] border-white/8 text-slate-300 hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-[11.5px]">{opt.label}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-black/35 text-slate-300">
                        {opt.durationHint}
                      </span>
                    </div>
                    <p className="text-[10.5px] text-slate-400 mt-1 leading-snug">
                      {opt.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Offline Models Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            {WHISPER_MODELS.map((m) => {
              const installed = whisperStatus?.installedModels.includes(m.id);
              const isSelected = settings.media.whisper.model === m.id;
              return (
                <div
                  key={m.id}
                  className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                    isSelected && installed
                      ? 'bg-emerald-500/12 border-emerald-400/35'
                      : 'bg-white/[0.03] border-white/8'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-white">{m.label}</span>
                      <span className="text-[10px] font-mono text-slate-400">{m.sizeLabel}</span>
                    </div>
                    <p className="text-[10.5px] text-slate-400 truncate mt-0.5">{m.description}</p>
                  </div>
                  {installed ? (
                    <button
                      onClick={() =>
                        void updateSettings({
                          media: {
                            ...settings.media,
                            whisper: { ...settings.media.whisper, model: m.id },
                          },
                        }).then(() => window.elsApi.media.getWhisperStatus().then(setWhisperStatus))
                      }
                      className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-medium ${
                        isSelected
                          ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/35'
                          : 'bg-white/8 hover:bg-white/15 text-slate-200'
                      }`}
                    >
                      {isSelected ? '使用中' : '选用'}
                    </button>
                  ) : (
                    <button
                      disabled={mediaBusy !== null}
                      onClick={() => void handleDownloadModel(m.id)}
                      className="shrink-0 px-2.5 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1"
                    >
                      {mediaBusy === `download-${m.id}` ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3" />
                      )}
                      下载
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Optional Gemini AI Config */}
        <div className="rounded-xl bg-black/25 border border-sky-400/25 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-sky-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                Gemini AI 翻译、连读标注与生词解析（可选 · Google AI Studio 免费 API Key 可直接用）
              </span>
              <p className="text-[11px] text-slate-400 mt-0.5">
                前往 aistudio.google.com 免费获取 API Key；不填时本地 Whisper 与 SRT 逐句精听依然 100% 可用。
              </p>
            </div>
            <button
              disabled={mediaBusy !== null || !settings.media.gemini.apiKey.trim()}
              onClick={() => void handleTestGemini()}
              className="px-3 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 disabled:opacity-45 border border-sky-400/35 text-sky-200 font-medium flex items-center gap-1 transition"
            >
              {mediaBusy === 'test-gemini' ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
              测试连接
            </button>
          </div>

          {geminiTestResult && (
            <div
              className={`rounded-lg px-3 py-1.5 text-[11px] border ${
                geminiTestResult.ok
                  ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-200'
                  : 'bg-rose-500/15 border-rose-500/30 text-rose-200'
              }`}
            >
              {geminiTestResult.message}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">Gemini API Key</span>
              <input
                type="password"
                value={settings.media.gemini.apiKey}
                onChange={(e) =>
                  void updateSettings({
                    media: {
                      ...settings.media,
                      gemini: { ...settings.media.gemini, apiKey: e.target.value },
                    },
                  })
                }
                placeholder="AIza..."
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">Base URL（支持中转/代理）</span>
              <input
                value={settings.media.gemini.baseUrl}
                onChange={(e) =>
                  void updateSettings({
                    media: {
                      ...settings.media,
                      gemini: { ...settings.media.gemini, baseUrl: e.target.value },
                    },
                  })
                }
                placeholder="https://generativelanguage.googleapis.com"
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">Gemini 模型</span>
              <select
                value={settings.media.gemini.model}
                onChange={(e) =>
                  void updateSettings({
                    media: {
                      ...settings.media,
                      gemini: { ...settings.media.gemini, model: e.target.value },
                    },
                  })
                }
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100"
              >
                {GEMINI_MODEL_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id} className="bg-slate-900">
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Online Video Link Downloader (yt-dlp + ffmpeg) */}
        <div className="rounded-xl bg-black/25 border border-white/8 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-slate-100">
              <Globe className="w-4 h-4 text-sky-300" />
              在线链接解析（YouTube · B站 · 抖音 · 网页视频）
              {downloaderStatus?.ytDlpFound ? (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/18 text-emerald-300 border border-emerald-400/30 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> yt-dlp{downloaderStatus.ffmpegFound ? ' + ffmpeg' : ''} 已就绪
                </span>
              ) : (
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/18 text-amber-300 border border-amber-400/30 flex items-center gap-1">
                  <AlertCircle className="w-3 h-3" /> 未安装
                </span>
              )}
            </div>

            {(!downloaderStatus?.ytDlpFound || !downloaderStatus?.ffmpegFound) &&
              downloaderStatus?.brewFound && (
                <button
                  disabled={mediaBusy !== null}
                  onClick={() => void handleInstallDownloader()}
                  className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold flex items-center gap-1 transition"
                >
                  {mediaBusy === 'install-downloader' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Download className="w-3 h-3" />
                  )}
                  一键安装 yt-dlp + ffmpeg
                </button>
              )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">默认浏览器 Cookie（抖音/需登录站常用）</span>
              <select
                value={settings.media.downloader.cookieBrowser}
                onChange={(e) =>
                  void updateSettings({
                    media: {
                      ...settings.media,
                      downloader: {
                        ...settings.media.downloader,
                        cookieBrowser: e.target.value as CookieBrowser,
                      },
                    },
                  })
                }
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100"
              >
                <option value="none" className="bg-slate-900">不使用（默认直连）</option>
                <option value="chrome" className="bg-slate-900">Chrome</option>
                <option value="edge" className="bg-slate-900">Edge</option>
                <option value="arc" className="bg-slate-900">Arc</option>
                <option value="brave" className="bg-slate-900">Brave</option>
                <option value="firefox" className="bg-slate-900">Firefox</option>
                <option value="safari" className="bg-slate-900">Safari</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">最高画质（越低下载越快）</span>
              <select
                value={settings.media.downloader.maxVideoHeight}
                onChange={(e) =>
                  void updateSettings({
                    media: {
                      ...settings.media,
                      downloader: {
                        ...settings.media.downloader,
                        maxVideoHeight: Number(e.target.value),
                      },
                    },
                  })
                }
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100"
              >
                <option value={480} className="bg-slate-900">480p（极速省空间）</option>
                <option value={720} className="bg-slate-900">720p（推荐 · 清晰流畅）</option>
                <option value={1080} className="bg-slate-900">1080p（高清）</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">yt-dlp 路径（留空自动探测）</span>
              <input
                value={settings.media.downloader.customYtDlpPath}
                onChange={(e) => {
                  const val = e.target.value;
                  void updateSettings({
                    media: {
                      ...settings.media,
                      downloader: { ...settings.media.downloader, customYtDlpPath: val },
                    },
                  }).then(() => window.elsApi.media.getDownloaderStatus().then(setDownloaderStatus));
                }}
                placeholder={downloaderStatus?.ytDlpPath || '/opt/homebrew/bin/yt-dlp'}
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100 font-mono text-[11px] focus:outline-none focus:border-sky-400"
              />
            </label>
          </div>

          {/* Media Library Storage Location & Disk Usage */}
          <div className="pt-3 border-t border-white/8 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="font-semibold text-slate-100">视频素材库存储目录与空间管理</div>
                <div className="text-[11px] text-slate-400">
                  {mediaStorageStats
                    ? `共 ${mediaStorageStats.totalSources} 个素材 · 视频文件 ${formatBytes(mediaStorageStats.videoBytes)} · 轻音轨 ${formatBytes(mediaStorageStats.audioBytes)}${mediaStorageStats.isCustomStorageDir ? ' · 自定义目录' : ' · 默认专属文件夹'}`
                    : '正在统计媒体库占用...'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={storageBusy}
                  onClick={() => void handlePickStorageDir()}
                  className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 disabled:opacity-50 border border-indigo-400/35 text-indigo-100 font-medium transition flex items-center gap-1"
                >
                  {storageBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                  更改存储目录
                </button>
                {mediaStorageStats?.isCustomStorageDir && (
                  <button
                    type="button"
                    disabled={storageBusy}
                    onClick={() => void applyMediaStorageDir('', true)}
                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-50 border border-white/10 text-slate-300 transition"
                  >
                    恢复默认
                  </button>
                )}
                <button
                  type="button"
                  disabled={storageBusy}
                  onClick={() => void handleOpenStorageDir()}
                  className="px-2.5 py-1 rounded-lg bg-white/6 hover:bg-white/12 disabled:opacity-50 border border-white/10 text-slate-200 transition"
                >
                  打开目录
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                value={storageDirInput}
                onChange={(e) => setStorageDirInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && storageDirInput.trim()) {
                    void applyMediaStorageDir(storageDirInput, true);
                  }
                }}
                placeholder={mediaStorageStats?.defaultStorageDir || '~/Library/Application Support/RunEar/media-library'}
                className="flex-1 min-w-[240px] rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-100 font-mono text-[11px] focus:outline-none focus:border-indigo-400"
              />
              <button
                type="button"
                disabled={
                  storageBusy ||
                  !storageDirInput.trim() ||
                  storageDirInput.trim() === mediaStorageStats?.storageDir
                }
                onClick={() => void applyMediaStorageDir(storageDirInput, true)}
                className="px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 disabled:opacity-40 border border-white/10 text-slate-200 text-[11px] font-medium transition"
              >
                应用路径
              </button>
            </div>

            {storageFeedback && (
              <div
                className={`rounded-lg px-3 py-1.5 text-[11px] border ${
                  storageFeedback.kind === 'ok'
                    ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-200'
                    : 'bg-rose-500/15 border-rose-500/30 text-rose-200'
                }`}
              >
                {storageFeedback.text}
              </div>
            )}

            <p className="text-[10.5px] text-slate-500">
              默认存放在独立专属文件夹（videos / audio / thumbs 分类管理），支持直接选文件夹或手动输入路径（如 ~/Movies/RunEar 或外接硬盘）；切换目录时会自动迁移已有托管视频与音轨。
            </p>
          </div>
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
