import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocalDatabase } from '@main/storage/database';
import { WordbookRepository } from '@main/storage/repositories/wordbook-repo';
import { CatalogService, type FetchLike } from '@main/catalog/catalog-service';
import type { WordbookCatalog, WordbookPackFile } from '@shared/models/catalog';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'els-catalog-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const mockCatalogV1: WordbookCatalog = {
  schemaVersion: 1,
  updatedAt: '2026-12-13T00:00:00Z',
  repo: 'yldance/els-wordbooks',
  categories: [{ id: 'exam', label: '考试进阶' }],
  packs: [
    {
      id: 'ielts-core',
      name: '雅思核心词汇（IELTS）',
      description: '雅思高频词',
      category: 'exam',
      level: 'B2-C1',
      wordCount: 2,
      exampleCoverage: 100,
      hasExamples: true,
      hasPhonetics: true,
      file: 'packs/ielts-core.json',
      sizeBytes: 512,
      version: '1.0.0',
      tags: ['雅思'],
      source: 'test',
      previewWords: ['cancel', 'budget'],
    },
  ],
};

const mockPackV1: WordbookPackFile = {
  id: 'ielts-core',
  version: '1.0.0',
  words: [
    {
      term: 'cancel',
      phoneticUs: '/ˈkænsl/',
      meaningZh: '取消',
      exampleEn: 'Our flight was cancelled.',
      exampleZh: '我们的航班取消了。',
      tags: ['雅思'],
    },
    {
      term: 'budget',
      phoneticUs: '/ˈbʌdʒɪt/',
      meaningZh: '预算',
      tags: ['雅思'],
    },
  ],
};

describe('CatalogService & Non-Destructive Pack Installation', () => {
  it('falls back to secondary mirror, installs pack to SQLite, and preserves mastery on update', async () => {
    const dir = createTempDir();
    const db = await LocalDatabase.open(path.join(dir, 'test.sqlite'));
    const repo = new WordbookRepository(db);

    let currentCatalog = mockCatalogV1;
    let currentPack = mockPackV1;

    const fetcher: FetchLike = vi.fn(async (url: string) => {
      // Simulate primary mirror failure to verify automatic fallback
      if (url.startsWith('https://mirror-a.example')) {
        throw new Error('Mirror A timeout');
      }
      if (url.endsWith('/catalog.json')) {
        return { ok: true, status: 200, json: async () => currentCatalog };
      }
      if (url.endsWith('/packs/ielts-core.json')) {
        return { ok: true, status: 200, json: async () => currentPack };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });

    const service = new CatalogService(repo, {
      cacheDir: dir,
      baseUrls: ['https://mirror-a.example', 'https://mirror-b.example'],
      fetcher,
    });

    // 1. Fetch catalog via fallback mirror
    const fetched = await service.fetchCatalog(true);
    expect(fetched.sourceUrl).toBe('https://mirror-b.example/catalog.json');
    expect(fetched.fromCache).toBe(false);
    expect(fetched.catalog.packs).toHaveLength(1);
    expect(fetched.installedByPackId).toEqual({});

    // 2. Install pack
    const installed = await service.installPack('ielts-core');
    expect(installed.mode).toBe('installed');
    expect(installed.addedCount).toBe(2);

    const items = repo.listItems(installed.collectionId, 'all');
    expect(items).toHaveLength(2);

    // User marks "cancel" as hard & starred
    repo.updateMastery(items[0].id, { masteryStatus: 'hard', isStarred: true });
    repo.recordListen(items[0].id);

    // 3. Publish v1.1.0 with an improved example and 1 new word -> non-destructive update
    currentCatalog = {
      ...mockCatalogV1,
      packs: [{ ...mockCatalogV1.packs[0], version: '1.1.0', wordCount: 3 }],
    };
    currentPack = {
      id: 'ielts-core',
      version: '1.1.0',
      words: [
        ...mockPackV1.words,
        {
          term: 'schedule',
          phoneticUs: '/ˈskedʒuːl/',
          meaningZh: '日程；安排',
          tags: ['雅思'],
        },
      ],
    };

    await service.fetchCatalog(true);
    const updated = await service.installPack('ielts-core');
    expect(updated.mode).toBe('updated');
    expect(updated.addedCount).toBe(1);
    expect(updated.updatedCount).toBe(2);
    expect(updated.totalCount).toBe(3);

    // Verify user's mastery & star on "cancel" were preserved!
    const refreshedItems = repo.listItems(installed.collectionId, 'all');
    const cancelItem = refreshedItems.find((i) => i.itemType === 'word' && i.payload.term === 'cancel');
    expect(cancelItem?.masteryStatus).toBe('hard');
    expect(cancelItem?.isStarred).toBe(true);
    expect(cancelItem?.listenCount).toBe(1);

    db.close();
  });
});
