import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Copy,
  Play,
  Plus,
  Save,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  ALL_STEP_META,
  createDefaultStep,
  type ChunkStepKind,
  type EnglishAccent,
  type PlaybackScript,
  type PlaybackStep,
  type PlaybackStepKind,
  type WordStepKind,
} from '@shared/models/playback-script';
import type { WordItemPayload } from '@shared/models/study-item';
import type { PlaybackSnapshot } from '@shared/models/session';

const PREVIEW_SAMPLES: WordItemPayload[] = [
  {
    term: 'resilient',
    phoneticUs: '/rɪˈzɪljənt/',
    phoneticUk: '/rɪˈzɪljənt/',
    partOfSpeech: 'adj.',
    meaningZh: '有韧性的；容错能力强的',
    exampleEn: 'The payment pipeline must be resilient to occasional network partitions.',
    exampleZh: '支付链路必须对偶发的网络分区具备容错韧性。',
    tags: ['试听'],
  },
  {
    term: 'figure out',
    phoneticUs: '/ˈfɪɡjər aʊt/',
    phoneticUk: '/ˈfɪɡər aʊt/',
    partOfSpeech: 'phr.',
    meaningZh: '弄清楚；想明白；解决',
    exampleEn: 'Give me ten minutes to figure out why the cache missed.',
    exampleZh: '给我十分钟弄清楚为什么缓存未命中。',
    pronunciationTip: 'figure 与 out 连读为 /ˈfɪɡjəraʊt/',
    tags: ['试听'],
  },
  {
    term: 'ubiquitous',
    phoneticUs: '/juːˈbɪkwɪtəs/',
    phoneticUk: '/juːˈbɪkwɪtəs/',
    partOfSpeech: 'adj.',
    meaningZh: '无处不在的；普遍存在的',
    exampleEn: 'Voice assistants have become ubiquitous in modern consumer devices.',
    exampleZh: '语音助手在现代消费设备中已经无处不在。',
    tags: ['试听'],
  },
];

function estimateScriptSeconds(steps: PlaybackStep[]): number {
  const baseSec: Record<PlaybackStepKind, number> = {
    word_en: 0.9,
    spelling: 2.6,
    meaning_zh: 1.5,
    meaning_en: 2.8,
    example_en: 3.2,
    example_zh: 2.4,
    chunk_audio: 3.5,
    chunk_zh: 2.4,
    pause: 0,
  };
  let total = 0;
  for (const s of steps) {
    if (!s.enabled) continue;
    if (s.kind === 'pause') {
      total += (s.durationMs ?? 1000) / 1000;
      continue;
    }
    const reps = Math.max(1, s.repeat || 1);
    const rate = Math.max(0.5, s.rate || 1.0);
    total += reps * (baseSec[s.kind] / rate + (s.pauseAfterMs || 0) / 1000);
  }
  return Number(total.toFixed(1));
}

interface ScriptBuilderPageProps {
  snapshot: PlaybackSnapshot | null;
}

const WORD_STEP_PALETTE: WordStepKind[] = [
  'word_en',
  'spelling',
  'meaning_zh',
  'meaning_en',
  'example_en',
  'example_zh',
  'pause',
];

const CHUNK_STEP_PALETTE: ChunkStepKind[] = ['chunk_audio', 'chunk_zh', 'pause'];

