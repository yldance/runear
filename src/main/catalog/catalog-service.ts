import fs from 'fs';
import path from 'path';
import type {
  CatalogFetchResult,
  CatalogPackMeta,
  InstallPackResult,
  InstalledPackInfo,
  WordbookCatalog,
  WordbookPackFile,
} from '@shared/models/catalog';
import type { WordbookRepository } from '../storage/repositories/wordbook-repo';

export const DEFAULT_CATALOG_BASE_URLS = [
  'https://cdn.jsdelivr.net/gh/yldance/els-wordbooks@main',
  'https://raw.githubusercontent.com/yldance/els-wordbooks/main',
] as const;

export const DEFAULT_CONTRIBUTE_URL = 'https://github.com/yldance/els-wordbooks';

export type FetchLike = (input: string, init?: { signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

interface CachedCatalogRecord {
  catalog: WordbookCatalog;
  sourceUrl: string;
  fetchedAt: number;
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export class CatalogService {
  private readonly cacheFilePath: string | null;
  private readonly baseUrls: string[];
  private readonly fetcher: FetchLike;
  private lastCatalog: CachedCatalogRecord | null = null;

  constructor(
    private readonly wordbooks: WordbookRepository,
    options?: {
      cacheDir?: string;
      baseUrls?: string[];
      fetcher?: FetchLike;
    },
  ) {
    this.cacheFilePath = options?.cacheDir ? path.join(options.cacheDir, 'wordbook-catalog.json') : null;
    this.baseUrls = (options?.baseUrls ?? [...DEFAULT_CATALOG_BASE_URLS]).map(normalizeBaseUrl);
    this.fetcher = options?.fetcher ?? ((input, init) => fetch(input, init));
  }

  private getInstalledMap(): Record<string, InstalledPackInfo> {
    const map: Record<string, InstalledPackInfo> = {};
    for (const col of this.wordbooks.listCollections()) {
      if (col.sourcePackId) {
        map[col.sourcePackId] = {
          packId: col.sourcePackId,
          version: col.sourcePackVersion || '1.0.0',
          collectionId: col.id,
          wordCount: col.totalCount,
        };
      }
    }
    return map;
  }

  private readCache(): CachedCatalogRecord | null {
    if (this.lastCatalog) return this.lastCatalog;
    if (!this.cacheFilePath || !fs.existsSync(this.cacheFilePath)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(this.cacheFilePath, 'utf8')) as CachedCatalogRecord;
      if (raw?.catalog?.packs && Array.isArray(raw.catalog.packs)) {
        this.lastCatalog = raw;
        return raw;
      }
    } catch {
      // Ignore corrupt cache
    }
    return null;
  }

  private writeCache(record: CachedCatalogRecord): void {
    this.lastCatalog = record;
    if (!this.cacheFilePath) return;
    try {
      fs.mkdirSync(path.dirname(this.cacheFilePath), { recursive: true });
      fs.writeFileSync(this.cacheFilePath, JSON.stringify(record), 'utf8');
    } catch {
      // Non-fatal cache write error
    }
  }

  private async fetchJsonWithMirrors<T>(relativePath: string, timeoutMs = 12000): Promise<{ data: T; url: string }> {
    const errors: string[] = [];

    for (const base of this.baseUrls) {
      const fullUrl = `${base}/${relativePath.replace(/^\/+/, '')}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await this.fetcher(fullUrl, { signal: controller.signal });
        if (!res.ok) {
          errors.push(`${fullUrl} (HTTP ${res.status})`);
          continue;
        }
        const data = (await res.json()) as T;
        return { data, url: fullUrl };
      } catch (err) {
        errors.push(`${fullUrl} (${(err as Error).message})`);
      } finally {
        clearTimeout(timer);
      }
    }

    throw new Error(`无法连接在线词库源：${errors.join('；')}`);
  }

  async fetchCatalog(forceRefresh = false): Promise<CatalogFetchResult> {
    const cached = this.readCache();
    // Use recent cache (<10 min) unless forceRefresh is requested
    if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 10 * 60 * 1000) {
      return {
        ...cached,
        fromCache: true,
        installedByPackId: this.getInstalledMap(),
      };
    }

    try {
      const { data, url } = await this.fetchJsonWithMirrors<WordbookCatalog>('catalog.json', 10000);
      if (!data || !Array.isArray(data.packs)) {
        throw new Error('词库索引 catalog.json 格式无效');
      }
      const record: CachedCatalogRecord = {
        catalog: data,
        sourceUrl: url,
        fetchedAt: Date.now(),
      };
      this.writeCache(record);
      return {
        ...record,
        fromCache: false,
        installedByPackId: this.getInstalledMap(),
      };
    } catch (err) {
      if (cached) {
        return {
          ...cached,
          fromCache: true,
          installedByPackId: this.getInstalledMap(),
        };
      }
      throw err;
    }
  }

  async installPack(packId: string): Promise<InstallPackResult> {
    const catalogRes = await this.fetchCatalog(false);
    const packMeta: CatalogPackMeta | undefined = catalogRes.catalog.packs.find((p) => p.id === packId);
    if (!packMeta) {
      throw new Error(`词库广场中找不到词书：${packId}`);
    }

    const { data } = await this.fetchJsonWithMirrors<WordbookPackFile>(packMeta.file, 25000);
    if (!data || !Array.isArray(data.words) || data.words.length === 0) {
      throw new Error(`词书数据包无效或为空：${packMeta.name}`);
    }

    return this.wordbooks.installOrUpdateCatalogPack(packMeta, data.words);
  }
}
