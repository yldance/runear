import { describe, expect, it } from 'vitest';
import { LocalDatabase } from '../src/main/storage/database';
import { BUILTIN_CHUNK_SCRIPTS, seedDatabaseIfEmpty } from '../src/main/storage/seed-data';
import { MediaRepository } from '../src/main/storage/repositories/media-repo';
import { WordbookRepository } from '../src/main/storage/repositories/wordbook-repo';
import { ScriptRepository } from '../src/main/storage/repositories/script-repo';
import { compileStudyItem } from '../src/shared/engine/script-compiler';
import { DEFAULT_APP_SETTINGS } from '../src/shared/models/settings';

describe('MediaRepository and Chunk Script Compiler', () => {
  it('persists media sources, chunks, enhancements, merges, and keeps wordbooks cleanly separated', async () => {
    const db = await LocalDatabase.open(null);
    seedDatabaseIfEmpty(db);

    const mediaRepo = new MediaRepository(db);
    const wordbookRepo = new WordbookRepository(db);
    const scriptRepo = new ScriptRepository(db);

    // Built-in chunk scripts are seeded alongside word scripts
    const chunkScripts = scriptRepo.list().filter((s) => s.itemType === 'chunk');
    expect(chunkScripts.length).toBe(BUILTIN_CHUNK_SCRIPTS.length);

    const initialWordbookCount = wordbookRepo.listCollections('wordbook').length;

    const src = mediaRepo.createSource({
      title: 'Tech Talk Clip',
      filePath: '/tmp/talk.mp4',
      audioPath: '/tmp/talk.m4a',
      mediaType: 'video',
      durationMs: 30_000,
    });

    expect(src.collectionId).toBeTruthy();
    expect(wordbookRepo.listCollections('wordbook').length).toBe(initialWordbookCount);
    expect(wordbookRepo.listCollections('media_pack').length).toBe(1);

    const created = mediaRepo.replaceSentences(src.id, [
      {
        mediaSourceId: src.id,
        startMs: 1000,
        endMs: 3500,
        transcript: 'Every architectural choice involves a trade-off.',
        linkingNotes: [],
        tags: [],
      },
      {
        mediaSourceId: src.id,
        startMs: 3600,
        endMs: 6000,
        transcript: 'Let us figure out the bottleneck.',
        linkingNotes: [],
        tags: [],
      },
    ]);

    expect(created).toHaveLength(2);

    // Batch apply Gemini-style enhancements and verify persistence
    const updatedCount = mediaRepo.batchApplyEnhancements([
      {
        id: created[0].id,
        translationZh: '每一个架构选择都涉及权衡。',
        linkingNotes: ['trade-off → 辅元连读'],
      },
    ]);
    expect(updatedCount).toBe(1);

    const enhanced = mediaRepo.getChunk(created[0].id)!;
    expect(enhanced.payload.translationZh).toBe('每一个架构选择都涉及权衡。');
    expect(enhanced.payload.linkingNotes).toEqual(['trade-off → 辅元连读']);

    // Update mastery status and check stats aggregation on source
    wordbookRepo.updateMastery(created[0].id, { masteryStatus: 'hard', isStarred: true });
    const reloadedSrc = mediaRepo.getSource(src.id)!;
    expect(reloadedSrc.sentenceCount).toBe(2);
    expect(reloadedSrc.hardCount).toBe(1);
    expect(reloadedSrc.starredCount).toBe(1);

    // Merge two sentences into one
    const merged = mediaRepo.mergeSentences(created[0].id, created[1].id);
    expect(merged.payload.startMs).toBe(1000);
    expect(merged.payload.endMs).toBe(6000);
    expect(merged.payload.transcript).toBe(
      'Every architectural choice involves a trade-off. Let us figure out the bottleneck.',
    );
    expect(mediaRepo.listSentences(src.id)).toHaveLength(1);

    // Delete cascades cleanly
    mediaRepo.deleteSource(src.id);
    expect(mediaRepo.listSources()).toHaveLength(0);
    expect(wordbookRepo.listCollections('media_pack')).toHaveLength(0);

    db.close();
  });

  it('compiles ChunkStudyItem into media_slice, silence, and optional Chinese TTS segments', async () => {
    const db = await LocalDatabase.open(null);
    seedDatabaseIfEmpty(db);
    const mediaRepo = new MediaRepository(db);
    const scriptRepo = new ScriptRepository(db);

    const src = mediaRepo.createSource({
      title: 'Podcast Sample',
      filePath: '/tmp/pod.mp4',
      mediaType: 'video',
      durationMs: 12_000,
    });

    const [chunk] = mediaRepo.replaceSentences(src.id, [
      {
        mediaSourceId: src.id,
        startMs: 2000,
        endMs: 5200,
        transcript: 'Give me ten minutes to figure out why.',
        translationZh: '给我十分钟弄清楚原因。',
        linkingNotes: ['figure out → /ˈfɪɡjəraʊt/'],
        tags: [],
      },
    ]);

    const intensiveScript = scriptRepo.get('builtin-chunk-intensive')!;
    const segments = compileStudyItem(chunk, intensiveScript, 1.0, DEFAULT_APP_SETTINGS.voices);

    const mediaSlices = segments.filter((s) => s.kind === 'media_slice');
    const ttsSegs = segments.filter((s) => s.kind === 'tts');
    const silences = segments.filter((s) => s.kind === 'silence');

    expect(mediaSlices.length).toBe(4); // 2x normal + 1x 0.8x slow + 1x final normal
    expect(mediaSlices[0].mediaSourceId).toBe(src.id);
    expect(mediaSlices[0].startMs).toBe(2000);
    expect(mediaSlices[0].endMs).toBe(5200);
    expect(mediaSlices[2].rate).toBe(0.8);
    expect(ttsSegs.length).toBe(1);
    expect(ttsSegs[0].language).toBe('zh-CN');
    expect(ttsSegs[0].text).toBe('给我十分钟弄清楚原因。');
    expect(silences.length).toBeGreaterThanOrEqual(4);

    db.close();
  });
});
