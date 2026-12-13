import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookPlus,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  Film,
  FolderUp,
  Headphones,
  Loader2,
  Merge,
  Music,
  Pause,
  PictureInPicture2,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Save,
  Search,
  Settings,
  SkipBack,
  SkipForward,
  Sparkles,
  Star,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type {
  ChunkItemPayload,
  ChunkStudyItem,
  CollectionWithStats,
  MasteryStatus,
  WordItemPayload,
} from '@shared/models/study-item';
import type { SessionFilter } from '@shared/models/session';
import type { AppSettings } from '@shared/models/settings';
import {
  WHISPER_MODELS,
  type MediaSource,
  type MediaTaskProgress,
  type WhisperModelId,
  type WhisperRuntimeStatus,
} from '@shared/models/media';
import { formatMsDisplay } from '@shared/engine/subtitle-parser';

type PlayMode = 'loop_sentence' | 'pause_after' | 'continuous';
type SubtitleViewMode = 'bilingual' | 'en_only' | 'blind';

const SPEED_PRESETS = [0.65, 0.75, 0.85, 1.0, 1.15, 1.25];

const FILTER_TABS: Array<{ key: SessionFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'hard', label: '模糊' },
  { key: 'starred', label: '收藏' },
  { key: 'unmastered', label: '未懂' },
];

interface VideoWorkbenchPageProps {
  onGoToSettings: () => void;
}

interface WordPopupState {
  clickedWord: string;
  sentence: string;
  loadingAi: boolean;
  saving: boolean;
  saved: boolean;
  error: string | null;
  targetCollectionId: string;
  form: WordItemPayload;
}

