import crypto from 'crypto';
import type {
  CollectionKind,
  CollectionWithStats,
  MasteryStatus,
  StudyCollection,
  StudyItem,
  WordItemPayload,
} from '@shared/models/study-item';
import type { DailyStudyStats, SessionFilter } from '@shared/models/session';
import type { CatalogPackMeta, InstallPackResult } from '@shared/models/catalog';
import { parseWordsInput } from '@shared/engine/word-importer';
import { computeNextReview, endOfLocalDayMs } from '@shared/engine/srs-scheduler';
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
  review_stage: number;
  next_review_at: number | null;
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
    reviewStage: Number(row.review_stage ?? 0),
    nextReviewAt: row.next_review_at ?? null,
    lastListenedAt: row.last_listened_at,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } as StudyItem;
}

export class WordbookRepository {
  constructor(private db: LocalDatabase) {}

  listCollections(kind?: CollectionKind): CollectionWithStats[] {
    const todayEnd = endOfLocalDayMs(Date.now());
    const whereClause = kind ? 'WHERE c.kind = ?' : '';
    const params: unknown[] = kind ? [todayEnd, kind] : [todayEnd];
    const rows = this.db.all<{
      id: string;
      name: string;
      description: string;
      kind: 'wordbook' | 'media_pack';
      source_pack_id: string | null;
      source_pack_version: string | null;
      current_group_index: number;
      created_at: number;
      updated_at: number;
      total_count: number;
      known_count: number;
      hard_count: number;
      starred_count: number;
      due_count: number;
    }>(
      `
      SELECT
        c.id, c.name, c.description, c.kind, c.source_pack_id, c.source_pack_version,
        c.current_group_index, c.created_at, c.updated_at,
        COUNT(i.id) AS total_count,
        SUM(CASE WHEN i.mastery_status = 'known' THEN 1 ELSE 0 END) AS known_count,
        SUM(CASE WHEN i.mastery_status = 'hard' THEN 1 ELSE 0 END) AS hard_count,
        SUM(CASE WHEN i.is_starred = 1 THEN 1 ELSE 0 END) AS starred_count,
        SUM(CASE WHEN i.mastery_status = 'hard' OR (i.next_review_at IS NOT NULL AND i.next_review_at <= ?) THEN 1 ELSE 0 END) AS due_count
      FROM collections c
      LEFT JOIN study_items i ON i.collection_id = c.id
      ${whereClause}
      GROUP BY c.id
      ORDER BY c.created_at ASC
    `,
      params,
    );

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      kind: r.kind,
      sourcePackId: r.source_pack_id || undefined,
      sourcePackVersion: r.source_pack_version || undefined,
      currentGroupIndex: Number(r.current_group_index ?? 0),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      totalCount: Number(r.total_count ?? 0),
      knownCount: Number(r.known_count ?? 0),
      hardCount: Number(r.hard_count ?? 0),
      starredCount: Number(r.starred_count ?? 0),
      dueCount: Number(r.due_count ?? 0),
    }));
  }

  getCollection(id: string): StudyCollection | null {
    const row = this.db.get<{
      id: string;
      name: string;
      description: string;
      kind: 'wordbook' | 'media_pack';
      source_pack_id: string | null;
      source_pack_version: string | null;
      current_group_index: number;
      created_at: number;
      updated_at: number;
    }>('SELECT * FROM collections WHERE id = ?', [id]);
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      kind: row.kind,
      sourcePackId: row.source_pack_id || undefined,
      sourcePackVersion: row.source_pack_version || undefined,
      currentGroupIndex: Number(row.current_group_index ?? 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  setCollectionGroupIndex(collectionId: string, groupIndex: number): void {
    const safeIndex = Math.max(0, Math.floor(groupIndex || 0));
    this.db.run('UPDATE collections SET current_group_index = ?, updated_at = ? WHERE id = ?', [
      safeIndex,
      Date.now(),
      collectionId,
    ]);
  }

  getCollectionByPackId(packId: string): StudyCollection | null {
    const row = this.db.get<{ id: string }>('SELECT id FROM collections WHERE source_pack_id = ?', [
      packId,
    ]);
    return row ? this.getCollection(row.id) : null;
  }

  installOrUpdateCatalogPack(pack: CatalogPackMeta, words: WordItemPayload[]): InstallPackResult {
    const now = Date.now();
    const existingCol = this.getCollectionByPackId(pack.id);

    if (!existingCol) {
      const collectionId = `pack-${pack.id}-${crypto.randomUUID().slice(0, 6)}`;
      let addedCount = 0;
      const seen = new Set<string>();

      this.db.transaction(() => {
        this.db.run(
          `INSERT INTO collections (id, name, description, kind, source_pack_id, source_pack_version, created_at, updated_at)
           VALUES (?, ?, ?, 'wordbook', ?, ?, ?, ?)`,
          [collectionId, pack.name, pack.description, pack.id, pack.version, now, now],
        );

        words.forEach((raw, idx) => {
          const term = String(raw.term ?? '').trim();
          if (!term) return;
          const key = term.toLowerCase();
          if (seen.has(key)) return;
          seen.add(key);

          const payload: WordItemPayload = {
            term,
            phoneticUs: raw.phoneticUs || undefined,
            phoneticUk: raw.phoneticUk || undefined,
            partOfSpeech: raw.partOfSpeech || undefined,
            meaningZh: String(raw.meaningZh ?? '').trim() || '待补充释义',
            meaningEn: raw.meaningEn || undefined,
            exampleEn: raw.exampleEn || undefined,
            exampleZh: raw.exampleZh || undefined,
            pronunciationTip: raw.pronunciationTip || undefined,
            tags: Array.isArray(raw.tags) ? raw.tags : [],
          };

          this.db.run(
            `INSERT INTO study_items
              (id, collection_id, item_type, payload_json, mastery_status, is_starred, listen_count, hard_count, last_listened_at, sort_order, created_at, updated_at)
             VALUES (?, ?, 'word', ?, 'new', 0, 0, 0, NULL, ?, ?, ?)`,
            [`${collectionId}-w-${idx}`, collectionId, JSON.stringify(payload), idx, now, now],
          );
          addedCount++;
        });
      });

      return {
        collectionId,
        packId: pack.id,
        version: pack.version,
        addedCount,
        updatedCount: 0,
        totalCount: addedCount,
        mode: 'installed',
      };
    }

    // Non-destructive update: preserves user's masteryStatus, isStarred, listenCount, hardCount
    const existingItems = this.listItems(existingCol.id, 'all');
    const byTerm = new Map<string, StudyItem>();
    let maxOrder = -1;
    for (const item of existingItems) {
      maxOrder = Math.max(maxOrder, item.sortOrder);
      if (item.itemType === 'word') {
        byTerm.set((item.payload as WordItemPayload).term.trim().toLowerCase(), item);
      }
    }

    let addedCount = 0;
    let updatedCount = 0;

    this.db.transaction(() => {
      this.db.run(
        `UPDATE collections
         SET name = ?, description = ?, source_pack_version = ?, updated_at = ?
         WHERE id = ?`,
        [pack.name, pack.description, pack.version, now, existingCol.id],
      );

      for (const raw of words) {
        const term = String(raw.term ?? '').trim();
        if (!term) continue;
        const key = term.toLowerCase();
        const payload: WordItemPayload = {
          term,
          phoneticUs: raw.phoneticUs || undefined,
          phoneticUk: raw.phoneticUk || undefined,
          partOfSpeech: raw.partOfSpeech || undefined,
          meaningZh: String(raw.meaningZh ?? '').trim() || '待补充释义',
          meaningEn: raw.meaningEn || undefined,
          exampleEn: raw.exampleEn || undefined,
          exampleZh: raw.exampleZh || undefined,
          pronunciationTip: raw.pronunciationTip || undefined,
          tags: Array.isArray(raw.tags) ? raw.tags : [],
        };

        const existingItem = byTerm.get(key);
        if (existingItem) {
          this.db.run('UPDATE study_items SET payload_json = ?, updated_at = ? WHERE id = ?', [
            JSON.stringify(payload),
            now,
            existingItem.id,
          ]);
          updatedCount++;
        } else {
          maxOrder += 1;
          const id = `item-${crypto.randomUUID().slice(0, 10)}`;
          this.db.run(
            `INSERT INTO study_items
              (id, collection_id, item_type, payload_json, mastery_status, is_starred, listen_count, hard_count, last_listened_at, sort_order, created_at, updated_at)
             VALUES (?, ?, 'word', ?, 'new', 0, 0, 0, NULL, ?, ?, ?)`,
            [id, existingCol.id, JSON.stringify(payload), maxOrder, now, now],
          );
          addedCount++;
        }
      }
    });

    const totalCount = this.listItems(existingCol.id, 'all').length;
    return {
      collectionId: existingCol.id,
      packId: pack.id,
      version: pack.version,
      addedCount,
      updatedCount,
      totalCount,
      mode: 'updated',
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
      currentGroupIndex: 0,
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
    if (filter === 'due') {
      const todayEnd = endOfLocalDayMs(Date.now());
      const rows = this.db.all<StudyItemRow>(
        `SELECT * FROM study_items
         WHERE collection_id = ?
           AND (mastery_status = 'hard' OR (next_review_at IS NOT NULL AND next_review_at <= ?))
         ORDER BY
           CASE WHEN mastery_status = 'hard' THEN 0 ELSE 1 END ASC,
           COALESCE(next_review_at, 0) ASC,
           sort_order ASC`,
        [collectionId, todayEnd],
      );
      return rows.map(rowToStudyItem);
    }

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

  listAllDueItems(nowMs: number = Date.now()): StudyItem[] {
    const todayEnd = endOfLocalDayMs(nowMs);
    const rows = this.db.all<StudyItemRow>(
      `SELECT * FROM study_items
       WHERE mastery_status = 'hard' OR (next_review_at IS NOT NULL AND next_review_at <= ?)
       ORDER BY
         CASE WHEN mastery_status = 'hard' THEN 0 ELSE 1 END ASC,
         COALESCE(next_review_at, 0) ASC,
         last_listened_at ASC`,
      [todayEnd],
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

    let nextReviewStage = existing.reviewStage;
    let nextReviewAt = existing.nextReviewAt;
    if (patch.masteryStatus === 'hard') {
      const srs = computeNextReview(existing.reviewStage, existing.nextReviewAt, existing.lastListenedAt, 'hard', now);
      nextReviewStage = srs.reviewStage;
      nextReviewAt = srs.nextReviewAt;
    } else if (patch.masteryStatus === 'known') {
      const srs = computeNextReview(existing.reviewStage, existing.nextReviewAt, existing.lastListenedAt, 'known', now);
      nextReviewStage = srs.reviewStage;
      nextReviewAt = srs.nextReviewAt;
    }

    this.db.run(
      `UPDATE study_items
       SET mastery_status = ?, is_starred = ?, hard_count = ?, review_stage = ?, next_review_at = ?, updated_at = ?
       WHERE id = ?`,
      [nextStatus, nextStarred ? 1 : 0, nextHardCount, nextReviewStage, nextReviewAt, now, itemId],
    );

    return this.getItem(itemId)!;
  }

  recordListen(itemId: string, nowMs: number = Date.now()): StudyItem | null {
    const existing = this.getItem(itemId);
    if (!existing) return null;
    const now = nowMs;
    const today = formatLocalDate(new Date(now));
    const nextStatus: MasteryStatus = existing.masteryStatus === 'new' ? 'learning' : existing.masteryStatus;
    const srs = computeNextReview(
      existing.reviewStage,
      existing.nextReviewAt,
      existing.lastListenedAt,
      'listened',
      now,
    );

    this.db.transaction(() => {
      this.db.run(
        `UPDATE study_items
         SET listen_count = listen_count + 1,
             last_listened_at = ?,
             mastery_status = ?,
             review_stage = ?,
             next_review_at = ?,
             updated_at = ?
         WHERE id = ?`,
        [now, nextStatus, srs.reviewStage, srs.nextReviewAt, now, itemId],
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

  getDailyStats(nowMs: number = Date.now()): DailyStudyStats {
    const today = formatLocalDate(new Date(nowMs));
    const todayEnd = endOfLocalDayMs(nowMs);
    const todayRow = this.db.get<{ listen_count: number }>(
      'SELECT listen_count FROM daily_stats WHERE date = ?',
      [today],
    );
    const agg = this.db.get<{
      total_words: number;
      known_words: number;
      hard_words: number;
      starred_words: number;
      due_words: number;
    }>(
      `
      SELECT
        COUNT(*) AS total_words,
        SUM(CASE WHEN mastery_status = 'known' THEN 1 ELSE 0 END) AS known_words,
        SUM(CASE WHEN mastery_status = 'hard' THEN 1 ELSE 0 END) AS hard_words,
        SUM(CASE WHEN is_starred = 1 THEN 1 ELSE 0 END) AS starred_words,
        SUM(CASE WHEN mastery_status = 'hard' OR (next_review_at IS NOT NULL AND next_review_at <= ?) THEN 1 ELSE 0 END) AS due_words
      FROM study_items
    `,
      [todayEnd],
    );

    const activeDates = this.db
      .all<{ date: string }>('SELECT date FROM daily_stats WHERE listen_count > 0 ORDER BY date DESC LIMIT 60')
      .map((r) => r.date);
    const activeSet = new Set(activeDates);

    let streakDays = 0;
    const cursor = new Date(nowMs);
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
      dueReviewWords: Number(agg?.due_words ?? 0),
      streakDays,
    };
  }

  resetCollectionMastery(collectionId: string): void {
    const now = Date.now();
    this.db.transaction(() => {
      this.db.run(
        `UPDATE study_items
         SET mastery_status = 'new',
             listen_count = 0,
             hard_count = 0,
             review_stage = 0,
             next_review_at = NULL,
             last_listened_at = NULL,
             updated_at = ?
         WHERE collection_id = ?`,
        [now, collectionId],
      );
      this.db.run(
        'UPDATE collections SET current_group_index = 0, updated_at = ? WHERE id = ?',
        [now, collectionId],
      );
    });
  }
}
