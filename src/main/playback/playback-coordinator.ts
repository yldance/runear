import type { MasteryStatus, StudyItem, WordItemPayload } from '@shared/models/study-item';
import { ALL_STEP_META, type PlaybackScript, type PlaybackStep } from '@shared/models/playback-script';
import {
  ALL_DUE_COLLECTION_ID,
  type ActiveStepSummary,
  type AudioSegment,
  type AudioSourceKind,
  type ListeningSessionConfig,
  type LoopMode,
  type PlaybackSnapshot,
  type PlaybackStatus,
} from '@shared/models/session';
import {
  IPC_CHANNELS,
  type VoicePreviewRequest,
  type VoicePreviewResult,
  type WarmupProgress,
} from '@shared/ipc/channels';
import { findVoiceDisplayName, type VoiceSettings } from '@shared/models/settings';
import { isWordStudyItem } from '@shared/models/study-item';
import { compileStudyItem } from '@shared/engine/script-compiler';
import { QueueScheduler } from '@shared/engine/queue-scheduler';
import type { AudioService } from '../audio/audio-service';
import type { WordbookRepository } from '../storage/repositories/wordbook-repo';
import type { ScriptRepository } from '../storage/repositories/script-repo';
import type { SettingsRepository } from '../storage/repositories/settings-repo';
import type { WindowManager } from '../windows/window-manager';

const DEFAULT_PREVIEW_WORD: WordItemPayload = {
  term: 'resilient',
  phoneticUs: '/rɪˈzɪljənt/',
  phoneticUk: '/rɪˈzɪljənt/',
  partOfSpeech: 'adj.',
  meaningZh: '有韧性的；容错能力强的',
  exampleEn: 'The payment pipeline must be resilient to occasional network partitions.',
  exampleZh: '支付链路必须对偶发的网络分区具备容错韧性。',
  tags: ['试听'],
};

export class PlaybackCoordinator {
  private status: PlaybackStatus = 'idle';
  private sessionConfig: ListeningSessionConfig | null = null;
  private collectionName = '';
  private activeScript: PlaybackScript | null = null;
  private scheduler: QueueScheduler | null = null;
  private segments: AudioSegment[] = [];
  private segmentIndex = 0;
  private epoch = 0;
  private isPreview = false;

  private globalRate = 1.0;
  private loopMode: LoopMode = 'loop_list';
  private blindMode = false;
  private isBlindTemporarilyRevealed = false;
  private audioSource: AudioSourceKind | null = null;
  private activeHostName = '';
  private lastError: string | null = null;
  private activeGroupIndex = -1;
  private activeTotalGroups = 0;
  private prefetchEpoch = 0;
  private warmupEpoch = 0;

  private silenceTimer: NodeJS.Timeout | null = null;
  private silenceDeadline = 0;
  private silenceRemainingMs = 0;
  private pausedInSilence = false;

  constructor(
    private readonly wordbooks: WordbookRepository,
    private readonly scripts: ScriptRepository,
    private readonly settings: SettingsRepository,
    private readonly audioService: AudioService,
    private readonly windowManager: WindowManager,
  ) {}

