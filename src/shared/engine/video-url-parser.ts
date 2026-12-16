import type { MediaSourcePlatform } from '../models/media';

export interface ParsedVideoLink {
  rawInput: string;
  url: string;
  platform: MediaSourcePlatform;
  platformLabel: string;
}

const URL_REGEX = /https?:\/\/[^\s<>"'`\u3000\u3002\uff0c\uff01\uff1f\u3010\u3011（）()]+/i;

export function detectVideoPlatform(urlStr: string): {
  platform: MediaSourcePlatform;
  platformLabel: string;
} {
  let host = '';
  try {
    host = new URL(urlStr).hostname.toLowerCase();
  } catch {
    return { platform: 'web', platformLabel: '网页视频' };
  }

  if (
    host === 'youtu.be' ||
    host.endsWith('.youtube.com') ||
    host === 'youtube.com' ||
    host.endsWith('.youtube-nocookie.com')
  ) {
    return { platform: 'youtube', platformLabel: 'YouTube' };
  }

  if (
    host === 'b23.tv' ||
    host.endsWith('.b23.tv') ||
    host === 'bilibili.com' ||
    host.endsWith('.bilibili.com')
  ) {
    return { platform: 'bilibili', platformLabel: 'B站' };
  }

  if (
    host === 'douyin.com' ||
    host.endsWith('.douyin.com') ||
    host === 'iesdouyin.com' ||
    host.endsWith('.iesdouyin.com')
  ) {
    return { platform: 'douyin', platformLabel: '抖音' };
  }

  if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
    return { platform: 'tiktok', platformLabel: 'TikTok' };
  }

  if (host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com')) {
    return { platform: 'twitter', platformLabel: 'X / Twitter' };
  }

  if (host === 'xiaohongshu.com' || host.endsWith('.xiaohongshu.com') || host === 'xhslink.com') {
    return { platform: 'xiaohongshu', platformLabel: '小红书' };
  }

  return { platform: 'web', platformLabel: '网页视频' };
}

/**
 * Extracts a clean HTTP(S) video URL from raw user input, including messy mobile
 * share copy from Douyin / Bilibili / Xiaohongshu / YouTube.
 */
export function extractVideoUrlFromInput(rawInput: string): ParsedVideoLink | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const match = trimmed.match(URL_REGEX);
  if (!match) return null;

  // Strip trailing punctuation often attached by share text
  let cleaned = match[0].replace(/[.,;:!?，。；：！？】）\])'"]+$/g, '');

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }

    // Remove noisy tracking params while keeping essential video identifiers (v, p, list, bvid, etc.)
    const trackingParams = [
      'spm_id_from',
      'vd_source',
      'share_source',
      'share_medium',
      'share_plat',
      'share_session_id',
      'share_tag',
      'bbid',
      'ts',
      'si',
      'feature',
      'utm_source',
      'utm_medium',
      'utm_campaign',
    ];
    for (const key of trackingParams) {
      parsed.searchParams.delete(key);
    }
    cleaned = parsed.toString();
  } catch {
    return null;
  }

  const { platform, platformLabel } = detectVideoPlatform(cleaned);
  return {
    rawInput: trimmed,
    url: cleaned,
    platform,
    platformLabel,
  };
}

export type SniffedStreamKind = 'dash-audio' | 'dash-video' | 'muxed';

/**
 * Classifies a captured media stream URL/Content-Type into DASH audio-only,
 * DASH video-only (e.g. Douyin Bento4 `media-video-hvc1` + `media-audio-und-mp4a`),
 * or standard muxed video+audio stream.
 */
export function classifySniffedStreamKind(urlStr: string, contentType = ''): SniffedStreamKind {
  const lowerUrl = urlStr.toLowerCase();
  const lowerCt = contentType.toLowerCase();

  if (
    lowerCt.includes('audio/') ||
    lowerUrl.includes('/media-audio-') ||
    lowerUrl.includes('mime_type=audio') ||
    lowerUrl.includes('audio_only') ||
    (lowerUrl.includes('mp4a') && !lowerUrl.includes('/media-video-'))
  ) {
    return 'dash-audio';
  }

  if (
    lowerUrl.includes('/media-video-') ||
    lowerUrl.includes('video_only') ||
    lowerUrl.includes('mime_type=video_only')
  ) {
    return 'dash-video';
  }

  return 'muxed';
}
