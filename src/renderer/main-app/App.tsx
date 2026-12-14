import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CloudDownload,
  Film,
  Headphones,
  Layers,
  Pause,
  PictureInPicture2,
  Play,
  Power,
  Settings,
  SkipForward,
  Sliders,
} from 'lucide-react';
import type { PlaybackSnapshot } from '@shared/models/session';
import { isChunkStudyItem, isWordStudyItem } from '@shared/models/study-item';
import { PracticeLauncherPage } from './pages/PracticeLauncherPage';
import { ScriptBuilderPage } from './pages/ScriptBuilderPage';
import { WordbookPage } from './pages/WordbookPage';
import { WordbookHubPage } from './pages/WordbookHubPage';
import { VideoWorkbenchPage } from './pages/VideoWorkbenchPage';
import { SettingsPage } from './pages/SettingsPage';

type TabKey = 'practice' | 'scripts' | 'wordbooks' | 'hub' | 'video' | 'settings';

const NAV_ITEMS: Array<{ key: TabKey; label: string; badge?: string; icon: React.FC<{ className?: string }> }> = [
  { key: 'practice', label: '听力训练', icon: Headphones },
  { key: 'scripts', label: '播报编排', icon: Sliders },
  { key: 'wordbooks', label: '本地词库', icon: BookOpen },
  { key: 'hub', label: '词库广场', badge: '在线', icon: CloudDownload },
  { key: 'video', label: '视频精听', badge: '新', icon: Film },
  { key: 'settings', label: '偏好设置', icon: Settings },
];

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('practice');
  const [snapshot, setSnapshot] = useState<PlaybackSnapshot | null>(null);
  const [preferredCollectionId, setPreferredCollectionId] = useState<string | null>(null);

  useEffect(() => {
    void window.elsApi.playback.getSnapshot().then(setSnapshot);
    const unsub = window.elsApi.playback.onSnapshotUpdated(setSnapshot);
    return unsub;
  }, []);

  const currentLabel =
    snapshot?.currentItem && isWordStudyItem(snapshot.currentItem)
      ? snapshot.currentItem.payload.term
      : snapshot?.currentItem && isChunkStudyItem(snapshot.currentItem)
        ? snapshot.currentItem.payload.transcript
        : null;
  const isPlaying = snapshot?.status === 'playing' || snapshot?.status === 'loading';

  return (
    <div className="h-screen w-screen flex bg-[#0f1117] text-slate-100 overflow-hidden">
      {/* Left Sidebar */}
      <aside className="w-[224px] shrink-0 bg-[#0b0d13] border-r border-white/8 flex flex-col">
        {/* macOS traffic light safe drag zone */}
        <div className="h-12 px-4 flex items-end pb-2 app-drag">
          <div className="flex items-center gap-2 pl-16">
            <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-indigo-500 to-sky-400 flex items-center justify-center shadow-sm">
              <Layers className="w-3.5 h-3.5 text-white" />
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-xs font-bold tracking-wide text-white">RunEar</span>
              <span className="text-[10px] text-indigo-300/80">润耳</span>
            </div>
          </div>
        </div>

        <nav className="flex-1 px-3 py-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => setActiveTab(item.key)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                  active
                    ? 'bg-indigo-500/18 text-indigo-200 border border-indigo-400/25'
                    : 'text-slate-400 hover:bg-white/5 hover:text-slate-200 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  {item.label}
                </span>
                {item.badge && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/8 text-slate-400">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Floating Window Quick Trigger & Quit */}
        <div className="p-3 border-t border-white/8 space-y-2">
          <button
            onClick={() => void window.elsApi.window.showFloating()}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-white/6 hover:bg-white/10 border border-white/10 text-xs font-medium text-slate-200 transition"
          >
            <PictureInPicture2 className="w-3.5 h-3.5 text-indigo-300" />
            呼出桌面悬浮窗 (⌥H)
          </button>
          <div className="flex items-center justify-between px-1 pt-0.5">
            <span className="text-[10px] text-slate-500">100% 本地 · 关窗不停播</span>
            <button
              onClick={() => void window.elsApi.window.quitApp()}
              title="完全退出 RunEar (⌘Q)"
              className="flex items-center gap-1 text-[10.5px] text-slate-400 hover:text-rose-300 transition"
            >
              <Power className="w-3 h-3" />
              退出
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top draggable bar */}
        <header className="h-12 shrink-0 border-b border-white/8 px-6 flex items-center justify-between app-drag">
          <h1 className="text-sm font-semibold text-slate-200">
            {NAV_ITEMS.find((n) => n.key === activeTab)?.label}
          </h1>

          {/* Live status strip */}
          {currentLabel && snapshot && snapshot.status !== 'idle' && (
            <div className="flex items-center gap-2.5 app-no-drag bg-white/5 border border-white/10 rounded-full px-3 py-1">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isPlaying ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                }`}
              />
              <span className="text-xs font-medium text-slate-100 max-w-[180px] truncate">
                {currentLabel}
              </span>
              <span className="text-[10px] text-indigo-300">{snapshot.activeStepLabel}</span>
              <button
                onClick={() => void window.elsApi.playback.togglePlay()}
                className="p-1 rounded-full hover:bg-white/10 text-slate-200"
                title="播放/暂停"
              >
                {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              </button>
              <button
                onClick={() => void window.elsApi.playback.next()}
                className="p-1 rounded-full hover:bg-white/10 text-slate-300"
                title="下一个"
              >
                <SkipForward className="w-3 h-3" />
              </button>
            </div>
          )}
        </header>

        {/* Routed Page */}
        <main className={`flex-1 min-h-0 p-6 ${activeTab === 'video' ? 'overflow-hidden' : 'overflow-y-auto'}`}>
          {activeTab === 'practice' && (
            <PracticeLauncherPage
              snapshot={snapshot}
              preferredCollectionId={preferredCollectionId}
              onPreferredCollectionConsumed={() => setPreferredCollectionId(null)}
              onGoToScriptBuilder={() => setActiveTab('scripts')}
              onGoToWordbooks={() => setActiveTab('wordbooks')}
              onGoToHub={() => setActiveTab('hub')}
            />
          )}
          {activeTab === 'scripts' && <ScriptBuilderPage snapshot={snapshot} />}
          {activeTab === 'wordbooks' && <WordbookPage onGoToHub={() => setActiveTab('hub')} />}
          {activeTab === 'hub' && (
            <WordbookHubPage
              onPracticeCollection={(collectionId) => {
                setPreferredCollectionId(collectionId);
                setActiveTab('practice');
              }}
            />
          )}
          {activeTab === 'video' && (
            <VideoWorkbenchPage onGoToSettings={() => setActiveTab('settings')} />
          )}
          {activeTab === 'settings' && <SettingsPage />}
        </main>
      </div>
    </div>
  );
};
