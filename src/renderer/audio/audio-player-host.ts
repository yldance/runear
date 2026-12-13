import type { PlayAudioCommand } from '@shared/models/session';

/**
 * Lives inside the persistent FloatingWindow (backgroundThrottling: false)
 * so closing the Main Studio window never interrupts audio playback.
 * Supports both full TTS audio files and millisecond-accurate A-B media slices.
 */
export function mountAudioPlayerHost(): () => void {
  const audio = new Audio();
  audio.preload = 'auto';
  (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;

  let currentEpoch = -1;
  let currentSegmentId = '';
  let loadedUrl = '';
  let activeEndSec: number | null = null;
  let sliceRafId: number | null = null;
  let pendingPlayNonce = 0;

  const stopSliceMonitor = (): void => {
    if (sliceRafId !== null) {
      cancelAnimationFrame(sliceRafId);
      sliceRafId = null;
    }
  };

  const finishCurrentSegment = (): void => {
    stopSliceMonitor();
    if (currentEpoch < 0) return;
    const epoch = currentEpoch;
    const segId = currentSegmentId;
    currentEpoch = -1;
    currentSegmentId = '';
    activeEndSec = null;
    audio.pause();
    window.elsApi.audioHost.notifyEnded(epoch, segId);
  };

  const startSliceMonitor = (expectedEpoch: number, endSec: number): void => {
    stopSliceMonitor();
    const tick = (): void => {
      if (currentEpoch !== expectedEpoch || activeEndSec === null) {
        sliceRafId = null;
        return;
      }
      if (!audio.paused && audio.currentTime >= endSec - 0.015) {
        finishCurrentSegment();
        return;
      }
      if (!audio.paused) {
        sliceRafId = requestAnimationFrame(tick);
      } else {
        sliceRafId = null;
      }
    };
    sliceRafId = requestAnimationFrame(tick);
  };

  const clearCurrent = (): void => {
    pendingPlayNonce += 1;
    stopSliceMonitor();
    currentEpoch = -1;
    currentSegmentId = '';
    activeEndSec = null;
    audio.pause();
    if (loadedUrl) {
      loadedUrl = '';
      audio.removeAttribute('src');
      audio.load();
    }
  };

  audio.addEventListener('ended', () => {
    finishCurrentSegment();
  });

  audio.addEventListener('error', () => {
    stopSliceMonitor();
    if (currentEpoch < 0) return;
    const epoch = currentEpoch;
    const segId = currentSegmentId;
    const msg = audio.error?.message || '音频解码失败';
    currentEpoch = -1;
    currentSegmentId = '';
    activeEndSec = null;
    window.elsApi.audioHost.notifyError(epoch, segId, msg);
  });

  const playReadyAudio = (cmd: PlayAudioCommand, nonce: number): void => {
    if (nonce !== pendingPlayNonce || currentEpoch !== cmd.epoch) return;

    const startSec = cmd.startMs !== undefined ? Math.max(0, cmd.startMs / 1000) : 0;
    const endSec =
      cmd.endMs !== undefined && cmd.endMs > (cmd.startMs ?? 0) ? cmd.endMs / 1000 : null;
    activeEndSec = endSec;
    audio.playbackRate = Math.max(0.5, Math.min(2.0, cmd.playbackRate || 1.0));
    (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;

    try {
      audio.currentTime = startSec;
    } catch {
      // Some containers only allow seek right after play begins
    }

    void audio
      .play()
      .then(() => {
        if (nonce !== pendingPlayNonce || currentEpoch !== cmd.epoch) {
          audio.pause();
          return;
        }
        if (activeEndSec !== null) {
          startSliceMonitor(cmd.epoch, activeEndSec);
        }
      })
      .catch((err: Error) => {
        if (nonce !== pendingPlayNonce || currentEpoch !== cmd.epoch) return;
        stopSliceMonitor();
        const epoch = currentEpoch;
        const segId = currentSegmentId;
        currentEpoch = -1;
        currentSegmentId = '';
        activeEndSec = null;
        window.elsApi.audioHost.notifyError(epoch, segId, err.message || '无法播放音频');
      });
  };

  const unsubPlay = window.elsApi.audioHost.onPlaySegment((cmd: PlayAudioCommand) => {
    const nonce = ++pendingPlayNonce;
    stopSliceMonitor();
    currentEpoch = cmd.epoch;
    currentSegmentId = cmd.segmentId;
    audio.pause();

    const isSameMediaSlice =
      cmd.startMs !== undefined && loadedUrl === cmd.audioUrl && audio.readyState >= 1;

    if (isSameMediaSlice) {
      playReadyAudio(cmd, nonce);
      return;
    }

    loadedUrl = cmd.audioUrl;
    audio.src = cmd.audioUrl;

    if (cmd.startMs !== undefined) {
      const onLoadedMetadata = (): void => {
        audio.removeEventListener('loadedmetadata', onLoadedMetadata);
        playReadyAudio(cmd, nonce);
      };
      audio.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
      audio.load();
    } else {
      playReadyAudio(cmd, nonce);
    }
  });

  const unsubPause = window.elsApi.audioHost.onPause(() => {
    stopSliceMonitor();
    audio.pause();
  });

  const unsubResume = window.elsApi.audioHost.onResume(() => {
    if (currentEpoch >= 0 && audio.src) {
      const epoch = currentEpoch;
      void audio
        .play()
        .then(() => {
          if (currentEpoch === epoch && activeEndSec !== null) {
            startSliceMonitor(epoch, activeEndSec);
          }
        })
        .catch(() => {
          // Ignore resume failure if superseded
        });
    }
  });

  const unsubStop = window.elsApi.audioHost.onStop(() => {
    clearCurrent();
  });

  const unsubRate = window.elsApi.audioHost.onSetRate((rate: number) => {
    audio.playbackRate = Math.max(0.5, Math.min(2.0, rate || 1.0));
  });

  return () => {
    unsubPlay();
    unsubPause();
    unsubResume();
    unsubStop();
    unsubRate();
    clearCurrent();
  };
}
