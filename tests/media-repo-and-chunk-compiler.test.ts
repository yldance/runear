import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { LocalDatabase } from '../src/main/storage/database';
import { BUILTIN_CHUNK_SCRIPTS, seedDatabaseIfEmpty } from '../src/main/storage/seed-data';
import { MediaRepository } from '../src/main/storage/repositories/media-repo';
import { SettingsRepository } from '../src/main/storage/repositories/settings-repo';
import { WordbookRepository } from '../src/main/storage/repositories/wordbook-repo';
import { ScriptRepository } from '../src/main/storage/repositories/script-repo';
import { MediaService } from '../src/main/media/media-service';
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

  it('slims managed downloaded video to audio-only while keeping sentences & reporting accurate storage stats', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runear-slim-test-'));
    const db = await LocalDatabase.open(null);
    seedDatabaseIfEmpty(db);

    try {
      const mediaRepo = new MediaRepository(db);
      const settingsRepo = new SettingsRepository(db);
      const mediaService = new MediaService(mediaRepo, settingsRepo, tmpDir, () => {});

      const managedDownloadsDir = path.join(tmpDir, 'media-downloads');
      const managedCacheDir = path.join(tmpDir, 'media-cache');
      fs.mkdirSync(managedDownloadsDir, { recursive: true });
      fs.mkdirSync(managedCacheDir, { recursive: true });

      const fakeVideoPath = path.join(managedDownloadsDir, 'dl-test.mp4');
      const fakeAudioPath = path.join(managedCacheDir, 'media-test.m4a');
      fs.writeFileSync(fakeVideoPath, Buffer.alloc(120_000, 1));
      fs.writeFileSync(fakeAudioPath, Buffer.alloc(12_000, 2));

      const src = mediaRepo.createSource({
        id: 'media-test',
        title: 'Douyin IELTS Part 3',
        filePath: fakeVideoPath,
        audioPath: fakeAudioPath,
        sourceUrl: 'https://v.douyin.com/example/',
        sourcePlatform: 'douyin',
        mediaType: 'video',
        durationMs: 35_000,
        fileSizeBytes: 120_000,
        audioSizeBytes: 12_000,
      });

      mediaRepo.replaceSentences(src.id, [
        {
          mediaSourceId: src.id,
          startMs: 0,
          endMs: 4000,
          transcript: 'The pace of life can feel slower.',
          translationZh: '生活节奏可能会更慢。',
          linkingNotes: ['pace of → 辅元连读'],
          tags: [],
        },
      ]);

      const statsBefore = mediaService.getStorageStats();
      expect(statsBefore.videoFileCount).toBe(1);
      expect(statsBefore.videoBytes).toBe(120_000);
      expect(statsBefore.reclaimableBytes).toBe(120_000);

      const slimmed = await mediaService.slimToAudioOnly(src.id);
      expect(slimmed.freedBytes).toBe(120_000);
      expect(slimmed.source.videoSlimmed).toBe(true);
      expect(slimmed.source.mediaType).toBe('audio');
      expect(fs.existsSync(fakeVideoPath)).toBe(false);
      expect(fs.existsSync(fakeAudioPath)).toBe(true);

      // All sentences, translations, and linking notes stay 100% intact
      const remainingSentences = mediaService.listSentences(src.id);
      expect(remainingSentences).toHaveLength(1);
      expect(remainingSentences[0].payload.translationZh).toBe('生活节奏可能会更慢。');

      const statsAfter = mediaService.getStorageStats();
      expect(statsAfter.slimmedCount).toBe(1);
      expect(statsAfter.videoBytes).toBe(0);
      expect(statsAfter.audioBytes).toBe(12_000);
      expect(statsAfter.reclaimableBytes).toBe(0);
      expect(statsAfter.storageDir).toBe(path.join(tmpDir, 'media-library'));
      expect(statsAfter.isCustomStorageDir).toBe(false);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('uses dedicated default media-library folder, switches & migrates custom storage dir, and deletes local files on deleteMedia', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runear-storage-del-test-'));
    const customDir = path.join(tmpDir, 'external-ssd-library');
    const externalUserDir = path.join(tmpDir, 'user-downloads');
    fs.mkdirSync(externalUserDir, { recursive: true });

    const db = await LocalDatabase.open(null);
    seedDatabaseIfEmpty(db);

    const trashedPaths: string[] = [];
    const mockTrash = async (p: string): Promise<void> => {
      trashedPaths.push(p);
      fs.rmSync(p, { force: true });
    };

    try {
      const mediaRepo = new MediaRepository(db);
      const settingsRepo = new SettingsRepository(db);
      const mediaService = new MediaService(
        mediaRepo,
        settingsRepo,
        tmpDir,
        () => {},
        undefined,
        undefined,
        mockTrash,
      );

      // 1. Default storage root is dedicated media-library subfolder (not userData root)
      const defaultRoot = mediaService.getActiveStorageRoot();
      expect(defaultRoot).toBe(path.join(tmpDir, 'media-library'));
      expect(fs.existsSync(path.join(defaultRoot, 'videos'))).toBe(true);
      expect(fs.existsSync(path.join(defaultRoot, 'audio'))).toBe(true);
      expect(fs.existsSync(path.join(defaultRoot, 'thumbs'))).toBe(true);

      // Seed a managed downloaded video + audio + thumb inside default media-library
      const managedVideo = path.join(defaultRoot, 'videos', 'clip-1.mp4');
      const managedAudio = path.join(defaultRoot, 'audio', 'media-1.m4a');
      const managedThumb = path.join(defaultRoot, 'thumbs', 'media-1.jpg');
      fs.writeFileSync(managedVideo, Buffer.alloc(4096, 3));
      fs.writeFileSync(managedAudio, Buffer.alloc(1024, 4));
      fs.writeFileSync(managedThumb, Buffer.alloc(512, 5));

      const managedSrc = mediaRepo.createSource({
        id: 'media-1',
        title: 'Managed Clip',
        filePath: managedVideo,
        audioPath: managedAudio,
        thumbnailPath: managedThumb,
        sourcePlatform: 'douyin',
        mediaType: 'video',
        durationMs: 15_000,
      });

      // 2. Switch to custom storage directory and verify automatic migration
      const switched = mediaService.setStorageDir(customDir, true);
      expect(switched.isCustom).toBe(true);
      expect(switched.storageDir).toBe(path.resolve(customDir));
      expect(switched.migratedFiles).toBe(3);

      const reloaded = mediaService.getSource(managedSrc.id)!;
      expect(reloaded.filePath).toBe(path.join(path.resolve(customDir), 'videos', 'clip-1.mp4'));
      expect(reloaded.audioPath).toBe(path.join(path.resolve(customDir), 'audio', 'media-1.m4a'));
      expect(reloaded.thumbnailPath).toBe(path.join(path.resolve(customDir), 'thumbs', 'media-1.jpg'));
      expect(fs.existsSync(reloaded.filePath)).toBe(true);
      expect(fs.existsSync(managedVideo)).toBe(false);

      // 3. Delete managed source -> removes video, audio, thumb on disk directly
      const delManaged = await mediaService.deleteMedia(managedSrc.id, true);
      expect(delManaged.failedFiles).toHaveLength(0);
      expect(fs.existsSync(reloaded.filePath)).toBe(false);
      expect(fs.existsSync(reloaded.audioPath!)).toBe(false);
      expect(fs.existsSync(reloaded.thumbnailPath!)).toBe(false);

      // 4. Delete an external local file source -> also deletes the local file via trashFile
      const externalVideo = path.join(externalUserDir, 'my-lecture.mp4');
      fs.writeFileSync(externalVideo, Buffer.alloc(2048, 7));
      const externalSrc = mediaRepo.createSource({
        id: 'media-ext',
        title: 'My Lecture',
        filePath: externalVideo,
        sourcePlatform: 'local',
        mediaType: 'video',
        durationMs: 10_000,
      });

      const delExt = await mediaService.deleteMedia(externalSrc.id, true);
      expect(delExt.failedFiles).toHaveLength(0);
      expect(fs.existsSync(externalVideo)).toBe(false);
      expect(trashedPaths).toContain(path.resolve(externalVideo));
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('resegments media instantaneously using cached word timings and supports manual splitSentence', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'runear-reseg-test-'));
    const db = await LocalDatabase.open(null);
    seedDatabaseIfEmpty(db);

    try {
      const mediaRepo = new MediaRepository(db);
      const settingsRepo = new SettingsRepository(db);
      const mediaService = new MediaService(mediaRepo, settingsRepo, tmpDir, () => {});

      const audioDir = path.join(tmpDir, 'media-library', 'audio');
      fs.mkdirSync(audioDir, { recursive: true });
      const fakeAudio = path.join(audioDir, 'media-reseg.m4a');
      fs.writeFileSync(fakeAudio, Buffer.alloc(1024, 1));

      const wordsCache = path.join(audioDir, 'media-reseg.words.json');
      fs.writeFileSync(
        wordsCache,
        JSON.stringify([
          { text: 'Yeah.', startMs: 0, endMs: 500 },
          { text: 'Look', startMs: 650, endMs: 900 },
          { text: 'at', startMs: 900, endMs: 1100 },
          { text: 'this.', startMs: 1100, endMs: 1500 },
          { text: 'This', startMs: 1700, endMs: 2000 },
          { text: 'is', startMs: 2000, endMs: 2200 },
          { text: 'a', startMs: 2200, endMs: 2350 },
          { text: 'really', startMs: 2350, endMs: 2800 },
          { text: 'beautiful', startMs: 2800, endMs: 3400 },
          { text: 'nature', startMs: 3400, endMs: 3900 },
          { text: 'walk.', startMs: 3900, endMs: 4400 },
          { text: 'Let', startMs: 5800, endMs: 6100 },
          { text: 'us', startMs: 6100, endMs: 6300 },
          { text: 'keep', startMs: 6300, endMs: 6700 },
          { text: 'going', startMs: 6700, endMs: 7200 },
          { text: 'together.', startMs: 7200, endMs: 7900 },
        ]),
      );

      const src = mediaRepo.createSource({
        id: 'media-reseg',
        title: 'Nature Walk',
        filePath: fakeAudio,
        audioPath: fakeAudio,
        mediaType: 'audio',
        durationMs: 8000,
      });

      // Switch to fine -> keeps short pair separate from full sentence
      const fineRes = mediaService.resegmentMedia(src.id, 'fine');
      expect(fineRes.usedWordCache).toBe(true);
      expect(fineRes.sentenceCount).toBe(3);

      // Switch to standard -> merges "Yeah. Look at this." into the following sentence (< 8.5s)
      const stdRes = mediaService.resegmentMedia(src.id, 'standard');
      expect(stdRes.usedWordCache).toBe(true);
      expect(stdRes.sentenceCount).toBe(2);

      // Manually split sentence #1 at word index 4 ("Yeah. Look at this." | "This is a really...")
      const sentences = mediaService.listSentences(src.id);
      const [left, right] = mediaService.splitSentence(sentences[0].id, 4);
      expect(left.payload.transcript).toBe('Yeah. Look at this.');
      expect(right.payload.transcript).toBe('This is a really beautiful nature walk.');
      expect(left.payload.endMs).toBe(right.payload.startMs);
      expect(left.payload.endMs).toBe(1600); // exact midpoint between 1500ms and 1700ms!
      expect(mediaService.listSentences(src.id)).toHaveLength(3);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
