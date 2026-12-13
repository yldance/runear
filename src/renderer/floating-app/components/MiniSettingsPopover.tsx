import React from 'react';
import type { LoopMode, PlaybackSnapshot } from '@shared/models/session';
import type { PlaybackScript } from '@shared/models/playback-script';

interface MiniSettingsPopoverProps {
  snapshot: PlaybackSnapshot;
  scripts: PlaybackScript[];
  opacity: number;
  onOpacityChange: (value: number) => void;
}

const LOOP_OPTIONS: Array<{ value: LoopMode; label: string }> = [
  { value: 'loop_list', label: '列表循环' },
  { value: 'loop_single', label: '单词循环' },
  { value: 'once', label: '单次播放' },
];

const RATE_OPTIONS = [0.75, 0.9, 1.0, 1.15, 1.3];

export const MiniSettingsPopover: React.FC<MiniSettingsPopoverProps> = ({
  snapshot,
  scripts,
  opacity,
  onOpacityChange,
}) => {
  const activeItemType = snapshot.currentItem?.itemType ?? 'word';
  const compatibleScripts = scripts.filter((s) => s.itemType === activeItemType);
  const displayScripts = compatibleScripts.length > 0 ? compatibleScripts : scripts;

  return (
    <div className="px-3.5 py-2.5 border-t border-white/10 bg-[#0b0e16]/95 space-y-2.5 text-xs">
      {/* Group Switcher (when in grouped sequential mode) */}
      {snapshot.totalGroups > 1 && (
        <div className="flex items-center justify-between gap-2 pb-1 border-b border-white/8">
          <button
            disabled={!snapshot.hasPrevGroup}
            onClick={() => void window.elsApi.playback.prevGroup()}
            className="px-2 py-1 rounded-lg bg-white/6 hover:bg-white/12 disabled:opacity-30 text-[11px] text-slate-200 transition"
          >
            ← 上一组
          </button>
          <span className="text-[11px] font-semibold text-indigo-200">
            第 {snapshot.groupIndex + 1} / {snapshot.totalGroups} 组
          </span>
          <button
            disabled={!snapshot.hasNextGroup}
            onClick={() => void window.elsApi.playback.nextGroup()}
            className="px-2 py-1 rounded-lg bg-indigo-500/25 hover:bg-indigo-500/40 disabled:opacity-30 text-[11px] font-medium text-indigo-100 border border-indigo-400/30 transition"
          >
            下一组 →
          </button>
        </div>
      )}

      {/* Script Preset Switcher */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>播报模板（即时切换）</span>
        </div>
        <select
          value={snapshot.scriptId}
          onChange={(e) => void window.elsApi.playback.switchScript(e.target.value)}
          className="w-full rounded-lg bg-white/6 border border-white/10 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-400"
        >
          {displayScripts.map((s) => (
            <option key={s.id} value={s.id} className="bg-slate-900 text-slate-100">
              {s.name}
            </option>
          ))}
        </select>
      </div>

      {/* Loop Mode */}
      <div className="space-y-1">
        <span className="text-[11px] text-slate-400">循环方式</span>
        <div className="grid grid-cols-3 gap-1">
          {LOOP_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => void window.elsApi.playback.setLoopMode(opt.value)}
              className={`py-1 rounded-lg text-[11px] font-medium border transition ${
                snapshot.loopMode === opt.value
                  ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/40'
                  : 'bg-white/4 text-slate-400 border-white/8 hover:text-slate-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Global Speed */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>全局语速</span>
          <span className="font-mono text-indigo-300">{snapshot.globalRate.toFixed(2)}x</span>
        </div>
        <div className="grid grid-cols-5 gap-1">
          {RATE_OPTIONS.map((r) => (
            <button
              key={r}
              onClick={() => void window.elsApi.playback.setRate(r)}
              className={`py-1 rounded-md text-[11px] font-mono border transition ${
                Math.abs(snapshot.globalRate - r) < 0.03
                  ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/40'
                  : 'bg-white/4 text-slate-400 border-white/8 hover:text-slate-200'
              }`}
            >
              {r}x
            </button>
          ))}
        </div>
      </div>

      {/* Opacity */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span>悬浮窗透明度</span>
          <span className="font-mono text-slate-300">{Math.round(opacity * 100)}%</span>
        </div>
        <input
          type="range"
          min={0.55}
          max={1.0}
          step={0.01}
          value={opacity}
          onChange={(e) => onOpacityChange(Number(e.target.value))}
          className="w-full accent-indigo-400 h-1.5 cursor-pointer"
        />
      </div>
    </div>
  );
};