function tokenizeSentenceWords(text: string): Array<{ text: string; isWord: boolean; clean: string }> {
  const parts = text.split(/([A-Za-z]+(?:['’-][A-Za-z]+)*)/g);
  return parts
    .filter((p) => p.length > 0)
    .map((p) => {
      const isWord = /^[A-Za-z]+(?:['’-][A-Za-z]+)*$/.test(p);
      return { text: p, isWord, clean: p.replace(/^['’-]+|['’-]+$/g, '') };
    });
}

export const VideoWorkbenchPage: React.FC<VideoWorkbenchPageProps> = ({ onGoToSettings }) => {
  const [sources, setSources] = useState<MediaSource[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>('');
  const [sentences, setSentences] = useState<ChunkStudyItem[]>([]);
  const [filter, setFilter] = useState<SessionFilter>('all');
  const [search, setSearch] = useState('');

  const [whisperStatus, setWhisperStatus] = useState<WhisperRuntimeStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [wordbooks, setWordbooks] = useState<CollectionWithStats[]>([]);

  // Player state
  const mediaRef = useRef<HTMLVideoElement | null>(null);
  const sentenceRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const loopDelayTimerRef = useRef<number | null>(null);

  const [activeSentenceId, setActiveSentenceId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [mediaDurationMs, setMediaDurationMs] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [playMode, setPlayMode] = useState<PlayMode>('loop_sentence');
  const [subtitleMode, setSubtitleMode] = useState<SubtitleViewMode>('bilingual');
  const [blindPeek, setBlindPeek] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // Task progress & notices
  const [taskProgress, setTaskProgress] = useState<MediaTaskProgress | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Modals & editors
  const [whisperSetupOpen, setWhisperSetupOpen] = useState(false);
  const [editingSentence, setEditingSentence] = useState<{
    id: string;
    transcript: string;
    translationZh: string;
    linkingNotesText: string;
    startMs: number;
    endMs: number;
  } | null>(null);
  const [wordPopup, setWordPopup] = useState<WordPopupState | null>(null);

  const selectedSource = useMemo(
    () => sources.find((s) => s.id === selectedSourceId) ?? null,
    [sources, selectedSourceId],
  );

  const visibleSentences = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sentences.filter((s) => {
      if (filter === 'hard' && s.masteryStatus !== 'hard') return false;
      if (filter === 'starred' && !s.isStarred) return false;
      if (filter === 'unmastered' && s.masteryStatus === 'known') return false;
      if (!q) return true;
      return (
        s.payload.transcript.toLowerCase().includes(q) ||
        (s.payload.translationZh ?? '').toLowerCase().includes(q) ||
        s.payload.linkingNotes.some((n) => n.toLowerCase().includes(q))
      );
    });
  }, [sentences, filter, search]);

  const activeSentenceIndex = useMemo(
    () => sentences.findIndex((s) => s.id === activeSentenceId),
    [sentences, activeSentenceId],
  );

  const activeSentence = activeSentenceIndex >= 0 ? sentences[activeSentenceIndex] : sentences[0] ?? null;

  const showToast = useCallback((kind: 'ok' | 'error', text: string) => {
    setNotice({ kind, text });
  }, []);

  const refreshSources = useCallback(
    async (focusId?: string) => {
      const list = await window.elsApi.media.listSources();
      setSources(list);
      const nextId = focusId || selectedSourceId || list[0]?.id || '';
      if (nextId && list.some((s) => s.id === nextId)) {
        setSelectedSourceId(nextId);
      } else if (list[0]) {
        setSelectedSourceId(list[0].id);
      } else {
        setSelectedSourceId('');
      }
    },
    [selectedSourceId],
  );

  const refreshSentences = useCallback(async (sourceId: string) => {
    if (!sourceId) {
      setSentences([]);
      setActiveSentenceId(null);
      return;
    }
    const list = await window.elsApi.media.listSentences(sourceId, 'all');
    setSentences(list);
    setActiveSentenceId((prev) => (prev && list.some((s) => s.id === prev) ? prev : list[0]?.id ?? null));
  }, []);

  useEffect(() => {
    void refreshSources();
    void window.elsApi.media.getWhisperStatus().then(setWhisperStatus);
    void window.elsApi.settings.get().then(setSettings);
    void window.elsApi.wordbooks.list('wordbook').then(setWordbooks);

    const unsub = window.elsApi.media.onTaskProgress((progress) => {
      setTaskProgress(progress);
      if (progress.done && !progress.error) {
        void window.elsApi.media.getWhisperStatus().then(setWhisperStatus);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (loopDelayTimerRef.current) {
      window.clearTimeout(loopDelayTimerRef.current);
      loopDelayTimerRef.current = null;
    }
    setIsPlaying(false);
    setCurrentTimeMs(0);
    setMediaDurationMs(selectedSource?.durationMs ?? 0);
    setWordPopup(null);
    if (selectedSourceId) {
      void refreshSentences(selectedSourceId);
    } else {
      setSentences([]);
      setActiveSentenceId(null);
    }
  }, [selectedSourceId]);

  // Apply playbackRate & pitch preservation
  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;
    el.playbackRate = playbackRate;
    (el as HTMLVideoElement & { preservesPitch?: boolean }).preservesPitch = true;
  }, [playbackRate, selectedSourceId]);

  const clearLoopDelay = (): void => {
    if (loopDelayTimerRef.current) {
      window.clearTimeout(loopDelayTimerRef.current);
      loopDelayTimerRef.current = null;
    }
  };

  const playSentence = useCallback(
    (sentence: ChunkStudyItem, autoPlay = true) => {
      clearLoopDelay();
      setActiveSentenceId(sentence.id);
      setBlindPeek(false);
      const el = mediaRef.current;
      if (!el) return;
      el.currentTime = Math.max(0, sentence.payload.startMs / 1000);
      setCurrentTimeMs(sentence.payload.startMs);
      el.playbackRate = playbackRate;
      (el as HTMLVideoElement & { preservesPitch?: boolean }).preservesPitch = true;
      if (autoPlay) {
        void el.play().catch(() => {
          // Ignore autoplay error if media is still loading
        });
      }
    },
    [playbackRate],
  );

  const togglePlayPause = useCallback(() => {
    clearLoopDelay();
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      if (activeSentence) {
        const curMs = el.currentTime * 1000;
        if (
          playMode !== 'continuous' &&
          (curMs < activeSentence.payload.startMs - 150 || curMs >= activeSentence.payload.endMs - 40)
        ) {
          el.currentTime = Math.max(0, activeSentence.payload.startMs / 1000);
        }
      }
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [activeSentence, playMode]);

  const goPrevSentence = useCallback(() => {
    if (sentences.length === 0) return;
    const idx = activeSentenceIndex >= 0 ? activeSentenceIndex : 0;
    const prevIdx = Math.max(0, idx - 1);
    playSentence(sentences[prevIdx], true);
  }, [sentences, activeSentenceIndex, playSentence]);

  const goNextSentence = useCallback(() => {
    if (sentences.length === 0) return;
    const idx = activeSentenceIndex >= 0 ? activeSentenceIndex : -1;
    const nextIdx = Math.min(sentences.length - 1, idx + 1);
    playSentence(sentences[nextIdx], true);
  }, [sentences, activeSentenceIndex, playSentence]);

  const replayCurrentSentence = useCallback(() => {
    if (!activeSentence) return;
    playSentence(activeSentence, true);
  }, [activeSentence, playSentence]);

  // High-precision 60Hz requestAnimationFrame monitor for millisecond-accurate sentence A-B bounds
  useEffect(() => {
    let rafId: number | null = null;

    const tick = (): void => {
      const el = mediaRef.current;
      if (el && !el.paused) {
        const nowMs = Math.round(el.currentTime * 1000);
        setCurrentTimeMs(nowMs);

        if (playMode === 'continuous') {
          const hit = sentences.find((s) => nowMs >= s.payload.startMs && nowMs <= s.payload.endMs);
          if (hit && hit.id !== activeSentenceId) {
            setActiveSentenceId(hit.id);
          }
        } else if (activeSentence && nowMs >= activeSentence.payload.endMs - 18) {
          if (playMode === 'loop_sentence') {
            el.pause();
            clearLoopDelay();
            const targetStartSec = Math.max(0, activeSentence.payload.startMs / 1000);
            loopDelayTimerRef.current = window.setTimeout(() => {
              loopDelayTimerRef.current = null;
              const videoEl = mediaRef.current;
              if (!videoEl) return;
              videoEl.currentTime = targetStartSec;
              void videoEl.play().catch(() => {});
            }, 420);
          } else if (playMode === 'pause_after') {
            el.pause();
          }
        }
      }

      if (isPlaying) {
        rafId = requestAnimationFrame(tick);
      }
    };

    if (isPlaying) {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [isPlaying, playMode, activeSentence, activeSentenceId, sentences]);

  // Auto-scroll active sentence smoothly into view
  useEffect(() => {
    if (!activeSentenceId) return;
    const node = sentenceRowRefs.current.get(activeSentenceId);
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeSentenceId]);

  const handleMarkSentence = useCallback(
    async (item: ChunkStudyItem, patch: { masteryStatus?: MasteryStatus; isStarred?: boolean }) => {
      const updated = (await window.elsApi.wordbooks.updateMastery(item.id, patch)) as ChunkStudyItem;
      setSentences((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
      if (selectedSourceId) {
        void refreshSources(selectedSourceId);
      }
    },
    [selectedSourceId, refreshSources],
  );

  // Workbench keyboard shortcuts (Space, Left/Right, R, L, B, M, K, S)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (editingSentence || whisperSetupOpen) return;
      if (!selectedSource) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        goPrevSentence();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        goNextSentence();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        replayCurrentSentence();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setPlayMode((m) => (m === 'loop_sentence' ? 'pause_after' : 'loop_sentence'));
      } else if (e.key === 'b' || e.key === 'B') {
        e.preventDefault();
        if (subtitleMode === 'blind') {
          setBlindPeek((p) => !p);
        } else {
          setSubtitleMode('blind');
          setBlindPeek(false);
        }
      } else if ((e.key === 'm' || e.key === 'M') && activeSentence) {
        e.preventDefault();
        void handleMarkSentence(activeSentence, {
          masteryStatus: activeSentence.masteryStatus === 'hard' ? 'learning' : 'hard',
        });
      } else if ((e.key === 'k' || e.key === 'K') && activeSentence) {
        e.preventDefault();
        void handleMarkSentence(activeSentence, {
          masteryStatus: activeSentence.masteryStatus === 'known' ? 'learning' : 'known',
        });
      } else if ((e.key === 's' || e.key === 'S') && activeSentence) {
        e.preventDefault();
        void handleMarkSentence(activeSentence, { isStarred: !activeSentence.isStarred });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selectedSource,
    editingSentence,
    whisperSetupOpen,
    togglePlayPause,
    goPrevSentence,
    goNextSentence,
    replayCurrentSentence,
    subtitleMode,
    activeSentence,
    handleMarkSentence,
  ]);

  const handleImportFilePath = async (filePath: string): Promise<void> => {
    setBusyAction('import');
    setNotice(null);
    try {
      const created = await window.elsApi.media.importMedia({ filePath });
      await refreshSources(created.id);
      await refreshSentences(created.id);
      showToast(
        'ok',
        created.sentenceCount > 0
          ? `已导入「${created.title}」并自动匹配同名字幕（${created.sentenceCount} 句），已永久保存在本地`
          : `已导入「${created.title}」，现在可以点击「本地 Whisper 识别」或「导入字幕」生成逐句时间轴`,
      );
    } catch (err) {
      showToast('error', `导入失败：${(err as Error).message}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handlePickMedia = async (): Promise<void> => {
    const filePath = await window.elsApi.media.pickMediaFile();
    if (!filePath) return;
    await handleImportFilePath(filePath);
  };

  const handleDropFile = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files) as Array<File & { path?: string }>;
    if (files.length === 0) return;

    const mediaFile = files.find((f) => /\.(mp4|mov|m4v|mkv|webm|m4a|mp3|wav|aac)$/i.test(f.name));
    const subFile = files.find((f) => /\.(srt|vtt)$/i.test(f.name));

    if (mediaFile?.path) {
      setBusyAction('import');
      setNotice(null);
      try {
        const created = await window.elsApi.media.importMedia({
          filePath: mediaFile.path,
          subtitlePath: subFile?.path,
        });
        await refreshSources(created.id);
        await refreshSentences(created.id);
        showToast('ok', `已导入「${created.title}」`);
      } catch (err) {
        showToast('error', `导入失败：${(err as Error).message}`);
      } finally {
        setBusyAction(null);
      }
      return;
    }

    if (subFile?.path && selectedSource) {
      await handleImportSubtitleFromPath(subFile.path);
    }
  };

  const handleImportSubtitleFromPath = async (subtitlePath: string): Promise<void> => {
    if (!selectedSource) return;
    setBusyAction('subtitle');
    setNotice(null);
    try {
      const res = await window.elsApi.media.importSubtitle({
        mediaSourceId: selectedSource.id,
        subtitlePath,
      });
      await refreshSources(res.source.id);
      await refreshSentences(res.source.id);
      showToast('ok', `已导入字幕并智能断句，共 ${res.sentenceCount} 句（已永久保存本地）`);
    } catch (err) {
      showToast('error', `字幕导入失败：${(err as Error).message}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handlePickSubtitle = async (): Promise<void> => {
    if (!selectedSource) return;
    const subPath = await window.elsApi.media.pickSubtitleFile();
    if (!subPath) return;
    await handleImportSubtitleFromPath(subPath);
  };

  const handleTranscribeLocalWhisper = async (): Promise<void> => {
    if (!selectedSource) return;
    const latestStatus = await window.elsApi.media.getWhisperStatus();
    setWhisperStatus(latestStatus);
    if (!latestStatus.binaryFound || !latestStatus.installedModels.includes(latestStatus.activeModel)) {
      setWhisperSetupOpen(true);
      return;
    }

    setBusyAction('transcribe-whisper');
    setNotice(null);
    try {
      const res = await window.elsApi.media.transcribe({
        mediaSourceId: selectedSource.id,
        engine: 'whisper-local',
        model: latestStatus.activeModel,
      });
      await refreshSources(res.source.id);
      await refreshSentences(res.source.id);
      showToast('ok', `本地 Whisper 识别完成，共 ${res.sentenceCount} 句，已永久保存本地，后续无需重复生成！`);
    } catch (err) {
      showToast('error', `本地 Whisper 识别失败：${(err as Error).message}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleTranscribeGemini = async (): Promise<void> => {
    if (!selectedSource) return;
    const currentSettings = await window.elsApi.settings.get();
    setSettings(currentSettings);
    if (!currentSettings.media.gemini.apiKey.trim()) {
      showToast('error', '请先在「偏好设置」填入免费的 Google AI Studio Gemini API Key');
      return;
    }

    setBusyAction('transcribe-gemini');
    setNotice(null);
    try {
      const res = await window.elsApi.media.transcribe({
        mediaSourceId: selectedSource.id,
        engine: 'gemini',
      });
      await refreshSources(res.source.id);
      await refreshSentences(res.source.id);
      showToast('ok', `Gemini 识别+翻译完成，共 ${res.sentenceCount} 句（已永久保存本地）`);
    } catch (err) {
      showToast('error', `Gemini 识别失败：${(err as Error).message}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleEnhanceGemini = async (): Promise<void> => {
    if (!selectedSource) return;
    const currentSettings = await window.elsApi.settings.get();
    setSettings(currentSettings);
    if (!currentSettings.media.gemini.apiKey.trim()) {
      showToast('error', '请先前往「偏好设置 → 视频精听引擎」填入免费的 Gemini API Key');
      return;
    }

    setBusyAction('enhance-gemini');
    setNotice(null);
    try {
      const res = await window.elsApi.media.enhanceWithGemini(selectedSource.id, false);
      await refreshSentences(selectedSource.id);
      showToast('ok', `已完成 ${res.updatedCount} 句的中文翻译与连读/弱读标注，已永久写入本地数据库！`);
    } catch (err) {
      showToast('error', `Gemini 翻译标注失败：${(err as Error).message}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstallWhisperBrew = async (): Promise<void> => {
    setBusyAction('install-whisper');
    setNotice(null);
    try {
      const nextStatus = await window.elsApi.media.installWhisperViaBrew();
      setWhisperStatus(nextStatus);
      showToast('ok', `whisper-cpp 安装成功！路径：${nextStatus.binaryPath}`);
    } catch (err) {
      showToast('error', `Homebrew 安装失败：${(err as Error).message}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadModel = async (modelId: WhisperModelId): Promise<void> => {
    setBusyAction(`download-${modelId}`);
    setNotice(null);
    try {
      const nextStatus = await window.elsApi.media.downloadWhisperModel(modelId);
      setWhisperStatus(nextStatus);
      showToast('ok', `模型 ${modelId} 已下载就绪，可 100% 离线使用！`);
    } catch (err) {
      showToast('error', `模型下载失败：${(err as Error).message}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleNudgeTime = async (
    item: ChunkStudyItem,
    edge: 'start' | 'end',
    deltaMs: number,
  ): Promise<void> => {
    const patch: Partial<ChunkItemPayload> =
      edge === 'start'
        ? { startMs: Math.max(0, item.payload.startMs + deltaMs) }
        : { endMs: Math.max(item.payload.startMs + 250, item.payload.endMs + deltaMs) };
    const updated = await window.elsApi.media.updateSentence(item.id, patch);
    setSentences((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
  };

  const handleSaveSentenceEdit = async (): Promise<void> => {
    if (!editingSentence) return;
    const linkingNotes = editingSentence.linkingNotesText
      .split(/\n|；|;/)
      .map((s) => s.trim())
      .filter(Boolean);
    const updated = await window.elsApi.media.updateSentence(editingSentence.id, {
      transcript: editingSentence.transcript,
      translationZh: editingSentence.translationZh,
      linkingNotes,
      startMs: editingSentence.startMs,
      endMs: editingSentence.endMs,
    });
    setSentences((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    setEditingSentence(null);
    showToast('ok', '句子修改已永久保存到本地');
  };

  const handleMergeWithNext = async (idx: number): Promise<void> => {
    const a = sentences[idx];
    const b = sentences[idx + 1];
    if (!a || !b || !selectedSource) return;
    const merged = await window.elsApi.media.mergeSentences(a.id, b.id);
    await refreshSentences(selectedSource.id);
    await refreshSources(selectedSource.id);
    setActiveSentenceId(merged.id);
    showToast('ok', '已合并为完整一句');
  };

  const handleDeleteSentence = async (itemId: string): Promise<void> => {
    if (!selectedSource) return;
    await window.elsApi.media.deleteSentence(itemId);
    await refreshSentences(selectedSource.id);
    await refreshSources(selectedSource.id);
  };

  const handleAddSliceAtPlayhead = async (): Promise<void> => {
    if (!selectedSource) return;
    const startMs = Math.max(0, currentTimeMs);
    const endMs = Math.min(
      mediaDurationMs > 0 ? mediaDurationMs : startMs + 4000,
      startMs + 4000,
    );
    const created = await window.elsApi.media.createSentence(selectedSource.id, {
      startMs,
      endMs: Math.max(startMs + 1000, endMs),
      transcript: '（双击编辑或在此填写该片段英文原文）',
      linkingNotes: [],
      tags: ['手动切片'],
    });
    await refreshSentences(selectedSource.id);
    await refreshSources(selectedSource.id);
    setActiveSentenceId(created.id);
    setEditingSentence({
      id: created.id,
      transcript: '',
      translationZh: '',
      linkingNotesText: '',
      startMs: created.payload.startMs,
      endMs: created.payload.endMs,
    });
  };

  const handlePushToFloating = async (pushFilter: SessionFilter): Promise<void> => {
    if (!selectedSource) return;
    // Pause local video player first so audio doesn't double up
    mediaRef.current?.pause();
    clearLoopDelay();

    try {
      const currentSettings = settings ?? (await window.elsApi.settings.get());
      await window.elsApi.playback.startSession(
        {
          collectionId: selectedSource.collectionId,
          filter: pushFilter,
          batchSize: 'all',
          order: 'sequential',
          loopMode: 'loop_list',
          repeatPerItem: 1,
          scriptId: currentSettings.media.defaultChunkScriptId || 'builtin-chunk-intensive',
          globalRate: playbackRate,
          hardWordBoost: true,
          blindMode: subtitleMode === 'blind',
          removeKnownFromLoop: false,
        },
        true,
      );
      showToast('ok', '已推送到桌面置顶悬浮窗开始磨耳朵！现在可以切去办公，全局快捷键照常生效。');
    } catch (err) {
      showToast('error', (err as Error).message);
    }
  };

  const handleExportSrt = async (): Promise<void> => {
    if (!selectedSource) return;
    const res = await window.elsApi.media.exportSrt(selectedSource.id);
    if (res.savedPath) {
      showToast('ok', `已导出双语字幕：${res.savedPath}`);
    }
  };

  const handleDeleteSource = async (src: MediaSource): Promise<void> => {
    if (!window.confirm(`确定删除「${src.title}」及其已保存的 ${src.sentenceCount} 句精听记录吗？（不会删除你磁盘上的原视频文件）`)) {
      return;
    }
    await window.elsApi.media.deleteMedia(src.id);
    await refreshSources();
  };

  const handleClickSubtitleWord = async (cleanWord: string, sentence: string): Promise<void> => {
    if (!cleanWord) return;
    const defaultColId = wordbooks[0]?.id ?? '';
    const hasGemini = Boolean(settings?.media.gemini.apiKey.trim());

    setWordPopup({
      clickedWord: cleanWord,
      sentence,
      loadingAi: hasGemini,
      saving: false,
      saved: false,
      error: null,
      targetCollectionId: defaultColId,
      form: {
        term: cleanWord,
        meaningZh: '',
        exampleEn: sentence,
        exampleZh: activeSentence?.payload.translationZh || '',
        tags: ['视频生词'],
      },
    });

    if (hasGemini) {
      try {
        const res = await window.elsApi.media.lookupWordInContext(cleanWord, sentence);
        setWordPopup((prev) =>
          prev && prev.clickedWord === cleanWord
            ? {
                ...prev,
                loadingAi: false,
                form: {
                  term: res.term || cleanWord,
                  phoneticUs: res.phoneticUs,
                  phoneticUk: res.phoneticUk,
                  partOfSpeech: res.partOfSpeech,
                  meaningZh: res.meaningZh || '',
                  exampleEn: res.exampleEn || sentence,
                  exampleZh: res.exampleZh || prev.form.exampleZh,
                  pronunciationTip: res.pronunciationTip,
                  tags: ['视频生词'],
                },
              }
            : prev,
        );
      } catch (err) {
        setWordPopup((prev) =>
          prev
            ? {
                ...prev,
                loadingAi: false,
                error: `AI 查词失败（可手动填写释义）：${(err as Error).message}`,
              }
            : null,
        );
      }
    }
  };

  const handleSaveWordToWordbook = async (): Promise<void> => {
    if (!wordPopup || !wordPopup.targetCollectionId) return;
    setWordPopup((p) => (p ? { ...p, saving: true, error: null } : null));
    try {
      await window.elsApi.wordbooks.createWord(wordPopup.targetCollectionId, {
        ...wordPopup.form,
        meaningZh: wordPopup.form.meaningZh.trim() || '待补充释义',
      });
      setWordPopup((p) => (p ? { ...p, saving: false, saved: true } : null));
      setTimeout(() => setWordPopup(null), 900);
      showToast('ok', `已将「${wordPopup.form.term}」收入本地词库，可进入日常磨耳朵复习！`);
    } catch (err) {
      setWordPopup((p) => (p ? { ...p, saving: false, error: (err as Error).message } : null));
    }
  };

  const isWhisperReady = Boolean(
    whisperStatus?.binaryFound &&
      whisperStatus.installedModels.includes(whisperStatus.activeModel),
  );
  const hasGeminiKey = Boolean(settings?.media.gemini.apiKey.trim());
  const isBlurredNow = subtitleMode === 'blind' && !blindPeek;

  return (
    <div
      className={`h-full flex flex-col gap-3.5 min-h-0 ${
        dragOver ? 'ring-2 ring-indigo-400/70 rounded-2xl' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => void handleDropFile(e)}
    >
      {/* Top Library & Import Bar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#141822] border border-white/8 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1 overflow-x-auto">
          <button
            disabled={busyAction !== null}
            onClick={() => void handlePickMedia()}
            className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-xs font-semibold shadow-sm transition"
          >
            {busyAction === 'import' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FolderUp className="w-3.5 h-3.5" />
            )}
            上传视频 / 音频
          </button>

          <div className="h-5 w-px bg-white/10 shrink-0" />

          {sources.length === 0 ? (
            <span className="text-xs text-slate-400">
              拖入本地 `.mp4 / .mov / .mp3 / .m4a`（支持同目录自动匹配 `.srt/.vtt` 字幕）
            </span>
          ) : (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {sources.map((src) => {
                const active = src.id === selectedSourceId;
                return (
                  <div
                    key={src.id}
                    onClick={() => setSelectedSourceId(src.id)}
                    className={`group shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs cursor-pointer transition ${
                      active
                        ? 'bg-indigo-500/20 border-indigo-400/45 text-white'
                        : 'bg-white/4 border-white/8 text-slate-300 hover:bg-white/8'
                    }`}
                  >
                    {src.mediaType === 'audio' ? (
                      <Music className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                    ) : (
                      <Film className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
                    )}
                    <span className="max-w-[160px] truncate font-medium">{src.title}</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-black/35 text-slate-400">
                      {src.sentenceCount > 0 ? `${src.sentenceCount}句` : '待识别'}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteSource(src);
                      }}
                      title="删除此视频记录"
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-rose-500/25 text-slate-400 hover:text-rose-300 transition"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Engine readiness pills */}
        <div className="shrink-0 flex items-center gap-2 text-[11px]">
          <button
            onClick={() => setWhisperSetupOpen(true)}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border transition ${
              isWhisperReady
                ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-200 hover:bg-emerald-500/20'
                : 'bg-amber-500/12 border-amber-400/30 text-amber-200 hover:bg-amber-500/20'
            }`}
            title="管理本地 Whisper 离线转写引擎与模型"
          >
            <Cpu className="w-3.5 h-3.5" />
            {isWhisperReady ? `Whisper 离线就绪 (${whisperStatus?.activeModel})` : '配置本地 Whisper'}
          </button>

          <button
            onClick={onGoToSettings}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border transition ${
              hasGeminiKey
                ? 'bg-sky-500/12 border-sky-400/30 text-sky-200 hover:bg-sky-500/20'
                : 'bg-white/5 border-white/10 text-slate-400 hover:text-slate-200'
            }`}
            title="在偏好设置中配置免费 Gemini API Key"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {hasGeminiKey ? 'Gemini AI 已连接' : '配置 Gemini（可选）'}
          </button>
        </div>
      </div>

      {/* Live Progress Banner */}
      {taskProgress && !taskProgress.done && (
        <div className="shrink-0 rounded-xl bg-indigo-500/12 border border-indigo-400/30 px-4 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs text-indigo-100">
            <span className="flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-300" />
              {taskProgress.message}
            </span>
            {taskProgress.percent >= 0 && (
              <span className="font-mono text-indigo-300">{taskProgress.percent}%</span>
            )}
          </div>
          <div className="h-1.5 w-full rounded-full bg-black/40 overflow-hidden">
            <div
              className={`h-full bg-gradient-to-r from-indigo-400 via-sky-400 to-emerald-400 transition-all duration-200 ${
                taskProgress.percent < 0 ? 'w-1/2 animate-pulse' : ''
              }`}
              style={taskProgress.percent >= 0 ? { width: `${taskProgress.percent}%` } : undefined}
            />
          </div>
        </div>
      )}

      {/* Toast Notice */}
      {notice && (
        <div
          className={`shrink-0 rounded-xl px-4 py-2 text-xs border flex items-center justify-between gap-2 ${
            notice.kind === 'ok'
              ? 'bg-emerald-500/12 border-emerald-400/30 text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/30 text-rose-200'
          }`}
        >
          <span>{notice.text}</span>
          <button onClick={() => setNotice(null)} className="p-0.5 hover:opacity-75">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Empty State when no video imported yet */}
      {!selectedSource ? (
        <div className="flex-1 rounded-2xl border-2 border-dashed border-white/12 bg-[#141822]/70 flex flex-col items-center justify-center p-8 text-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-500/25 to-sky-500/20 border border-indigo-400/30 flex items-center justify-center">
            <Upload className="w-7 h-7 text-indigo-300" />
          </div>
          <div className="space-y-1.5 max-w-lg">
            <h2 className="text-lg font-bold text-white">上传一段英文视频或播客，开启逐句精听</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              支持 <strong>本地 Whisper 100% 离线精准转写</strong>、<strong>导入 SRT/VTT 字幕</strong>，以及可选的{' '}
              <strong>Gemini AI 中文翻译 &amp; 连读/弱读标注</strong>。
              <br />
              所有句子<strong>一次生成、永久写入本地 SQLite</strong>，后续随时复听，还能一键推送到桌面悬浮窗边办公边磨耳朵。
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              onClick={() => void handlePickMedia()}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-sm font-semibold shadow-lg shadow-indigo-500/25 transition"
            >
              <FolderUp className="w-4 h-4" />
              选择本地视频 / 音频文件
            </button>
            <button
              onClick={() => setWhisperSetupOpen(true)}
              className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/6 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-medium transition"
            >
              <Cpu className="w-3.5 h-3.5 text-emerald-300" />
              先配置本地 Whisper 离线引擎
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-2xl w-full pt-3 text-left">
            <div className="rounded-xl bg-white/[0.03] border border-white/8 p-3 space-y-1">
              <div className="text-xs font-semibold text-indigo-200">1. 本地离线高精度转写</div>
              <p className="text-[11px] text-slate-400">
                Apple Silicon Metal 加速 `whisper.cpp`，0 费用、毫秒级时间戳，智能合并为完整自然句。
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/8 p-3 space-y-1">
              <div className="text-xs font-semibold text-sky-200">2. 沉浸逐句精听 + 生词本</div>
              <p className="text-[11px] text-slate-400">
                单句循环、逐句跟读暂停、0.65x~1.25x 无变调变速、盲听遮罩，点任意生词一键入词库。
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/8 p-3 space-y-1">
              <div className="text-xs font-semibold text-emerald-200">3. 一键推入桌面悬浮窗</div>
              <p className="text-[11px] text-slate-400">
                把整段视频或标了「模糊」的难句推给悬浮窗，支持「原声×2 → 跟读留白 → 慢速原声 → 中译」。
              </p>
            </div>
          </div>
        </div>
      ) : (
        /* Main Two-Column Intensive Listening Studio */
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* LEFT COLUMN: Video Player + Active Sentence Spotlight + Controls */}
          <div className="lg:col-span-7 flex flex-col gap-3 min-h-0 overflow-y-auto pr-0.5">
            {/* Media Player Container */}
            <div className="rounded-2xl bg-black border border-white/10 overflow-hidden relative">
              {selectedSource.mediaType === 'video' ? (
                <video
                  ref={mediaRef}
                  key={selectedSource.id}
                  src={`els-media://video/${encodeURIComponent(selectedSource.id)}`}
                  className="w-full max-h-[300px] bg-black object-contain"
                  controls={false}
                  playsInline
                  onClick={togglePlayPause}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onLoadedMetadata={(e) => {
                    const dur = Math.round((e.currentTarget.duration || 0) * 1000);
                    if (dur > 0) setMediaDurationMs(dur);
                  }}
                  onTimeUpdate={(e) => {
                    setCurrentTimeMs(Math.round(e.currentTarget.currentTime * 1000));
                  }}
                />
              ) : (
                <div className="h-[180px] bg-gradient-to-br from-indigo-950/60 via-[#0d111a] to-sky-950/40 flex flex-col items-center justify-center gap-3 px-6">
                  <video
                    ref={mediaRef}
                    key={selectedSource.id}
                    src={`els-media://audio/${encodeURIComponent(selectedSource.id)}`}
                    className="hidden"
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => setIsPlaying(false)}
                    onLoadedMetadata={(e) => {
                      const dur = Math.round((e.currentTarget.duration || 0) * 1000);
                      if (dur > 0) setMediaDurationMs(dur);
                    }}
                    onTimeUpdate={(e) => {
                      setCurrentTimeMs(Math.round(e.currentTarget.currentTime * 1000));
                    }}
                  />
                  <div className="w-12 h-12 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
                    <Headphones className="w-6 h-6 text-indigo-300" />
                  </div>
                  <div className="text-sm font-semibold text-white truncate max-w-full">
                    {selectedSource.title}
                  </div>
                  <div className="text-xs font-mono text-slate-400">
                    {formatMsDisplay(currentTimeMs)} / {formatMsDisplay(mediaDurationMs)}
                  </div>
                </div>
              )}

              {/* Subtle Top-Right Status Overlay */}
              <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-black/70 text-slate-200 border border-white/10 backdrop-blur">
                  {formatMsDisplay(currentTimeMs)} / {formatMsDisplay(mediaDurationMs)}
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-indigo-500/75 text-white backdrop-blur">
                  {playbackRate}x
                </span>
              </div>
            </div>

            {/* Visual Sentence Timeline Strip */}
            {mediaDurationMs > 0 && (
              <div className="rounded-xl bg-[#141822] border border-white/8 px-3 py-2 space-y-1.5">
                <div
                  className="relative h-5 w-full rounded-md bg-black/45 overflow-hidden cursor-pointer"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    const targetMs = Math.round(pct * mediaDurationMs);
                    const hit = sentences.find(
                      (s) => targetMs >= s.payload.startMs && targetMs <= s.payload.endMs,
                    );
                    if (hit) {
                      playSentence(hit, true);
                    } else if (mediaRef.current) {
                      mediaRef.current.currentTime = targetMs / 1000;
                      setCurrentTimeMs(targetMs);
                    }
                  }}
                  title="点击时间轴任意句子块即可跳转播放"
                >
                  {sentences.map((s) => {
                    const leftPct = (s.payload.startMs / mediaDurationMs) * 100;
                    const widthPct = Math.max(
                      0.4,
                      ((s.payload.endMs - s.payload.startMs) / mediaDurationMs) * 100,
                    );
                    const isAct = s.id === activeSentence?.id;
                    return (
                      <div
                        key={s.id}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        className={`absolute top-1 bottom-1 rounded-[2px] transition-colors ${
                          isAct
                            ? 'bg-indigo-400'
                            : s.masteryStatus === 'hard'
                              ? 'bg-amber-400/70'
                              : s.masteryStatus === 'known'
                                ? 'bg-emerald-400/50'
                                : 'bg-sky-400/35 hover:bg-sky-400/60'
                        }`}
                      />
                    );
                  })}
                  {/* Playhead */}
                  <div
                    className="absolute top-0 bottom-0 w-[2px] bg-white shadow-[0_0_6px_rgba(255,255,255,0.8)] pointer-events-none"
                    style={{ left: `${Math.min(100, (currentTimeMs / mediaDurationMs) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            {/* Active Sentence Intensive Listening Card */}
            <div
              className="rounded-2xl bg-[#141822] border border-white/10 p-4 space-y-3"
              onMouseEnter={() => {
                if (subtitleMode === 'blind') setBlindPeek(true);
              }}
              onMouseLeave={() => {
                if (subtitleMode === 'blind') setBlindPeek(false);
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="px-2 py-0.5 rounded-md bg-indigo-500/20 text-indigo-200 font-semibold border border-indigo-400/25">
                    {activeSentence
                      ? `第 ${activeSentenceIndex + 1} / ${sentences.length} 句`
                      : '暂无字幕句子'}
                  </span>
                  {activeSentence && (
                    <span className="font-mono text-[11px] text-slate-400">
                      {formatMsDisplay(activeSentence.payload.startMs)} →{' '}
                      {formatMsDisplay(activeSentence.payload.endMs)}
                    </span>
                  )}
                </div>

                {/* Subtitle Visibility Modes */}
                <div className="inline-flex rounded-lg bg-black/35 border border-white/10 p-0.5 text-[11px]">
                  {(
                    [
                      ['bilingual', '双语'],
                      ['en_only', '仅英文'],
                      ['blind', '盲听遮罩 (B)'],
                    ] as Array<[SubtitleViewMode, string]>
                  ).map(([modeKey, label]) => (
                    <button
                      key={modeKey}
                      onClick={() => {
                        setSubtitleMode(modeKey);
                        setBlindPeek(false);
                      }}
                      className={`px-2 py-1 rounded-md transition flex items-center gap-1 ${
                        subtitleMode === modeKey
                          ? 'bg-indigo-500/30 text-indigo-100 font-medium'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {modeKey === 'blind' ? (
                        <EyeOff className="w-3 h-3" />
                      ) : modeKey === 'bilingual' ? (
                        <Eye className="w-3 h-3" />
                      ) : null}
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {activeSentence ? (
                <div className="space-y-2.5">
                  {/* Clickable English words */}
                  <div
                    className={`text-[17px] font-semibold leading-relaxed text-white transition-all duration-200 ${
                      isBlurredNow ? 'blur-[8px] opacity-55 select-none' : ''
                    }`}
                  >
                    {tokenizeSentenceWords(activeSentence.payload.transcript).map((tok, i) =>
                      tok.isWord ? (
                        <button
                          key={i}
                          onClick={() =>
                            void handleClickSubtitleWord(tok.clean, activeSentence.payload.transcript)
                          }
                          title="点击查词并一键加入单词本"
                          className="inline hover:text-sky-300 hover:underline decoration-sky-400/70 underline-offset-4 transition rounded px-[1px]"
                        >
                          {tok.text}
                        </button>
                      ) : (
                        <span key={i}>{tok.text}</span>
                      ),
                    )}
                  </div>

                  {/* Chinese translation */}
                  {subtitleMode !== 'en_only' && activeSentence.payload.translationZh && (
                    <p
                      className={`text-xs text-slate-300 leading-relaxed transition-all duration-200 ${
                        isBlurredNow ? 'blur-[7px] opacity-45 select-none' : ''
                      }`}
                    >
                      {activeSentence.payload.translationZh}
                    </p>
                  )}

                  {/* Linking & weak-form pronunciation notes */}
                  {!isBlurredNow && activeSentence.payload.linkingNotes.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {activeSentence.payload.linkingNotes.map((note, idx) => (
                        <span
                          key={idx}
                          className="text-[11px] px-2 py-0.5 rounded-lg bg-sky-500/12 text-sky-200 border border-sky-400/25"
                        >
                          连读/弱读：{note}
                        </span>
                      ))}
                    </div>
                  )}

                  {isBlurredNow && (
                    <div className="text-[11px] text-violet-300/85">
                      盲听遮罩中 · 鼠标移入本卡片或按 <kbd className="px-1 py-0.5 rounded bg-black/40 font-mono">B</kbd> 偷看原文
                    </div>
                  )}

                  {/* Fine-tune start/end timestamps + Mastery buttons */}
                  <div className="pt-2 border-t border-white/8 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 text-slate-400">
                      <span>微调时间：</span>
                      <button
                        onClick={() => void handleNudgeTime(activeSentence, 'start', -100)}
                        className="px-1.5 py-0.5 rounded bg-white/6 hover:bg-white/12 text-slate-200 font-mono"
                        title="起点提前 100ms"
                      >
                        起-0.1s
                      </button>
                      <button
                        onClick={() => void handleNudgeTime(activeSentence, 'start', 100)}
                        className="px-1.5 py-0.5 rounded bg-white/6 hover:bg-white/12 text-slate-200 font-mono"
                        title="起点延后 100ms"
                      >
                        起+0.1s
                      </button>
                      <span className="text-slate-600">|</span>
                      <button
                        onClick={() => void handleNudgeTime(activeSentence, 'end', -100)}
                        className="px-1.5 py-0.5 rounded bg-white/6 hover:bg-white/12 text-slate-200 font-mono"
                        title="终点提前 100ms"
                      >
                        终-0.1s
                      </button>
                      <button
                        onClick={() => void handleNudgeTime(activeSentence, 'end', 100)}
                        className="px-1.5 py-0.5 rounded bg-white/6 hover:bg-white/12 text-slate-200 font-mono"
                        title="终点延后 100ms"
                      >
                        终+0.1s
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() =>
                          void handleMarkSentence(activeSentence, {
                            masteryStatus: activeSentence.masteryStatus === 'hard' ? 'learning' : 'hard',
                          })
                        }
                        className={`px-2 py-1 rounded-lg flex items-center gap-1 border transition ${
                          activeSentence.masteryStatus === 'hard'
                            ? 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                            : 'bg-white/5 text-slate-300 border-white/8 hover:text-amber-200'
                        }`}
                      >
                        <AlertCircle className="w-3 h-3" /> 模糊 (M)
                      </button>
                      <button
                        onClick={() =>
                          void handleMarkSentence(activeSentence, {
                            masteryStatus: activeSentence.masteryStatus === 'known' ? 'learning' : 'known',
                          })
                        }
                        className={`px-2 py-1 rounded-lg flex items-center gap-1 border transition ${
                          activeSentence.masteryStatus === 'known'
                            ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                            : 'bg-white/5 text-slate-300 border-white/8 hover:text-emerald-200'
                        }`}
                      >
                        <Check className="w-3 h-3" /> 已懂 (K)
                      </button>
                      <button
                        onClick={() =>
                          void handleMarkSentence(activeSentence, {
                            isStarred: !activeSentence.isStarred,
                          })
                        }
                        className={`p-1.5 rounded-lg border transition ${
                          activeSentence.isStarred
                            ? 'bg-yellow-400/18 text-yellow-300 border-yellow-400/35'
                            : 'bg-white/5 text-slate-400 border-white/8 hover:text-yellow-300'
                        }`}
                        title="收藏 (S)"
                      >
                        <Star className="w-3.5 h-3.5" fill={activeSentence.isStarred ? 'currentColor' : 'none'} />
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="py-5 text-center space-y-2">
                  <p className="text-xs text-slate-400">
                    这个视频还没有逐句字幕，点击右侧「本地 Whisper 识别」或「导入 SRT/VTT」立即生成（一次生成，永久本地复用）。
                  </p>
                </div>
              )}

              {/* Quick Word Lookup & Add-to-Wordbook Popover */}
              {wordPopup && (
                <div className="rounded-xl bg-[#0c1018] border border-sky-400/35 p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <BookPlus className="w-4 h-4 text-sky-300" />
                      <span className="font-semibold text-white">收入词库：{wordPopup.form.term}</span>
                      {wordPopup.form.phoneticUs && (
                        <span className="font-mono text-slate-400">{wordPopup.form.phoneticUs}</span>
                      )}
                      {wordPopup.loadingAi && (
                        <span className="text-sky-300 flex items-center gap-1 text-[11px]">
                          <Loader2 className="w-3 h-3 animate-spin" /> Gemini 语境解析中...
                        </span>
                      )}
                    </div>
                    <button
                      onClick={() => setWordPopup(null)}
                      className="p-1 text-slate-400 hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {wordPopup.error && (
                    <div className="text-[11px] text-amber-300">{wordPopup.error}</div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      value={wordPopup.form.term}
                      onChange={(e) =>
                        setWordPopup((p) => (p ? { ...p, form: { ...p.form, term: e.target.value } } : null))
                      }
                      placeholder="英文单词 / 短语"
                      className="rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-white focus:outline-none focus:border-sky-400"
                    />
                    <input
                      value={wordPopup.form.meaningZh}
                      onChange={(e) =>
                        setWordPopup((p) =>
                          p ? { ...p, form: { ...p.form, meaningZh: e.target.value } } : null,
                        )
                      }
                      placeholder="中文释义（配置 Gemini Key 可自动填入）"
                      className="rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-white focus:outline-none focus:border-sky-400"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <select
                      value={wordPopup.targetCollectionId}
                      onChange={(e) =>
                        setWordPopup((p) => (p ? { ...p, targetCollectionId: e.target.value } : null))
                      }
                      className="rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-slate-200"
                    >
                      {wordbooks.map((wb) => (
                        <option key={wb.id} value={wb.id} className="bg-slate-900">
                          加入词库：{wb.name}
                        </option>
                      ))}
                    </select>

                    <button
                      disabled={wordPopup.saving || wordPopup.saved || !wordPopup.targetCollectionId}
                      onClick={() => void handleSaveWordToWordbook()}
                      className="px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-semibold flex items-center gap-1 transition"
                    >
                      {wordPopup.saved ? (
                        <>
                          <Check className="w-3.5 h-3.5" /> 已加入
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5" /> 一键加入单词本
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Transport, PlayMode & Speed Controls */}
            <div className="rounded-2xl bg-[#141822] border border-white/8 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              {/* Transport buttons */}
              <div className="flex items-center gap-1.5">
                <button
                  onClick={goPrevSentence}
                  title="上一句 (←)"
                  className="p-2 rounded-xl bg-white/6 hover:bg-white/12 text-slate-200 transition"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  onClick={togglePlayPause}
                  title="播放 / 暂停 (Space)"
                  className="px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-semibold flex items-center gap-1.5 shadow-sm transition text-xs"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  {isPlaying ? '暂停' : '播放'}
                </button>
                <button
                  onClick={replayCurrentSentence}
                  title="重听当前句 (R)"
                  className="p-2 rounded-xl bg-white/6 hover:bg-white/12 text-slate-200 transition"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  onClick={goNextSentence}
                  title="下一句 (→)"
                  className="p-2 rounded-xl bg-white/6 hover:bg-white/12 text-slate-200 transition"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              </div>

              {/* Listening mode switcher */}
              <div className="inline-flex rounded-xl bg-black/35 border border-white/10 p-0.5 text-[11px]">
                {(
                  [
                    ['loop_sentence', '单句循环 (L)'],
                    ['pause_after', '逐句暂停'],
                    ['continuous', '连续播'],
                  ] as Array<[PlayMode, string]>
                ).map(([m, label]) => (
                  <button
                    key={m}
                    onClick={() => setPlayMode(m)}
                    className={`px-2.5 py-1 rounded-lg transition flex items-center gap-1 ${
                      playMode === m
                        ? 'bg-indigo-500 text-white font-medium'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {m === 'loop_sentence' && <Repeat className="w-3 h-3" />}
                    {label}
                  </button>
                ))}
              </div>

              {/* Speed presets */}
              <div className="flex items-center gap-1">
                {SPEED_PRESETS.map((rate) => (
                  <button
                    key={rate}
                    onClick={() => setPlaybackRate(rate)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-mono border transition ${
                      Math.abs(playbackRate - rate) < 0.02
                        ? 'bg-indigo-500/25 text-indigo-200 border-indigo-400/40'
                        : 'bg-white/4 text-slate-400 border-white/8 hover:text-slate-200'
                    }`}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: Subtitle Pipeline Actions + Sentence-by-Sentence List */}
          <div className="lg:col-span-5 flex flex-col gap-3 min-h-0">
            {/* Pipeline Actions Card */}
            <div className="shrink-0 rounded-2xl bg-[#141822] border border-white/8 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  disabled={busyAction !== null}
                  onClick={() => void handleTranscribeLocalWhisper()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/18 hover:bg-emerald-500/28 border border-emerald-400/35 text-emerald-100 text-xs font-semibold disabled:opacity-45 transition"
                  title="使用本地 whisper.cpp 100% 离线精准转写，永久保存"
                >
                  {busyAction === 'transcribe-whisper' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Cpu className="w-3.5 h-3.5" />
                  )}
                  {sentences.length > 0 ? '重新本地识别' : '本地 Whisper 识别'}
                </button>

                <button
                  disabled={busyAction !== null}
                  onClick={() => void handlePickSubtitle()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 text-slate-200 text-xs font-medium disabled:opacity-45 transition"
                >
                  <FileText className="w-3.5 h-3.5 text-indigo-300" />
                  导入 SRT/VTT
                </button>

                {sentences.length > 0 ? (
                  <button
                    disabled={busyAction !== null}
                    onClick={() => void handleEnhanceGemini()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/18 hover:bg-sky-500/28 border border-sky-400/35 text-sky-100 text-xs font-semibold disabled:opacity-45 transition"
                    title="调用免费 Gemini API 批量生成中文翻译与连读/弱读提示（永久缓存本地）"
                  >
                    {busyAction === 'enhance-gemini' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="w-3.5 h-3.5" />
                    )}
                    Gemini 翻译+连读
                  </button>
                ) : (
                  <button
                    disabled={busyAction !== null}
                    onClick={() => void handleTranscribeGemini()}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-200 text-xs font-medium disabled:opacity-45 transition"
                    title="无需安装本地 Whisper，直接用 Gemini 识别并翻译"
                  >
                    {busyAction === 'transcribe-gemini' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    Gemini 直接识别
                  </button>
                )}
              </div>

              {/* Push to Floating Window + Export */}
              {sentences.length > 0 && (
                <div className="pt-2 border-t border-white/8 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => void handlePushToFloating('all')}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold shadow-sm transition"
                    >
                      <PictureInPicture2 className="w-3.5 h-3.5" />
                      推到悬浮窗磨耳朵 ({sentences.length}句)
                    </button>
                    {selectedSource.hardCount > 0 && (
                      <button
                        onClick={() => void handlePushToFloating('hard')}
                        className="px-2.5 py-1.5 rounded-xl bg-amber-500/18 hover:bg-amber-500/28 border border-amber-400/35 text-amber-200 text-xs font-medium transition"
                      >
                        仅听模糊 ({selectedSource.hardCount})
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => void handleAddSliceAtPlayhead()}
                      title="在当前播放位置手动新增一个切片"
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 border border-white/8"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => void handleExportSrt()}
                      title="导出当前精听字幕为 .srt"
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 border border-white/8"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Filter & Search Bar */}
            <div className="shrink-0 flex items-center gap-2">
              <div className="flex items-center gap-1 rounded-xl bg-[#141822] border border-white/8 p-1 text-[11px]">
                {FILTER_TABS.map((tab) => (
                  <button
                    key={tab.key}
                    onClick={() => setFilter(tab.key)}
                    className={`px-2.5 py-1 rounded-lg transition ${
                      filter === tab.key
                        ? 'bg-indigo-500/25 text-indigo-100 font-medium'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索字幕或翻译..."
                  className="w-full rounded-xl bg-[#141822] border border-white/8 pl-8 pr-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-400"
                />
              </div>
            </div>

            {/* Scrollable Sentence List */}
            <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1">
              {visibleSentences.length === 0 ? (
                <div className="rounded-2xl bg-[#141822]/60 border border-dashed border-white/10 py-12 px-4 text-center text-xs text-slate-500">
                  {sentences.length === 0
                    ? '暂无句子。点击上方「本地 Whisper 识别」或「导入 SRT/VTT」开始逐句精听。'
                    : '当前筛选条件下没有匹配的句子'}
                </div>
              ) : (
                visibleSentences.map((item) => {
                  const fullIdx = sentences.findIndex((s) => s.id === item.id);
                  const isActive = item.id === activeSentence?.id;
                  return (
                    <div
                      key={item.id}
                      ref={(node) => {
                        if (node) sentenceRowRefs.current.set(item.id, node);
                        else sentenceRowRefs.current.delete(item.id);
                      }}
                      onClick={() => playSentence(item, true)}
                      className={`group rounded-xl border p-3 cursor-pointer transition space-y-1.5 ${
                        isActive
                          ? 'bg-indigo-500/16 border-indigo-400/50 shadow-sm'
                          : 'bg-[#141822] border-white/8 hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10.5px]">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`font-mono px-1.5 py-0.2 rounded ${
                              isActive
                                ? 'bg-indigo-500 text-white font-semibold'
                                : 'bg-white/8 text-slate-400'
                            }`}
                          >
                            #{fullIdx + 1}
                          </span>
                          <span className="font-mono text-slate-500">
                            {formatMsDisplay(item.payload.startMs)} - {formatMsDisplay(item.payload.endMs)}
                          </span>
                          {item.masteryStatus === 'hard' && (
                            <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300">
                              模糊
                            </span>
                          )}
                          {item.masteryStatus === 'known' && (
                            <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300">
                              已懂
                            </span>
                          )}
                        </div>

                        <div
                          className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            onClick={() =>
                              setEditingSentence({
                                id: item.id,
                                transcript: item.payload.transcript,
                                translationZh: item.payload.translationZh || '',
                                linkingNotesText: item.payload.linkingNotes.join('\n'),
                                startMs: item.payload.startMs,
                                endMs: item.payload.endMs,
                              })
                            }
                            title="编辑原文/翻译/时间戳"
                            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                          {fullIdx >= 0 && fullIdx < sentences.length - 1 && (
                            <button
                              onClick={() => void handleMergeWithNext(fullIdx)}
                              title="与下一句合并为完整一句"
                              className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-sky-300"
                            >
                              <Merge className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            onClick={() =>
                              void handleMarkSentence(item, { isStarred: !item.isStarred })
                            }
                            title="收藏"
                            className={`p-1 rounded hover:bg-white/10 ${
                              item.isStarred ? 'text-yellow-300' : 'text-slate-400'
                            }`}
                          >
                            <Star className="w-3 h-3" fill={item.isStarred ? 'currentColor' : 'none'} />
                          </button>
                          <button
                            onClick={() => void handleDeleteSentence(item.id)}
                            title="删除此句"
                            className="p-1 rounded hover:bg-rose-500/20 text-slate-400 hover:text-rose-300"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <p
                        className={`text-xs leading-relaxed ${
                          isActive ? 'text-white font-medium' : 'text-slate-200'
                        } ${subtitleMode === 'blind' && !isActive ? 'blur-[5px] opacity-55' : ''}`}
                      >
                        {item.payload.transcript}
                      </p>

                      {subtitleMode !== 'en_only' && item.payload.translationZh && (
                        <p
                          className={`text-[11px] text-slate-400 leading-snug ${
                            subtitleMode === 'blind' ? 'blur-[5px] opacity-45' : ''
                          }`}
                        >
                          {item.payload.translationZh}
                        </p>
                      )}

                      {subtitleMode !== 'blind' && item.payload.linkingNotes.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {item.payload.linkingNotes.map((note, ni) => (
                            <span
                              key={ni}
                              className="text-[10px] px-1.5 py-0.2 rounded bg-sky-500/10 text-sky-300/90 border border-sky-400/20"
                            >
                              {note}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Local Whisper Setup Modal */}
      {whisperSetupOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl rounded-2xl bg-[#141822] border border-white/12 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Cpu className="w-4 h-4 text-emerald-300" />
                本地 Whisper.cpp 离线识别向导（一次配置，永久离线免费）
              </div>
              <button
                onClick={() => setWhisperSetupOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Step 1: whisper-cli binary */}
            <div className="rounded-xl bg-black/30 border border-white/8 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                  {whisperStatus?.binaryFound ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-400" />
                  )}
                  步骤 1：本地 `whisper-cli` 引擎（Apple Silicon Metal GPU 加速）
                </div>
                {!whisperStatus?.binaryFound && whisperStatus?.brewFound && (
                  <button
                    disabled={busyAction !== null}
                    onClick={() => void handleInstallWhisperBrew()}
                    className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold flex items-center gap-1 transition"
                  >
                    {busyAction === 'install-whisper' ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Download className="w-3 h-3" />
                    )}
                    一键通过 Homebrew 安装
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                {whisperStatus?.binaryFound
                  ? `已就绪：${whisperStatus.binaryPath}`
                  : '未检测到 whisper-cli。点击上方按钮即可自动执行 brew install whisper-cpp（也可在终端手动安装）。'}
              </p>
            </div>

            {/* Step 2: GGML Model */}
            <div className="rounded-xl bg-black/30 border border-white/8 p-3.5 space-y-2.5 text-xs">
              <div className="font-semibold text-slate-100">
                步骤 2：选择并下载离线语音模型（内置 HuggingFace + 国内镜像双源）
              </div>
              <div className="space-y-2">
                {WHISPER_MODELS.map((m) => {
                  const installed = whisperStatus?.installedModels.includes(m.id);
                  const isActive = whisperStatus?.activeModel === m.id;
                  const downloadingThis = busyAction === `download-${m.id}`;
                  return (
                    <div
                      key={m.id}
                      className={`p-2.5 rounded-xl border flex items-center justify-between gap-3 ${
                        isActive && installed
                          ? 'bg-emerald-500/12 border-emerald-400/35'
                          : 'bg-white/[0.03] border-white/8'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-white">{m.label}</span>
                          <span className="text-[10px] font-mono text-slate-400">{m.sizeLabel}</span>
                          {installed && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300">
                              已下载
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 mt-0.5">{m.description}</p>
                      </div>

                      {installed ? (
                        <button
                          onClick={async () => {
                            if (!settings) return;
                            const next = await window.elsApi.settings.update({
                              media: {
                                ...settings.media,
                                whisper: { ...settings.media.whisper, model: m.id },
                              },
                            });
                            setSettings(next);
                            setWhisperStatus(await window.elsApi.media.getWhisperStatus());
                          }}
                          className={`shrink-0 px-3 py-1 rounded-lg text-[11px] font-medium transition ${
                            isActive
                              ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/35'
                              : 'bg-white/8 hover:bg-white/15 text-slate-200'
                          }`}
                        >
                          {isActive ? '当前使用' : '切换使用'}
                        </button>
                      ) : (
                        <button
                          disabled={busyAction !== null}
                          onClick={() => void handleDownloadModel(m.id)}
                          className="shrink-0 px-3 py-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1 transition"
                        >
                          {downloadingThis ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Download className="w-3 h-3" />
                          )}
                          下载
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between pt-1">
              <button
                onClick={() => {
                  setWhisperSetupOpen(false);
                  onGoToSettings();
                }}
                className="text-xs text-sky-300 hover:text-sky-200 flex items-center gap-1"
              >
                <Settings className="w-3.5 h-3.5" /> 前往偏好设置配置 Gemini API Key
              </button>

              <div className="flex items-center gap-2">
                {isWhisperReady && selectedSource && (
                  <button
                    onClick={() => {
                      setWhisperSetupOpen(false);
                      void handleTranscribeLocalWhisper();
                    }}
                    className="px-4 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold transition"
                  >
                    立即开始离线识别 →
                  </button>
                )}
                <button
                  onClick={() => setWhisperSetupOpen(false)}
                  className="px-3.5 py-1.5 rounded-xl bg-white/8 hover:bg-white/12 text-slate-200 text-xs"
                >
                  关闭
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sentence Edit Modal */}
      {editingSentence && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#141822] border border-white/12 p-5 space-y-3.5 text-xs shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white">编辑精听句子</span>
              <button
                onClick={() => setEditingSentence(null)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">起始时间 (ms)</span>
                <input
                  type="number"
                  step={100}
                  value={editingSentence.startMs}
                  onChange={(e) =>
                    setEditingSentence((s) => (s ? { ...s, startMs: Number(e.target.value) } : null))
                  }
                  className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-white font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-400">结束时间 (ms)</span>
                <input
                  type="number"
                  step={100}
                  value={editingSentence.endMs}
                  onChange={(e) =>
                    setEditingSentence((s) => (s ? { ...s, endMs: Number(e.target.value) } : null))
                  }
                  className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-1.5 text-white font-mono"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">英文原文</span>
              <textarea
                rows={3}
                value={editingSentence.transcript}
                onChange={(e) =>
                  setEditingSentence((s) => (s ? { ...s, transcript: e.target.value } : null))
                }
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-2 text-white focus:outline-none focus:border-indigo-400"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">中文翻译</span>
              <textarea
                rows={2}
                value={editingSentence.translationZh}
                onChange={(e) =>
                  setEditingSentence((s) => (s ? { ...s, translationZh: e.target.value } : null))
                }
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-2 text-white focus:outline-none focus:border-indigo-400"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">连读 / 弱读笔记（每行一条）</span>
              <textarea
                rows={2}
                value={editingSentence.linkingNotesText}
                onChange={(e) =>
                  setEditingSentence((s) => (s ? { ...s, linkingNotesText: e.target.value } : null))
                }
                placeholder="例如：kind of → /ˈkaɪndə/（弱读）"
                className="w-full rounded-lg bg-black/40 border border-white/10 px-2.5 py-2 text-white focus:outline-none focus:border-indigo-400"
              />
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setEditingSentence(null)}
                className="px-3.5 py-1.5 rounded-xl bg-white/8 hover:bg-white/12 text-slate-300"
              >
                取消
              </button>
              <button
                onClick={() => void handleSaveSentenceEdit()}
                className="px-4 py-1.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white font-semibold flex items-center gap-1"
              >
                <Save className="w-3.5 h-3.5" /> 保存
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
