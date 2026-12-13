import React, { useEffect, useMemo, useState } from 'react';
import {
  CloudDownload,
  Download,
  Edit3,
  FileUp,
  FolderPlus,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  isWordStudyItem,
  type CollectionWithStats,
  type MasteryStatus,
  type StudyItem,
  type WordItemPayload,
} from '@shared/models/study-item';
import type { SessionFilter } from '@shared/models/session';

const EMPTY_WORD: WordItemPayload = {
  term: '',
  phoneticUs: '',
  phoneticUk: '',
  partOfSpeech: '',
  meaningZh: '',
  meaningEn: '',
  exampleEn: '',
  exampleZh: '',
  pronunciationTip: '',
  tags: [],
};

const MASTERY_BADGE: Record<MasteryStatus, { label: string; cls: string }> = {
  new: { label: '新词', cls: 'bg-slate-500/20 text-slate-300 border-slate-400/20' },
  learning: { label: '学习中', cls: 'bg-sky-500/20 text-sky-300 border-sky-400/20' },
  hard: { label: '模糊', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/30' },
  known: { label: '熟词', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30' },
};

interface WordbookPageProps {
  onGoToHub?: () => void;
}

export const WordbookPage: React.FC<WordbookPageProps> = ({ onGoToHub }) => {
  const [collections, setCollections] = useState<CollectionWithStats[]>([]);
  const [selectedColId, setSelectedColId] = useState<string>('');
  const [items, setItems] = useState<StudyItem[]>([]);
  const [filter, setFilter] = useState<SessionFilter>('all');
  const [search, setSearch] = useState('');

  // Create collection modal
  const [newColOpen, setNewColOpen] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColDesc, setNewColDesc] = useState('');

  // Add / Edit word modal
  const [wordModalOpen, setWordModalOpen] = useState(false);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [wordForm, setWordForm] = useState<WordItemPayload>(EMPTY_WORD);

  // Import modal
  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<'auto' | 'text' | 'csv' | 'json'>('auto');
  const [importText, setImportText] = useState('');
  const [importSummary, setImportSummary] = useState<string | null>(null);

  const loadCollections = async (focusId?: string): Promise<void> => {
    const list = await window.elsApi.wordbooks.list('wordbook');
    setCollections(list);
    const nextId = focusId || selectedColId || list[0]?.id || '';
    if (nextId && list.some((c) => c.id === nextId)) {
      setSelectedColId(nextId);
    } else if (list[0]) {
      setSelectedColId(list[0].id);
    } else {
      setSelectedColId('');
    }
  };

  const loadItems = async (colId: string, flt: SessionFilter): Promise<void> => {
    if (!colId) {
      setItems([]);
      return;
    }
    const list = await window.elsApi.wordbooks.listItems(colId, flt);
    setItems(list);
  };

  useEffect(() => {
    void loadCollections();
  }, []);

  useEffect(() => {
    void loadItems(selectedColId, filter);
  }, [selectedColId, filter]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      if (!isWordStudyItem(item)) return false;
      return (
        item.payload.term.toLowerCase().includes(q) ||
        item.payload.meaningZh.toLowerCase().includes(q) ||
        (item.payload.exampleEn ?? '').toLowerCase().includes(q)
      );
    });
  }, [items, search]);

  const selectedCol = collections.find((c) => c.id === selectedColId) ?? null;

  const handleCreateCollection = async (): Promise<void> => {
    if (!newColName.trim()) return;
    const created = await window.elsApi.wordbooks.create({
      name: newColName.trim(),
      description: newColDesc.trim(),
    });
    setNewColOpen(false);
    setNewColName('');
    setNewColDesc('');
    await loadCollections(created.id);
  };

  const handleDeleteCollection = async (id: string): Promise<void> => {
    await window.elsApi.wordbooks.delete(id);
    await loadCollections();
  };

  const openAddWord = (): void => {
    setEditingItemId(null);
    setWordForm({ ...EMPTY_WORD });
    setWordModalOpen(true);
  };

  const openEditWord = (item: StudyItem): void => {
    if (!isWordStudyItem(item)) return;
    setEditingItemId(item.id);
    setWordForm({ ...EMPTY_WORD, ...item.payload });
    setWordModalOpen(true);
  };

  const handleSaveWord = async (): Promise<void> => {
    if (!selectedColId || !wordForm.term.trim()) return;
    const payload: WordItemPayload = {
      term: wordForm.term.trim(),
      phoneticUs: wordForm.phoneticUs?.trim() || undefined,
      phoneticUk: wordForm.phoneticUk?.trim() || undefined,
      partOfSpeech: wordForm.partOfSpeech?.trim() || undefined,
      meaningZh: wordForm.meaningZh.trim() || '待补充释义',
      meaningEn: wordForm.meaningEn?.trim() || undefined,
      exampleEn: wordForm.exampleEn?.trim() || undefined,
      exampleZh: wordForm.exampleZh?.trim() || undefined,
      pronunciationTip: wordForm.pronunciationTip?.trim() || undefined,
      tags: wordForm.tags,
    };

    if (editingItemId) {
      await window.elsApi.wordbooks.updateWord(editingItemId, payload);
    } else {
      await window.elsApi.wordbooks.createWord(selectedColId, payload);
    }
    setWordModalOpen(false);
    await Promise.all([loadCollections(selectedColId), loadItems(selectedColId, filter)]);
  };

  const handleDeleteItem = async (itemId: string): Promise<void> => {
    await window.elsApi.wordbooks.deleteItem(itemId);
    await Promise.all([loadCollections(selectedColId), loadItems(selectedColId, filter)]);
  };

  const handleCycleMastery = async (item: StudyItem): Promise<void> => {
    const order: MasteryStatus[] = ['new', 'learning', 'hard', 'known'];
    const next = order[(order.indexOf(item.masteryStatus) + 1) % order.length];
    await window.elsApi.wordbooks.updateMastery(item.id, { masteryStatus: next });
    await Promise.all([loadCollections(selectedColId), loadItems(selectedColId, filter)]);
  };

  const handleToggleStar = async (item: StudyItem): Promise<void> => {
    await window.elsApi.wordbooks.updateMastery(item.id, { isStarred: !item.isStarred });
    await Promise.all([loadCollections(selectedColId), loadItems(selectedColId, filter)]);
  };

  const handleResetMastery = async (): Promise<void> => {
    if (!selectedColId) return;
    await window.elsApi.wordbooks.resetCollectionMastery(selectedColId);
    await Promise.all([loadCollections(selectedColId), loadItems(selectedColId, filter)]);
  };

  const handleQuickSpeakWord = async (payload: WordItemPayload): Promise<void> => {
    await window.elsApi.playback.previewScript(
      [
        { id: 'wb-1', kind: 'word_en', enabled: true, repeat: 1, rate: 1.0, accent: 'en-US', pauseAfterMs: 350 },
        { id: 'wb-2', kind: 'meaning_zh', enabled: true, repeat: 1, rate: 1.05, pauseAfterMs: 400 },
        { id: 'wb-3', kind: 'example_en', enabled: true, repeat: 1, rate: 0.95, accent: 'en-US', pauseAfterMs: 0 },
      ],
      payload,
    );
  };

  const handleExportJson = (): void => {
    if (!selectedCol) return;
    const words = items
      .filter(isWordStudyItem)
      .map((i) => ({
        ...i.payload,
        masteryStatus: i.masteryStatus,
        isStarred: i.isStarred,
      }));
    const blob = new Blob([JSON.stringify(words, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedCol.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFileSelected = async (e: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = e.target.files?.[0];
    if (!file) return;
    const content = await file.text();
    setImportText(content);
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json')) setImportFormat('json');
    else if (lower.endsWith('.csv')) setImportFormat('csv');
    else setImportFormat('auto');
    e.target.value = '';
  };

  const handleBulkImport = async (): Promise<void> => {
    if (!selectedColId || !importText.trim()) return;
    const res = await window.elsApi.wordbooks.bulkImport(selectedColId, importText, importFormat);
    const msg = `成功导入 ${res.importedCount} 个词${res.skippedCount > 0 ? `，跳过/去重 ${res.skippedCount} 项` : ''}${res.errors.length > 0 ? `（错误：${res.errors[0]}）` : ''}`;
    setImportSummary(msg);
    if (res.importedCount > 0) {
      setImportText('');
      await Promise.all([loadCollections(selectedColId), loadItems(selectedColId, filter)]);
    }
  };

  return (
    <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: Collections List */}
      <div className="lg:col-span-3 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">本地词库</h2>
          <button
            onClick={() => setNewColOpen(true)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-medium transition"
          >
            <FolderPlus className="w-3.5 h-3.5" /> 新建
          </button>
        </div>

        {onGoToHub && (
          <button
            onClick={onGoToHub}
            className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/12 hover:bg-sky-500/20 border border-sky-400/25 text-xs font-medium text-sky-200 transition"
          >
            <CloudDownload className="w-3.5 h-3.5" /> 去词库广场下载更多词书
          </button>
        )}

        <div className="space-y-2">
          {collections.map((col) => {
            const active = col.id === selectedColId;
            return (
              <div
                key={col.id}
                onClick={() => setSelectedColId(col.id)}
                className={`p-3.5 rounded-xl border cursor-pointer transition ${
                  active
                    ? 'bg-indigo-500/16 border-indigo-400/45'
                    : 'bg-[#141822] border-white/8 hover:bg-white/6'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-100 truncate">{col.name}</div>
                    {col.description && (
                      <p className="text-[11px] text-slate-400 mt-1 line-clamp-2">
                        {col.description}
                      </p>
                    )}
                  </div>
                  {collections.length > 1 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteCollection(col.id);
                      }}
                      title="删除词库"
                      className="p-1 rounded text-slate-500 hover:bg-rose-500/20 hover:text-rose-300 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <div className="mt-2 flex items-center gap-2 text-[10px] text-slate-400">
                  <span>{col.totalCount} 词</span>
                  <span>·</span>
                  <span className="text-emerald-300">熟 {col.knownCount}</span>
                  <span>·</span>
                  <span className="text-amber-300">模糊 {col.hardCount}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right: Word List & Actions */}
      <div className="lg:col-span-9 space-y-4">
        {selectedCol && (
          <div className="rounded-2xl bg-[#141822] border border-white/8 p-5 space-y-4">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">{selectedCol.name}</h3>
                <p className="text-xs text-slate-400 mt-0.5">{selectedCol.description || '自定义本地词库'}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleExportJson}
                  title="导出当前筛选词条为 JSON"
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/6 hover:bg-white/10 border border-white/10 text-xs text-slate-300 font-medium transition"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-300" /> 导出 JSON
                </button>
                <button
                  onClick={() => {
                    setImportSummary(null);
                    setImportOpen(true);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/12 border border-white/10 text-xs text-slate-200 font-medium transition"
                >
                  <Upload className="w-3.5 h-3.5 text-sky-300" /> 批量导入
                </button>
                <button
                  onClick={openAddWord}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-xs text-white font-semibold transition"
                >
                  <Plus className="w-3.5 h-3.5" /> 新增单词
                </button>
                <button
                  onClick={() => void handleResetMastery()}
                  title="重置当前词库的掌握状态"
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/8 text-slate-400 hover:text-slate-200 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Search & Filter */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索单词、中文释义或例句..."
                  className="w-full rounded-xl bg-black/25 border border-white/10 pl-8 pr-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-400"
                />
              </div>

              {(
                [
                  ['all', '全部'],
                  ['unmastered', '未掌握'],
                  ['hard', '模糊'],
                  ['starred', '收藏'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setFilter(key)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs border transition ${
                    filter === key
                      ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/35'
                      : 'bg-white/4 text-slate-400 border-white/8 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Words List */}
            <div className="divide-y divide-white/6 max-h-[520px] overflow-y-auto pr-1">
              {filteredItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  暂无匹配的单词，点击右上角「批量导入」或「新增单词」添加。
                </div>
              ) : (
                filteredItems.map((item) => {
                  if (!isWordStudyItem(item)) return null;
                  const badge = MASTERY_BADGE[item.masteryStatus];
                  return (
                    <div
                      key={item.id}
                      className="py-3 flex items-start justify-between gap-4 hover:bg-white/[0.02] px-2 rounded-lg transition"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="text-sm font-bold text-white">{item.payload.term}</span>
                          {item.payload.phoneticUs && (
                            <span className="text-xs font-mono text-slate-400">
                              {item.payload.phoneticUs}
                            </span>
                          )}
                          {item.payload.partOfSpeech && (
                            <span className="text-[11px] text-indigo-300/90">
                              {item.payload.partOfSpeech}
                            </span>
                          )}
                          <span className="text-xs text-slate-200">{item.payload.meaningZh}</span>
                        </div>
                        {item.payload.exampleEn && (
                          <p className="text-xs text-slate-400 leading-relaxed">
                            {item.payload.exampleEn}
                          </p>
                        )}
                        {item.payload.exampleZh && (
                          <p className="text-[11px] text-slate-500">{item.payload.exampleZh}</p>
                        )}
                        {item.payload.pronunciationTip && (
                          <p className="text-[11px] text-sky-300/80">
                            连读/发音提示：{item.payload.pronunciationTip}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                        <button
                          onClick={() => void handleQuickSpeakWord(item.payload)}
                          title="即时试听该词（单词+释义+例句）"
                          className="p-1 rounded-md text-slate-400 hover:bg-indigo-500/20 hover:text-indigo-200 transition"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => void handleCycleMastery(item)}
                          title="点击切换掌握状态"
                          className={`text-[10px] px-2 py-0.5 rounded-md border transition ${badge.cls}`}
                        >
                          {badge.label}
                        </button>
                        <button
                          onClick={() => void handleToggleStar(item)}
                          className={`p-1 rounded-md transition ${
                            item.isStarred ? 'text-yellow-300' : 'text-slate-500 hover:text-yellow-300'
                          }`}
                        >
                          <Star className="w-3.5 h-3.5" fill={item.isStarred ? 'currentColor' : 'none'} />
                        </button>
                        <button
                          onClick={() => openEditWord(item)}
                          className="p-1 rounded-md text-slate-500 hover:bg-white/10 hover:text-slate-200"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => void handleDeleteItem(item.id)}
                          className="p-1 rounded-md text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modal: New Collection */}
      {newColOpen && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#161b27] border border-white/12 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">新建词库</h3>
              <button onClick={() => setNewColOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                placeholder="词库名称（如：雅思听力高频 / 美剧生词本）"
                className="w-full rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-400"
              />
              <textarea
                rows={2}
                value={newColDesc}
                onChange={(e) => setNewColDesc(e.target.value)}
                placeholder="简介（可选）"
                className="w-full rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-400"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setNewColOpen(false)}
                className="px-3.5 py-1.5 rounded-lg bg-white/6 text-xs text-slate-300"
              >
                取消
              </button>
              <button
                onClick={() => void handleCreateCollection()}
                className="px-4 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-xs font-semibold text-white"
              >
                创建
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Add / Edit Word */}
      {wordModalOpen && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#161b27] border border-white/12 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {editingItemId ? '编辑单词' : '新增单词'}
              </h3>
              <button onClick={() => setWordModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <input
                value={wordForm.term}
                onChange={(e) => setWordForm((f) => ({ ...f, term: e.target.value }))}
                placeholder="英文单词 / 短语 *"
                className="col-span-2 rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-white focus:outline-none focus:border-indigo-400"
              />
              <input
                value={wordForm.phoneticUs ?? ''}
                onChange={(e) => setWordForm((f) => ({ ...f, phoneticUs: e.target.value }))}
                placeholder="美式音标（如 /ˈsʌtəl/）"
                className="rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-white focus:outline-none focus:border-indigo-400"
              />
              <input
                value={wordForm.partOfSpeech ?? ''}
                onChange={(e) => setWordForm((f) => ({ ...f, partOfSpeech: e.target.value }))}
                placeholder="词性（如 n. / v. / phr.）"
                className="rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-white focus:outline-none focus:border-indigo-400"
              />
              <input
                value={wordForm.meaningZh}
                onChange={(e) => setWordForm((f) => ({ ...f, meaningZh: e.target.value }))}
                placeholder="中文释义 *"
                className="col-span-2 rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-white focus:outline-none focus:border-indigo-400"
              />
              <textarea
                rows={2}
                value={wordForm.exampleEn ?? ''}
                onChange={(e) => setWordForm((f) => ({ ...f, exampleEn: e.target.value }))}
                placeholder="英文例句（可选）"
                className="col-span-2 rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-white focus:outline-none focus:border-indigo-400"
              />
              <input
                value={wordForm.exampleZh ?? ''}
                onChange={(e) => setWordForm((f) => ({ ...f, exampleZh: e.target.value }))}
                placeholder="例句中文翻译（可选）"
                className="col-span-2 rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-white focus:outline-none focus:border-indigo-400"
              />
              <input
                value={wordForm.pronunciationTip ?? ''}
                onChange={(e) => setWordForm((f) => ({ ...f, pronunciationTip: e.target.value }))}
                placeholder="连读 / 发音提示（可选）"
                className="col-span-2 rounded-xl bg-black/30 border border-white/10 px-3 py-2 text-white focus:outline-none focus:border-indigo-400"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setWordModalOpen(false)}
                className="px-3.5 py-1.5 rounded-lg bg-white/6 text-xs text-slate-300"
              >
                取消
              </button>
              <button
                onClick={() => void handleSaveWord()}
                className="px-4 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-xs font-semibold text-white"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Bulk Import */}
      {importOpen && (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-xl rounded-2xl bg-[#161b27] border border-white/12 p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">批量导入单词到「{selectedCol?.name}」</h3>
              <button onClick={() => setImportOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-400">识别格式：</span>
                {(
                  [
                    ['auto', '自动识别'],
                    ['text', '纯文本 / 粘贴'],
                    ['csv', 'CSV'],
                    ['json', 'JSON'],
                  ] as const
                ).map(([fmt, label]) => (
                  <button
                    key={fmt}
                    onClick={() => setImportFormat(fmt)}
                    className={`px-2.5 py-1 rounded-lg border transition ${
                      importFormat === fmt
                        ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40'
                        : 'bg-white/5 text-slate-400 border-white/8'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/8 hover:bg-white/12 border border-white/12 text-slate-200 cursor-pointer transition">
                <FileUp className="w-3.5 h-3.5 text-indigo-300" />
                <span>从本地文件读取</span>
                <input
                  type="file"
                  accept=".json,.csv,.tsv,.txt"
                  onChange={(e) => void handleImportFileSelected(e)}
                  className="hidden"
                />
              </label>
            </div>

            <div className="text-[11px] text-slate-400 bg-black/25 rounded-xl p-3 space-y-1 font-mono">
              <div>支持格式示例：</div>
              <div>• 文本：`ubiquitous - 无处不在的` 或 `term | 释义 | 英文例句 | 例句翻译`</div>
              <div>• CSV：`term,meaningZh,exampleEn,exampleZh`</div>
              <div>• JSON：`[{"{"}"term":"mitigate","meaningZh":"缓解","exampleEn":"..."{"}"}]`</div>
            </div>

            <textarea
              rows={8}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="在此粘贴词表内容..."
              className="w-full rounded-xl bg-black/35 border border-white/10 p-3 text-xs font-mono text-slate-100 focus:outline-none focus:border-indigo-400"
            />

            {importSummary && (
              <div className="text-xs text-emerald-300 bg-emerald-500/12 border border-emerald-400/25 rounded-lg px-3 py-2">
                {importSummary}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setImportOpen(false)}
                className="px-3.5 py-1.5 rounded-lg bg-white/6 text-xs text-slate-300"
              >
                关闭
              </button>
              <button
                onClick={() => void handleBulkImport()}
                className="px-4 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-xs font-semibold text-white"
              >
                立即导入
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
