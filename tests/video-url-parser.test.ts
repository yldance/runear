import { describe, expect, it } from 'vitest';
import {
  classifySniffedStreamKind,
  extractVideoUrlFromInput,
} from '../src/shared/engine/video-url-parser';
import { LocalDatabase } from '../src/main/storage/database';
import { MediaRepository } from '../src/main/storage/repositories/media-repo';

describe('video-url-parser', () => {
  it('extracts and cleans YouTube URLs while preserving video id', () => {
    const parsed = extractVideoUrlFromInput(
      'Check out this talk: https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=tracking123&utm_source=share',
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.platform).toBe('youtube');
    expect(parsed?.platformLabel).toBe('YouTube');
    expect(parsed?.url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('extracts Bilibili URLs from share copy and strips spm tracking params while preserving page p', () => {
    const parsed = extractVideoUrlFromInput(
      '【TED英语精听】地道美式连读 https://www.bilibili.com/video/BV1xx411c7mD/?p=2&spm_id_from=333.1007.tianma.1-1-1.click&vd_source=abc',
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.platform).toBe('bilibili');
    expect(parsed?.platformLabel).toBe('B站');
    expect(parsed?.url).toBe('https://www.bilibili.com/video/BV1xx411c7mD/?p=2');

    const shortLink = extractVideoUrlFromInput('快来看看 https://b23.tv/abcXYZ1！');
    expect(shortLink?.platform).toBe('bilibili');
    expect(shortLink?.url).toBe('https://b23.tv/abcXYZ1');
  });

  it('extracts Douyin URL from messy mobile app share text', () => {
    const shareText =
      '4.82 m@q.eB 04/28 复制打开抖音，看看【英语口语精听】https://v.douyin.com/iR123456/ 复制此链接，打开Dou音搜索，直接观看视频！';
    const parsed = extractVideoUrlFromInput(shareText);
    expect(parsed).not.toBeNull();
    expect(parsed?.platform).toBe('douyin');
    expect(parsed?.platformLabel).toBe('抖音');
    expect(parsed?.url).toBe('https://v.douyin.com/iR123456/');
  });

  it('returns null for empty or non-URL input', () => {
    expect(extractVideoUrlFromInput('')).toBeNull();
    expect(extractVideoUrlFromInput('just some random text without a link')).toBeNull();
  });

  it('persists sourceUrl & sourcePlatform and supports URL deduplication in MediaRepository', async () => {
    const db = await LocalDatabase.open(null);
    const repo = new MediaRepository(db);

    const created = repo.createSource({
      title: 'B站英语演讲',
      filePath: '/tmp/bili.mp4',
      sourceUrl: 'https://www.bilibili.com/video/BV1xx411c7mD/',
      sourcePlatform: 'bilibili',
      mediaType: 'video',
      durationMs: 45_000,
    });

    expect(created.sourcePlatform).toBe('bilibili');
    expect(created.sourceUrl).toBe('https://www.bilibili.com/video/BV1xx411c7mD/');

    const found = repo.findSourceByUrl('https://www.bilibili.com/video/BV1xx411c7mD/');
    expect(found?.id).toBe(created.id);

    db.close();
  });

  it('classifies Douyin DASH video-only, DASH audio-only, and standard muxed streams accurately', () => {
    expect(
      classifySniffedStreamKind(
        'https://v3-dy-o.zjcdn.com/xxx/media-audio-und-mp4a/?a=6383',
        'video/mp4',
      ),
    ).toBe('dash-audio');
    expect(
      classifySniffedStreamKind(
        'https://v3-dy-o.zjcdn.com/xxx/media-video-hvc1/?a=6383',
        'video/mp4',
      ),
    ).toBe('dash-video');
    expect(
      classifySniffedStreamKind(
        'https://v26-web.douyinvod.com/xxx/video/tos/cn/normal-muxed.mp4',
        'video/mp4',
      ),
    ).toBe('muxed');
    expect(
      classifySniffedStreamKind('https://cdn.example.com/track.m4a', 'audio/mp4'),
    ).toBe('dash-audio');
  });
});
