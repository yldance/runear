import type { PlayAudioCommand } from '@shared/models/session';

/**
 * Lives inside the persistent FloatingWindow (backgroundThrottling: false)
 * so closing the Main Studio window never interrupts audio playback.
 */
export function mountAudioPlayerHost(): () => void {
  const audio = new Audio();
  audio.preload = 'auto';

  let currentEpoch = -1;
  let currentSegmentId = '';

  const clearCurrent = (): void => {
    currentEpoch = -1;
    currentSegmentId = '';
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  };

  audio.addEventListener('ended', () => {
    if (currentEpoch < 0) return;
    const epoch = currentEpoch;
    const segId = currentSegmentId;
    currentEpoch = -1;
    currentSegmentId = '';
    window.elsApi.audioHost.notifyEnded(epoch, segId);
  });

  audio.addEventListener('error', () => {
    if (currentEpoch < 0) return;
    const epoch = currentEpoch;
    const segId = currentSegmentId;
    const msg = audio.error?.message || '音频解码失败';
    currentEpoch = -1;
    currentSegmentId = '';
    window.elsApi.audioHost.notifyError(epoch, segId, msg);
  });

  const unsubPlay = window.elsApi.audioHost.onPlaySegment((cmd: PlayAudioCommand) => {
    currentEpoch = cmd.epoch;
    currentSegmentId = cmd.segmentId;
    audio.pause();
    audio.src = cmd.audioUrl;
    audio.playbackRate = Math.max(0.5, Math.min(2.0, cmd.playbackRate || 1.0));
    audio.currentTime = 0;

    void audio.play().catch((err: Error) => {
      if (currentEpoch !== cmd.epoch) return;
      const epoch = currentEpoch;
      const segId = currentSegmentId;
      currentEpoch = -1;
      currentSegmentId = '';
      window.elsApi.audioHost.notifyError(epoch, segId, err.message || '无法播放音频');
    });
  });

  const unsubPause = window.elsApi.audioHost.onPause(() => {
    audio.pause();
  });

  const unsubResume = window.elsApi.audioHost.onResume(() => {
    if (currentEpoch >= 0 && audio.src) {
      void audio.play().catch(() => {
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
