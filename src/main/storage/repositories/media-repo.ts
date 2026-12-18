import crypto from 'crypto';
import type { ChunkItemPayload, ChunkStudyItem, MasteryStatus } from '@shared/models/study-item';
import type {
  MediaSource,
  MediaSourcePlatform,
  MediaType,
  TranscriptEngine,
  TranscriptStatus,
} from '@shared/models/media';
import type { SessionFilter } from '@shared/models/session';
import { endOfLocalDayMs } from '@shared/engine/srs-scheduler';
import type { LocalDatabase } from '../database';

interface MediaSourceRow {
  id: string;
  title: string;
  file_path: string;
  audio_path: string | null;
  subtitle_path: string | null;
  thumbnail_path: string | null;
  source_url: string | null;
  source_platform: MediaSourcePlatform | null;
  media_type: MediaType;
  duration_ms: number;
  file_size_bytes: number;
  audio_size_bytes: number;
  video_slimmed: number;
  last_played_at: number | null;
  collection_id: string | null;
  transcript_status: TranscriptStatus;
  transcript_error: string | null;
  transcript_engine: TranscriptEngine | null;
  created_at: number;
  updated_at: number;
  sentence_count?: number;
  hard_count?: number;
  known_count?: number;
  starred_count?: number;
}

interface ChunkItemRow {
  id: string;
  collection_id: string;
  item_type: 'chunk';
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

function rowToMediaSource(row: MediaSourceRow): MediaSource {
  return {
    id: row.id,
    title: row.title,
    filePath: row.file_path,
    audioPath: row.audio_path || undefined,
    subtitlePath: row.subtitle_path || undefined,
    thumbnailPath: row.thumbnail_path || undefined,
    sourceUrl: row.source_url || undefined,
    sourcePlatform: row.source_platform || 'local',
    mediaType: row.media_type || 'video',
    durationMs: Number(row.duration_ms ?? 0),
    fileSizeBytes: Number(row.file_size_bytes ?? 0),
    audioSizeBytes: Number(row.audio_size_bytes ?? 0),
    isManagedFile: false,
    videoSlimmed: Boolean(row.video_slimmed),
    lastPlayedAt: row.last_played_at ?? null,
    collectionId: row.collection_id || '',
    transcriptStatus: row.transcript_status || 'none',
    transcriptError: row.transcript_error || undefined,
    transcriptEngine: row.transcript_engine || undefined,
    sentenceCount: Number(row.sentence_count ?? 0),
    hardCount: Number(row.hard_count ?? 0),
    knownCount: Number(row.known_count ?? 0),
    starredCount: Number(row.starred_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToChunkItem(row: ChunkItemRow): ChunkStudyItem {
  const raw = JSON.parse(row.payload_json) as ChunkItemPayload;
  return {
    id: row.id,
    collectionId: row.collection_id,
    itemType: 'chunk',
    payload: {
      mediaSourceId: raw.mediaSourceId,
      startMs: Number(raw.startMs ?? 0),
      endMs: Number(raw.endMs ?? 0),
      transcript: String(raw.transcript ?? ''),
      translationZh: raw.translationZh || undefined,
      linkingNotes: Array.isArray(raw.linkingNotes) ? raw.linkingNotes : [],
      tags: Array.isArray(raw.tags) ? raw.tags : [],
    },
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
  };
}

export class MediaRepository {
  constructor(private db: LocalDatabase) {}

  listSources(): MediaSource[] {
    const rows = this.db.all<MediaSourceRow>(
      `
      SELECT
        m.*,
        COUNT(i.id) AS sentence_count,
        SUM(CASE WHEN i.mastery_status = 'hard' THEN 1 ELSE 0 END) AS hard_count,
        SUM(CASE WHEN i.mastery_status = 'known' THEN 1 ELSE 0 END) AS known_count,
        SUM(CASE WHEN i.is_starred = 1 THEN 1 ELSE 0 END) AS starred_count
      FROM media_sources m
      LEFT JOIN study_items i ON i.collection_id = m.collection_id AND i.item_type = 'chunk'
      GROUP BY m.id
      ORDER BY m.created_at DESC
    `,
    );
    return rows.map(rowToMediaSource);
  }

  getSource(id: string): MediaSource | null {
    const row = this.db.get<MediaSourceRow>(
      `
      SELECT
        m.*,
        COUNT(i.id) AS sentence_count,
        SUM(CASE WHEN i.mastery_status = 'hard' THEN 1 ELSE 0 END) AS hard_count,
        SUM(CASE WHEN i.mastery_status = 'known' THEN 1 ELSE 0 END) AS known_count,
        SUM(CASE WHEN i.is_starred = 1 THEN 1 ELSE 0 END) AS starred_count
      FROM media_sources m
      LEFT JOIN study_items i ON i.collection_id = m.collection_id AND i.item_type = 'chunk'
      WHERE m.id = ?
      GROUP BY m.id
    `,
      [id],
    );
    return row ? rowToMediaSource(row) : null;
  }

  findSourceByUrl(sourceUrl: string): MediaSource | null {
    const clean = sourceUrl.trim();
    if (!clean) return null;
    const row = this.db.get<{ id: string }>(
      'SELECT id FROM media_sources WHERE source_url = ? ORDER BY created_at DESC LIMIT 1',
      [clean],
    );
    return row ? this.getSource(row.id) : null;
  }

  createSource(input: {
    id?: string;
    title: string;
    filePath: string;
    audioPath?: string;
    subtitlePath?: string;
    thumbnailPath?: string;
    sourceUrl?: string;
    sourcePlatform?: MediaSourcePlatform;
    mediaType: MediaType;
    durationMs: number;
    fileSizeBytes?: number;
    audioSizeBytes?: number;
  }): MediaSource {
    const id = input.id || `media-${crypto.randomUUID().slice(0, 10)}`;
    const collectionId = `mpack-${id}`;
    const now = Date.now();
    const cleanTitle = input.title.trim() || '未命名视频';

    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO collections (id, name, description, kind, created_at, updated_at)
         VALUES (?, ?, ?, 'media_pack', ?, ?)`,
        [collectionId, cleanTitle, `视频精听 · ${cleanTitle}`, now, now],
      );

      this.db.run(
        `INSERT INTO media_sources
          (id, title, file_path, audio_path, subtitle_path, thumbnail_path, source_url, source_platform, media_type, duration_ms, file_size_bytes, audio_size_bytes, video_slimmed, last_played_at, collection_id, transcript_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'none', ?, ?)`,
        [
          id,
          cleanTitle,
          input.filePath,
          input.audioPath ?? null,
          input.subtitlePath ?? null,
          input.thumbnailPath ?? null,
          input.sourceUrl ?? null,
          input.sourcePlatform ?? 'local',
          input.mediaType,
          Math.max(0, Math.round(input.durationMs || 0)),
          Math.max(0, Math.round(input.fileSizeBytes || 0)),
          Math.max(0, Math.round(input.audioSizeBytes || 0)),
          now,
          collectionId,
          now,
          now,
        ],
      );
    });

    return this.getSource(id)!;
  }

  updateSource(
    id: string,
    patch: {
      title?: string;
      filePath?: string;
      audioPath?: string;
      subtitlePath?: string;
      thumbnailPath?: string | null;
      mediaType?: MediaType;
      durationMs?: number;
      fileSizeBytes?: number;
      audioSizeBytes?: number;
      videoSlimmed?: boolean;
      lastPlayedAt?: number | null;
      transcriptStatus?: TranscriptStatus;
      transcriptError?: string | null;
      transcriptEngine?: TranscriptEngine | null;
    },
  ): MediaSource {
    const existing = this.getSource(id);
    if (!existing) throw new Error(`MediaSource not found: ${id}`);

    const now = Date.now();
    const title = patch.title !== undefined ? patch.title.trim() || existing.title : existing.title;
    const filePath = patch.filePath !== undefined ? patch.filePath : existing.filePath;
    const audioPath = patch.audioPath !== undefined ? patch.audioPath : existing.audioPath ?? null;
    const subtitlePath =
      patch.subtitlePath !== undefined ? patch.subtitlePath : existing.subtitlePath ?? null;
    const thumbnailPath =
      patch.thumbnailPath !== undefined ? patch.thumbnailPath : existing.thumbnailPath ?? null;
    const mediaType = patch.mediaType ?? existing.mediaType;
    const durationMs =
      patch.durationMs !== undefined ? Math.max(0, Math.round(patch.durationMs)) : existing.durationMs;
    const fileSizeBytes =
      patch.fileSizeBytes !== undefined
        ? Math.max(0, Math.round(patch.fileSizeBytes))
        : existing.fileSizeBytes;
    const audioSizeBytes =
      patch.audioSizeBytes !== undefined
        ? Math.max(0, Math.round(patch.audioSizeBytes))
        : existing.audioSizeBytes;
    const videoSlimmed =
      patch.videoSlimmed !== undefined ? (patch.videoSlimmed ? 1 : 0) : existing.videoSlimmed ? 1 : 0;
    const lastPlayedAt =
      patch.lastPlayedAt !== undefined ? patch.lastPlayedAt : existing.lastPlayedAt;
    const transcriptStatus = patch.transcriptStatus ?? existing.transcriptStatus;
    const transcriptError =
      patch.transcriptError !== undefined ? patch.transcriptError : existing.transcriptError ?? null;
    const transcriptEngine =
      patch.transcriptEngine !== undefined ? patch.transcriptEngine : existing.transcriptEngine ?? null;

    this.db.transaction(() => {
      this.db.run(
        `UPDATE media_sources
         SET title = ?, file_path = ?, audio_path = ?, subtitle_path = ?, thumbnail_path = ?,
             media_type = ?, duration_ms = ?, file_size_bytes = ?, audio_size_bytes = ?,
             video_slimmed = ?, last_played_at = ?,
             transcript_status = ?, transcript_error = ?, transcript_engine = ?, updated_at = ?
         WHERE id = ?`,
        [
          title,
          filePath,
          audioPath,
          subtitlePath,
          thumbnailPath,
          mediaType,
          durationMs,
          fileSizeBytes,
          audioSizeBytes,
          videoSlimmed,
          lastPlayedAt,
          transcriptStatus,
          transcriptError,
          transcriptEngine,
          now,
          id,
        ],
      );
      if (patch.title !== undefined && existing.collectionId) {
        this.db.run('UPDATE collections SET name = ?, updated_at = ? WHERE id = ?', [
          title,
          now,
          existing.collectionId,
        ]);
      }
    });

    return this.getSource(id)!;
  }

  touchLastPlayed(id: string): void {
    this.db.run('UPDATE media_sources SET last_played_at = ? WHERE id = ?', [Date.now(), id]);
  }

  deleteSource(id: string): MediaSource | null {
    const existing = this.getSource(id);
    if (!existing) return null;

    this.db.transaction(() => {
      if (existing.collectionId) {
        this.db.run('DELETE FROM study_items WHERE collection_id = ?', [existing.collectionId]);
        this.db.run('DELETE FROM collections WHERE id = ?', [existing.collectionId]);
      }
      this.db.run('DELETE FROM media_sources WHERE id = ?', [id]);
    });

    return existing;
  }

  listSentences(mediaSourceId: string, filter: SessionFilter = 'all'): ChunkStudyItem[] {
    const source = this.getSource(mediaSourceId);
    if (!source?.collectionId) return [];

    if (filter === 'due') {
      const todayEnd = endOfLocalDayMs(Date.now());
      const rows = this.db.all<ChunkItemRow>(
        `SELECT * FROM study_items
         WHERE collection_id = ? AND item_type = 'chunk'
           AND (mastery_status = 'hard' OR (next_review_at IS NOT NULL AND next_review_at <= ?))
         ORDER BY sort_order ASC`,
        [source.collectionId, todayEnd],
      );
      return rows.map(rowToChunkItem);
    }

    let whereExtra = '';
    if (filter === 'unmastered') whereExtra = "AND mastery_status != 'known'";
    else if (filter === 'hard') whereExtra = "AND mastery_status = 'hard'";
    else if (filter === 'starred') whereExtra = 'AND is_starred = 1';

    const rows = this.db.all<ChunkItemRow>(
      `SELECT * FROM study_items
       WHERE collection_id = ? AND item_type = 'chunk' ${whereExtra}
       ORDER BY sort_order ASC, created_at ASC`,
      [source.collectionId],
    );
    return rows.map(rowToChunkItem);
  }

  getChunk(itemId: string): ChunkStudyItem | null {
    const row = this.db.get<ChunkItemRow>(
      "SELECT * FROM study_items WHERE id = ? AND item_type = 'chunk'",
      [itemId],
    );
    return row ? rowToChunkItem(row) : null;
  }

  replaceSentences(
    mediaSourceId: string,
    payloads: ChunkItemPayload[],
    preservedByKey?: Map<string, { masteryStatus: string; isStarred: boolean }>,
  ): ChunkStudyItem[] {
    const source = this.getSource(mediaSourceId);
    if (!source?.collectionId) {
      throw new Error(`MediaSource not found: ${mediaSourceId}`);
    }

    const now = Date.now();
    const sorted = [...payloads].sort((a, b) => a.startMs - b.startMs);

    this.db.transaction(() => {
      this.db.run("DELETE FROM study_items WHERE collection_id = ? AND item_type = 'chunk'", [
        source.collectionId,
      ]);

      sorted.forEach((payload, idx) => {
        const id = `chunk-${crypto.randomUUID().slice(0, 10)}`;
        const normalized: ChunkItemPayload = {
          mediaSourceId,
          startMs: Math.max(0, Math.round(payload.startMs)),
          endMs: Math.max(Math.round(payload.startMs) + 200, Math.round(payload.endMs)),
          transcript: payload.transcript.trim(),
          translationZh: payload.translationZh?.trim() || undefined,
          linkingNotes: Array.isArray(payload.linkingNotes)
            ? payload.linkingNotes.map((n) => n.trim()).filter(Boolean)
            : [],
          tags: Array.isArray(payload.tags) ? payload.tags : [],
        };
        const key = normalized.transcript.toLowerCase();
        const preserved = preservedByKey?.get(key);
        const masteryStatus = preserved?.masteryStatus ?? 'new';
        const isStarred = preserved?.isStarred ? 1 : 0;
        this.db.run(
          `INSERT INTO study_items
            (id, collection_id, item_type, payload_json, mastery_status, is_starred, listen_count, hard_count, last_listened_at, sort_order, created_at, updated_at)
           VALUES (?, ?, 'chunk', ?, ?, ?, 0, 0, NULL, ?, ?, ?)`,
          [id, source.collectionId, JSON.stringify(normalized), masteryStatus, isStarred, idx, now, now],
        );
      });
    });

    return this.listSentences(mediaSourceId, 'all');
  }

  createSentence(
    mediaSourceId: string,
    payload: Omit<ChunkItemPayload, 'mediaSourceId'>,
  ): ChunkStudyItem {
    const source = this.getSource(mediaSourceId);
    if (!source?.collectionId) throw new Error(`MediaSource not found: ${mediaSourceId}`);

    const existing = this.listSentences(mediaSourceId, 'all');
    const id = `chunk-${crypto.randomUUID().slice(0, 10)}`;
    const now = Date.now();
    const fullPayload: ChunkItemPayload = {
      mediaSourceId,
      startMs: Math.max(0, Math.round(payload.startMs)),
      endMs: Math.max(Math.round(payload.startMs) + 200, Math.round(payload.endMs)),
      transcript: payload.transcript.trim(),
      translationZh: payload.translationZh?.trim() || undefined,
      linkingNotes: Array.isArray(payload.linkingNotes) ? payload.linkingNotes : [],
      tags: Array.isArray(payload.tags) ? payload.tags : [],
    };

    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO study_items
          (id, collection_id, item_type, payload_json, mastery_status, is_starred, listen_count, hard_count, last_listened_at, sort_order, created_at, updated_at)
         VALUES (?, ?, 'chunk', ?, 'new', 0, 0, 0, NULL, ?, ?, ?)`,
        [id, source.collectionId, JSON.stringify(fullPayload), existing.length, now, now],
      );
      this.resortCollectionChunks(source.collectionId);
    });

    return this.getChunk(id)!;
  }

  updateSentence(itemId: string, patch: Partial<ChunkItemPayload>): ChunkStudyItem {
    const existing = this.getChunk(itemId);
    if (!existing) throw new Error(`ChunkStudyItem not found: ${itemId}`);

    const startMs =
      patch.startMs !== undefined ? Math.max(0, Math.round(patch.startMs)) : existing.payload.startMs;
    const rawEndMs =
      patch.endMs !== undefined ? Math.round(patch.endMs) : existing.payload.endMs;
    const endMs = Math.max(startMs + 200, rawEndMs);

    const nextPayload: ChunkItemPayload = {
      ...existing.payload,
      ...patch,
      mediaSourceId: existing.payload.mediaSourceId,
      startMs,
      endMs,
      transcript:
        patch.transcript !== undefined ? patch.transcript.trim() : existing.payload.transcript,
      translationZh:
        patch.translationZh !== undefined
          ? patch.translationZh.trim() || undefined
          : existing.payload.translationZh,
      linkingNotes:
        patch.linkingNotes !== undefined
          ? patch.linkingNotes.map((n) => n.trim()).filter(Boolean)
          : existing.payload.linkingNotes,
    };

    this.db.run('UPDATE study_items SET payload_json = ?, updated_at = ? WHERE id = ?', [
      JSON.stringify(nextPayload),
      Date.now(),
      itemId,
    ]);

    return this.getChunk(itemId)!;
  }

  deleteSentence(itemId: string): void {
    const existing = this.getChunk(itemId);
    if (!existing) return;
    this.db.transaction(() => {
      this.db.run('DELETE FROM study_items WHERE id = ?', [itemId]);
      this.resortCollectionChunks(existing.collectionId);
    });
  }

  mergeSentences(firstItemId: string, secondItemId: string): ChunkStudyItem {
    const first = this.getChunk(firstItemId);
    const second = this.getChunk(secondItemId);
    if (!first || !second) throw new Error('找不到要合并的句子');
    if (first.collectionId !== second.collectionId) {
      throw new Error('只能合并同一视频内的句子');
    }

    const ordered = first.payload.startMs <= second.payload.startMs ? [first, second] : [second, first];
    const [a, b] = ordered;

    const mergedPayload: ChunkItemPayload = {
      mediaSourceId: a.payload.mediaSourceId,
      startMs: a.payload.startMs,
      endMs: Math.max(a.payload.endMs, b.payload.endMs),
      transcript: `${a.payload.transcript} ${b.payload.transcript}`.replace(/\s+/g, ' ').trim(),
      translationZh:
        [a.payload.translationZh, b.payload.translationZh].filter(Boolean).join(' ') || undefined,
      linkingNotes: Array.from(new Set([...a.payload.linkingNotes, ...b.payload.linkingNotes])),
      tags: Array.from(new Set([...a.payload.tags, ...b.payload.tags])),
    };

    this.db.transaction(() => {
      this.db.run('UPDATE study_items SET payload_json = ?, updated_at = ? WHERE id = ?', [
        JSON.stringify(mergedPayload),
        Date.now(),
        a.id,
      ]);
      this.db.run('DELETE FROM study_items WHERE id = ?', [b.id]);
      this.resortCollectionChunks(a.collectionId);
    });

    return this.getChunk(a.id)!;
  }

  splitSentence(
    itemId: string,
    leftText: string,
    rightText: string,
    splitMs: number,
  ): [ChunkStudyItem, ChunkStudyItem] {
    const existing = this.getChunk(itemId);
    if (!existing) throw new Error('找不到要拆分的句子');

    const safeSplitMs = Math.max(
      existing.payload.startMs + 150,
      Math.min(existing.payload.endMs - 150, Math.round(splitMs)),
    );
    const now = Date.now();
    const rightId = `chunk-${crypto.randomUUID().slice(0, 10)}`;

    const leftPayload: ChunkItemPayload = {
      ...existing.payload,
      endMs: safeSplitMs,
      transcript: leftText.trim(),
    };
    const rightPayload: ChunkItemPayload = {
      mediaSourceId: existing.payload.mediaSourceId,
      startMs: safeSplitMs,
      endMs: Math.max(safeSplitMs + 200, existing.payload.endMs),
      transcript: rightText.trim(),
      translationZh: undefined,
      linkingNotes: [],
      tags: [...existing.payload.tags],
    };

    this.db.transaction(() => {
      this.db.run('UPDATE study_items SET payload_json = ?, updated_at = ? WHERE id = ?', [
        JSON.stringify(leftPayload),
        now,
        existing.id,
      ]);
      this.db.run(
        `INSERT INTO study_items
          (id, collection_id, item_type, payload_json, mastery_status, is_starred, listen_count, hard_count, last_listened_at, sort_order, created_at, updated_at)
         VALUES (?, ?, 'chunk', ?, ?, ?, 0, 0, NULL, ?, ?, ?)`,
        [
          rightId,
          existing.collectionId,
          JSON.stringify(rightPayload),
          existing.masteryStatus,
          existing.isStarred ? 1 : 0,
          existing.sortOrder + 1,
          now,
          now,
        ],
      );
      this.resortCollectionChunks(existing.collectionId);
    });

    return [this.getChunk(existing.id)!, this.getChunk(rightId)!];
  }

  batchApplyEnhancements(
    updates: Array<{
      id: string;
      translationZh?: string;
      linkingNotes?: string[];
    }>,
  ): number {
    let count = 0;
    const now = Date.now();
    this.db.transaction(() => {
      for (const upd of updates) {
        const existing = this.getChunk(upd.id);
        if (!existing) continue;
        const nextPayload: ChunkItemPayload = {
          ...existing.payload,
          translationZh:
            upd.translationZh !== undefined
              ? upd.translationZh.trim() || existing.payload.translationZh
              : existing.payload.translationZh,
          linkingNotes:
            upd.linkingNotes && upd.linkingNotes.length > 0
              ? upd.linkingNotes.map((n) => n.trim()).filter(Boolean)
              : existing.payload.linkingNotes,
        };
        this.db.run('UPDATE study_items SET payload_json = ?, updated_at = ? WHERE id = ?', [
          JSON.stringify(nextPayload),
          now,
          upd.id,
        ]);
        count++;
      }
    });
    return count;
  }

  private resortCollectionChunks(collectionId: string): void {
    const rows = this.db.all<ChunkItemRow>(
      "SELECT * FROM study_items WHERE collection_id = ? AND item_type = 'chunk'",
      [collectionId],
    );
    const items = rows.map(rowToChunkItem).sort((a, b) => a.payload.startMs - b.payload.startMs);
    items.forEach((item, idx) => {
      this.db.run('UPDATE study_items SET sort_order = ? WHERE id = ?', [idx, item.id]);
    });
  }
}
