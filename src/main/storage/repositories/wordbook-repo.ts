import crypto from 'crypto';
import type {
  CollectionWithStats,
  MasteryStatus,
  StudyCollection,
  StudyItem,
  WordItemPayload,
} from '@shared/models/study-item';
import type { DailyStudyStats, SessionFilter } from '@shared/models/session';
import { parseWordsInput } from '@shared/engine/word-importer';
import type { ImportWordsResult } from '@shared/ipc/channels';
import type { LocalDatabase } from '../database';

interface StudyItemRow {
  id: string;
  collection_id: string;
  item_type: 'word' | 'chunk';
  payload_json: string;
  mastery_status: MasteryStatus;
  is_starred: number;
  listen_count: number;
  hard_count: number;
  last_listened_at: number | null;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function rowToStudyItem(row: StudyItemRow): StudyItem {
  return {
    id: row.id,
    collectionId: row.collection_id,
    itemType: row.item_type,
    payload: JSON.parse(row.payload_json),
    masteryStatus: row.mastery_status,
    isStarred: Boolean(row.is_starred),
    listenCount: row.listen_count,
    hardCount: row.hard_count,
    lastListenedAt: row.last_listened_at,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } as StudyItem;
}

export class WordbookRepository {
  constructor(private db: LocalDatabase) {}

