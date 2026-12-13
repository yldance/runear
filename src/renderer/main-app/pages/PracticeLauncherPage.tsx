import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  DownloadCloud,
  EyeOff,
  Flame,
  Headphones,
  Loader2,
  Mic,
  PictureInPicture2,
  Play,
  Repeat,
  Shuffle,
  Sliders,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import type { CollectionWithStats, StudyItem, WordItemPayload } from '@shared/models/study-item';
import { isWordStudyItem } from '@shared/models/study-item';
import { ALL_STEP_META, type PlaybackScript } from '@shared/models/playback-script';
import { formatReviewHint } from '@shared/engine/srs-scheduler';
import {
  KOKORO_PODCAST_VOICES,
  OPENAI_PODCAST_VOICES,
  US_PODCAST_VOICES,
  type TtsEngineKind,
} from '@shared/models/settings';
import type { KokoroModelStatus, WarmupProgress } from '@shared/ipc/channels';
import {
  ALL_DUE_COLLECTION_ID,
  type DailyStudyStats,
  type ListeningSessionConfig,
  type LoopMode,
  type PlaybackSnapshot,
  type SessionFilter,
  type SessionOrder,
} from '@shared/models/session';

interface PracticeLauncherPageProps {
  snapshot: PlaybackSnapshot | null;
  preferredCollectionId?: string | null;
  onPreferredCollectionConsumed?: () => void;
  onGoToScriptBuilder: () => void;
  onGoToWordbooks: () => void;
  onGoToHub?: () => void;
}

const FILTER_OPTIONS: Array<{ value: SessionFilter; label: string }> = [
  { value: 'all', label: '全部单词' },
  { value: 'due', label: '今日到期复习' },
  { value: 'unmastered', label: '未掌握' },
  { value: 'hard', label: '模糊 / 难词' },
  { value: 'starred', label: '已收藏' },
];

const BATCH_PRESETS: Array<number | 'all'> = [10, 20, 30, 50, 'all'];

const LOOP_OPTIONS: Array<{ value: LoopMode; label: string; desc: string }> = [
  { value: 'loop_list', label: '列表循环', desc: '整批听完后自动从头循环' },
  { value: 'once', label: '单次播完', desc: '整批听完一遍后停止' },
  { value: 'loop_single', label: '单词循环', desc: '专注死磕当前单词' },
];