  getSnapshot(): PlaybackSnapshot {
    const queueState = this.scheduler?.getState();
    const currentItem = this.scheduler?.getCurrentItem() ?? null;
    const activeSeg = this.segments[this.segmentIndex] ?? null;

    // Build ordered unique step progress summary for the live floating step bar
    const orderedStepIds: string[] = [];
    const stepById = new Map<string, AudioSegment>();
    for (const seg of this.segments) {
      if (!stepById.has(seg.stepId)) {
        orderedStepIds.push(seg.stepId);
        stepById.set(seg.stepId, seg);
      }
    }
    const activeStepOrderIdx = activeSeg ? orderedStepIds.indexOf(activeSeg.stepId) : -1;
    const activeSteps: ActiveStepSummary[] = orderedStepIds.map((stepId, idx) => {
      const seg = stepById.get(stepId)!;
      return {
        stepId,
        kind: seg.stepKind,
        shortLabel: ALL_STEP_META[seg.stepKind]?.shortLabel ?? seg.stepLabel,
        active: idx === activeStepOrderIdx,
        completed: activeStepOrderIdx > -1 && idx < activeStepOrderIdx,
      };
    });

    return {
      status: this.status,
      sessionConfig: this.sessionConfig,
      collectionName: this.collectionName,
      scriptId: this.activeScript?.id ?? '',
      scriptName: this.activeScript?.name ?? '',
      currentItem,
      currentIndex: queueState?.currentIndex ?? 0,
      queueLength: queueState?.items.length ?? 0,
      groupIndex: this.activeGroupIndex,
      totalGroups: this.activeTotalGroups,
      hasNextGroup: this.activeGroupIndex >= 0 && this.activeGroupIndex + 1 < this.activeTotalGroups,
      hasPrevGroup: this.activeGroupIndex > 0,
      currentItemRepeat: queueState?.currentItemRepeat ?? 1,
      totalItemRepeats: queueState?.totalItemRepeats ?? 1,
      activeStepId: activeSeg?.stepId ?? null,
      activeStepKind: activeSeg?.stepKind ?? null,
      activeStepLabel: activeSeg?.stepLabel ?? '',
      activeDisplayText: activeSeg?.displayText ?? '',
      activeSteps,
      activeSegmentIndex: this.segmentIndex,
      totalSegments: this.segments.length,
      loopMode: this.loopMode,
      globalRate: this.globalRate,
      blindMode: this.blindMode,
      isBlindTemporarilyRevealed: this.isBlindTemporarilyRevealed,
      audioSource: this.audioSource,
      activeHostName: this.activeHostName,
      lastError: this.lastError,
    };
  }

  private resolveSessionUsVoice(voices: VoiceSettings, overrideVoiceId?: string): string {
    const requested = (overrideVoiceId ?? this.sessionConfig?.usVoiceId)?.trim();
    if (voices.engine === 'kokoro') {
      if (requested && /^[ab][fm]_/i.test(requested)) return requested;
      return voices.kokoroVoice || 'af_heart';
    }
    if (voices.engine === 'openai' && voices.openai.apiKey.trim()) {
      if (requested && !requested.startsWith('en-') && !/^[ab][fm]_/i.test(requested)) {
        return requested;
      }
      return voices.openai.voice || 'coral';
    }
    if (requested && requested.startsWith('en-')) return requested;
    return voices.enUsVoice;
  }

  private startWholeGroupSilentPrefetch(): void {
    if (!this.scheduler || !this.activeScript || this.isPreview) return;
    const appSettings = this.settings.get();
    const chosenUsVoice = this.resolveSessionUsVoice(appSettings.voices);
    const currentPrefetchEpoch = ++this.prefetchEpoch;

    const queueItems = this.scheduler.getState().items;
    const currentIndex = this.scheduler.getState().currentIndex;
    // Silently pre-cache the rest of this group (capped at 60 items so giant "all" queues stay light)
    const remaining = [
      ...queueItems.slice(currentIndex + 1),
      ...queueItems.slice(0, currentIndex),
    ].slice(0, 60);

    const allSegments: AudioSegment[] = [];
    for (const item of remaining) {
      allSegments.push(
        ...compileStudyItem(item, this.activeScript, this.globalRate, appSettings.voices, chosenUsVoice),
      );
    }

    this.audioService.prefetchSegments(
      allSegments,
      2,
      () => this.prefetchEpoch === currentPrefetchEpoch,
    );
  }

  async warmupGroup(config: ListeningSessionConfig): Promise<WarmupProgress> {
    const currentWarmupEpoch = ++this.warmupEpoch;
    const isGlobalDue = config.collectionId === ALL_DUE_COLLECTION_ID;
    const sourceItems = isGlobalDue
      ? this.wordbooks.listAllDueItems()
      : this.wordbooks.listItems(config.collectionId, config.filter);

    if (sourceItems.length === 0) {
      throw new Error('当前筛选条件下没有可预热的单词');
    }

    const script = this.scripts.get(config.scriptId) ?? this.scripts.list()[0];
    if (!script) {
      throw new Error('找不到可用的播报模板');
    }

    const appSettings = this.settings.get();
    this.audioService.updateVoiceSettings(appSettings.voices);

    const scheduler = new QueueScheduler(sourceItems, config);
    const groupItems = scheduler.getState().items.slice(0, 100);
    const chosenUsVoice = this.resolveSessionUsVoice(appSettings.voices, config.usVoiceId);
    const rate = config.globalRate || 1.0;

    const compiled = groupItems.map((item) => ({
      term: isWordStudyItem(item) ? item.payload.term : item.id,
      segments: compileStudyItem(item, script, rate, appSettings.voices, chosenUsVoice),
    }));

    return this.audioService.warmupGroupItems(
      compiled,
      (progress) => {
        this.windowManager.broadcastToAll(IPC_CHANNELS.AUDIO_WARMUP_PROGRESS, progress);
      },
      () => this.warmupEpoch !== currentWarmupEpoch,
    );
  }

