import React from 'react';
import { AudioWaveform, Bot, Film, Scissors, Sparkles } from 'lucide-react';

export const VideoWorkbenchPlaceholder: React.FC = () => {
  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="rounded-2xl bg-gradient-to-br from-sky-500/12 via-[#141822] to-indigo-500/12 border border-white/10 p-6 space-y-3">
        <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-sky-300 bg-sky-500/15 px-2.5 py-0.5 rounded-full border border-sky-400/25">
          <Film className="w-3 h-3" />
          P1 / P2 扩展工作台（底层数据与播放底座已预留）
        </div>
        <h2 className="text-xl font-bold text-white">视频精听 · 连读 Chunk 切片 & AI 联动规划</h2>
        <p className="text-xs text-slate-300 leading-relaxed max-w-2xl">
          P0 阶段已经完成了统一学习单元 <code className="text-indigo-300">StudyItem</code>、SQLite{' '}
          <code className="text-indigo-300">media_sources</code> 表与可插拔音频播放引擎的底座搭建。
          后续迭代接入以下能力时，将直接复用同一个桌面置顶悬浮窗、全局快捷键与复习队列，无需推倒重构。
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-2.5">
          <div className="w-9 h-9 rounded-xl bg-sky-500/15 text-sky-300 flex items-center justify-center">
            <AudioWaveform className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-white">P1 · 本地视频与字幕时间轴</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            导入本地英文视频/播客与 SRT/VTT 字幕，提供音频波形图与逐句同步定位，支持 0.65x~1.25x 无失真变速精听。
          </p>
        </div>

        <div className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-2.5">
          <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-300 flex items-center justify-center">
            <Scissors className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-white">P1 · 连读 Chunk 切片循环</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            在波形上框选任意连读/弱读片段，标注发音笔记生成 Chunk 卡片，直接扔进悬浮窗做 A-B 毫秒级无缝循环。
          </p>
        </div>

        <div className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-2.5">
          <div className="w-9 h-9 rounded-xl bg-violet-500/15 text-violet-300 flex items-center justify-center">
            <Bot className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-white">P2 · Antigravity & Gemini AI 联动</h3>
          <p className="text-xs text-slate-400 leading-relaxed">
            通过本机 Local Bridge / MCP 接收 Antigravity 备课词单与场景例句；可选接入 Gemini Live API 实现上下文口语抽测与纠音。
          </p>
        </div>
      </div>

      <div className="rounded-xl bg-white/4 border border-white/8 px-4 py-3 text-xs text-slate-400 flex items-center gap-2">
        <Sparkles className="w-4 h-4 text-indigo-300 shrink-0" />
        <span>
          完整扩展架构设计已沉淀在项目目录 <code className="text-slate-200">docs/roadmap-ai-and-video-extensions.md</code> 中，随时可按需启动下一阶段开发。
        </span>
      </div>
    </div>
  );
};
