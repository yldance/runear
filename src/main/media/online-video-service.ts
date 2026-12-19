import { execFile, spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type { Agent } from 'http';

const execFileAsync = promisify(execFile);
import type {
  CookieBrowser,
  DownloaderRuntimeStatus,
  MediaSourcePlatform,
  MediaTaskProgress,
} from '@shared/models/media';
import { extractVideoUrlFromInput } from '@shared/engine/video-url-parser';
import { findExecutable, findFfmpegPath } from './audio-extractor';
import {
  downloadDirectStreamToFile,
  expandShortVideoUrl,
  sniffVideoInElectron,
  warmSessionCookiesForUrl,
} from './electron-video-resolver';

export interface OnlineDownloadOptions {
  rawInput: string;
  customTitle?: string;
  customYtDlpPath?: string;
  cookieBrowser?: CookieBrowser;
  preferRemoteSubtitles?: boolean;
  audioOnly?: boolean;
  maxVideoHeight?: number;
  targetDownloadsDir?: string;
}

export interface OnlineDownloadResult {
  downloadId: string;
  sourceUrl: string;
  canonicalUrl: string;
  platform: MediaSourcePlatform;
  platformLabel: string;
  title: string;
  filePath: string;
  subtitlePath?: string;
  durationMs: number;
}

const VIDEO_EXT_PRIORITY = ['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.m4a', '.mp3', '.opus', '.wav'];

function buildAugmentedEnv(): NodeJS.ProcessEnv {
  const existing = process.env.PATH || '';
  const extraDirs = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];
  const merged = Array.from(
    new Set([...extraDirs, ...existing.split(path.delimiter).filter(Boolean)]),
  ).join(path.delimiter);
  return { ...process.env, PATH: merged };
}

function isCookieOr412Error(stderr: string): boolean {
  const lower = stderr.toLowerCase();
  return (
    lower.includes('fresh cookies') ||
    lower.includes('cookies') ||
    lower.includes('sign in to confirm') ||
    lower.includes('login required') ||
    lower.includes('please log in') ||
    lower.includes('http error 412') ||
    lower.includes('precondition failed') ||
    lower.includes('http error 403')
  );
}

function classifyDownloadError(stderr: string, platform: MediaSourcePlatform): string {
  const lower = stderr.toLowerCase();

  if (isCookieOr412Error(stderr) || lower.includes('verify')) {
    const platHint =
      platform === 'douyin'
        ? '抖音当前需要账号登录态或验证'
        : platform === 'youtube'
          ? 'YouTube 当前触发了登录校验'
          : platform === 'bilibili'
            ? 'B站该视频需要登录态（HTTP 412）'
            : '该站点需要登录态验证';
    return `${platHint}。请展开下方「高级选项」，在「浏览器 Cookie」中选择你已登录该网站的浏览器（如 Chrome / Edge）后重试。`;
  }

  if (lower.includes('could not copy chrome cookie') || lower.includes('operation not permitted')) {
    return '读取浏览器 Cookie 权限被 macOS 拦截（Safari 需要系统完全磁盘访问权限），建议改选 Chrome 或 Edge，或先手动保存视频后本地导入。';
  }

  if (
    lower.includes('unable to download webpage') ||
    lower.includes('timed out') ||
    lower.includes('connection refused') ||
    lower.includes('nodename nor servname') ||
    lower.includes('proxyerror')
  ) {
    return platform === 'youtube'
      ? '无法连接 YouTube，请确认系统代理已开启且能正常访问 YouTube 后重试。'
      : '网络连接失败或超时，请检查当前网络/代理状态后重试。';
  }

  if (lower.includes('unsupported url')) {
    return '暂不支持解析这个链接格式，请确认粘贴的是单个视频的完整分享链接。';
  }

  const lastLines = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('ERROR:') || l.length > 0)
    .slice(-2)
    .join(' ');
  return `链接解析下载失败：${lastLines.slice(0, 240) || '未知错误'}`;
}

export class OnlineVideoService {
  private readonly downloadsDir: string;
  private activeChild: ChildProcess | null = null;
  private activeSignal: { cancelled: boolean; abort?: () => void } | null = null;