export const ScriptBuilderPage: React.FC<ScriptBuilderPageProps> = ({ snapshot }) => {
  const [scripts, setScripts] = useState<PlaybackScript[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [draftName, setDraftName] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftSteps, setDraftSteps] = useState<PlaybackStep[]>([]);
  const [dirty, setDirty] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [sampleIdx, setSampleIdx] = useState(0);

  const estimatedSec = useMemo(() => estimateScriptSeconds(draftSteps), [draftSteps]);
  const sampleWord = PREVIEW_SAMPLES[sampleIdx] ?? PREVIEW_SAMPLES[0];

  const loadScripts = async (focusId?: string): Promise<void> => {
    const list = await window.elsApi.scripts.list();
    setScripts(list);
    const target = list.find((s) => s.id === (focusId || selectedId)) ?? list[0];
    if (target) {
      selectScript(target);
    }
  };

  const selectScript = (script: PlaybackScript): void => {
    setSelectedId(script.id);
    setDraftName(script.name);
    setDraftDesc(script.description);
    setDraftSteps(script.steps.map((s) => ({ ...s })));
    setDirty(false);
    setStatusMessage(null);
  };

  useEffect(() => {
    void loadScripts();
  }, []);

  const selectedScript = scripts.find((s) => s.id === selectedId) ?? null;

  const updateStep = (index: number, patch: Partial<PlaybackStep>): void => {
    setDraftSteps((prev) => prev.map((s, idx) => (idx === index ? { ...s, ...patch } : s)));
    setDirty(true);
  };

  const moveStep = (index: number, direction: -1 | 1): void => {
    const nextIdx = index + direction;
    if (nextIdx < 0 || nextIdx >= draftSteps.length) return;
    setDraftSteps((prev) => {
      const copy = [...prev];
      [copy[index], copy[nextIdx]] = [copy[nextIdx], copy[index]];
      return copy;
    });
    setDirty(true);
  };

  const removeStep = (index: number): void => {
    setDraftSteps((prev) => prev.filter((_, idx) => idx !== index));
    setDirty(true);
  };

  const addStep = (kind: PlaybackStepKind): void => {
    const id = `step-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setDraftSteps((prev) => [...prev, createDefaultStep(kind, id)]);
    setDirty(true);
  };

  const handleSave = async (): Promise<void> => {
    if (!selectedScript) return;
    const saved = await window.elsApi.scripts.save({
      id: selectedScript.id,
      name: draftName || '未命名播报模板',
      description: draftDesc,
      itemType: 'word',
      isBuiltin: selectedScript.isBuiltin,
      steps: draftSteps,
    });
    setDirty(false);
    setStatusMessage('已保存播报模板');
    await loadScripts(saved.id);
  };

  const handleCreateNew = async (): Promise<void> => {
    const created = await window.elsApi.scripts.save({
      id: '',
      name: `我的自定义播报 ${scripts.filter((s) => !s.isBuiltin).length + 1}`,
      description: '自由编排的单词播报流程',
      itemType: 'word',
      isBuiltin: false,
      steps: [
        createDefaultStep('word_en', `s-${Date.now()}-1`),
        createDefaultStep('pause', `s-${Date.now()}-2`),
        createDefaultStep('meaning_zh', `s-${Date.now()}-3`),
        createDefaultStep('example_en', `s-${Date.now()}-4`),
      ],
    });
    await loadScripts(created.id);
    setStatusMessage('已新建模板，可自由调整步骤');
  };

  const handleClone = async (id: string): Promise<void> => {
    const cloned = await window.elsApi.scripts.clone(id);
    await loadScripts(cloned.id);
    setStatusMessage('已复制为自定义模板');
  };

  const handleDelete = async (id: string): Promise<void> => {
    await window.elsApi.scripts.delete(id);
    await loadScripts();
  };

  const handlePreview = async (): Promise<void> => {
    await window.elsApi.playback.previewScript(draftSteps, sampleWord);
  };

  const isPreviewPlaying =
    snapshot?.scriptId === 'preview-script' &&
    (snapshot.status === 'playing' || snapshot.status === 'loading');

  return (
    <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left Sidebar: Script Presets */}
      <div className="lg:col-span-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">播报流程模板</h2>
          <button
            onClick={() => void handleCreateNew()}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-medium transition"
          >
            <Plus className="w-3.5 h-3.5" /> 新建模板
          </button>
        </div>

        <div className="space-y-2">
          {scripts.map((s) => {
            const active = s.id === selectedId;
            return (
              <div
                key={s.id}
                onClick={() => selectScript(s)}
                className={`p-3.5 rounded-xl border cursor-pointer transition ${
                  active
                    ? 'bg-indigo-500/16 border-indigo-400/45'
                    : 'bg-[#141822] border-white/8 hover:bg-white/6'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100 truncate">{s.name}</div>
                    <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">{s.description}</p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleClone(s.id);
                      }}
                      title="复制此模板"
                      className="p-1 rounded-md text-slate-400 hover:bg-white/10 hover:text-slate-100"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    {!s.isBuiltin && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDelete(s.id);
                        }}
                        title="删除模板"
                        className="p-1 rounded-md text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-2 text-[10px] text-slate-500">
                  <span>{s.steps.filter((st) => st.enabled).length} 个启用步骤</span>
                  {s.isBuiltin && (
                    <span className="px-1.5 py-0.2 rounded bg-white/6 text-slate-400">内置</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right Panel: Pipeline Editor */}
      <div className="lg:col-span-8 space-y-4">
        {selectedScript && (
          <div className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-4">
            {/* Header & Actions */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex-1 min-w-[220px] space-y-2">
                <input
                  value={draftName}
                  onChange={(e) => {
                    setDraftName(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="模板名称"
                  className="w-full rounded-xl bg-black/25 border border-white/10 px-3 py-2 text-sm font-semibold text-white focus:outline-none focus:border-indigo-400"
                />
                <input
                  value={draftDesc}
                  onChange={(e) => {
                    setDraftDesc(e.target.value);
                    setDirty(true);
                  }}
                  placeholder="一句话描述适用场景（如：盲听先导、办公速刷）"
                  className="w-full rounded-xl bg-black/25 border border-white/10 px-3 py-1.5 text-xs text-slate-300 focus:outline-none focus:border-indigo-400"
                />
              </div>

              <div className="flex items-center gap-2">
                {isPreviewPlaying ? (
                  <button
                    onClick={() => void window.elsApi.playback.stop()}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/30 text-rose-200 text-xs font-medium transition"
                  >
                    <Square className="w-3.5 h-3.5" /> 停止试听
                  </button>
                ) : (
                  <button
                    onClick={() => void handlePreview()}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500/18 hover:bg-emerald-500/28 border border-emerald-400/30 text-emerald-200 text-xs font-medium transition"
                  >
                    <Play className="w-3.5 h-3.5" /> 试听当前编排
                  </button>
                )}

                <button
                  onClick={() => void handleSave()}
                  disabled={!dirty}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-40 text-white text-xs font-semibold transition"
                >
                  <Save className="w-3.5 h-3.5" /> 保存修改
                </button>
              </div>
            </div>

            {statusMessage && (
              <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-400/20 rounded-lg px-3 py-1.5">
                {statusMessage}
              </div>
            )}

            {isPreviewPlaying && snapshot && (
              <div className="flex items-center gap-2 text-xs text-indigo-200 bg-indigo-500/15 border border-indigo-400/25 rounded-xl px-3.5 py-2">
                <Volume2 className="w-4 h-4 animate-pulse shrink-0" />
                <span>
                  正在试听示例词 <strong>{sampleWord.term}</strong> · 当前步骤：
                  <strong>{snapshot.activeStepLabel}</strong>
                </span>
              </div>
            )}

            {/* Add Step Palette & Duration Estimate */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-slate-400">添加播报步骤（点击追加到流程末尾）</span>
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1 text-slate-300 bg-white/5 border border-white/10 px-2 py-0.5 rounded-md">
                    <Clock className="w-3 h-3 text-sky-300" />
                    预估单字 <strong className="text-sky-200 font-mono">{estimatedSec}s</strong>
                  </span>
                  <label className="flex items-center gap-1 text-slate-400">
                    <span>试听词</span>
                    <select
                      value={sampleIdx}
                      onChange={(e) => setSampleIdx(Number(e.target.value))}
                      className="rounded bg-white/8 border border-white/10 px-1.5 py-0.5 text-slate-200"
                    >
                      {PREVIEW_SAMPLES.map((w, i) => (
                        <option key={w.term} value={i} className="bg-slate-900">
                          {w.term}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(selectedScript?.itemType === 'chunk' ? CHUNK_STEP_PALETTE : WORD_STEP_PALETTE).map((kind) => (
                  <button
                    key={kind}
                    onClick={() => addStep(kind)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-indigo-500/20 border border-white/10 hover:border-indigo-400/35 text-xs text-slate-200 transition"
                  >
                    <Plus className="w-3 h-3 text-indigo-300" />
                    {ALL_STEP_META[kind].label}
                  </button>
                ))}
              </div>
            </div>

            {/* Ordered Step List */}
            <div className="space-y-2.5">
              {draftSteps.length === 0 && (
                <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-white/10 rounded-xl">
                  暂无播报步骤，请从上方添加至少一个步骤。
                </div>
              )}

              {draftSteps.map((step, index) => {
                const meta = ALL_STEP_META[step.kind];
                return (
                  <div
                    key={step.id}
                    className={`rounded-xl border p-3.5 transition ${
                      step.enabled
                        ? 'bg-[#0f131d] border-white/10'
                        : 'bg-black/20 border-white/5 opacity-55'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="w-5 h-5 rounded-md bg-indigo-500/20 text-indigo-300 text-[11px] font-bold flex items-center justify-center">
                          {index + 1}
                        </span>
                        <input
                          type="checkbox"
                          checked={step.enabled}
                          onChange={(e) => updateStep(index, { enabled: e.target.checked })}
                          className="accent-indigo-500 cursor-pointer"
                        />
                        <div>
                          <div className="text-xs font-semibold text-slate-100">{meta.label}</div>
                          <div className="text-[10px] text-slate-500">{meta.description}</div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => moveStep(index, -1)}
                          disabled={index === 0}
                          className="p-1.5 rounded-lg text-slate-400 hover:bg-white/8 disabled:opacity-25"
                          title="上移"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => moveStep(index, 1)}
                          disabled={index === draftSteps.length - 1}
                          className="p-1.5 rounded-lg text-slate-400 hover:bg-white/8 disabled:opacity-25"
                          title="下移"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => removeStep(index)}
                          className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                          title="删除步骤"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Step Parameters */}
                    <div className="mt-3 pt-2.5 border-t border-white/6 flex flex-wrap items-center gap-4 text-[11px]">
                      {meta.isPause ? (
                        <label className="flex items-center gap-2 text-slate-300">
                          <span>停顿时长</span>
                          <input
                            type="range"
                            min={200}
                            max={4000}
                            step={100}
                            value={step.durationMs ?? 1000}
                            onChange={(e) => updateStep(index, { durationMs: Number(e.target.value) })}
                            className="w-32 accent-indigo-400"
                          />
                          <span className="font-mono text-indigo-300 w-10">
                            {((step.durationMs ?? 1000) / 1000).toFixed(1)}s
                          </span>
                        </label>
                      ) : (
                        <>
                          <label className="flex items-center gap-1.5 text-slate-300">
                            <span>播报次数</span>
                            <select
                              value={step.repeat}
                              onChange={(e) => updateStep(index, { repeat: Number(e.target.value) })}
                              className="rounded-md bg-white/8 border border-white/10 px-2 py-0.5 text-slate-100"
                            >
                              {[1, 2, 3, 4, 5].map((n) => (
                                <option key={n} value={n} className="bg-slate-900">
                                  {n} 遍
                                </option>
                              ))}
                            </select>
                          </label>

                          {meta.supportsAccent && (
                            <label className="flex items-center gap-1.5 text-slate-300">
                              <span>口音</span>
                              <select
                                value={step.accent ?? 'en-US'}
                                onChange={(e) =>
                                  updateStep(index, { accent: e.target.value as EnglishAccent })
                                }
                                className="rounded-md bg-white/8 border border-white/10 px-2 py-0.5 text-slate-100"
                              >
                                <option value="en-US" className="bg-slate-900">
                                  美音 (US)
                                </option>
                                <option value="en-GB" className="bg-slate-900">
                                  英音 (UK)
                                </option>
                              </select>
                            </label>
                          )}

                          <label className="flex items-center gap-1.5 text-slate-300">
                            <span>步内语速</span>
                            <select
                              value={step.rate}
                              onChange={(e) => updateStep(index, { rate: Number(e.target.value) })}
                              className="rounded-md bg-white/8 border border-white/10 px-2 py-0.5 font-mono text-slate-100"
                            >
                              {[0.75, 0.85, 0.95, 1.0, 1.05, 1.15, 1.25].map((r) => (
                                <option key={r} value={r} className="bg-slate-900">
                                  {r.toFixed(2)}x
                                </option>
                              ))}
                            </select>
                          </label>

                          <label className="flex items-center gap-1.5 text-slate-300">
                            <span>播后停顿</span>
                            <select
                              value={step.pauseAfterMs}
                              onChange={(e) =>
                                updateStep(index, { pauseAfterMs: Number(e.target.value) })
                              }
                              className="rounded-md bg-white/8 border border-white/10 px-2 py-0.5 font-mono text-slate-100"
                            >
                              {[0, 250, 450, 600, 800, 1000, 1500, 2000].map((ms) => (
                                <option key={ms} value={ms} className="bg-slate-900">
                                  {(ms / 1000).toFixed(2)}s
                                </option>
                              ))}
                            </select>
                          </label>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
