import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import type { Agent } from 'http';
import { BrowserWindow, session } from 'electron';
import { classifySniffedStreamKind } from '@shared/engine/video-url-parser';
import type { MediaSourcePlatform, MediaTaskProgress } from '@shared/models/media';

const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const PARTITION_NAME = 'persist:runear-web-media';

const IGNORED_MEDIA_PATTERNS = [
  'douyinstatic.com/obj/douyin-pc-web/uuu_',
  'byteeffecttos.com',
  'fe.effect',
  'favicon',
];

export interface SniffedVideoInfo {
  videoUrl: string;
  /** Present when the platform serves separate DASH video + audio tracks (e.g. Douyin long/HD videos). */
  audioUrl?: string;
  title: string;
  durationMs: number;
  referer: string;
  userAgent: string;
  cookieHeader: string;
}

function isRealVideoUrl(urlStr: string): boolean {
  if (!urlStr || !/^https?:\/\//i.test(urlStr)) return false;
  const lower = urlStr.toLowerCase();
  for (const bad of IGNORED_MEDIA_PATTERNS) {
    if (lower.includes(bad)) return false;
  }
  return true;
}

function cleanPageTitle(rawTitle: string, platformLabel: string): string {
  const cleaned = rawTitle
    .replace(/\s*[-_|–—]\s*(抖音|Douyin|哔哩哔哩.*|bilibili.*|YouTube|小红书).*$/i, '')
    .replace(/在抖音记录美好生活.*$/i, '')
    .trim();
  return cleaned || `${platformLabel} 视频`;
}

/**
 * Resolves short redirect links (v.douyin.com, b23.tv, xhslink.com) in ~100ms
 * into canonical desktop URLs so both Electron Chromium and yt-dlp hit the
 * direct video page immediately without slow generic redirects.
 */
export async function expandShortVideoUrl(
  urlStr: string,
  platform: MediaSourcePlatform,
): Promise<string> {
  let host = '';
  try {
    host = new URL(urlStr).hostname.toLowerCase();
  } catch {
    return urlStr;
  }

  const isShortHost =
    host === 'v.douyin.com' ||
    host === 'b23.tv' ||
    host.endsWith('.b23.tv') ||
    host === 'xhslink.com' ||
    host === 'vm.tiktok.com' ||
    host === 'vt.tiktok.com';

  if (!isShortHost && !host.includes('iesdouyin.com')) {
    return urlStr;
  }

  let resolved = urlStr;
  if (isShortHost) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8_000);
      try {
        const res = await fetch(urlStr, {
          method: 'GET',
          redirect: 'manual',
          headers: { 'User-Agent': DESKTOP_CHROME_UA },
          signal: controller.signal,
        });
        const loc = res.headers.get('location');
        if (loc) {
          resolved = new URL(loc, urlStr).toString();
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return urlStr;
    }
  }

  // Convert iesdouyin mobile share URL -> canonical desktop douyin.com/video/<id>
  if (platform === 'douyin' || resolved.includes('douyin.com')) {
    const idMatch = resolved.match(/\/(?:share\/)?(?:video|note)\/(\d{10,25})/);
    if (idMatch?.[1]) {
      return `https://www.douyin.com/video/${idMatch[1]}`;
    }
  }

  // Strip noisy query params on expanded Bilibili URL while keeping `p`
  if (platform === 'bilibili' || resolved.includes('bilibili.com')) {
    try {
      const u = new URL(resolved);
      const p = u.searchParams.get('p');
      const bvMatch = u.pathname.match(/\/video\/(BV[a-zA-Z0-9]+)/);
      if (bvMatch?.[1]) {
        return p
          ? `https://www.bilibili.com/video/${bvMatch[1]}/?p=${encodeURIComponent(p)}`
          : `https://www.bilibili.com/video/${bvMatch[1]}/`;
      }
    } catch {
      // keep resolved
    }
  }

  return resolved;
}

/**
 * Exports Electron's isolated web-media session cookies into a Netscape cookie file
 * for yt-dlp (no Chrome/Safari Keychain permissions required!).
 */
export async function exportSessionCookiesToNetscapeFile(
  targetUrl: string,
  destPath: string,
): Promise<string> {
  const ses = session.fromPartition(PARTITION_NAME);
  let hostname = '';
  try {
    hostname = new URL(targetUrl).hostname;
  } catch {
    hostname = '';
  }

  const rootDomain = hostname.split('.').slice(-2).join('.');
  const cookies = await ses.cookies.get(rootDomain ? { domain: rootDomain } : {});

  const lines = ['# Netscape HTTP Cookie File'];
  for (const c of cookies) {
    if (!c.domain || !c.name) continue;
    const domain = c.domain;
    const includeSubdomains = domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const cookiePath = c.path || '/';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const expiry = c.expirationDate ? Math.floor(c.expirationDate) : 0;
    lines.push(`${domain}\t${includeSubdomains}\t${cookiePath}\t${secure}\t${expiry}\t${c.name}\t${c.value}`);
  }

  fs.writeFileSync(destPath, lines.join('\n') + '\n', 'utf8');
  return destPath;
}

