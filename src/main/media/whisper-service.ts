import { spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import https from 'https';
import path from 'path';
import type { Agent } from 'http';
import {
  WHISPER_MODELS,
  type MediaTaskProgress,
  type WhisperModelId,
  type WhisperRuntimeStatus,
} from '@shared/models/media';
import {
  extractTimedWordsFromWhisperJson,
  parseWhisperJson,
  type RawSubtitleCue,
  type TimedWord,
} from '@shared/engine/subtitle-parser';
import { findExecutable, findFfmpegPath, findSwiftPath } from './audio-extractor';

export interface WhisperTranscribeOptions {
  model: WhisperModelId;
  language?: string;
  customBinaryPath?: string;
}

export class WhisperService {
  private readonly modelsDir: string;
  private readonly tempDir: string;

  constructor(
    baseDir: string,
    private readonly proxyAgentResolver?: (targetUrl: string) => Promise<Agent | undefined>,
  ) {
    this.modelsDir = path.join(baseDir, 'whisper-models');
    this.tempDir = path.join(baseDir, 'whisper-tmp');
    fs.mkdirSync(this.modelsDir, { recursive: true });
    fs.mkdirSync(this.tempDir, { recursive: true });
  }

  findWhisperBinary(customPath?: string): string | null {
    const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    const candidates = [
      customPath?.trim() || '',
      '/opt/homebrew/bin/whisper-cli',
      '/usr/local/bin/whisper-cli',
      '/opt/homebrew/bin/whisper-cpp',
      '/usr/local/bin/whisper-cpp',
      ...pathEntries.flatMap((dir) => [path.join(dir, 'whisper-cli'), path.join(dir, 'whisper-cpp')]),
    ];
    return findExecutable(candidates);
  }

  findBrewBinary(): string | null {
    return findExecutable(['/opt/homebrew/bin/brew', '/usr/local/bin/brew']);
  }

  getModelPath(modelId: WhisperModelId): string {
    const spec = WHISPER_MODELS.find((m) => m.id === modelId) ?? WHISPER_MODELS[0];
    return path.join(this.modelsDir, spec.fileName);
  }

  listInstalledModels(): WhisperModelId[] {
    return WHISPER_MODELS.filter((spec) => {
      const p = path.join(this.modelsDir, spec.fileName);
      try {
        return fs.existsSync(p) && fs.statSync(p).size > 10_000_000; // >10MB sanity check
      } catch {
        return false;
      }
    }).map((m) => m.id);
  }

  getRuntimeStatus(activeModel: WhisperModelId, customBinaryPath?: string): WhisperRuntimeStatus {
    const binaryPath = this.findWhisperBinary(customBinaryPath);
    const ffmpegPath = findFfmpegPath();
    return {
      binaryFound: Boolean(binaryPath),
      binaryPath,
      ffmpegFound: Boolean(ffmpegPath),
      ffmpegPath,
      brewFound: Boolean(this.findBrewBinary()),
      swiftFound: Boolean(findSwiftPath()),
      modelsDir: this.modelsDir,
      installedModels: this.listInstalledModels(),
      activeModel,
    };
  }

  async installWhisperViaBrew(
    onProgress: (progress: MediaTaskProgress) => void,
  ): Promise<string> {
    const brewPath = this.findBrewBinary();
    if (!brewPath) {
      throw new Error('未检测到 Homebrew，请先在终端安装 Homebrew 或手动安装 whisper-cpp');
    }

    onProgress({
      taskType: 'install_whisper',
      stage: 'installing',
      percent: -1,
      message: '正在通过 Homebrew 安装 whisper-cpp（Apple Silicon Metal 加速）...',
      done: false,
    });

    await new Promise<void>((resolve, reject) => {
      const child = spawn(brewPath, ['install', 'whisper-cpp'], {
        env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: '1', HOMEBREW_ASK: '' },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      // In case a user's Homebrew config asks for [y/n] confirmation
      child.stdin?.end('y\n');

      let lastLine = '';
      const handleChunk = (buf: Buffer): void => {
        const text = buf.toString('utf8');
        const lines = text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length > 0) {
          lastLine = lines[lines.length - 1];
          onProgress({
            taskType: 'install_whisper',
            stage: 'installing',
            percent: -1,
            message: `Homebrew: ${lastLine.slice(0, 90)}`,
            done: false,
          });
        }
      };

      child.stdout.on('data', handleChunk);
      child.stderr.on('data', handleChunk);
      child.on('error', (err) => reject(err));
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`brew install whisper-cpp 失败 (exit ${code}): ${lastLine}`));
      });
    });

    const binaryPath = this.findWhisperBinary();
    if (!binaryPath) {
      throw new Error('安装完成后仍未检测到 whisper-cli，请检查 Homebrew 路径');
    }

    onProgress({
      taskType: 'install_whisper',
      stage: 'done',
      percent: 100,
      message: `whisper-cpp 安装完成：${binaryPath}`,
      done: true,
    });

    return binaryPath;
  }

  async downloadModel(
    modelId: WhisperModelId,
    onProgress: (progress: MediaTaskProgress) => void,
  ): Promise<string> {
    const spec = WHISPER_MODELS.find((m) => m.id === modelId);
    if (!spec) throw new Error(`未知的 Whisper 模型: ${modelId}`);

    const destPath = path.join(this.modelsDir, spec.fileName);
    if (fs.existsSync(destPath) && fs.statSync(destPath).size > 10_000_000) {
      onProgress({
        taskType: 'download_model',
        stage: 'done',
        percent: 100,
        message: `${spec.label} 已在本地就绪`,
        done: true,
      });
      return destPath;
    }

    const errors: string[] = [];
    for (let i = 0; i < spec.urls.length; i++) {
      const url = spec.urls[i];
      const sourceLabel = url.includes('hf-mirror') ? '国内镜像 (hf-mirror)' : 'HuggingFace 官方源';
      onProgress({
        taskType: 'download_model',
        stage: 'downloading',
        percent: 0,
        message: `正在从 ${sourceLabel} 下载 ${spec.label} (${spec.sizeLabel})...`,
        done: false,
      });

      try {
        await this.downloadFileWithRedirects(url, destPath, spec.sizeBytes, (received, total) => {
          const denom = total > 0 ? total : spec.sizeBytes;
          const pct = Math.min(99, Math.round((received / denom) * 100));
          const mbDone = (received / (1024 * 1024)).toFixed(1);
          const mbTotal = (denom / (1024 * 1024)).toFixed(1);
          onProgress({
            taskType: 'download_model',
            stage: 'downloading',
            percent: pct,
            message: `正在下载 ${spec.label}：${mbDone} / ${mbTotal} MB (${pct}%) · ${sourceLabel}`,
            done: false,
          });
        });

        onProgress({
          taskType: 'download_model',
          stage: 'done',
          percent: 100,
          message: `${spec.label} 下载完成，可 100% 离线使用！`,
          done: true,
        });
        return destPath;
      } catch (err) {
        errors.push(`${sourceLabel}: ${(err as Error).message}`);
      }
    }

    const finalError = `模型下载失败（已尝试全部源）：${errors.join('；')}`;
    onProgress({
      taskType: 'download_model',
      stage: 'error',
      percent: 0,
      message: finalError,
      done: true,
      error: finalError,
    });
    throw new Error(finalError);
  }

  private async downloadFileWithRedirects(
    urlStr: string,
    destPath: string,
    expectedBytes: number,
    onChunk: (received: number, total: number) => void,
    redirectDepth = 0,
  ): Promise<void> {
    if (redirectDepth > 6) throw new Error('重定向次数过多');

    const agent = this.proxyAgentResolver ? await this.proxyAgentResolver(urlStr) : undefined;
    const partPath = `${destPath}.part`;

    await new Promise<void>((resolve, reject) => {
      const parsedUrl = new URL(urlStr);
      const client = parsedUrl.protocol === 'https:' ? https : http;
      const req = client.get(
        urlStr,
        {
          agent,
          headers: { 'User-Agent': 'RunEar/0.5 (macOS)' },
          timeout: 30_000,
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
            const nextUrl = new URL(res.headers.location, urlStr).toString();
            res.resume();
            this.downloadFileWithRedirects(nextUrl, destPath, expectedBytes, onChunk, redirectDepth + 1)
              .then(resolve)
              .catch(reject);
            return;
          }

          if (status < 200 || status >= 300) {
            res.resume();
            reject(new Error(`HTTP ${status}`));
            return;
          }

          const total = Number(res.headers['content-length'] || expectedBytes || 0);
          let received = 0;
          let lastEmitAt = 0;
          const fileStream = fs.createWriteStream(partPath);

          res.on('data', (chunk: Buffer) => {
            received += chunk.length;
            const now = Date.now();
            if (now - lastEmitAt > 200) {
              lastEmitAt = now;
              onChunk(received, total);
            }
          });

          res.pipe(fileStream);

          fileStream.on('finish', () => {
            fileStream.close(() => {
              if (received < 5_000_000) {
                fs.rmSync(partPath, { force: true });
                reject(new Error('下载文件不完整，请重试'));
                return;
              }
              fs.renameSync(partPath, destPath);
              onChunk(received, total || received);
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

      req.on('timeout', () => {
        req.destroy(new Error('连接超时'));
      });
      req.on('error', (err) => {
        fs.rmSync(partPath, { force: true });
        reject(err);
      });
    });
  }

  async transcribeWav(
    wavPath: string,
    mediaSourceId: string,
    options: WhisperTranscribeOptions,
    onProgress: (progress: MediaTaskProgress) => void,
  ): Promise<RawSubtitleCue[]> {
    const res = await this.transcribeWavDetailed(wavPath, mediaSourceId, options, onProgress);
    return res.cues;
  }

  async transcribeWavDetailed(
    wavPath: string,
    mediaSourceId: string,
    options: WhisperTranscribeOptions,
    onProgress: (progress: MediaTaskProgress) => void,
  ): Promise<{ cues: RawSubtitleCue[]; words: TimedWord[] }> {
    const binaryPath = this.findWhisperBinary(options.customBinaryPath);
    if (!binaryPath) {
      throw new Error('未检测到本地 whisper-cli，请先点击「一键安装 whisper-cpp」或在设置中指定路径');
    }

    const modelPath = this.getModelPath(options.model);
    if (!fs.existsSync(modelPath)) {
      throw new Error(`本地模型 ${options.model} 尚未下载，请先点击下载模型（仅需下载一次）`);
    }

    const outPrefix = path.join(this.tempDir, `whisper-${mediaSourceId}-${Date.now()}`);
    const outJsonPath = `${outPrefix}.json`;

    const args = [
      '-m',
      modelPath,
      '-f',
      wavPath,
      '-l',
      options.language || 'en',
      '-ojf',
      '-of',
      outPrefix,
      '-pp',
    ];

    onProgress({
      mediaSourceId,
      taskType: 'transcribe',
      stage: 'whisper',
      percent: 15,
      message: `正在使用本地 Whisper (${options.model}) 离线转写（Apple Silicon Metal 加速）...`,
      done: false,
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(binaryPath, args);
        let stderrTail = '';

        child.stderr.on('data', (buf: Buffer) => {
          const text = buf.toString('utf8');
          stderrTail = (stderrTail + text).slice(-1000);
          const pctMatches = [...text.matchAll(/progress\s*=\s*(\d+)%/gi)];
          if (pctMatches.length > 0) {
            const rawPct = Number(pctMatches[pctMatches.length - 1][1]);
            const mappedPct = Math.min(95, 15 + Math.round(rawPct * 0.8));
            onProgress({
              mediaSourceId,
              taskType: 'transcribe',
              stage: 'whisper',
              percent: mappedPct,
              message: `本地 Whisper 离线转写中... ${rawPct}%`,
              done: false,
            });
          }
        });

        child.on('error', (err) => reject(err));
        child.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`whisper-cli 执行失败 (exit ${code}): ${stderrTail.slice(-240)}`));
        });
      });

      if (!fs.existsSync(outJsonPath)) {
        throw new Error('whisper-cli 未生成预期 JSON 字幕文件');
      }

      const rawJson = fs.readFileSync(outJsonPath, 'utf8');
      const words = extractTimedWordsFromWhisperJson(rawJson);
      const cues = parseWhisperJson(rawJson);
      return { cues, words };
    } finally {
      fs.rmSync(outJsonPath, { force: true });
    }
  }
}