  cancelWarmup(): void {
    this.warmupEpoch += 1;
  }

  async previewVoice(req: VoicePreviewRequest): Promise<VoicePreviewResult> {
    this.stopInternal(true);
    const appSettings = this.settings.get();
    this.audioService.updateVoiceSettings(appSettings.voices);

    const previewEpoch = ++this.epoch;
    await this.windowManager.ensureAudioHostReady();
    const resolved = await this.audioService.resolveVoicePreview(req);
    const voiceName = findVoiceDisplayName(req.voice);

    if (previewEpoch !== this.epoch) {
      return { source: resolved.source, voiceName };
    }

    await this.windowManager.sendToAudioHost(IPC_CHANNELS.AUDIO_PLAY_SEGMENT, {
      epoch: previewEpoch,
      segmentId: `voice-preview-${Date.now()}`,
      audioUrl: this.audioService.buildMediaUrl(resolved.fileName),
      playbackRate: 1.0,
    });

    return { source: resolved.source, voiceName };
  }

  private emitSnapshot(): void {
    const snap = this.getSnapshot();
    this.windowManager.setPlaybackPlayingState(snap.status === 'playing' || snap.status === 'loading');
    this.windowManager.broadcastToAll(IPC_CHANNELS.PLAYBACK_SNAPSHOT_UPDATED, snap);
  }

