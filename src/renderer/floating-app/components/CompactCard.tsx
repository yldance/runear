import React, { useLayoutEffect, useRef } from 'react';
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  ExternalLink,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { isChunkStudyItem, isWordStudyItem } from '@shared/models/study-item';
import type { AudioSourceKind, PlaybackSnapshot } from '@shared/models/session';

interface CompactCardProps {
  snapshot: PlaybackSnapshot | null;
  isBlurred: boolean;
  popoverOpen: boolean;
  onToggleMode: () => void;
  onTogglePopover: () => void;
  onDesiredCardSize?: (width: number | null, height: number | null) => void;
}

function sourceBadge(
  source: AudioSourceKind | null,
  hostName?: string,
): { label: string; cls: string } | null {
  switch (source) {
    case 'kokoro-local':
      return {
        label: hostName ? `${hostName}·本地` : 'Kokoro本地',
        cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30',
      };
    case 'human-dict':
      return { label: '真人', cls: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30' };
    case 'openai-tts':
      return { label: hostName || 'OpenAI', cls: 'bg-violet-500/20 text-violet-200 border-violet-400/30' };
    case 'edge-tts':
      return { label: hostName || 'HD', cls: 'bg-sky-500/15 text-sky-300 border-sky-400/20' };
    case 'cache':
      return { label: hostName ? `${hostName}·缓存` : '缓存', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/20' };
    case 'macos-say':
      return { label: '离线', cls: 'bg-amber-500/15 text-amber-300 border-amber-400/20' };
    case 'media-slice':
      return { label: '原声', cls: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/30' };
    case 'silence':
      return { label: '留白', cls: 'bg-slate-500/20 text-slate-300 border-slate-400/20' };
    default:
      return null;
  }
}

export const CompactCard: React.FC<CompactCardProps> = ({
  snapshot,
  isBlurred,
  popoverOpen,
  onToggleMode,
  onTogglePopover,
  onDesiredCardSize,
}) => {
  const isPlaying = snapshot?.status === 'playing' || snapshot?.status === 'loading';
  const item = snapshot?.currentItem ?? null;
  const word = item && isWordStudyItem(item) ? item.payload : null;
  const chunk = item && isChunkStudyItem(item) ? item.payload : null;
  const badge = sourceBadge(snapshot?.audioSource ?? null, snapshot?.activeHostName);
  const chunkTextRef = useRef<HTMLDivElement | null>(null);

  const progressPct =
    snapshot && snapshot.queueLength > 0
      ? Math.round(((snapshot.currentIndex + 1) / snapshot.queueLength) * 100)
      : 0;

  // Dynamically grow/shrink floating card height for full display of long video sentences
  useLayoutEffect(() => {
    if (!onDesiredCardSize) return;
    if (!chunk) {
      onDesiredCardSize(null, null);
      return;
    }

    const CHUNK_CARD_WIDTH = 456;
    const CHROME_HEIGHT_PX = 142;

    const measure = (): void => {
      const el = chunkTextRef.current;
      if (!el) {
        onDesiredCardSize(CHUNK_CARD_WIDTH, 224);
        return;
      }
      const contentHeight = Math.ceil(el.scrollHeight);
      const targetHeight = Math.max(212, Math.min(368, contentHeight + CHROME_HEIGHT_PX));
      onDesiredCardSize(CHUNK_CARD_WIDTH, targetHeight);
    };

    measure();
    const rafId = window.requestAnimationFrame(measure);
    const el = chunkTextRef.current;
    let observer: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => measure());
      observer.observe(el);
    }
    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [
    chunk,
    chunk?.transcript,
    chunk?.translationZh,
    chunk?.linkingNotes?.length,
    isBlurred,
    snapshot?.activeStepKind,
    onDesiredCardSize,
  ]);

  return (
    <div className="flex flex-col flex-1 min-h-0 w-full">
      {/* Top Bar (draggable) */}
      <div className="shrink-0 flex items-center justify-between px-3 pt-2 pb-1.5 border-b border-white/6 app-drag">
        <div className="flex items-center gap-1.5 min-w-0">
          {snapshot?.status === 'playing' && snapshot.audioSource !== 'silence' ? (
            <div className="flex items-end gap-[2px] h-2.5 shrink-0" aria-hidden="true">
              <span className="w-[2px] h-full rounded-full bg-emerald-400 els-wave-bar" />
              <span className="w-[2px] h-full rounded-full bg-sky-400 els-wave-bar els-wave-bar-2" />
              <span className="w-[2px] h-full rounded-full bg-indigo-400 els-wave-bar els-wave-bar-3" />
            </div>
          ) : (
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                snapshot?.status === 'loading'
                  ? 'bg-amber-400 animate-pulse'
                  : snapshot?.status === 'playing'
                    ? 'bg-sky-400/80 animate-pulse'
                    : 'bg-slate-600'
              }`}
            />
          )}
          <span className="text-[11px] font-medium text-slate-300 truncate">
            {snapshot && snapshot.queueLength > 0
              ? `${snapshot.totalGroups > 1 ? `第${snapshot.groupIndex + 1}组 · ` : ''}${snapshot.currentIndex + 1}/${snapshot.queueLength} · 第${snapshot.currentItemRepeat}/${snapshot.totalItemRepeats}遍`
              : '未开始练习'}
          </span>
          {badge && (
            <span className={`text-[10px] px-1.5 py-0.2 rounded border shrink-0 ${badge.cls}`}>
              {badge.label}
            </span>
          )}
          {chunk && snapshot?.activeStepLabel && (
            <span className="shrink-0 text-[10px] font-medium px-1.5 py-0.2 rounded bg-cyan-500/20 text-cyan-200 border border-cyan-400/25">
              {snapshot.activeStepLabel}
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 app-no-drag">
          <button
            onClick={() => void window.elsApi.playback.setBlindMode(!snapshot?.blindMode)}
            title={snapshot?.blindMode ? '关闭盲听遮罩 (⌥B 临时偷看)' : '开启盲听遮罩'}
            className={`p-1 rounded-md transition ${
              snapshot?.blindMode
                ? 'bg-violet-500/25 text-violet-200'
                : 'text-slate-400 hover:bg-white/10 hover:text-slate-200'
            }`}
          >
            {snapshot?.blindMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={onTogglePopover}
            title="快捷切换播报模板 / 倍速 / 透明度"
            className={`p-1 rounded-md transition ${
              popoverOpen
                ? 'bg-indigo-500/30 text-indigo-200'
                : 'text-slate-400 hover:bg-white/10 hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onToggleMode}
            title="折叠为极简单行条"
            className="p-1 rounded-md text-slate-400 hover:bg-white/10 hover:text-slate-200 transition"
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void window.elsApi.window.showMain()}
            title="打开主控台"
            className="p-1 rounded-md text-slate-400 hover:bg-white/10 hover:text-slate-200 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void window.elsApi.window.hideFloating()}
            title="隐藏悬浮窗 (⌥H)"
            className="p-1 rounded-md text-slate-400 hover:bg-rose-500/20 hover:text-rose-300 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Center Content */}
      <div className="flex-1 px-3.5 py-2 flex flex-col justify-between min-h-0">
        {word ? (
          <>
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <div
                  className={`flex items-baseline gap-2 min-w-0 transition-all duration-200 ${
                    isBlurred ? 'blur-[7px] opacity-60' : ''
                  }`}
                >
                  <span className="text-[19px] font-bold tracking-tight text-white truncate">
                    {word.term}
                  </span>
                  {(word.phoneticUs || word.phoneticUk) && (
                    <span className="text-xs text-slate-400 font-mono truncate">
                      {word.phoneticUs || word.phoneticUk}
                    </span>
                  )}
                </div>

                {snapshot?.activeStepLabel && (
                  <span className="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-indigo-500/20 text-indigo-300 border border-indigo-400/25">
                    {snapshot.activeStepLabel}
                  </span>
                )}
              </div>

              {/* Active step subtitle or meaning */}
              <p
                className={`mt-1 text-xs text-slate-300 leading-relaxed line-clamp-2 transition-all duration-200 ${
                  isBlurred ? 'blur-[6px] opacity-55' : ''
                }`}
              >
                {snapshot?.activeStepKind === 'example_en' && word.exampleEn
                  ? word.exampleEn
                  : snapshot?.activeStepKind === 'example_zh' && word.exampleZh
                    ? word.exampleZh
                    : snapshot?.activeStepKind === 'pause'
                      ? '留白思考 / 默念跟读…'
                      : `${word.partOfSpeech ? `${word.partOfSpeech} ` : ''}${word.meaningZh}`}
              </p>

              {!isBlurred && word.pronunciationTip && snapshot?.activeStepKind === 'word_en' && (
                <div className="text-[10px] text-sky-300/85 mt-0.5 truncate">
                  提示：{word.pronunciationTip}
                </div>
              )}

              {isBlurred && (
                <div className="text-[10px] text-violet-300/80 mt-0.5">
                  盲听遮罩中 · 鼠标悬停或按 ⌥B 偷看
                </div>
              )}
            </div>

            {/* Live Pipeline Step Progress Strip */}
            {snapshot && snapshot.activeSteps.length > 0 && (
              <div className="flex items-center gap-1 overflow-hidden pt-1">
                {snapshot.activeSteps.map((st) => (
                  <span
                    key={st.stepId}
                    className={`text-[9.5px] px-1.5 py-[1px] rounded transition-all truncate ${
                      st.active
                        ? 'bg-indigo-500/35 text-indigo-100 border border-indigo-400/50 font-semibold'
                        : st.completed
                          ? 'bg-emerald-500/12 text-emerald-300/80 border border-emerald-400/15'
                          : 'bg-white/4 text-slate-500 border border-white/6'
                    }`}
                  >
                    {st.shortLabel}
                  </span>
                ))}
              </div>
            )}
          </>
        ) : chunk ? (
          <>
            <div className="flex-1 min-h-0 overflow-y-auto pr-1">
              <div ref={chunkTextRef} className="space-y-1.5">
                <p
                  className={`text-[13.5px] font-semibold text-white leading-[1.45] break-words whitespace-pre-wrap transition-all duration-200 ${
                    isBlurred ? 'blur-[7px] opacity-60 select-none' : ''
                  }`}
                >
                  {chunk.transcript}
                </p>

                {chunk.translationZh && (
                  <p
                    className={`text-[11.5px] text-slate-300/90 leading-relaxed break-words transition-all duration-200 ${
                      isBlurred ? 'blur-[6px] opacity-55 select-none' : ''
                    }`}
                  >
                    {snapshot?.activeStepKind === 'pause'
                      ? '留白跟读 / 复述整句…'
                      : chunk.translationZh}
                  </p>
                )}

                {!isBlurred && chunk.linkingNotes.length > 0 && (
                  <div className="text-[10.5px] text-sky-300/90 leading-snug break-words">
                    连读：{chunk.linkingNotes.slice(0, 3).join(' · ')}
                  </div>
                )}

                {isBlurred && (
                  <div className="text-[10px] text-violet-300/80">
                    盲听遮罩中 · 鼠标悬停或按 ⌥B 偷看原句
                  </div>
                )}
              </div>
            </div>

            {snapshot && snapshot.activeSteps.length > 0 && (
              <div className="shrink-0 flex items-center gap-1 overflow-hidden pt-1.5">
                {snapshot.activeSteps.map((st) => (
                  <span
                    key={st.stepId}
                    className={`text-[9.5px] px-1.5 py-[1px] rounded transition-all truncate ${
                      st.active
                        ? 'bg-cyan-500/30 text-cyan-100 border border-cyan-400/50 font-semibold'
                        : st.completed
                          ? 'bg-emerald-500/12 text-emerald-300/80 border border-emerald-400/15'
                          : 'bg-white/4 text-slate-500 border border-white/6'
                    }`}
                  >
                    {st.shortLabel}
                  </span>
                ))}
              </div>
            )}
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-2">
            <span className="text-xs text-slate-400">
              {snapshot?.status === 'finished'
                ? snapshot.totalGroups > 1
                  ? `第 ${snapshot.groupIndex + 1} 组练习已完成！`
                  : '本轮听力练习已完成！'
                : '准备好开始磨耳朵了吗？'}
            </span>
            <div className="flex items-center gap-2">
              {snapshot?.status === 'finished' && snapshot.hasNextGroup ? (
                <button
                  onClick={() => void window.elsApi.playback.nextGroup()}
                  className="text-xs px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold transition shadow-sm"
                >
                  下一组（第 {snapshot.groupIndex + 2} 组）→
                </button>
              ) : (
                <button
                  onClick={() => void window.elsApi.playback.quickResumeLast(true)}
                  className="text-xs px-3.5 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white font-semibold transition shadow-sm"
                >
                  一键继续上次练习
                </button>
              )}
              <button
                onClick={() => void window.elsApi.window.showMain()}
                className="text-xs px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/12 text-slate-200 border border-white/10 transition"
              >
                主控台选词
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Transport + Mastery Bar */}
      <div className="shrink-0 px-3 pb-2 pt-1 flex items-center justify-between border-t border-white/6 bg-black/15">
        <div className="flex items-center gap-1">
          <button
            onClick={() => void window.elsApi.playback.prev()}
            title="上一个 (⌥←)"
            className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 transition"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void window.elsApi.playback.togglePlay()}
            title="播放 / 暂停 (⌥Space)"
            className="p-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white transition shadow-sm"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={() => void window.elsApi.playback.replayItem()}
            title="重听当前词 (⌥R)"
            className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void window.elsApi.playback.next()}
            title="下一个 (⌥→)"
            className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 transition"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Quick Mastery Buttons */}
        {item && (
          <div className="flex items-center gap-1">
            <button
              onClick={() =>
                void window.elsApi.playback.markCurrent({
                  masteryStatus: item.masteryStatus === 'hard' ? 'learning' : 'hard',
                })
              }
              title="标为模糊/没听清 (⌥M)"
              className={`px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition ${
                item.masteryStatus === 'hard'
                  ? 'bg-amber-500/25 text-amber-200 border border-amber-400/35'
                  : 'text-slate-400 hover:bg-white/10 hover:text-amber-200'
              }`}
            >
              <AlertCircle className="w-3 h-3" />
              模糊
            </button>
            <button
              onClick={() =>
                void window.elsApi.playback.markCurrent({
                  masteryStatus: item.masteryStatus === 'known' ? 'learning' : 'known',
                })
              }
              title="标为已掌握"
              className={`px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition ${
                item.masteryStatus === 'known'
                  ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/35'
                  : 'text-slate-400 hover:bg-white/10 hover:text-emerald-200'
              }`}
            >
              <Check className="w-3 h-3" />
              {chunk ? '已懂' : '熟词'}
            </button>
            <button
              onClick={() =>
                void window.elsApi.playback.markCurrent({
                  isStarred: !item.isStarred,
                })
              }
              title="收藏"
              className={`p-1.5 rounded-lg transition ${
                item.isStarred
                  ? 'text-yellow-300 bg-yellow-400/15'
                  : 'text-slate-400 hover:bg-white/10 hover:text-yellow-300'
              }`}
            >
              <Star className="w-3.5 h-3.5" fill={item.isStarred ? 'currentColor' : 'none'} />
            </button>
          </div>
        )}
      </div>

      {/* Bottom Progress Bar */}
      <div className="shrink-0 h-[2.5px] w-full bg-white/5">
        <div
          className="h-full bg-gradient-to-r from-indigo-500 via-sky-400 to-emerald-400 transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>
    </div>
  );
};