export const PracticeLauncherPage: React.FC<PracticeLauncherPageProps> = ({
  snapshot,
  preferredCollectionId,
  onPreferredCollectionConsumed,
  onGoToScriptBuilder,
  onGoToWordbooks,
  onGoToHub,
}) => {
  const [collections, setCollections] = useState<CollectionWithStats[]>([]);
  const [scripts, setScripts] = useState<PlaybackScript[]>([]);
  const [items, setItems] = useState<StudyItem[]>([]);
  const [stats, setStats] = useState<DailyStudyStats | null>(null);

  const [collectionId, setCollectionId] = useState('');
  const [filter, setFilter] = useState<SessionFilter>('all');
  const [batchSize, setBatchSize] = useState<number | 'all'>(20);
  const [groupIndex, setGroupIndex] = useState(0);
  const [customBatch, setCustomBatch] = useState('15');
  const [useCustomBatch, setUseCustomBatch] = useState(false);
  const [order, setOrder] = useState<SessionOrder>('sequential');
  const [loopMode, setLoopMode] = useState<LoopMode>('loop_list');
  const [repeatPerItem, setRepeatPerItem] = useState(2);
  const [scriptId, setScriptId] = useState('builtin-classic');
  const [ttsEngine, setTtsEngine] = useState<TtsEngineKind>('kokoro');
  const [selectedUsVoiceId, setSelectedUsVoiceId] = useState('af_heart');
  const [previewingHostId, setPreviewingHostId] = useState<string | null>(null);
  const [kokoroStatus, setKokoroStatus] = useState<KokoroModelStatus | null>(null);
  const [globalRate, setGlobalRate] = useState(1.0);
  const [blindMode, setBlindMode] = useState(true);
  const [hardWordBoost, setHardWordBoost] = useState(true);
  const [removeKnownFromLoop, setRemoveKnownFromLoop] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const [warmingUp, setWarmingUp] = useState(false);
  const [warmupProgress, setWarmupProgress] = useState<WarmupProgress | null>(null);

  useEffect(() => {
    const load = async (): Promise<void> => {
      const [cols, allScripts, settings, dailyStats] = await Promise.all([
        window.elsApi.wordbooks.list('wordbook'),
        window.elsApi.scripts.list(),
        window.elsApi.settings.get(),
        window.elsApi.stats.getDaily(),
      ]);
      const scs = allScripts.filter((s) => s.itemType === 'word');
      setCollections(cols);
      setScripts(scs);
      setStats(dailyStats);

      const last = settings.lastSessionConfig;
      if (cols.length > 0) {
        const byPreferred = preferredCollectionId
          ? cols.find((c) => c.id === preferredCollectionId)
          : undefined;
        const byLast = last ? cols.find((c) => c.id === last.collectionId) : undefined;
        const preferredCol = byPreferred ?? byLast ?? cols[0];
        setCollectionId(preferredCol.id);
        setGroupIndex(
          last && last.collectionId === preferredCol.id && last.groupIndex !== undefined
            ? last.groupIndex
            : preferredCol.currentGroupIndex ?? 0,
        );
        if (preferredCollectionId && onPreferredCollectionConsumed) {
          onPreferredCollectionConsumed();
        }
      }
      if (scs.length > 0) {
        const preferredScript =
          (last && scs.find((s) => s.id === last.scriptId)?.id) ??
          scs.find((s) => s.id === settings.defaultScriptId)?.id ??
          scs[0].id;
        setScriptId(preferredScript);
      }

      const activeEngine: TtsEngineKind =
        settings.voices.engine === 'openai' && Boolean(settings.voices.openai.apiKey.trim())
          ? 'openai'
          : settings.voices.engine === 'edge'
            ? 'edge'
            : 'kokoro';
      setTtsEngine(activeEngine);
      const hostPool =
        activeEngine === 'kokoro'
          ? KOKORO_PODCAST_VOICES
          : activeEngine === 'openai'
            ? OPENAI_PODCAST_VOICES
            : US_PODCAST_VOICES;
      const defaultVoice =
        activeEngine === 'kokoro'
          ? settings.voices.kokoroVoice || 'af_heart'
          : activeEngine === 'openai'
            ? settings.voices.openai.voice
            : settings.voices.enUsVoice;
      const preferredVoice =
        (last?.usVoiceId && hostPool.some((v) => v.id === last.usVoiceId) ? last.usVoiceId : null) ??
        defaultVoice;
      setSelectedUsVoiceId(preferredVoice);
      void window.elsApi.audioHost.getKokoroStatus().then(setKokoroStatus);

      if (last) {
        setFilter(last.filter);
        if (last.batchSize === 'all' || [10, 20, 30, 50].includes(last.batchSize)) {
          setUseCustomBatch(false);
          setBatchSize(last.batchSize);
        } else {
          setUseCustomBatch(true);
          setCustomBatch(String(last.batchSize));
        }
        setOrder(last.order);
        setLoopMode(last.loopMode);
        setRepeatPerItem(last.repeatPerItem);
        setGlobalRate(last.globalRate);
        setBlindMode(last.blindMode);
        setHardWordBoost(last.hardWordBoost);
        setRemoveKnownFromLoop(last.removeKnownFromLoop);
      } else {
        setBatchSize(settings.defaultBatchSize);
        setRepeatPerItem(settings.defaultRepeatPerItem);
      }
    };
    void load();
  }, []);

  useEffect(() => {
    void window.elsApi.stats.getDaily().then(setStats);
  }, [snapshot?.currentIndex, snapshot?.currentItem?.masteryStatus, snapshot?.currentItem?.listenCount]);

  useEffect(() => {
    const unsubWarmup = window.elsApi.audioHost.onWarmupProgress((progress) => {
      setWarmupProgress(progress);
      if (progress.done) {
        setWarmingUp(false);
      }
    });
    const unsubKokoro = window.elsApi.audioHost.onKokoroStatus(setKokoroStatus);
    return () => {
      unsubWarmup();
      unsubKokoro();
    };
  }, []);

  useEffect(() => {
    if (!collectionId) return;
    void window.elsApi.wordbooks.listItems(collectionId, filter).then(setItems);
  }, [collectionId, filter, snapshot?.currentItem?.masteryStatus, snapshot?.currentItem?.isStarred]);

  const effectiveBatchSize: number | 'all' = useMemo(() => {
    if (!useCustomBatch) return batchSize;
    const parsed = Math.max(1, parseInt(customBatch, 10) || 10);
    return parsed;
  }, [useCustomBatch, batchSize, customBatch]);

  const activeScript = useMemo(
    () => scripts.find((s) => s.id === scriptId) ?? scripts[0] ?? null,
    [scripts, scriptId],
  );

  const numericBatchSize = typeof effectiveBatchSize === 'number' ? effectiveBatchSize : null;
  const isGroupedMode = order === 'sequential' && numericBatchSize !== null && items.length > 0;
  const totalGroups = useMemo(() => {
    if (!isGroupedMode || numericBatchSize === null) return 0;
    return Math.max(1, Math.ceil(items.length / numericBatchSize));
  }, [isGroupedMode, items.length, numericBatchSize]);

  const safeGroupIndex = totalGroups > 0 ? Math.max(0, Math.min(totalGroups - 1, groupIndex)) : 0;

  const currentGroupItems = useMemo(() => {
    if (numericBatchSize === null) return items;
    if (!isGroupedMode) return items.slice(0, numericBatchSize);
    const start = safeGroupIndex * numericBatchSize;
    return items.slice(start, start + numericBatchSize);
  }, [isGroupedMode, numericBatchSize, items, safeGroupIndex]);

  const groupRangeStart =
    isGroupedMode && numericBatchSize !== null ? safeGroupIndex * numericBatchSize + 1 : 1;
  const groupRangeEnd =
    isGroupedMode && numericBatchSize !== null
      ? Math.min(items.length, (safeGroupIndex + 1) * numericBatchSize)
      : currentGroupItems.length;

  const previewCount = currentGroupItems.length;

  const handleSelectCollection = (col: CollectionWithStats): void => {
    setCollectionId(col.id);
    setGroupIndex(col.currentGroupIndex ?? 0);
  };

  const handleChangeGroup = (nextIdx: number): void => {
    if (totalGroups <= 0) return;
    const clamped = Math.max(0, Math.min(totalGroups - 1, nextIdx));
    setGroupIndex(clamped);
    if (collectionId && filter === 'all') {
      void window.elsApi.wordbooks.setCurrentGroup(collectionId, clamped);
    }
  };

  const hostOptions =
    ttsEngine === 'kokoro'
      ? KOKORO_PODCAST_VOICES
      : ttsEngine === 'openai'
        ? OPENAI_PODCAST_VOICES
        : US_PODCAST_VOICES;

  const buildCurrentSessionConfig = (): ListeningSessionConfig | null => {
    if (!collectionId || !activeScript) return null;
    return {
      collectionId,
      filter,
      batchSize: effectiveBatchSize,
      groupIndex: isGroupedMode ? safeGroupIndex : undefined,
      usVoiceId: selectedUsVoiceId,
      order,
      loopMode,
      repeatPerItem,
      scriptId: activeScript.id,
      globalRate,
      hardWordBoost,
      blindMode,
      removeKnownFromLoop,
    };
  };

  const handleWarmupGroup = async (): Promise<void> => {
    const config = buildCurrentSessionConfig();
    if (!config) return;
    setErrorMsg(null);
    setWarmingUp(true);
    setWarmupProgress(null);
    try {
      const finalProgress = await window.elsApi.audioHost.warmupGroup(config);
      setWarmupProgress(finalProgress);
    } catch (err) {
      setErrorMsg((err as Error).message || '离线预热失败');
    } finally {
      setWarmingUp(false);
    }
  };

  const handleCancelWarmup = async (): Promise<void> => {
    await window.elsApi.audioHost.cancelWarmup();
    setWarmingUp(false);
  };

  const handleLaunchDueReview = async (): Promise<void> => {
    if (!activeScript) return;
    setErrorMsg(null);
    setLaunching(true);
    try {
      const config: ListeningSessionConfig = {
        collectionId: ALL_DUE_COLLECTION_ID,
        filter: 'due',
        batchSize: 'all',
        usVoiceId: selectedUsVoiceId,
        order: 'sequential',
        loopMode: 'once',
        repeatPerItem,
        scriptId: activeScript.id,
        globalRate,
        hardWordBoost,
        blindMode,
        removeKnownFromLoop,
      };
      await window.elsApi.playback.startSession(config, true);
    } catch (err) {
      setErrorMsg((err as Error).message || '无法启动今日到期复习');
    } finally {
      setLaunching(false);
    }
  };

  const handleLaunch = async (openFloating: boolean): Promise<void> => {
    const config = buildCurrentSessionConfig();
    if (!config) return;
    setErrorMsg(null);
    setLaunching(true);
    try {
      await window.elsApi.playback.startSession(config, openFloating);
    } catch (err) {
      setErrorMsg((err as Error).message || '无法启动听力会话');
    } finally {
      setLaunching(false);
    }
  };

  const handleQuickPreviewWord = async (word: WordItemPayload): Promise<void> => {
    const steps = activeScript?.steps ?? [
      { id: 'qp1', kind: 'word_en', enabled: true, repeat: 1, rate: 1.0, accent: 'en-US', pauseAfterMs: 350 },
      { id: 'qp2', kind: 'meaning_zh', enabled: true, repeat: 1, rate: 1.05, pauseAfterMs: 0 },
    ];
    await window.elsApi.playback.previewScript(steps, word);
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      {/* Subtle Daily Stats Strip */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl bg-[#141822] border border-white/8 px-4 py-3 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/15 text-indigo-300 flex items-center justify-center shrink-0">
              <Headphones className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[11px] text-slate-400">今日听词次数</div>
              <div className="text-base font-bold text-white leading-tight">{stats.todayListens}</div>
            </div>
          </div>

          <div className="rounded-xl bg-[#141822] border border-white/8 px-4 py-3 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-300 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[11px] text-slate-400">已掌握词汇</div>
              <div className="text-base font-bold text-white leading-tight">
                {stats.knownWords}
                <span className="text-xs font-normal text-slate-500"> / {stats.totalWords}</span>
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#141822] border border-white/8 px-4 py-3 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-300 flex items-center justify-center shrink-0">
              <CalendarClock className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] text-slate-400">今日到期复习</div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-base font-bold text-white leading-tight">
                  {stats.dueReviewWords}
                </span>
                {stats.dueReviewWords > 0 ? (
                  <button
                    disabled={launching}
                    onClick={() => void handleLaunchDueReview()}
                    className="text-[10px] px-2 py-0.5 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold transition"
                  >
                    立即复习
                  </button>
                ) : (
                  <span className="text-[10px] text-emerald-300">已清零 ✓</span>
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-[#141822] border border-white/8 px-4 py-3 flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-300 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[11px] text-slate-400">连续练习天数</div>
              <div className="text-base font-bold text-white leading-tight">{stats.streakDays} 天</div>
            </div>
          </div>
        </div>
      )}

      {/* Hero Launch Card */}
      <div className="rounded-2xl bg-gradient-to-br from-indigo-500/16 via-[#151a27] to-sky-500/10 border border-indigo-400/20 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-indigo-300 bg-indigo-500/15 px-2.5 py-0.5 rounded-full border border-indigo-400/25">
            <Sparkles className="w-3 h-3" />
            Listen quietly, run smoothly · 悄悄磨耳，丝滑起飞
          </div>
          <h2 className="text-lg font-bold text-white">选择词单与播报节奏，一键弹出桌面置顶小窗</h2>
          <p className="text-xs text-slate-400">
            启动后可关闭或最小化主窗口，悬浮窗置顶于所有桌面应用之上，全程支持全局快捷键操作。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            disabled={launching || previewCount === 0}
            onClick={() => void handleLaunch(true)}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm font-semibold shadow-lg shadow-indigo-500/25 transition"
          >
            <PictureInPicture2 className="w-4 h-4" />
            {isGroupedMode
              ? `听第 ${safeGroupIndex + 1} 组 (${previewCount} 词)`
              : `启动悬浮窗开始听 (${previewCount} 词)`}
          </button>
          <button
            disabled={warmingUp || previewCount === 0}
            onClick={() => void handleWarmupGroup()}
            title="提前把本组全部音频缓存到本地硬盘，之后断网/通勤也能零等待畅听"
            className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-45 text-sky-200 text-xs font-medium border border-sky-400/30 transition"
          >
            {warmingUp ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <DownloadCloud className="w-3.5 h-3.5" />
            )}
            离线预热本组
          </button>
          <button
            disabled={launching || previewCount === 0}
            onClick={() => void handleLaunch(false)}
            title="仅后台播放，不自动弹出悬浮窗"
            className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/8 hover:bg-white/12 disabled:opacity-45 text-slate-300 text-xs font-medium border border-white/10 transition"
          >
            <Play className="w-3.5 h-3.5" />
            后台播
          </button>
        </div>
      </div>

      {/* Kokoro Local Model First-Time Download Banner */}
      {ttsEngine === 'kokoro' && kokoroStatus && kokoroStatus.state !== 'ready' && (
        <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-4 py-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-emerald-100">
              {kokoroStatus.state === 'downloading' || kokoroStatus.state === 'initializing' ? (
                <Loader2 className="w-4 h-4 text-emerald-300 animate-spin shrink-0" />
              ) : (
                <DownloadCloud className="w-4 h-4 text-emerald-300 shrink-0" />
              )}
              <span>
                {kokoroStatus.state === 'downloading'
                  ? `正在下载本地 Kokoro-82M 神经语音模型（${kokoroStatus.mirrorName || '高速源'}）：${kokoroStatus.progressPct}%`
                  : kokoroStatus.state === 'initializing'
                    ? '模型下载完成，正在初始化本地推理引擎…'
                    : kokoroStatus.state === 'error'
                      ? `本地语音模型下载失败：${kokoroStatus.error}`
                      : '首次使用本地离线美音需下载一次 ~88 MB 模型（约 20 秒），之后永久 0 网络延迟畅听'}
              </span>
            </div>
            {(kokoroStatus.state === 'not_downloaded' || kokoroStatus.state === 'error') && (
              <button
                onClick={() => void window.elsApi.audioHost.prepareKokoro()}
                className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold transition"
              >
                立即下载（88 MB）
              </button>
            )}
          </div>
          {(kokoroStatus.state === 'downloading' || kokoroStatus.state === 'initializing') && (
            <div className="h-1.5 w-full rounded-full bg-black/30 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-all duration-200"
                style={{ width: `${kokoroStatus.progressPct}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Live Group Warmup Progress Banner */}
      {warmupProgress && (
        <div
          className={`rounded-xl border px-4 py-3 space-y-2 ${
            warmupProgress.done && !warmupProgress.cancelled
              ? 'bg-emerald-500/12 border-emerald-400/30'
              : 'bg-sky-500/12 border-sky-400/30'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              {warmupProgress.done && !warmupProgress.cancelled ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
              ) : (
                <Loader2 className="w-4 h-4 text-sky-300 animate-spin shrink-0" />
              )}
              <span
                className={
                  warmupProgress.done && !warmupProgress.cancelled
                    ? 'text-emerald-200 font-medium'
                    : 'text-sky-100'
                }
              >
                {warmupProgress.cancelled
                  ? `已转为后台静默缓存（已就绪 ${warmupProgress.completedItems}/${warmupProgress.totalItems} 词）`
                  : warmupProgress.done
                    ? `本组 ${warmupProgress.totalItems} 词（${warmupProgress.totalSegments} 段音频）已全部缓存到本地（命中已有 ${warmupProgress.cachedHits} · 新缓存 ${warmupProgress.synthesizedCount}${warmupProgress.fallbackCount > 0 ? ` · 离线 ${warmupProgress.fallbackCount}` : ''}），断网也能零等待畅听！`
                    : `正在并发预热：${warmupProgress.completedSegments}/${warmupProgress.totalSegments} 段音频 · 已完成 ${warmupProgress.completedItems}/${warmupProgress.totalItems} 词（${warmupProgress.currentTerm}）`}
              </span>
            </div>

            {!warmupProgress.done ? (
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => void handleLaunch(true)}
                  className="px-2.5 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-[11px] font-semibold text-white transition"
                >
                  直接边听边缓存 →
                </button>
                <button
                  onClick={() => void handleCancelWarmup()}
                  className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] text-slate-200 flex items-center gap-1"
                >
                  <X className="w-3 h-3" /> 取消
                </button>
              </div>
            ) : (
              <button
                onClick={() => setWarmupProgress(null)}
                className="p-1 rounded text-slate-400 hover:text-slate-200"
                title="关闭提示"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {!warmupProgress.done && warmupProgress.totalSegments > 0 && (
            <div className="h-1.5 w-full rounded-full bg-black/30 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-sky-400 to-indigo-400 transition-all duration-200"
                style={{
                  width: `${Math.round(
                    (warmupProgress.completedSegments / warmupProgress.totalSegments) * 100,
                  )}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Two-Column Config Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Word Selection & Loop Strategy */}
        <div className="lg:col-span-7 space-y-5">
          {/* 1. Wordbook & Filter */}
          <section className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">1. 选择词库与范围</h3>
              <div className="flex items-center gap-3">
                {onGoToHub && (
                  <button
                    onClick={onGoToHub}
                    className="text-xs text-sky-300 hover:text-sky-200 flex items-center gap-1"
                  >
                    词库广场下载 <ArrowRight className="w-3 h-3" />
                  </button>
                )}
                <button
                  onClick={onGoToWordbooks}
                  className="text-xs text-indigo-300 hover:text-indigo-200 flex items-center gap-1"
                >
                  管理 / 导入 <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {collections.map((col) => {
                const selected = col.id === collectionId;
                return (
                  <button
                    key={col.id}
                    onClick={() => handleSelectCollection(col)}
                    className={`text-left p-3.5 rounded-xl border transition ${
                      selected
                        ? 'bg-indigo-500/15 border-indigo-400/45 shadow-sm'
                        : 'bg-white/3 border-white/8 hover:bg-white/6'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-100 truncate">{col.name}</span>
                      {col.dueCount > 0 && (
                        <span className="shrink-0 text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-400/25">
                          到期 {col.dueCount}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 text-[11px] text-slate-400">
                      <span>共 {col.totalCount} 词</span>
                      <span>·</span>
                      <span className="text-emerald-300/90">熟 {col.knownCount}</span>
                      <span>·</span>
                      <span className="text-indigo-300/90">第 {(col.currentGroupIndex ?? 0) + 1} 组</span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setFilter(opt.value)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                    filter === opt.value
                      ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/35'
                      : 'bg-white/4 text-slate-400 border-white/8 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
              <span className="ml-auto text-xs text-slate-400">
                命中 <strong className="text-slate-200">{items.length}</strong> 个词
              </span>
            </div>
          </section>

          {/* 2. Batch, Repeat & Loop Controls */}
          <section className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-4">
            <h3 className="text-sm font-semibold text-white">2. 词书分组与循环策略</h3>

            {/* Group Navigation Stepper (when sequential + bounded batchSize) */}
            {isGroupedMode && (
              <div className="rounded-xl bg-indigo-500/10 border border-indigo-400/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    disabled={safeGroupIndex <= 0}
                    onClick={() => handleChangeGroup(safeGroupIndex - 1)}
                    className="px-2 py-1 rounded-lg bg-white/8 hover:bg-white/15 disabled:opacity-30 text-xs text-slate-100 flex items-center gap-0.5 transition"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> 上一组
                  </button>

                  <select
                    value={safeGroupIndex}
                    onChange={(e) => handleChangeGroup(Number(e.target.value))}
                    className="rounded-lg bg-black/35 border border-white/15 px-2.5 py-1 text-xs font-semibold text-white focus:outline-none focus:border-indigo-400"
                  >
                    {Array.from({ length: totalGroups }, (_, idx) => {
                      const s = idx * (effectiveBatchSize as number) + 1;
                      const e = Math.min(items.length, (idx + 1) * (effectiveBatchSize as number));
                      return (
                        <option key={idx} value={idx} className="bg-slate-900">
                          第 {idx + 1} / {totalGroups} 组（第 {s}–{e} 词）
                        </option>
                      );
                    })}
                  </select>

                  <button
                    disabled={safeGroupIndex + 1 >= totalGroups}
                    onClick={() => handleChangeGroup(safeGroupIndex + 1)}
                    className="px-2 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-30 text-xs font-semibold text-white flex items-center gap-0.5 transition"
                  >
                    下一组 <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <span className="text-[11px] text-indigo-200/80">
                  已自动记住本词书进度
                </span>
              </div>
            )}

            {/* Batch size */}
            <div className="space-y-2">
              <label className="text-xs text-slate-400">本次选中词数</label>
              <div className="flex flex-wrap items-center gap-2">
                {BATCH_PRESETS.map((preset) => {
                  const active = !useCustomBatch && batchSize === preset;
                  return (
                    <button
                      key={String(preset)}
                      onClick={() => {
                        setUseCustomBatch(false);
                        setBatchSize(preset);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                        active
                          ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40'
                          : 'bg-white/4 text-slate-300 border-white/8 hover:bg-white/8'
                      }`}
                    >
                      {preset === 'all' ? '全部' : `${preset} 词`}
                    </button>
                  );
                })}
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setUseCustomBatch(true)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition ${
                      useCustomBatch
                        ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40'
                        : 'bg-white/4 text-slate-400 border-white/8'
                    }`}
                  >
                    自定义
                  </button>
                  {useCustomBatch && (
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={customBatch}
                      onChange={(e) => setCustomBatch(e.target.value)}
                      className="w-16 rounded-lg bg-black/30 border border-white/15 px-2 py-1 text-xs text-white focus:outline-none focus:border-indigo-400"
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Repeat per word + Order + Speed */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-white/3 border border-white/8 p-3 space-y-1.5">
                <span className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Repeat className="w-3 h-3" /> 每个词完整遍数
                </span>
                <div className="flex items-center justify-between">
                  <button
                    onClick={() => setRepeatPerItem((r) => Math.max(1, r - 1))}
                    className="w-7 h-7 rounded-lg bg-white/8 hover:bg-white/15 text-sm font-bold"
                  >
                    -
                  </button>
                  <span className="text-sm font-bold text-white">{repeatPerItem} 遍</span>
                  <button
                    onClick={() => setRepeatPerItem((r) => Math.min(10, r + 1))}
                    className="w-7 h-7 rounded-lg bg-white/8 hover:bg-white/15 text-sm font-bold"
                  >
                    +
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-white/3 border border-white/8 p-3 space-y-1.5">
                <span className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Shuffle className="w-3 h-3" /> 出词顺序
                </span>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    onClick={() => setOrder('sequential')}
                    className={`py-1 rounded-lg text-xs font-medium transition ${
                      order === 'sequential'
                        ? 'bg-indigo-500/25 text-indigo-200'
                        : 'text-slate-400 hover:bg-white/6'
                    }`}
                  >
                    顺序
                  </button>
                  <button
                    onClick={() => setOrder('random')}
                    className={`py-1 rounded-lg text-xs font-medium transition ${
                      order === 'random'
                        ? 'bg-indigo-500/25 text-indigo-200'
                        : 'text-slate-400 hover:bg-white/6'
                    }`}
                  >
                    随机
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-white/3 border border-white/8 p-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>全局语速</span>
                  <span className="font-mono text-indigo-300">{globalRate.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min={0.7}
                  max={1.4}
                  step={0.05}
                  value={globalRate}
                  onChange={(e) => setGlobalRate(Number(e.target.value))}
                  className="w-full accent-indigo-400 cursor-pointer"
                />
              </div>
            </div>

            {/* Loop mode */}
            <div className="grid grid-cols-3 gap-2">
              {LOOP_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  onClick={() => setLoopMode(opt.value)}
                  className={`p-2.5 rounded-xl border text-left transition ${
                    loopMode === opt.value
                      ? 'bg-indigo-500/18 border-indigo-400/40'
                      : 'bg-white/3 border-white/8 hover:bg-white/6'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-100">{opt.label}</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>

            {/* Experience Enhancer Toggles */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
              <label className="flex items-center gap-2 p-2.5 rounded-xl bg-white/3 border border-white/8 cursor-pointer">
                <input
                  type="checkbox"
                  checked={blindMode}
                  onChange={(e) => setBlindMode(e.target.checked)}
                  className="accent-indigo-500 rounded"
                />
                <span className="text-xs text-slate-200 flex items-center gap-1">
                  <EyeOff className="w-3.5 h-3.5 text-violet-300" />
                  默认盲听遮罩
                </span>
              </label>

              <label className="flex items-center gap-2 p-2.5 rounded-xl bg-white/3 border border-white/8 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hardWordBoost}
                  onChange={(e) => setHardWordBoost(e.target.checked)}
                  className="accent-indigo-500 rounded"
                />
                <span className="text-xs text-slate-200 flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5 text-amber-300" />
                  模糊词自动回炉
                </span>
              </label>

              <label className="flex items-center gap-2 p-2.5 rounded-xl bg-white/3 border border-white/8 cursor-pointer">
                <input
                  type="checkbox"
                  checked={removeKnownFromLoop}
                  onChange={(e) => setRemoveKnownFromLoop(e.target.checked)}
                  className="accent-indigo-500 rounded"
                />
                <span className="text-xs text-slate-200">标熟后移出本轮</span>
              </label>
            </div>
          </section>
        </div>

        {/* Right: Host Picker, Playback Script & Queue Preview */}
        <div className="lg:col-span-5 space-y-5">
          {/* 3. Pre-Session American Host Picker */}
          <section className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white flex items-center gap-1.5">
                <Mic className="w-4 h-4 text-indigo-300" />
                3. 本次播报美式主播
              </h3>
              <span className="text-[11px] text-emerald-300/90">
                {ttsEngine === 'kokoro'
                  ? 'Kokoro 本地离线 · 同主播全程'
                  : ttsEngine === 'openai'
                    ? 'OpenAI 顶配 · 同主播全程'
                    : 'Edge 云端 · 同主播全程'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {hostOptions.map((host) => {
                const active = host.id === selectedUsVoiceId;
                const isPreviewing = previewingHostId === host.id;
                return (
                  <div
                    key={host.id}
                    onClick={() => setSelectedUsVoiceId(host.id)}
                    className={`px-3 py-2 rounded-xl border cursor-pointer transition flex items-center justify-between gap-1.5 ${
                      active
                        ? 'bg-indigo-500/18 border-indigo-400/50'
                        : 'bg-white/[0.03] border-white/8 hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-100">{host.name}</span>
                        <span
                          className={`text-[9.5px] px-1 rounded ${
                            host.gender === 'female'
                              ? 'bg-pink-500/15 text-pink-200'
                              : 'bg-sky-500/15 text-sky-200'
                          }`}
                        >
                          {host.gender === 'female' ? '女' : '男'}
                        </span>
                      </div>
                      <div className="text-[10.5px] text-slate-400 truncate mt-0.5">{host.style}</div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setPreviewingHostId(host.id);
                        void window.elsApi.audioHost
                          .previewVoice({
                            engine: ttsEngine,
                            voice: host.id,
                            language: 'en-US',
                            text: host.sampleSentence,
                          })
                          .finally(() => {
                            setPreviewingHostId((cur) => (cur === host.id ? null : cur));
                          });
                      }}
                      title={`试听 ${host.name}`}
                      className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:bg-indigo-500/25 hover:text-indigo-200 transition"
                    >
                      {isPreviewing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-300" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 4. Custom Playback Script */}
          <section className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">4. 单字播报流程模板</h3>
              <button
                onClick={onGoToScriptBuilder}
                className="text-xs text-indigo-300 hover:text-indigo-200 flex items-center gap-1"
              >
                <Sliders className="w-3 h-3" /> 自定义编排
              </button>
            </div>

            <div className="space-y-2">
              {scripts.map((s) => {
                const selected = s.id === activeScript?.id;
                const enabledSteps = s.steps.filter((st) => st.enabled);
                return (
                  <button
                    key={s.id}
                    onClick={() => setScriptId(s.id)}
                    className={`w-full text-left p-3 rounded-xl border transition ${
                      selected
                        ? 'bg-indigo-500/16 border-indigo-400/45'
                        : 'bg-white/3 border-white/8 hover:bg-white/6'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-100">{s.name}</span>
                      {!s.isBuiltin && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                          自定义
                        </span>
                      )}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      {enabledSteps.map((step, idx) => (
                        <React.Fragment key={step.id}>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-black/35 text-slate-300 border border-white/8">
                            {ALL_STEP_META[step.kind]?.shortLabel ?? step.kind}
                            {step.kind === 'pause'
                              ? ` ${((step.durationMs ?? 1000) / 1000).toFixed(1)}s`
                              : step.repeat > 1
                                ? `×${step.repeat}`
                                : ''}
                          </span>
                          {idx < enabledSteps.length - 1 && (
                            <span className="text-[10px] text-slate-600">→</span>
                          )}
                        </React.Fragment>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Queue Preview */}
          <section className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                {isGroupedMode
                  ? `第 ${safeGroupIndex + 1} 组词汇预览（${groupRangeStart}–${groupRangeEnd}）`
                  : '待练词汇预览'}
              </h3>
              <span className="text-xs text-slate-400">共 {currentGroupItems.length} 词</span>
            </div>

            {currentGroupItems.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                当前筛选下暂无单词，可切换筛选条件或去词库广场下载。
              </div>
            ) : (
              <div className="divide-y divide-white/6 max-h-[240px] overflow-y-auto pr-1">
                {currentGroupItems.slice(0, 12).map((item) => {
                  if (!isWordStudyItem(item)) return null;
                  const reviewHint = formatReviewHint(item.masteryStatus, item.nextReviewAt);
                  return (
                    <div key={item.id} className="py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-2">
                          <span className="text-xs font-semibold text-slate-100">
                            {item.payload.term}
                          </span>
                          {item.payload.phoneticUs && (
                            <span className="text-[11px] font-mono text-slate-500">
                              {item.payload.phoneticUs}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {item.payload.meaningZh}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {reviewHint && (
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded ${
                              reviewHint === '今日到期' || reviewHint === '待攻克'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-white/6 text-slate-400'
                            }`}
                          >
                            {reviewHint}
                          </span>
                        )}
                        {item.masteryStatus === 'known' && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                            熟词
                          </span>
                        )}
                        <button
                          onClick={() => void handleQuickPreviewWord(item.payload)}
                          title="按当前模板试听该词"
                          className="p-1.5 rounded-lg text-slate-400 hover:bg-indigo-500/20 hover:text-indigo-200 transition"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