  constructor(
    userDataDir: string,
    private readonly proxyUrlResolver?: (targetUrl: string) => Promise<string | undefined>,
    private readonly proxyAgentResolver?: (targetUrl: string) => Promise<Agent | undefined>,
  ) {
    this.downloadsDir = path.join(userDataDir, 'media-downloads');
    fs.mkdirSync(this.downloadsDir, { recursive: true });
  }

  getDownloadsDir(): string {
    return this.downloadsDir;
  }

  findYtDlpBinary(customPath?: string): string | null {
    const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    const candidates = [
      customPath?.trim() || '',
      '/opt/homebrew/bin/yt-dlp',
      '/usr/local/bin/yt-dlp',
      ...pathEntries.map((dir) => path.join(dir, 'yt-dlp')),
    ];
    return findExecutable(candidates);
  }

  findBrewBinary(): string | null {
    return findExecutable(['/opt/homebrew/bin/brew', '/usr/local/bin/brew']);
  }

  getRuntimeStatus(customYtDlpPath?: string): DownloaderRuntimeStatus {
    const ytDlpPath = this.findYtDlpBinary(customYtDlpPath);
    const ffmpegPath = findFfmpegPath();
    return {
      ytDlpFound: Boolean(ytDlpPath),
      ytDlpPath,
      ffmpegFound: Boolean(ffmpegPath),
      ffmpegPath,
      brewFound: Boolean(this.findBrewBinary()),
    };
  }

  cancelActiveDownload(): void {
    if (this.activeSignal) {
      this.activeSignal.cancelled = true;
      this.activeSignal.abort?.();
    }
    if (this.activeChild && !this.activeChild.killed) {
      this.activeChild.kill('SIGTERM');
      this.activeChild = null;
    }
  }