/**
 * Silently visits a page in RunEar's isolated Chromium session for a few seconds
 * so the site issues standard visitor cookies (e.g., Bilibili buvid3 / Douyin ttwid),
 * then exports them to a temp Netscape cookie file for yt-dlp.
 */
export async function warmSessionCookiesForUrl(
  targetUrl: string,
  destCookieFile: string,
  timeoutMs = 8_000,
): Promise<string> {
  const ses = session.fromPartition(PARTITION_NAME);
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    webPreferences: {
      session: ses,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.setUserAgent(DESKTOP_CHROME_UA);

  try {
    await Promise.race([
      new Promise<void>((resolve) => {
        win.webContents.once('dom-ready', () => {
          setTimeout(resolve, 2500);
        });
        win.webContents.once('did-fail-load', () => resolve());
        void win.loadURL(targetUrl, { userAgent: DESKTOP_CHROME_UA }).catch(() => resolve());
      }),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);

    return await exportSessionCookiesToNetscapeFile(targetUrl, destCookieFile);
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

function parseResponseTotalBytes(headers: Record<string, string[]>): number {
  const cr = headers['content-range']?.[0] || headers['Content-Range']?.[0] || '';
  const crMatch = cr.match(/\/(\d+)/);
  if (crMatch?.[1]) return Number(crMatch[1]);
  const cl = headers['content-length']?.[0] || headers['Content-Length']?.[0] || '';
  return Number(cl) || 0;
}

/**
 * Uses RunEar's built-in Chromium BrowserWindow to naturally load a video page
 * (e.g. Douyin) and capture its direct playable MP4 stream URL, title, and duration
 * via non-blocking event listeners (finishes in ~3-6s without Chrome Cookie setup).
 */
export async function sniffVideoInElectron(
  targetUrl: string,
  platformLabel: string,
  onProgress: (progress: MediaTaskProgress) => void,
  signal?: { cancelled: boolean },
  timeoutMs = 40_000,
  options?: { audioOnly?: boolean },
): Promise<SniffedVideoInfo> {
  const ses = session.fromPartition(PARTITION_NAME);

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 800,
    webPreferences: {
      session: ses,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.setUserAgent(DESKTOP_CHROME_UA);

  onProgress({
    taskType: 'import_url',
    stage: 'sniffing',
    percent: 12,
    message: `正在用内置引擎解析 ${platformLabel} 视频流（无需手动配置 Cookie）...`,
    done: false,
  });

  try {
    let latestTitle = '';
    let bestMuxedUrl = '';
    let bestMuxedBytes = 0;
    let bestDashVideoUrl = '';
    let bestDashVideoBytes = 0;
    let bestDashAudioUrl = '';
    let bestDashAudioBytes = 0;
    let resolveReady: (() => void) | null = null;
    let settleTimer: NodeJS.Timeout | null = null;

    const audioOnly = Boolean(options?.audioOnly);

    const hasUsableStreams = (): boolean =>
      audioOnly
        ? Boolean(bestDashAudioUrl || bestMuxedUrl)
        : Boolean(bestMuxedUrl || (bestDashVideoUrl && bestDashAudioUrl));

    const hasAnyStream = (): boolean =>
      Boolean(bestMuxedUrl || bestDashVideoUrl || bestDashAudioUrl);

    const triggerResolveSoon = (delayMs: number): void => {
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        resolveReady?.();
      }, delayMs);
    };

    const scheduleSettle = (): void => {
      const hasRealTitle = Boolean(
        latestTitle && !latestTitle.includes('在抖音记录美好生活') && latestTitle.length > 3,
      );
      if (hasUsableStreams()) {
        // Both DASH video+audio (or a muxed stream, or audioOnly track) captured
        triggerResolveSoon(hasRealTitle ? 350 : 1500);
      } else if (bestDashVideoUrl || bestDashAudioUrl) {
        // Only half of a DASH pair arrived so far: wait up to 8s for the companion track
        triggerResolveSoon(8000);
      }
    };

    win.webContents.on('page-title-updated', (_e, title) => {
      if (title && !title.includes('验证')) {
        latestTitle = title;
        if (hasUsableStreams()) {
          triggerResolveSoon(300);
        }
      }
    });

    const onResponse = (details: Electron.OnResponseStartedListenerDetails): void => {
      if (details.statusCode < 200 || details.statusCode >= 400) return;
      const headers = details.responseHeaders || {};
      const ct = (headers['content-type']?.[0] || headers['Content-Type']?.[0] || '').toLowerCase();
      const totalBytes = parseResponseTotalBytes(headers);

      const looksLikeMedia =
        ct.includes('video/') ||
        ct.includes('audio/') ||
        details.url.includes('zjcdn.com') ||
        details.url.includes('douyinvod.com') ||
        details.url.includes('xhscdn.com');

      if (!looksLikeMedia || !isRealVideoUrl(details.url)) return;
      // Ignore tiny probe/icon clips when total size is known (allow smaller audio tracks >= 30KB)
      const streamKind = classifySniffedStreamKind(details.url, ct);
      const minBytes = streamKind === 'dash-audio' ? 30_000 : 150_000;
      if (totalBytes > 0 && totalBytes < minBytes) return;

      let updated = false;
      if (streamKind === 'dash-audio') {
        if (!bestDashAudioUrl || totalBytes > bestDashAudioBytes) {
          bestDashAudioUrl = details.url;
          bestDashAudioBytes = Math.max(bestDashAudioBytes, totalBytes);
          updated = true;
        }
      } else if (streamKind === 'dash-video') {
        if (!bestDashVideoUrl || totalBytes > bestDashVideoBytes) {
          bestDashVideoUrl = details.url;
          bestDashVideoBytes = Math.max(bestDashVideoBytes, totalBytes);
          updated = true;
        }
      } else {
        if (!bestMuxedUrl || totalBytes > bestMuxedBytes) {
          bestMuxedUrl = details.url;
          bestMuxedBytes = Math.max(bestMuxedBytes, totalBytes);
          updated = true;
        }
      }

      if (updated) {
        if (!latestTitle && !win.isDestroyed()) {
          latestTitle = win.webContents.getTitle() || '';
        }
        scheduleSettle();
      }
    };

    ses.webRequest.onResponseStarted(onResponse);

    void win.loadURL(targetUrl, { userAgent: DESKTOP_CHROME_UA }).catch(() => {
      // Ignore navigation abort on early destroy
    });

    await new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      const startedAt = Date.now();
      let lastTickSec = 0;

      const cancelPoll = setInterval(() => {
        if (signal?.cancelled) {
          clearInterval(cancelPoll);
          clearTimeout(hardTimer);
          if (settleTimer) clearTimeout(settleTimer);
          reject(new Error('已取消链接下载'));
          return;
        }
        const elapsedSec = Math.floor((Date.now() - startedAt) / 1000);
        if (elapsedSec >= 3 && elapsedSec !== lastTickSec && !hasAnyStream()) {
          lastTickSec = elapsedSec;
          const gentlePct = Math.min(20, 12 + Math.floor(elapsedSec / 3));
          onProgress({
            taskType: 'import_url',
            stage: 'sniffing',
            percent: gentlePct,
            message: `正在用内置引擎加载 ${platformLabel} 视频流（已等待 ${elapsedSec}s，免配置 Cookie）...`,
            done: false,
          });
        }
      }, 250);

      let extendedOnce = false;
      let hardTimer: NodeJS.Timeout;
      const scheduleHardTimeout = (ms: number): void => {
        hardTimer = setTimeout(() => {
          // If one half of a DASH pair just arrived, grant one 6s grace window for its companion track
          if (!extendedOnce && !hasUsableStreams() && hasAnyStream()) {
            extendedOnce = true;
            scheduleHardTimeout(6_000);
            return;
          }
          clearInterval(cancelPoll);
          if (settleTimer) clearTimeout(settleTimer);
          resolve();
        }, ms);
      };
      scheduleHardTimeout(timeoutMs);

      const origResolve = resolveReady;
      resolveReady = () => {
        clearInterval(cancelPoll);
        clearTimeout(hardTimer);
        if (settleTimer) clearTimeout(settleTimer);
        origResolve();
      };
    });

    if (signal?.cancelled) {
      throw new Error('已取消链接下载');
    }

    if (!audioOnly && !bestMuxedUrl && !bestDashVideoUrl && bestDashAudioUrl) {
      throw new Error(
        `在 ${platformLabel} 页面仅捕获到音轨、未捕获到视频画面轨（页面加载较慢超时）。请重试一次，或勾选「仅下载纯音轨」。`,
      );
    }
    if (!audioOnly && !bestMuxedUrl && bestDashVideoUrl && !bestDashAudioUrl) {
      throw new Error(
        `在 ${platformLabel} 页面仅捕获到纯画面轨、未捕获到原声音轨（页面加载较慢超时）。请重试一次。`,
      );
    }

    const chosenVideoUrl = bestMuxedUrl || bestDashVideoUrl || bestDashAudioUrl;
    const chosenAudioUrl = bestMuxedUrl ? undefined : bestDashAudioUrl || undefined;

    if (!chosenVideoUrl) {
      throw new Error(
        `未能在 ${platformLabel} 页面获取到视频流（可能触发了人机验证或链接已失效）。你可以稍后重试，或展开「高级选项」选择已登录该平台的浏览器 Cookie。`,
      );
    }

    const finalRawTitle =
      latestTitle || (!win.isDestroyed() ? win.webContents.getTitle() : '') || '';

    const urlObj = new URL(targetUrl);
    const rootDomain = urlObj.hostname.split('.').slice(-2).join('.');
    const cookies = await ses.cookies.get({ domain: rootDomain });
    const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');

    return {
      videoUrl: chosenVideoUrl,
      audioUrl: chosenAudioUrl,
      title: cleanPageTitle(finalRawTitle, platformLabel),
      durationMs: 0,
      referer: `${urlObj.origin}/`,
      userAgent: DESKTOP_CHROME_UA,
      cookieHeader,
    };
  } finally {
    ses.webRequest.onResponseStarted(null);
    if (!win.isDestroyed()) win.destroy();
  }
}

/**
 * Streams a direct video URL to disk with live progress percentage & cancellation support.
 */
export async function downloadDirectStreamToFile(
  info: SniffedVideoInfo,
  destPath: string,
  platformLabel: string,
  onProgress: (progress: MediaTaskProgress) => void,
  signal?: { cancelled: boolean; abort?: () => void },
  proxyAgent?: Agent,
  redirectDepth = 0,
): Promise<void> {
  if (redirectDepth > 5) throw new Error('视频流重定向次数过多');

  const partPath = `${destPath}.part`;

  await new Promise<void>((resolve, reject) => {
    const parsedUrl = new URL(info.videoUrl);
    const client = parsedUrl.protocol === 'https:' ? https : http;

    const req = client.get(
      info.videoUrl,
      {
        agent: proxyAgent,
        headers: {
          'User-Agent': info.userAgent,
          Referer: info.referer,
          ...(info.cookieHeader ? { Cookie: info.cookieHeader } : {}),
        },
        timeout: 25_000,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          const nextUrl = new URL(res.headers.location, info.videoUrl).toString();
          res.resume();
          downloadDirectStreamToFile(
            { ...info, videoUrl: nextUrl },
            destPath,
            platformLabel,
            onProgress,
            signal,
            proxyAgent,
            redirectDepth + 1,
          )
            .then(resolve)
            .catch(reject);
          return;
        }

        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error(`视频流下载失败 (HTTP ${status})`));
          return;
        }

        const totalBytes = Number(res.headers['content-length'] || 0);
        let receivedBytes = 0;
        let lastEmitAt = 0;
        const fileStream = fs.createWriteStream(partPath);

        if (signal) {
          signal.abort = () => {
            req.destroy();
            res.destroy();
            fileStream.close();
            fs.rmSync(partPath, { force: true });
            reject(new Error('已取消链接下载'));
          };
        }

        res.on('data', (chunk: Buffer) => {
          if (signal?.cancelled) {
            signal.abort?.();
            return;
          }
          receivedBytes += chunk.length;
          const now = Date.now();
          if (now - lastEmitAt > 180) {
            lastEmitAt = now;
            const rawPct = totalBytes > 0 ? Math.min(100, (receivedBytes / totalBytes) * 100) : 50;
            const mapped = Math.min(84, 20 + Math.round(rawPct * 0.64));
            const mbDone = (receivedBytes / (1024 * 1024)).toFixed(1);
            const mbTotal = totalBytes > 0 ? ` / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB` : ' MB';
            onProgress({
              taskType: 'import_url',
              stage: 'downloading',
              percent: mapped,
              message: `正在下载 ${platformLabel} 视频：${mbDone}${mbTotal}`,
              done: false,
            });
          }
        });

        res.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close(() => {
            if (receivedBytes < 10_000) {
              fs.rmSync(partPath, { force: true });
              reject(new Error('下载到的视频内容过小，可能链接已失效'));
              return;
            }
            fs.renameSync(partPath, destPath);
            resolve();
          });
        });

        const onErr = (err: Error): void => {
          fileStream.close();
          fs.rmSync(partPath, { force: true });
          reject(err);
        };

        res.on('error', onErr);
        fileStream.on('error', onErr);
      },
    );

    if (signal) {
      signal.abort = () => {
        req.destroy();
        fs.rmSync(partPath, { force: true });
        reject(new Error('已取消链接下载'));
      };
    }

    req.on('timeout', () => req.destroy(new Error('视频流下载超时')));
    req.on('error', (err) => {
      fs.rmSync(partPath, { force: true });
      reject(err);
    });
  });
}
