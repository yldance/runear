import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalDatabase } from '@main/storage/database';
import { seedDatabaseIfEmpty } from '@main/storage/seed-data';
import { WordbookRepository } from '@main/storage/repositories/wordbook-repo';
import { ScriptRepository } from '@main/storage/repositories/script-repo';
import { SettingsRepository } from '@main/storage/repositories/settings-repo';

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'els-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'test.sqlite');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('LocalDatabase & Repositories', () => {
  it('seeds starter wordbooks and scripts, persists atomically, and reloads from disk', async () => {
    const dbPath = createTempDbPath();
    const db1 = await LocalDatabase.open(dbPath);
    seedDatabaseIfEmpty(db1);

    const wordbooks = new WordbookRepository(db1);
    const scripts = new ScriptRepository(db1);
    const settings = new SettingsRepository(db1);

    const cols = wordbooks.listCollections();
    expect(cols.length).toBe(3);
    expect(cols[0].totalCount).toBeGreaterThanOrEqual(16);

    const builtInScripts = scripts.list();
    expect(builtInScripts.length).toBeGreaterThanOrEqual(4);

    // Clone script & create wordbook + import words
    const cloned = scripts.clone('builtin-classic', '我的专享模板');
    expect(cloned.isBuiltin).toBe(false);

    const customCol = wordbooks.createCollection({ name: '测试词库', description: 'demo' });
    const importRes = wordbooks.bulkImportWords(
      customCol.id,
      'ubiquitous - 无处不在的\npragmatic | 务实的 | Keep it pragmatic. | 保持务实。',
      'auto',
    );
    expect(importRes.importedCount).toBe(2);

    const items = wordbooks.listItems(customCol.id, 'all');
    expect(items).toHaveLength(2);
    wordbooks.updateMastery(items[0].id, { masteryStatus: 'hard', isStarred: true });
    wordbooks.recordListen(items[0].id);
    wordbooks.recordListen(items[1].id);

    const stats1 = wordbooks.getDailyStats();
    expect(stats1.todayListens).toBe(2);
    expect(stats1.streakDays).toBe(1);
    expect(stats1.hardWords).toBe(1);

    settings.update({
      floating: { ...settings.get().floating, opacity: 0.82 },
      lastSessionConfig: {
        collectionId: customCol.id,
        filter: 'hard',
        batchSize: 15,
        order: 'random',
        loopMode: 'loop_list',
        repeatPerItem: 3,
        scriptId: cloned.id,
        globalRate: 1.05,
        hardWordBoost: true,
        blindMode: true,
        removeKnownFromLoop: true,
      },
    });
    db1.close();

    // Reopen from disk and verify persistence
    const db2 = await LocalDatabase.open(dbPath);
    const wordbooks2 = new WordbookRepository(db2);
    const scripts2 = new ScriptRepository(db2);
    const settings2 = new SettingsRepository(db2);

    expect(wordbooks2.listCollections().some((c) => c.id === customCol.id)).toBe(true);
    const hardItems = wordbooks2.listItems(customCol.id, 'hard');
    expect(hardItems).toHaveLength(1);
    expect(hardItems[0].isStarred).toBe(true);
    expect(scripts2.get(cloned.id)?.name).toBe('我的专享模板');
    expect(settings2.get().floating.opacity).toBe(0.82);
    expect(settings2.get().lastSessionConfig?.batchSize).toBe(15);
    expect(wordbooks2.getDailyStats().todayListens).toBe(2);

    db2.close();
  });
});
