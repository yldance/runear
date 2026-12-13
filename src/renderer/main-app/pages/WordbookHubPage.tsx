import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookMarked,
  CheckCircle2,
  CloudDownload,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import type { CatalogFetchResult, CatalogPackMeta } from '@shared/models/catalog';

interface WordbookHubPageProps {
  onPracticeCollection: (collectionId: string) => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function sourceLabel(url: string, fromCache: boolean): string {
  if (fromCache) return '本地索引缓存';
  if (url.includes('jsdelivr')) return 'jsDelivr 全球加速源';
  if (url.includes('githubusercontent')) return 'GitHub Raw 源';
  return '自定义词库源';
}

export const WordbookHubPage: React.FC<WordbookHubPageProps> = ({ onPracticeCollection }) => {
  const [result, setResult] = useState<CatalogFetchResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; collectionId?: string } | null>(null);

  const loadCatalog = async (forceRefresh = false): Promise<void> => {
    setErrorMsg(null);
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const data = await window.elsApi.catalog.fetch(forceRefresh);
      setResult(data);
    } catch (err) {
      setErrorMsg((err as Error).message || '加载在线词库列表失败，请检查网络连接');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadCatalog(false);
  }, []);

  const packs = result?.catalog.packs ?? [];
  const categories = result?.catalog.categories ?? [];
  const installedMap = result?.installedByPackId ?? {};

  const totalCatalogWords = useMemo(
    () => packs.reduce((sum, p) => sum + p.wordCount, 0),
    [packs],
  );

  const filteredPacks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return packs.filter((p) => {
      if (selectedCategory !== 'all' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q)) ||
        p.previewWords.some((w) => w.toLowerCase().includes(q))
      );
    });
  }, [packs, selectedCategory, search]);

  const handleInstall = async (pack: CatalogPackMeta): Promise<void> => {
    setInstallingId(pack.id);
    setErrorMsg(null);
    setToast(null);
    try {
      const res = await window.elsApi.catalog.installPack(pack.id);
      const updatedCatalog = await window.elsApi.catalog.fetch(false);
      setResult(updatedCatalog);
      setToast({
        text:
          res.mode === 'installed'
            ? `已成功下载「${pack.name}」，共导入 ${res.addedCount.toLocaleString()} 个单词到本地 SQLite！`
            : `已更新「${pack.name}」至 v${res.version}（新增 ${res.addedCount} 词，更新 ${res.updatedCount} 词，原有掌握进度已保留）`,
        collectionId: res.collectionId,
      });
    } catch (err) {
      setErrorMsg(`下载「${pack.name}」失败：${(err as Error).message}`);
    } finally {
      setInstallingId(null);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      {/* Header Hero */}
      <div className="rounded-2xl bg-gradient-to-br from-sky-500/14 via-[#141822] to-indigo-500/14 border border-sky-400/20 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-sky-300 bg-sky-500/15 px-2.5 py-0.5 rounded-full border border-sky-400/25">
            <Sparkles className="w-3 h-3" />
            开源词库广场 · 按需拉取，零安装包体积负担
          </div>
          <h2 className="text-lg font-bold text-white">
            海量考试、职场与日常词书，一键加入本地离线磨耳朵
          </h2>
          <p className="text-xs text-slate-400">
            {result
              ? `当前已收录 ${packs.length} 套词书 · 共 ${totalCatalogWords.toLocaleString()} 词 · ${sourceLabel(result.sourceUrl, result.fromCache)}`
              : '正在连接开源词库索引...'}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => void loadCatalog(true)}
            disabled={refreshing || loading}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/12 disabled:opacity-45 border border-white/10 text-xs font-medium text-slate-200 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            刷新列表
          </button>
          <button
            onClick={() => void window.elsApi.catalog.openContributeRepo()}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/35 text-xs font-medium text-indigo-200 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            PR 贡献词书
          </button>
        </div>
      </div>

      {/* Feedback Toast */}
      {toast && (
        <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {toast.text}
          </span>
          {toast.collectionId && (
            <button
              onClick={() => onPracticeCollection(toast.collectionId!)}
              className="text-xs px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold flex items-center gap-1 transition"
            >
              立即去听这本词书 <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            onClick={() => void loadCatalog(true)}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-rose-500/25 hover:bg-rose-500/35 text-rose-100"
          >
            重试
          </button>
        </div>
      )}

      {/* Search & Category Filter */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索词书名称、标签（如 雅思 / 四级 / 程序员 / 日常）..."
            className="w-full rounded-xl bg-[#141822] border border-white/10 pl-8 pr-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-indigo-400"
          />
        </div>

        <button
          onClick={() => setSelectedCategory('all')}
          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
            selectedCategory === 'all'
              ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40'
              : 'bg-[#141822] text-slate-400 border-white/8 hover:text-slate-200'
          }`}
        >
          全部 ({packs.length})
        </button>

        {categories.map((cat) => (
          <button
            key={cat.id}
            onClick={() => setSelectedCategory(cat.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
              selectedCategory === cat.id
                ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/40'
                : 'bg-[#141822] text-slate-400 border-white/8 hover:text-slate-200'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Pack Grid */}
      {loading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-2.5 text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
          <span className="text-xs">正在从开源词库仓库拉取目录...</span>
        </div>
      ) : filteredPacks.length === 0 ? (
        <div className="py-16 text-center text-xs text-slate-500 rounded-2xl border border-dashed border-white/10">
          没有匹配的词书，试试清空搜索词或切换分类。
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredPacks.map((pack) => {
            const installed = installedMap[pack.id];
            const hasUpdate = Boolean(installed && installed.version !== pack.version);
            const isInstalling = installingId === pack.id;

            return (
              <div
                key={pack.id}
                className="rounded-2xl bg-[#141822] border border-white/8 hover:border-white/15 p-5 flex flex-col justify-between gap-4 transition"
              >
                <div className="space-y-3">
                  {/* Title & Badges */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <BookMarked className="w-4 h-4 text-indigo-300 shrink-0" />
                        <h3 className="text-sm font-bold text-white truncate">{pack.name}</h3>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">{pack.description}</p>
                    </div>
                    <span className="shrink-0 text-[10px] font-mono px-2 py-0.5 rounded-md bg-white/6 text-slate-300 border border-white/10">
                      {pack.level}
                    </span>
                  </div>

                  {/* Metrics Row */}
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="px-2 py-0.5 rounded-md bg-indigo-500/15 text-indigo-200 border border-indigo-400/20 font-medium">
                      {pack.wordCount.toLocaleString()} 词
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-white/5 text-slate-300">
                      {formatSize(pack.sizeBytes)}
                    </span>
                    {pack.hasExamples && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-300 border border-emerald-400/20">
                        双语例句{pack.exampleCoverage ? ` ${pack.exampleCoverage}%` : ''}
                      </span>
                    )}
                    {pack.hasPhonetics && (
                      <span className="px-2 py-0.5 rounded-md bg-sky-500/12 text-sky-300 border border-sky-400/20">
                        美英音标
                      </span>
                    )}
                  </div>

                  {/* Preview Words */}
                  {pack.previewWords.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] text-slate-500">示例词：</span>
                      {pack.previewWords.slice(0, 5).map((w) => (
                        <span
                          key={w}
                          className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-black/30 text-slate-300 border border-white/6"
                        >
                          {w}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Footer Action */}
                <div className="pt-3 border-t border-white/6 flex items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-500 truncate">
                    v{pack.version} · {pack.source}
                  </span>

                  {installed && !hasUpdate ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        已加入
                      </span>
                      <button
                        onClick={() => onPracticeCollection(installed.collectionId)}
                        className="px-3 py-1.5 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/35 text-xs font-semibold text-indigo-200 flex items-center gap-1 transition"
                      >
                        去练习 <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <button
                      disabled={installingId !== null}
                      onClick={() => void handleInstall(pack)}
                      className="shrink-0 flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-xs font-semibold shadow-sm transition"
                    >
                      {isInstalling ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          正在下载导入...
                        </>
                      ) : hasUpdate ? (
                        <>
                          <CloudDownload className="w-3.5 h-3.5" />
                          更新至 v{pack.version}
                        </>
                      ) : (
                        <>
                          <CloudDownload className="w-3.5 h-3.5" />
                          下载并加入词库
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