  private clearSilenceTimer(): void {
    if (this.silenceTimer) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }
    this.silenceDeadline = 0;
    this.silenceRemainingMs = 0;
    this.pausedInSilence = false;
  }

  async startSession(config: ListeningSessionConfig, openFloating = true): Promise<PlaybackSnapshot> {
    // Preempt any foreground warmup immediately so playback starts with zero queue wait
    this.cancelWarmup();
    this.stopInternal(false);

    const isGlobalDue = config.collectionId === ALL_DUE_COLLECTION_ID;
    let collectionName = '今日到期复习';
    let collectionKind: 'wordbook' | 'media_pack' = 'wordbook';
    let items: StudyItem[];

    if (isGlobalDue) {
      items = this.wordbooks.listAllDueItems();
      if (items.length === 0) {
        throw new Error('太棒了！今日到期复习词汇已全部清零');
      }
    } else {
      const collection = this.wordbooks.getCollection(config.collectionId);
      if (!collection) {
        throw new Error('找不到所选词库或视频精听包');
      }
      collectionName = collection.name;
      collectionKind = collection.kind;
      items = this.wordbooks.listItems(config.collectionId, config.filter);
      if (items.length === 0) {
        throw new Error(
          collectionKind === 'media_pack'
            ? '当前筛选条件下没有可播放的视频句子'
            : '当前筛选条件下没有可练习的单词',
        );
      }
    }

    const expectedItemType = collectionKind === 'media_pack' ? 'chunk' : 'word';
    const allScripts = this.scripts.list();
    let script = this.scripts.get(config.scriptId);
    if (!script || script.itemType !== expectedItemType) {
      const appSettings = this.settings.get();
      const preferredId =
        expectedItemType === 'chunk'
          ? appSettings.media.defaultChunkScriptId
          : appSettings.defaultScriptId;
      script =
        allScripts.find((s) => s.id === preferredId && s.itemType === expectedItemType) ??
        allScripts.find((s) => s.itemType === expectedItemType) ??
        allScripts[0] ??
        null;
    }
    if (!script) {
      throw new Error('找不到可用的播报模板');
    }

    let safeGroupIndex = -1;
    let totalGroups = 0;
    if (config.order === 'sequential' && config.batchSize !== 'all' && config.batchSize > 0) {
      totalGroups = Math.max(1, Math.ceil(items.length / config.batchSize));
      safeGroupIndex = Math.max(0, Math.min(totalGroups - 1, Math.floor(config.groupIndex ?? 0)));
    }

    const normalizedConfig: ListeningSessionConfig = {
      ...config,
      scriptId: script.id,
      groupIndex: safeGroupIndex >= 0 ? safeGroupIndex : undefined,
    };

    this.isPreview = false;
    this.sessionConfig = normalizedConfig;
    this.collectionName = collectionName;
    this.activeScript = script;
    this.activeGroupIndex = safeGroupIndex;
    this.activeTotalGroups = totalGroups;
    this.globalRate = config.globalRate || 1.0;
    this.loopMode = config.loopMode;
    this.blindMode = config.blindMode;
    this.isBlindTemporarilyRevealed = false;
    this.lastError = null;
    this.scheduler = new QueueScheduler(items, normalizedConfig);

    // Remember user's last practice config & per-collection group cursor
    if (!isGlobalDue) {
      this.settings.update({ lastSessionConfig: normalizedConfig });
      if (safeGroupIndex >= 0 && config.filter === 'all') {
        this.wordbooks.setCollectionGroupIndex(config.collectionId, safeGroupIndex);
      }
    }

    if (openFloating) {
      await this.windowManager.showFloating();
    } else {
      await this.windowManager.ensureAudioHostReady();
    }

    await this.playCurrentItemFromStart();
    // Kick off silent background pre-caching for the entire remaining group
    this.startWholeGroupSilentPrefetch();
    return this.getSnapshot();
  }

  async nextGroup(): Promise<PlaybackSnapshot | null> {
    if (!this.sessionConfig || this.activeGroupIndex < 0) return null;
    if (this.activeGroupIndex + 1 >= this.activeTotalGroups) return null;
    return this.startSession(
      { ...this.sessionConfig, groupIndex: this.activeGroupIndex + 1 },
      false,
    );
  }

  async prevGroup(): Promise<PlaybackSnapshot | null> {
    if (!this.sessionConfig || this.activeGroupIndex <= 0) return null;
    return this.startSession(
      { ...this.sessionConfig, groupIndex: this.activeGroupIndex - 1 },
      false,
    );
  }

  async quickResumeLast(openFloating = true): Promise<PlaybackSnapshot> {
    const appSettings = this.settings.get();
    const collections = this.wordbooks.listCollections();
    const scripts = this.scripts.list();
    if (collections.length === 0 || scripts.length === 0) {
      throw new Error('暂无可用词库或播报模板');
    }

    const saved = appSettings.lastSessionConfig;
    const targetCol =
      (saved && collections.find((c) => c.id === saved.collectionId)) ?? collections[0];
    const targetScript =
      (saved && scripts.find((s) => s.id === saved.scriptId)) ??
      scripts.find((s) => s.id === appSettings.defaultScriptId) ??
      scripts[0];

    let filter = saved?.filter ?? 'all';
    const filteredItems = this.wordbooks.listItems(targetCol.id, filter);
    if (filteredItems.length === 0) {
      filter = 'all';
    }

    const config: ListeningSessionConfig = {
      collectionId: targetCol.id,
      filter,
      batchSize: saved?.batchSize ?? appSettings.defaultBatchSize,
      groupIndex: saved?.groupIndex ?? targetCol.currentGroupIndex,
      usVoiceId: saved?.usVoiceId,
      order: saved?.order ?? 'sequential',
      loopMode: saved?.loopMode ?? 'loop_list',
      repeatPerItem: saved?.repeatPerItem ?? appSettings.defaultRepeatPerItem,
      scriptId: targetScript.id,
      globalRate: saved?.globalRate ?? 1.0,
      hardWordBoost: saved?.hardWordBoost ?? true,
      blindMode: saved?.blindMode ?? true,
      removeKnownFromLoop: saved?.removeKnownFromLoop ?? true,
    };

    return this.startSession(config, openFloating);
  }

  async onScriptUpdated(updated: PlaybackScript): Promise<void> {
    if (this.activeScript && this.activeScript.id === updated.id) {
      this.activeScript = updated;
      if (this.status === 'playing' || this.status === 'loading') {
        await this.playCurrentItemFromStart();
      } else {
        this.emitSnapshot();
      }
    }
  }

  async previewScript(steps: PlaybackStep[], sampleWord?: WordItemPayload): Promise<void> {
    this.stopInternal(false);

    const now = Date.now();
    const previewItem: StudyItem = {
      id: 'preview-word',
      collectionId: 'preview',
      itemType: 'word',
      payload: sampleWord ?? DEFAULT_PREVIEW_WORD,
      masteryStatus: 'learning',
      isStarred: false,
      listenCount: 0,
      hardCount: 0,
      reviewStage: 0,
      nextReviewAt: null,
      lastListenedAt: null,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    };

    const tempScript: PlaybackScript = {
      id: 'preview-script',
      name: '播报编排试听',
      description: '',
      itemType: 'word',
      isBuiltin: false,
      steps,
      createdAt: now,
      updatedAt: now,
    };

    this.isPreview = true;
    this.sessionConfig = null;
    this.collectionName = '播报试听';
    this.activeScript = tempScript;
    this.globalRate = 1.0;
    this.loopMode = 'once';
    this.blindMode = false;
    this.isBlindTemporarilyRevealed = false;
    this.lastError = null;
    this.scheduler = new QueueScheduler([previewItem], {
      batchSize: 1,
      order: 'sequential',
      loopMode: 'once',
      repeatPerItem: 1,
      hardWordBoost: false,
      removeKnownFromLoop: false,
    });

    await this.windowManager.ensureAudioHostReady();
    await this.playCurrentItemFromStart();
  }

  async togglePlay(): Promise<void> {
    if (this.status === 'playing' || this.status === 'loading') {
      await this.pause();
    } else if (this.status === 'paused') {
      await this.resume();
    } else if (this.status === 'finished' && this.scheduler) {
      this.scheduler.replayCurrentItem();
      await this.playCurrentItemFromStart();
    } else if (this.status === 'idle') {
      await this.quickResumeLast(true);
    }
  }

  async pause(): Promise<void> {
    if (this.status !== 'playing' && this.status !== 'loading') return;
    this.status = 'paused';

    if (this.silenceTimer) {
      this.silenceRemainingMs = Math.max(50, this.silenceDeadline - Date.now());
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
      this.pausedInSilence = true;
    } else {
      await this.windowManager.sendToAudioHost(IPC_CHANNELS.AUDIO_PAUSE);
    }

    this.emitSnapshot();
  }

  async resume(): Promise<void> {
    if (this.status !== 'paused') return;
    this.status = 'playing';
    this.emitSnapshot();

    if (this.pausedInSilence) {
      const remaining = Math.max(50, this.silenceRemainingMs);
      const currentEpoch = this.epoch;
      this.pausedInSilence = false;
      this.silenceDeadline = Date.now() + remaining;
      this.silenceTimer = setTimeout(() => {
        if (this.epoch !== currentEpoch) return;
        this.silenceTimer = null;
        void this.advanceSegment(currentEpoch);
      }, remaining);
    } else {
      await this.windowManager.sendToAudioHost(IPC_CHANNELS.AUDIO_RESUME);
    }
  }

  async stop(): Promise<void> {
    this.stopInternal(true);
  }

  private stopInternal(emit: boolean): void {
    this.epoch += 1;
    this.prefetchEpoch += 1;
    this.clearSilenceTimer();
    this.status = 'idle';
    this.segments = [];
    this.segmentIndex = 0;
    this.audioSource = null;
    this.lastError = null;
    void this.windowManager.sendToAudioHost(IPC_CHANNELS.AUDIO_STOP);
    if (emit) this.emitSnapshot();
  }

  async next(): Promise<void> {
    if (!this.scheduler) return;
    this.isBlindTemporarilyRevealed = false;
    const item = this.scheduler.nextItem();
    if (!item) return;
    await this.playCurrentItemFromStart();
  }

  async prev(): Promise<void> {
    if (!this.scheduler) return;
    this.isBlindTemporarilyRevealed = false;
    const item = this.scheduler.prevItem();
    if (!item) return;
    await this.playCurrentItemFromStart();
  }

  async replayItem(): Promise<void> {
    if (!this.scheduler) return;
    const item = this.scheduler.replayCurrentItem();
    if (!item) return;
    await this.playCurrentItemFromStart();
  }

  setLoopMode(mode: LoopMode): void {
    this.loopMode = mode;
    if (this.sessionConfig) this.sessionConfig.loopMode = mode;
    this.scheduler?.setLoopMode(mode);
    this.emitSnapshot();
  }

  async setRate(rate: number): Promise<void> {
    const clamped = Math.max(0.6, Math.min(1.5, Number(rate.toFixed(2))));
    this.globalRate = clamped;
    if (this.sessionConfig) this.sessionConfig.globalRate = clamped;

    const activeSeg = this.segments[this.segmentIndex];
    if (activeSeg && (activeSeg.kind === 'tts' || activeSeg.kind === 'media_slice')) {
      const step = this.activeScript?.steps.find((s) => s.id === activeSeg.stepId);
      const effectiveRate = Math.max(0.5, Math.min(2.0, Number(((step?.rate ?? 1.0) * clamped).toFixed(2))));
      await this.windowManager.sendToAudioHost(IPC_CHANNELS.AUDIO_SET_RATE, effectiveRate);
    }
    this.emitSnapshot();
  }

  async switchScript(scriptId: string): Promise<void> {
    const nextScript = this.scripts.get(scriptId);
    if (!nextScript) return;
    this.activeScript = nextScript;
    if (this.sessionConfig) this.sessionConfig.scriptId = nextScript.id;

    if (this.scheduler && this.scheduler.getCurrentItem()) {
      await this.playCurrentItemFromStart();
      this.startWholeGroupSilentPrefetch();
    } else {
      this.emitSnapshot();
    }
  }

  setBlindMode(enabled: boolean): void {
    this.blindMode = enabled;
    this.isBlindTemporarilyRevealed = false;
    if (this.sessionConfig) this.sessionConfig.blindMode = enabled;
    this.emitSnapshot();
  }

  toggleBlindRevealOrMode(): void {
    if (!this.blindMode) {
      this.setBlindMode(true);
      return;
    }
    this.isBlindTemporarilyRevealed = !this.isBlindTemporarilyRevealed;
    this.emitSnapshot();
  }

  async markCurrent(patch: { masteryStatus?: MasteryStatus; isStarred?: boolean }): Promise<void> {
    const current = this.scheduler?.getCurrentItem();
    if (!current || this.isPreview) return;

    const updated = this.wordbooks.updateMastery(current.id, patch);
    this.scheduler?.updateItemInQueue(updated);

    if (patch.masteryStatus === 'hard') {
      this.scheduler?.applyHardWordBoost(updated);
      this.emitSnapshot();
      return;
    }

    if (patch.masteryStatus === 'known' && this.sessionConfig?.removeKnownFromLoop) {
      const next = this.scheduler?.removeItemFromQueue(updated.id) ?? null;
      if (!next) {
        this.epoch += 1;
        this.clearSilenceTimer();
        await this.windowManager.sendToAudioHost(IPC_CHANNELS.AUDIO_STOP);
        this.status = 'finished';
        this.emitSnapshot();
      } else {
        await this.playCurrentItemFromStart();
      }
      return;
    }

    this.emitSnapshot();
  }

  async toggleCurrentHard(): Promise<void> {
    const current = this.scheduler?.getCurrentItem();
    if (!current || this.isPreview) return;
    const nextStatus: MasteryStatus = current.masteryStatus === 'hard' ? 'learning' : 'hard';
    await this.markCurrent({ masteryStatus: nextStatus });
  }

  onAudioSegmentEnded(epoch: number, _segmentId: string): void {
    if (epoch !== this.epoch || this.status === 'paused' || this.status === 'idle') return;
    void this.advanceSegment(epoch);
  }

  onAudioSegmentError(epoch: number, _segmentId: string, message: string): void {
    if (epoch !== this.epoch || this.status === 'paused' || this.status === 'idle') return;
    this.lastError = message;
    this.emitSnapshot();
    setTimeout(() => {
      if (epoch !== this.epoch) return;
      void this.advanceSegment(epoch);
    }, 350);
  }

  private async playCurrentItemFromStart(): Promise<void> {
    if (!this.scheduler || !this.activeScript) return;
    const item = this.scheduler.getCurrentItem();
    if (!item) {
      this.status = 'finished';
      this.emitSnapshot();
      return;
    }

    this.epoch += 1;
    const currentEpoch = this.epoch;
    this.clearSilenceTimer();
    await this.windowManager.sendToAudioHost(IPC_CHANNELS.AUDIO_STOP);

    const appSettings = this.settings.get();
    this.audioService.updateVoiceSettings(appSettings.voices);

    const chosenUsVoice = this.resolveSessionUsVoice(appSettings.voices);

    this.segments = compileStudyItem(
      item,
      this.activeScript,
      this.globalRate,
      appSettings.voices,
      chosenUsVoice,
    );
    this.segmentIndex = 0;
    this.lastError = null;
    this.activeHostName = findVoiceDisplayName(chosenUsVoice);

    if (!this.isPreview) {
      const updated = this.wordbooks.recordListen(item.id);
      if (updated) this.scheduler.updateItemInQueue(updated);
    }

    await this.playSegmentAt(currentEpoch, 0);
  }

  private async playSegmentAt(currentEpoch: number, idx: number): Promise<void> {
    if (currentEpoch !== this.epoch) return;
    const seg = this.segments[idx];
    if (!seg) {
      await this.handlePassCompleted(currentEpoch);
      return;
    }

    this.segmentIndex = idx;

    if (seg.kind === 'silence') {
      const durationMs = Math.max(50, seg.durationMs ?? 500);
      this.status = 'playing';
      this.audioSource = 'silence';
      this.emitSnapshot();

      this.silenceDeadline = Date.now() + durationMs;
      this.silenceTimer = setTimeout(() => {
        if (this.epoch !== currentEpoch) return;
        this.silenceTimer = null;
        void this.advanceSegment(currentEpoch);
      }, durationMs);
      return;
    }

    if (seg.kind === 'media_slice') {
      if (!seg.mediaSourceId || seg.startMs === undefined || seg.endMs === undefined) {
        void this.advanceSegment(currentEpoch);
        return;
      }
      this.status = 'playing';
      this.audioSource = 'media-slice';
      this.activeHostName = '视频原声';
      this.lastError = null;
      this.emitSnapshot();

      await this.windowManager.sendToAudioHost(IPC_CHANNELS.AUDIO_PLAY_SEGMENT, {
        epoch: currentEpoch,
        segmentId: seg.id,
        audioUrl: `els-media://audio/${encodeURIComponent(seg.mediaSourceId)}`,
        playbackRate: seg.rate,
        startMs: seg.startMs,
        endMs: seg.endMs,
      });
      return;
    }

    this.status = 'loading';
    this.emitSnapshot();

    try {
      const resolved = await this.audioService.resolveTtsSegment(seg);
      if (currentEpoch !== this.epoch) return;

      this.status = 'playing';
      this.audioSource = resolved.source;
      const isFastZh = seg.language === 'zh-CN' && this.settings.get().voices.engine === 'kokoro';
      const actualProvider = resolved.provider ?? resolved.source;
      this.activeHostName = isFastZh
        ? '中文'
        : actualProvider === 'human-dict'
          ? '词典录音'
          : actualProvider === 'macos-say'
            ? '离线兜底'
            : seg.voice
              ? findVoiceDisplayName(seg.voice)
              : '';
      this.lastError = null;
      this.emitSnapshot();

      await this.windowManager.sendToAudioHost(IPC_CHANNELS.AUDIO_PLAY_SEGMENT, {
        epoch: currentEpoch,
        segmentId: seg.id,
        audioUrl: this.audioService.buildMediaUrl(resolved.fileName),
        // When neural TTS already synthesized at the exact target rate, play at 1.0x for zero DSP distortion!
        playbackRate: resolved.nativeRateApplied ? 1.0 : seg.rate,
      });
    } catch (err) {
      if (currentEpoch !== this.epoch) return;
      this.lastError = `语音生成失败: ${(err as Error).message}`;
      this.emitSnapshot();
      setTimeout(() => {
        if (currentEpoch !== this.epoch) return;
        void this.advanceSegment(currentEpoch);
      }, 500);
    }
  }

  private async advanceSegment(currentEpoch: number): Promise<void> {
    if (currentEpoch !== this.epoch) return;
    if (this.segmentIndex + 1 < this.segments.length) {
      await this.playSegmentAt(currentEpoch, this.segmentIndex + 1);
    } else {
      await this.handlePassCompleted(currentEpoch);
    }
  }

  private async handlePassCompleted(currentEpoch: number): Promise<void> {
    if (currentEpoch !== this.epoch || !this.scheduler) return;
    const nextItem = this.scheduler.advanceAfterPassCompleted();
    if (!nextItem) {
      this.status = 'finished';
      this.audioSource = null;
      this.emitSnapshot();
      return;
    }
    this.isBlindTemporarilyRevealed = false;
    await this.playCurrentItemFromStart();
  }
}