  async installYtDlpViaBrew(
    onProgress: (progress: MediaTaskProgress) => void,
  ): Promise<DownloaderRuntimeStatus> {
    const brewPath = this.findBrewBinary();
    if (!brewPath) {
      throw new Error('未检测到 Homebrew，请先安装 Homebrew 或手动执行 brew install yt-dlp ffmpeg');
    }

    const packages: string[] = [];
    if (!this.findYtDlpBinary()) packages.push('yt-dlp');
    if (!findFfmpegPath()) packages.push('ffmpeg');
    if (packages.length === 0) {
      return this.getRuntimeStatus();
    }

    onProgress({
      taskType: 'install_ytdlp',
      stage: 'installing',
      percent: -1,
      message: `正在通过 Homebrew 安装 ${packages.join(' + ')}（用于解析 YouTube / B站 / 抖音链接）...`,
      done: false,
    });

    await new Promise<void>((resolve, reject) => {
      const child = spawn(brewPath, ['install', ...packages], {
        env: { ...buildAugmentedEnv(), HOMEBREW_NO_AUTO_UPDATE: '1', HOMEBREW_ASK: '' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      child.stdin?.end('y\n');

      let lastLine = '';
      const handleData = (buf: Buffer): void => {
        const lines = buf
          .toString('utf8')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length > 0) {
          lastLine = lines[lines.length - 1];
          onProgress({
            taskType: 'install_ytdlp',
            stage: 'installing',
            percent: -1,
            message: `Homebrew: ${lastLine.slice(0, 90)}`,
            done: false,
          });
        }
      };

      child.stdout.on('data', handleData);
      child.stderr.on('data', handleData);
      child.on('error', (err) => reject(err));
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`brew install ${packages.join(' ')} 失败 (exit ${code}): ${lastLine}`));
      });
    });

    const status = this.getRuntimeStatus();
    onProgress({
      taskType: 'install_ytdlp',
      stage: 'done',
      percent: 100,
      message: `链接解析引擎已就绪（yt-dlp${status.ffmpegFound ? ' + ffmpeg' : ''}）！`,
      done: true,
    });
    return status;
  }

  private async runYtDlpAttempt(
    ytDlpPath: string,
    targetUrl: string,
    platform: MediaSourcePlatform,
    platformLabel: string,
    jobDir: string,
    options: OnlineDownloadOptions,
    onProgress: (progress: MediaTaskProgress) => void,
    cookieFilePath?: string,
  ): Promise<void> {
    const ffmpegPath = findFfmpegPath();
    const outTemplate = path.join(jobDir, 'media.%(ext)s');
    const maxHeight = Math.max(360, Math.min(2160, options.maxVideoHeight ?? 720));

    const formatSelector = options.audioOnly
      ? 'bestaudio[ext=m4a]/bestaudio/best'
      : ffmpegPath
        ? `bestvideo[vcodec^=avc1][height<=${maxHeight}]+bestaudio[ext=m4a]/bestvideo[height<=${maxHeight}]+bestaudio/best[ext=mp4][height<=${maxHeight}]/best[ext=mp4]/best`
        : `best[ext=mp4][height<=${maxHeight}]/best[ext=mp4]/best`;

    const args: string[] = [
      '--no-playlist',
      '--newline',
      '--progress',
      '--write-info-json',
      '--no-warnings',
      '--socket-timeout',
      '15',
      '--retries',
      '2',
      '-f',
      formatSelector,
      '-o',
      outTemplate,
    ];

    if (!options.audioOnly && ffmpegPath) {
      args.push('--merge-output-format', 'mp4');
    }

    if (ffmpegPath) {
      args.push('--ffmpeg-location', path.dirname(ffmpegPath));
    }

    if (options.preferRemoteSubtitles) {
      args.push(
        '--write-sub',
        '--write-auto-sub',
        '--sub-langs',
        'en.*,en',
        '--sub-format',
        'srt/vtt/best',
      );
    }

    if (cookieFilePath && fs.existsSync(cookieFilePath)) {
      args.push('--cookies', cookieFilePath);
    } else if (options.cookieBrowser && options.cookieBrowser !== 'none') {
      args.push('--cookies-from-browser', options.cookieBrowser);
    }

    if (this.proxyUrlResolver) {
      try {
        const proxyUrl = await this.proxyUrlResolver(targetUrl);
        if (proxyUrl) {
          args.push('--proxy', proxyUrl);
        }
      } catch {
        // Proceed without proxy if resolution fails
      }
    }

    args.push(targetUrl);

    let stderrBuf = '';
    await new Promise<void>((resolve, reject) => {
      const child = spawn(ytDlpPath, args, {
        env: buildAugmentedEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.activeChild = child;

      const parseLine = (line: string): void => {
        const trimmed = line.trim();
        if (!trimmed) return;

        const dlMatch = trimmed.match(/\[download\]\s+(\d+(?:\.\d+)?)%/i);
        if (dlMatch) {
          const rawPct = Math.min(100, Math.max(0, Number(dlMatch[1])));
          const mapped = Math.min(82, 12 + Math.round(rawPct * 0.7));
          onProgress({
            taskType: 'import_url',
            stage: 'downloading',
            percent: mapped,
            message: `正在下载 ${platformLabel} 视频... ${rawPct.toFixed(1)}%`,
            done: false,
          });
          return;
        }

        if (trimmed.includes('[Merger]') || trimmed.includes('Merging formats')) {
          onProgress({
            taskType: 'import_url',
            stage: 'merging',
            percent: 85,
            message: '正在合并音视频流为 MP4...',
            done: false,
          });
          return;
        }

        if (trimmed.includes('Writing video subtitles') || trimmed.includes('subtitle')) {
          onProgress({
            taskType: 'import_url',
            stage: 'subtitles',
            percent: 88,
            message: '检测到平台自带英文字幕，正在保存...',
            done: false,
          });
        }
      };

      child.stdout.on('data', (buf: Buffer) => {
        for (const line of buf.toString('utf8').split(/\r?\n/)) {
          parseLine(line);
        }
      });

      child.stderr.on('data', (buf: Buffer) => {
        const text = buf.toString('utf8');
        stderrBuf = (stderrBuf + text).slice(-4000);
        for (const line of text.split(/\r?\n/)) {
          parseLine(line);
        }
      });

      child.on('error', (err) => {
        this.activeChild = null;
        reject(err);
      });

      child.on('close', (code, signal) => {
        this.activeChild = null;
        if (signal === 'SIGTERM' || this.activeSignal?.cancelled) {
          reject(new Error('已取消链接下载'));
          return;
        }
        if (code === 0) {
          resolve();
        } else {
          const err = new Error(classifyDownloadError(stderrBuf, platform)) as Error & {
            rawStderr?: string;
            needsCookie?: boolean;
          };
          err.rawStderr = stderrBuf;
          err.needsCookie = isCookieOr412Error(stderrBuf);
          reject(err);
        }
      });
    });
  }

  private async downloadViaElectronSniffer(
    downloadId: string,
    canonicalUrl: string,
    sourceUrl: string,
    platform: MediaSourcePlatform,
    platformLabel: string,
    options: OnlineDownloadOptions,
    onProgress: (progress: MediaTaskProgress) => void,
    signal: { cancelled: boolean; abort?: () => void },
    destDir: string,
  ): Promise<OnlineDownloadResult> {
    const info = await sniffVideoInElectron(
      canonicalUrl,
      platformLabel,
      onProgress,
      signal,
      40_000,
      { audioOnly: Boolean(options.audioOnly) },
    );
    if (signal.cancelled) throw new Error('已取消链接下载');

    fs.mkdirSync(destDir, { recursive: true });
    const proxyAgent = this.proxyAgentResolver
      ? await this.proxyAgentResolver(info.videoUrl)
      : undefined;

    const hasSeparateDashAudio = Boolean(info.audioUrl && info.audioUrl !== info.videoUrl);

    // Audio-only mode on DASH video: download ONLY the compact audio track (~10x faster!)
    if (options.audioOnly && info.audioUrl) {
      const finalAudioPath = path.join(destDir, `${downloadId}.m4a`);
      onProgress({
        taskType: 'import_url',
        stage: 'downloading',
        percent: 22,
        message: `已获取 ${platformLabel} 纯音轨「${info.title.slice(0, 26)}」，开始高速下载...`,
        done: false,
      });
      await downloadDirectStreamToFile(
        { ...info, videoUrl: info.audioUrl },
        finalAudioPath,
        `${platformLabel} 音轨`,
        onProgress,
        signal,
        proxyAgent,
      );
      return {
        downloadId,
        sourceUrl,
        canonicalUrl,
        platform,
        platformLabel,
        title: options.customTitle?.trim() || info.title,
        filePath: finalAudioPath,
        durationMs: info.durationMs,
      };
    }

    const finalMediaPath = path.join(destDir, `${downloadId}.mp4`);

    if (hasSeparateDashAudio && info.audioUrl) {
      const ffmpegPath = findFfmpegPath();
      if (!ffmpegPath) {
        throw new Error(
          `该 ${platformLabel} 高清长视频采用音画分离 (DASH) 格式，需要本机安装 ffmpeg 才能合并音轨。请先在「偏好设置 → 在线链接解析」一键安装 yt-dlp + ffmpeg，或勾选「仅下载纯音轨」。`,
        );
      }

      const tempVideoPath = path.join(destDir, `${downloadId}.dash-video.mp4`);
      const tempAudioPath = path.join(destDir, `${downloadId}.dash-audio.m4a`);

      try {
        onProgress({
          taskType: 'import_url',
          stage: 'downloading',
          percent: 22,
          message: `检测到 ${platformLabel} 音画分离高清流「${info.title.slice(0, 22)}」，正在下载视频轨...`,
          done: false,
        });
        await downloadDirectStreamToFile(
          info,
          tempVideoPath,
          `${platformLabel} 视频轨`,
          (p) =>
            onProgress({
              ...p,
              percent: Math.min(68, 22 + Math.round((Math.max(0, p.percent - 22) / 62) * 46)),
            }),
          signal,
          proxyAgent,
        );

        if (signal.cancelled) throw new Error('已取消链接下载');

        onProgress({
          taskType: 'import_url',
          stage: 'downloading',
          percent: 70,
          message: `视频轨完成，正在下载 ${platformLabel} 原声音轨...`,
          done: false,
        });
        await downloadDirectStreamToFile(
          { ...info, videoUrl: info.audioUrl },
          tempAudioPath,
          `${platformLabel} 音轨`,
          (p) =>
            onProgress({
              ...p,
              percent: Math.min(84, 70 + Math.round((Math.max(0, p.percent - 22) / 62) * 14)),
            }),
          signal,
          proxyAgent,
        );

        if (signal.cancelled) throw new Error('已取消链接下载');

        onProgress({
          taskType: 'import_url',
          stage: 'merging',
          percent: 86,
          message: '正在无损合并音视频轨为标准 MP4...',
          done: false,
        });

        await execFileAsync(
          ffmpegPath,
          [
            '-y',
            '-i',
            tempVideoPath,
            '-i',
            tempAudioPath,
            '-c',
            'copy',
            '-map',
            '0:v:0',
            '-map',
            '1:a:0',
            '-movflags',
            '+faststart',
            finalMediaPath,
          ],
          { timeout: 180_000 },
        );
      } finally {
        fs.rmSync(tempVideoPath, { force: true });
        fs.rmSync(tempAudioPath, { force: true });
      }
    } else {
      onProgress({
        taskType: 'import_url',
        stage: 'downloading',
        percent: 22,
        message: `已获取 ${platformLabel} 视频流「${info.title.slice(0, 28)}」，开始下载...`,
        done: false,
      });

      await downloadDirectStreamToFile(
        info,
        finalMediaPath,
        platformLabel,
        onProgress,
        signal,
        proxyAgent,
      );
    }

    return {
      downloadId,
      sourceUrl,
      canonicalUrl,
      platform,
      platformLabel,
      title: options.customTitle?.trim() || info.title,
      filePath: finalMediaPath,
      durationMs: info.durationMs,
    };
  }

  async downloadFromUrl(
    options: OnlineDownloadOptions,
    onProgress: (progress: MediaTaskProgress) => void,
  ): Promise<OnlineDownloadResult> {
    const parsed = extractVideoUrlFromInput(options.rawInput);
    if (!parsed) {
      throw new Error('未识别到有效链接，请粘贴包含 https:// 的 YouTube、B站或抖音视频链接/分享口令');
    }

    const signal: { cancelled: boolean; abort?: () => void } = { cancelled: false };
    this.activeSignal = signal;

    onProgress({
      taskType: 'import_url',
      stage: 'resolving',
      percent: 5,
      message: `正在解析 ${parsed.platformLabel} 链接地址...`,
      done: false,
    });

    // Step 1: Fast-expand short URLs (v.douyin.com / b23.tv / xhslink.com) -> canonical URL
    const canonicalUrl = await expandShortVideoUrl(parsed.url, parsed.platform);
    if (signal.cancelled) {
      this.activeSignal = null;
      throw new Error('已取消链接下载');
    }

    const activeDownloadsDir = options.targetDownloadsDir?.trim() || this.downloadsDir;
    fs.mkdirSync(activeDownloadsDir, { recursive: true });

    const downloadId = `dl-${crypto.randomUUID().slice(0, 10)}`;
    const hasExplicitExternalCookie = Boolean(
      options.cookieBrowser && options.cookieBrowser !== 'none',
    );

    // Step 2: For Douyin & Xiaohongshu without explicit external cookie, use RunEar's
    // built-in Chromium engine FIRST (zero user cookie config, zero Keychain popups, ~5s!)
    const preferElectronSniffer =
      !hasExplicitExternalCookie &&
      (parsed.platform === 'douyin' || parsed.platform === 'xiaohongshu');

    if (preferElectronSniffer) {
      try {
        const sniffed = await this.downloadViaElectronSniffer(
          downloadId,
          canonicalUrl,
          parsed.url,
          parsed.platform,
          parsed.platformLabel,
          options,
          onProgress,
          signal,
          activeDownloadsDir,
        );
        this.activeSignal = null;
        return sniffed;
      } catch (sniffErr) {
        if (signal.cancelled) {
          this.activeSignal = null;
          throw sniffErr;
        }
        // If yt-dlp is not available, rethrow the helpful sniffer error directly
        if (!this.findYtDlpBinary(options.customYtDlpPath)) {
          this.activeSignal = null;
          throw sniffErr;
        }
        console.warn('[OnlineVideoService] Built-in sniffer fallback to yt-dlp:', (sniffErr as Error).message);
      }
    }

    // Step 3: Standard yt-dlp pipeline (YouTube / Bilibili / Podcasts / X / fallback)
    const ytDlpPath = this.findYtDlpBinary(options.customYtDlpPath);
    if (!ytDlpPath) {
      this.activeSignal = null;
      throw new Error('尚未安装 yt-dlp 链接解析引擎，请点击「一键安装 yt-dlp + ffmpeg」后重试');
    }

    const jobDir = path.join(activeDownloadsDir, downloadId);
    fs.mkdirSync(jobDir, { recursive: true });
    const tempCookieFile = path.join(jobDir, 'session-cookies.txt');

    try {
      try {
        await this.runYtDlpAttempt(
          ytDlpPath,
          canonicalUrl,
          parsed.platform,
          parsed.platformLabel,
          jobDir,
          options,
          onProgress,
        );
      } catch (err) {
        const typedErr = err as Error & { needsCookie?: boolean };
        if (signal.cancelled || !typedErr.needsCookie || hasExplicitExternalCookie) {
          throw err;
        }

        // Auto-recover from HTTP 412 / Fresh cookies needed (e.g. Bilibili 412!)
        // using RunEar's own built-in isolated Chromium session (ZERO Keychain popups!)
        onProgress({
          taskType: 'import_url',
          stage: 'warming_session',
          percent: 10,
          message: `正在通过内置浏览器自动刷新 ${parsed.platformLabel} 访问会话并重试...`,
          done: false,
        });

        await warmSessionCookiesForUrl(canonicalUrl, tempCookieFile);
        if (signal.cancelled) throw new Error('已取消链接下载');

        await this.runYtDlpAttempt(
          ytDlpPath,
          canonicalUrl,
          parsed.platform,
          parsed.platformLabel,
          jobDir,
          options,
          onProgress,
          tempCookieFile,
        );
      }

      const files = fs.readdirSync(jobDir);
      const infoJsonName = files.find((f) => f.endsWith('.info.json'));
      let infoMeta: { title?: string; duration?: number; webpage_url?: string } = {};
      if (infoJsonName) {
        try {
          infoMeta = JSON.parse(fs.readFileSync(path.join(jobDir, infoJsonName), 'utf8'));
        } catch {
          // Ignore malformed info json
        }
      }

      const mediaFile = files
        .filter(
          (f) =>
            !f.endsWith('.info.json') &&
            !f.endsWith('.srt') &&
            !f.endsWith('.vtt') &&
            !f.endsWith('.part') &&
            !f.endsWith('.txt'),
        )
        .sort((a, b) => {
          const ia = VIDEO_EXT_PRIORITY.indexOf(path.extname(a).toLowerCase());
          const ib = VIDEO_EXT_PRIORITY.indexOf(path.extname(b).toLowerCase());
          const ra = ia === -1 ? 99 : ia;
          const rb = ib === -1 ? 99 : ib;
          if (ra !== rb) return ra - rb;
          return fs.statSync(path.join(jobDir, b)).size - fs.statSync(path.join(jobDir, a)).size;
        })[0];

      if (!mediaFile) {
        throw new Error('下载完成但未找到媒体文件，请重试');
      }

      const subtitleFile = files
        .filter((f) => /\.(srt|vtt)$/i.test(f))
        .sort((a, b) => {
          const score = (name: string): number => {
            let s = 0;
            if (name.endsWith('.srt')) s += 2;
            if (/\.en(\.|-us|-gb)/i.test(name)) s += 4;
            return s;
          };
          return score(b) - score(a);
        })[0];

      const mediaExt = path.extname(mediaFile).toLowerCase() || '.mp4';
      const finalMediaPath = path.join(activeDownloadsDir, `${downloadId}${mediaExt}`);
      fs.renameSync(path.join(jobDir, mediaFile), finalMediaPath);

      let finalSubtitlePath: string | undefined;
      if (subtitleFile) {
        const subExt = path.extname(subtitleFile).toLowerCase();
        finalSubtitlePath = path.join(activeDownloadsDir, `${downloadId}${subExt}`);
        fs.renameSync(path.join(jobDir, subtitleFile), finalSubtitlePath);
      }

      fs.rmSync(jobDir, { recursive: true, force: true });

      const cleanTitle =
        options.customTitle?.trim() || infoMeta.title?.trim() || `${parsed.platformLabel} 视频`;

      return {
        downloadId,
        sourceUrl: parsed.url,
        canonicalUrl: infoMeta.webpage_url?.trim() || canonicalUrl,
        platform: parsed.platform,
        platformLabel: parsed.platformLabel,
        title: cleanTitle,
        filePath: finalMediaPath,
        subtitlePath: finalSubtitlePath,
        durationMs:
          typeof infoMeta.duration === 'number' && infoMeta.duration > 0
            ? Math.round(infoMeta.duration * 1000)
            : 0,
      };
    } catch (err) {
      fs.rmSync(jobDir, { recursive: true, force: true });
      throw err;
    } finally {
      this.activeSignal = null;
    }
  }
}