  listCollections(): CollectionWithStats[] {
    const rows = this.db.all<{
      id: string;
      name: string;
      description: string;
      kind: 'wordbook' | 'media_pack';
      created_at: number;
      updated_at: number;
      total_count: number;
      known_count: number;
      hard_count: number;
      starred_count: number;
    }>(`
      SELECT
        c.id, c.name, c.description, c.kind, c.created_at, c.updated_at,
        COUNT(i.id) AS total_count,
        SUM(CASE WHEN i.mastery_status = 'known' THEN 1 ELSE 0 END) AS known_count,
        SUM(CASE WHEN i.mastery_status = 'hard' THEN 1 ELSE 0 END) AS hard_count,
        SUM(CASE WHEN i.is_starred = 1 THEN 1 ELSE 0 END) AS starred_count
      FROM collections c
      LEFT JOIN study_items i ON i.collection_id = c.id
      GROUP BY c.id
      ORDER BY c.created_at ASC
    `);

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      kind: r.kind,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      totalCount: Number(r.total_count ?? 0),
      knownCount: Number(r.known_count ?? 0),
      hardCount: Number(r.hard_count ?? 0),
      starredCount: Number(r.starred_count ?? 0),
    }));
  }

  getCollection(id: string): StudyCollection | null {
    const row = this.db.get<{
      id: string;
      name: string;
      description: string;
      kind: 'wordbook' | 'media_pack';
      created_at: number;
      updated_at: number;
    }>('SELECT * FROM collections WHERE id = ?', [id]);
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      kind: row.kind,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  createCollection(input: { name: string; description: string }): StudyCollection {
    const id = `col-${crypto.randomUUID().slice(0, 8)}`;
    const now = Date.now();
    this.db.run(
      `INSERT INTO collections (id, name, description, kind, created_at, updated_at)
       VALUES (?, ?, ?, 'wordbook', ?, ?)`,
      [id, input.name.trim(), input.description.trim(), now, now],
    );
    return {
      id,
      name: input.name.trim(),
      description: input.description.trim(),
      kind: 'wordbook',
      createdAt: now,
      updatedAt: now,
    };
  }

  updateCollection(id: string, patch: { name?: string; description?: string }): StudyCollection {
    const existing = this.getCollection(id);
    if (!existing) throw new Error(`Collection not found: ${id}`);
    const name = patch.name !== undefined ? patch.name.trim() : existing.name;
    const description = patch.description !== undefined ? patch.description.trim() : existing.description;
    const now = Date.now();
    this.db.run('UPDATE collections SET name = ?, description = ?, updated_at = ? WHERE id = ?', [
      name,
      description,
      now,
      id,
    ]);
    return { ...existing, name, description, updatedAt: now };
  }

  deleteCollection(id: string): void {
    this.db.run('DELETE FROM study_items WHERE collection_id = ?', [id]);
    this.db.run('DELETE FROM collections WHERE id = ?', [id]);
  }

  listItems(collectionId: string, filter: SessionFilter = 'all'): StudyItem[] {
    let whereExtra = '';
    if (filter === 'unmastered') whereExtra = "AND mastery_status != 'known'";
    else if (filter === 'hard') whereExtra = "AND mastery_status = 'hard'";
    else if (filter === 'starred') whereExtra = 'AND is_starred = 1';

    const rows = this.db.all<StudyItemRow>(
      `SELECT * FROM study_items
       WHERE collection_id = ? ${whereExtra}
       ORDER BY sort_order ASC, created_at ASC`,
      [collectionId],
    );
    return rows.map(rowToStudyItem);
  }

  getItem(itemId: string): StudyItem | null {
    const row = this.db.get<StudyItemRow>('SELECT * FROM study_items WHERE id = ?', [itemId]);
    return row ? rowToStudyItem(row) : null;
  }

  createWord(collectionId: string, payload: WordItemPayload): StudyItem {
    const id = `item-${crypto.randomUUID().slice(0, 10)}`;
    const now = Date.now();
    const maxRow = this.db.get<{ max_order: number | null }>(
      'SELECT MAX(sort_order) AS max_order FROM study_items WHERE collection_id = ?',
      [collectionId],
    );
    const sortOrder = (maxRow?.max_order ?? -1) + 1;

    this.db.run(
      `INSERT INTO study_items
        (id, collection_id, item_type, payload_json, mastery_status, is_starred, listen_count, hard_count, last_listened_at, sort_order, created_at, updated_at)
       VALUES (?, ?, 'word', ?, 'new', 0, 0, 0, NULL, ?, ?, ?)`,
      [id, collectionId, JSON.stringify(payload), sortOrder, now, now],
    );

    return this.getItem(id)!;
  }

  updateWord(itemId: string, payload: WordItemPayload): StudyItem {
    const existing = this.getItem(itemId);
    if (!existing) throw new Error(`StudyItem not found: ${itemId}`);
    const now = Date.now();
    this.db.run('UPDATE study_items SET payload_json = ?, updated_at = ? WHERE id = ?', [
      JSON.stringify(payload),
      now,
      itemId,
    ]);
    return this.getItem(itemId)!;
  }

  deleteItem(itemId: string): void {
    this.db.run('DELETE FROM study_items WHERE id = ?', [itemId]);
  }

  bulkImportWords(
    collectionId: string,
    rawText: string,
    format: 'auto' | 'json' | 'csv' | 'text' = 'auto',
  ): ImportWordsResult {
    const parsed = parseWordsInput(rawText, format);
    if (parsed.items.length === 0) {
      return {
        importedCount: 0,
        skippedCount: parsed.skipped,
        errors: parsed.errors,
      };
    }

    const existingItems = this.listItems(collectionId, 'all');
    const existingTerms = new Set(
      existingItems
        .filter((i) => i.itemType === 'word')
        .map((i) => (i.payload as WordItemPayload).term.trim().toLowerCase()),
    );

    let maxOrder = existingItems.reduce((acc, item) => Math.max(acc, item.sortOrder), -1);
    let importedCount = 0;
    let duplicateSkipped = 0;
    const now = Date.now();

    this.db.transaction(() => {
      for (const word of parsed.items) {
        const key = word.term.trim().toLowerCase();
        if (existingTerms.has(key)) {
          duplicateSkipped++;
          continue;
        }
        existingTerms.add(key);
        maxOrder += 1;
        const id = `item-${crypto.randomUUID().slice(0, 10)}`;
        this.db.run(
          `INSERT INTO study_items
            (id, collection_id, item_type, payload_json, mastery_status, is_starred, listen_count, hard_count, last_listened_at, sort_order, created_at, updated_at)
           VALUES (?, ?, 'word', ?, 'new', 0, 0, 0, NULL, ?, ?, ?)`,
          [id, collectionId, JSON.stringify(word), maxOrder, now, now],
        );
        importedCount++;
      }
    });

    return {
      importedCount,
      skippedCount: parsed.skipped + duplicateSkipped,
      errors: parsed.errors,
    };
  }

  updateMastery(itemId: string, patch: { masteryStatus?: MasteryStatus; isStarred?: boolean }): StudyItem {
    const existing = this.getItem(itemId);
    if (!existing) throw new Error(`StudyItem not found: ${itemId}`);

    const nextStatus = patch.masteryStatus ?? existing.masteryStatus;
    const nextStarred = patch.isStarred !== undefined ? patch.isStarred : existing.isStarred;
    const nextHardCount =
      patch.masteryStatus === 'hard' && existing.masteryStatus !== 'hard'
        ? existing.hardCount + 1
        : existing.hardCount;
    const now = Date.now();

    this.db.run(
      `UPDATE study_items
       SET mastery_status = ?, is_starred = ?, hard_count = ?, updated_at = ?
       WHERE id = ?`,
      [nextStatus, nextStarred ? 1 : 0, nextHardCount, now, itemId],
    );

    return this.getItem(itemId)!;
  }

  recordListen(itemId: string): StudyItem | null {
    const existing = this.getItem(itemId);
    if (!existing) return null;
    const now = Date.now();
    const today = formatLocalDate(new Date(now));
    const nextStatus: MasteryStatus = existing.masteryStatus === 'new' ? 'learning' : existing.masteryStatus;
    this.db.transaction(() => {
      this.db.run(
        `UPDATE study_items
         SET listen_count = listen_count + 1, last_listened_at = ?, mastery_status = ?, updated_at = ?
         WHERE id = ?`,
        [now, nextStatus, now, itemId],
      );
      this.db.run(
        `INSERT INTO daily_stats (date, listen_count, updated_at)
         VALUES (?, 1, ?)
         ON CONFLICT(date) DO UPDATE SET listen_count = listen_count + 1, updated_at = excluded.updated_at`,
        [today, now],
      );
    });
    return this.getItem(itemId);
  }

  getDailyStats(): DailyStudyStats {
    const today = formatLocalDate(new Date());
    const todayRow = this.db.get<{ listen_count: number }>(
      'SELECT listen_count FROM daily_stats WHERE date = ?',
      [today],
    );
    const agg = this.db.get<{
      total_words: number;
      known_words: number;
      hard_words: number;
      starred_words: number;
    }>(`
      SELECT
        COUNT(*) AS total_words,
        SUM(CASE WHEN mastery_status = 'known' THEN 1 ELSE 0 END) AS known_words,
        SUM(CASE WHEN mastery_status = 'hard' THEN 1 ELSE 0 END) AS hard_words,
        SUM(CASE WHEN is_starred = 1 THEN 1 ELSE 0 END) AS starred_words
      FROM study_items
    `);

    const activeDates = this.db
      .all<{ date: string }>('SELECT date FROM daily_stats WHERE listen_count > 0 ORDER BY date DESC LIMIT 60')
      .map((r) => r.date);
    const activeSet = new Set(activeDates);

    let streakDays = 0;
    const cursor = new Date();
    // If user hasn't listened today yet, still count streak ending yesterday
    if (!activeSet.has(formatLocalDate(cursor))) {
      cursor.setDate(cursor.getDate() - 1);
    }
    while (activeSet.has(formatLocalDate(cursor))) {
      streakDays += 1;
      cursor.setDate(cursor.getDate() - 1);
    }

    return {
      todayDate: today,
      todayListens: Number(todayRow?.listen_count ?? 0),
      totalWords: Number(agg?.total_words ?? 0),
      knownWords: Number(agg?.known_words ?? 0),
      hardWords: Number(agg?.hard_words ?? 0),
      starredWords: Number(agg?.starred_words ?? 0),
      streakDays,
    };
  }

  resetCollectionMastery(collectionId: string): void {
    const now = Date.now();
    this.db.run(
      `UPDATE study_items
       SET mastery_status = 'new', listen_count = 0, hard_count = 0, last_listened_at = NULL, updated_at = ?
       WHERE collection_id = ?`,
      [now, collectionId],
    );
  }
}
