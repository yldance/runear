import React from 'react';
import {
  GripVertical,
  Maximize2,
  Pause,
  Play,
  SkipForward,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { isChunkStudyItem, isWordStudyItem } from '@shared/models/study-item';
import type { PlaybackSnapshot } from '@shared/models/session';

interface PillBarProps {
  snapshot: PlaybackSnapshot | null;
  isBlurred: boolean;
  popoverOpen: boolean;
  onToggleMode: () => void;
  onTogglePopover: () => void;
}

export const PillBar: React.FC<PillBarProps> = ({
  snapshot,
  isBlurred,
  popoverOpen,
  onToggleMode,
  onTogglePopover,
}) => {
  const isPlaying = snapshot?.status === 'playing' || snapshot?.status === 'loading';
  const word =
    snapshot?.currentItem && isWordStudyItem(snapshot.currentItem)
      ? snapshot.currentItem.payload
      : null;
  const chunk =
    snapshot?.currentItem && isChunkStudyItem(snapshot.currentItem)
      ? snapshot.currentItem.payload
      : null;
  const primaryLabel = word?.term ?? chunk?.transcript ?? null;

  const progressPct =
    snapshot && snapshot.queueLength > 0
      ? Math.round(((snapshot.currentIndex + 1) / snapshot.queueLength) * 100)
      : 0;

  return (
    <div className="relative h-[44px] w-full flex items-center gap-1.5 px-2.5 app-drag">
      <div className="text-slate-500 flex items-center">
        <GripVertical className="w-3.5 h-3.5" />
      </div>

      {/* Live equalizer or status dot */}
      {snapshot?.status === 'playing' && snapshot.audioSource !== 'silence' ? (
        <div className="flex items-end gap-[2px] h-3 shrink-0 px-0.5" aria-hidden="true">
          <span className="w-[2.5px] h-full rounded-full bg-emerald-400 els-wave-bar" />
          <span className="w-[2.5px] h-full rounded-full bg-sky-400 els-wave-bar els-wave-bar-2" />
          <span className="w-[2.5px] h-full rounded-full bg-indigo-400 els-wave-bar els-wave-bar-3" />
        </div>
      ) : (
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${
            snapshot?.status === 'loading'
              ? 'bg-amber-400 animate-pulse'
              : snapshot?.status === 'playing'
                ? 'bg-sky-400/75 animate-pulse'
                : 'bg-slate-600'
          }`}
        />
      )}

      {/* Word / Chunk & active step */}
      <div className="flex-1 min-w-0 flex items-center gap-2 overflow-hidden">
        {primaryLabel ? (
          <>
            <span
              className={`${chunk ? 'text-xs' : 'text-sm'} font-semibold text-slate-100 truncate transition-all duration-150 ${
                isBlurred ? 'blur-[6px] select-none opacity-65' : ''
              }`}
            >
              {primaryLabel}
            </span>
            {snapshot?.activeStepLabel && (
              <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-md bg-indigo-500/20 text-indigo-300 border border-indigo-400/20">
                {snapshot.activeStepLabel}
              </span>
            )}
          </>
        ) : (
          <button
            onClick={() => void window.elsApi.playback.quickResumeLast(true)}
            className="app-no-drag text-xs text-indigo-300 hover:text-indigo-200 font-medium truncate text-left"
          >
            点击一键继续上次听力…
          </button>
        )}
      </div>

      {/* Controls */}
      <div className="flex items-center gap-0.5 app-no-drag shrink-0">
        <button
          onClick={() => void window.elsApi.playback.togglePlay()}
          title="播放 / 暂停 (⌥Space)"
          className="p-1.5 rounded-lg text-slate-200 hover:bg-white/10 transition"
        >
          {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
        <button
          onClick={() => void window.elsApi.playback.next()}
          title="下一个 (⌥→)"
          className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 transition"
        >
          <SkipForward className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={onTogglePopover}
          title="快捷设置"
          className={`p-1.5 rounded-lg transition ${
            popoverOpen ? 'bg-indigo-500/30 text-indigo-200' : 'text-slate-400 hover:bg-white/10 hover:text-slate-200'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={onToggleMode}
          title="展开为小卡片"
          className="p-1.5 rounded-lg text-slate-400 hover:bg-white/10 hover:text-slate-200 transition"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => void window.elsApi.window.hideFloating()}
          title="隐藏悬浮窗 (⌥H)"
          className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/20 hover:text-rose-300 transition"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Thin bottom progress bar */}
      <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/5">
        <div
          className="h-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-all duration-300"
          style={{ width: `${progressPct}%` }}
        />
      </div>
    </div>
  );
};
