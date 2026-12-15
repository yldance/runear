import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PlaybackSnapshot } from '@shared/models/session';
import type { PlaybackScript } from '@shared/models/playback-script';
import type { FloatingMode } from '@shared/models/settings';
import { mountAudioPlayerHost } from '../audio/audio-player-host';
import { PillBar } from './components/PillBar';
import { CompactCard } from './components/CompactCard';
import { MiniSettingsPopover } from './components/MiniSettingsPopover';

export const FloatingApp: React.FC = () => {
  const [snapshot, setSnapshot] = useState<PlaybackSnapshot | null>(null);
  const [mode, setMode] = useState<FloatingMode>('card');
  const [opacity, setOpacity] = useState<number>(0.94);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [scripts, setScripts] = useState<PlaybackScript[]>([]);
  const [hovered, setHovered] = useState(false);
  const lastCardSizeRef = useRef<string>('nullxnull');

  const handleDesiredCardSize = useCallback((width: number | null, height: number | null) => {
    const key = `${width ?? 'null'}x${height ?? 'null'}`;
    if (lastCardSizeRef.current === key) return;
    lastCardSizeRef.current = key;
    void window.elsApi.window.setFloatingCardSize(width, height);
  }, []);

  useEffect(() => {
    const unmountAudio = mountAudioPlayerHost();

    void window.elsApi.playback.getSnapshot().then(setSnapshot);
    void window.elsApi.settings.get().then((s) => {
      setMode(s.floating.mode);
      setOpacity(s.floating.opacity);
    });
    void window.elsApi.scripts.list().then(setScripts);

    const unsubSnap = window.elsApi.playback.onSnapshotUpdated((snap) => {
      setSnapshot(snap);
    });

    return () => {
      unsubSnap();
      unmountAudio();
    };
  }, []);

  const handleToggleMode = async (): Promise<void> => {
    const next: FloatingMode = mode === 'card' ? 'pill' : 'card';
    setPopoverOpen(false);
    setMode(next);
    if (next === 'pill') {
      lastCardSizeRef.current = 'nullxnull';
    }
    await window.elsApi.window.setFloatingMode(next);
  };

  const handleTogglePopover = async (): Promise<void> => {
    const next = !popoverOpen;
    if (next) {
      void window.elsApi.scripts.list().then(setScripts);
    }
    setPopoverOpen(next);
    await window.elsApi.window.setFloatingPopover(next);
  };

  const handleOpacityChange = async (value: number): Promise<void> => {
    setOpacity(value);
    await window.elsApi.window.setFloatingOpacity(value);
  };

  const isBlurred = Boolean(
    snapshot?.blindMode && !snapshot.isBlindTemporarilyRevealed && !hovered,
  );

  return (
    <div
      className="h-full w-full p-1 flex flex-col"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="flex-1 flex flex-col rounded-2xl bg-[#111520]/95 border border-white/12 shadow-[0_12px_36px_rgba(0,0,0,0.55)] backdrop-blur-xl overflow-hidden">
        {mode === 'pill' ? (
          <PillBar
            snapshot={snapshot}
            isBlurred={isBlurred}
            popoverOpen={popoverOpen}
            onToggleMode={handleToggleMode}
            onTogglePopover={handleTogglePopover}
          />
        ) : (
          <CompactCard
            snapshot={snapshot}
            isBlurred={isBlurred}
            popoverOpen={popoverOpen}
            onToggleMode={handleToggleMode}
            onTogglePopover={handleTogglePopover}
            onDesiredCardSize={handleDesiredCardSize}
          />
        )}

        {popoverOpen && snapshot && (
          <div className="shrink-0">
            <MiniSettingsPopover
              snapshot={snapshot}
              scripts={scripts}
              opacity={opacity}
              onOpacityChange={handleOpacityChange}
            />
          </div>
        )}
      </div>
    </div>
  );
};
