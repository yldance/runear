import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi', '.flv']);
const AUDIO_EXTS = new Set(['.m4a', '.mp3', '.wav', '.aac', '.ogg', '.flac', '.opus']);
const APPLE_NATIVE_EXTS = new Set(['.mp4', '.mov', '.m4v', '.m4a', '.mp3', '.wav', '.aac']);

export function detectMediaType(filePath: string): 'video' | 'audio' {
  const ext = path.extname(filePath).toLowerCase();
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (VIDEO_EXTS.has(ext)) return 'video';
  return 'video';
}

export function findExecutable(candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      }
    } catch {
      // Ignore inaccessible path
    }
  }
  return null;
}

export function findFfmpegPath(): string | null {
  const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const candidates = [
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    ...pathEntries.map((dir) => path.join(dir, 'ffmpeg')),
  ];
  return findExecutable(candidates);
}

export function findFfprobePath(): string | null {
  const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const candidates = [
    '/opt/homebrew/bin/ffprobe',
    '/usr/local/bin/ffprobe',
    ...pathEntries.map((dir) => path.join(dir, 'ffprobe')),
  ];
  return findExecutable(candidates);
}

export function findSwiftPath(): string | null {
  return findExecutable(['/usr/bin/swift']);
}

const SWIFT_MEDIA_HELPER_SOURCE = `
import Foundation
import AVFoundation

let args = CommandLine.arguments
if args.count < 3 {
    fputs("Usage: helper <probe|extract-m4a> <inputPath> [outputPath]\\n", stderr)
    exit(2)
}

let cmd = args[1]
let inputURL = URL(fileURLWithPath: args[2])
let asset = AVURLAsset(url: inputURL)

if cmd == "probe" {
    let durationSec = CMTimeGetSeconds(asset.duration)
    let durationMs = durationSec.isFinite && durationSec > 0 ? Int(round(durationSec * 1000.0)) : 0
    print(durationMs)
    exit(0)
}

if cmd == "extract-m4a" {
    if args.count < 4 {
        fputs("Missing output path\\n", stderr)
        exit(2)
    }
    let outputURL = URL(fileURLWithPath: args[3])
    try? FileManager.default.removeItem(at: outputURL)

    guard let exportSession = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else {
        fputs("Failed to create AVAssetExportSession for input media\\n", stderr)
        exit(1)
    }

    exportSession.outputURL = outputURL
    exportSession.outputFileType = .m4a

    let semaphore = DispatchSemaphore(value: 0)
    exportSession.exportAsynchronously {
        semaphore.signal()
    }
    semaphore.wait()

    if exportSession.status == .completed {
        let durationSec = CMTimeGetSeconds(asset.duration)
        let durationMs = durationSec.isFinite && durationSec > 0 ? Int(round(durationSec * 1000.0)) : 0
        print(durationMs)
        exit(0)
    } else {
        let errMsg = exportSession.error?.localizedDescription ?? "Unknown AVAssetExportSession error"
        fputs("\\(errMsg)\\n", stderr)
        exit(1)
    }
}

fputs("Unknown command: \\(cmd)\\n", stderr)
exit(2)
`;

export class AudioExtractor {
  private readonly helperScriptPath: string;
  private readonly helperBinPath: string;
  private compilePromise: Promise<string | null> | null = null;

  constructor(private readonly workDir: string) {
    fs.mkdirSync(workDir, { recursive: true });
    this.helperScriptPath = path.join(workDir, 'media-helper.swift');
    this.helperBinPath = path.join(workDir, 'media-helper-bin');
  }

  private ensureHelperScript(): string {
    if (!fs.existsSync(this.helperScriptPath)) {
      fs.writeFileSync(this.helperScriptPath, SWIFT_MEDIA_HELPER_SOURCE, 'utf8');
    }
    return this.helperScriptPath;
  }

  private async runSwiftHelper(args: string[]): Promise<string> {
    const scriptPath = this.ensureHelperScript();

    // Try using precompiled binary for fast execution (<150ms); compile once on demand
    if (!fs.existsSync(this.helperBinPath) && !this.compilePromise) {
      const swiftc = findExecutable(['/usr/bin/swiftc']);
      if (swiftc) {
        this.compilePromise = execFileAsync(swiftc, ['-O', scriptPath, '-o', this.helperBinPath], {
          timeout: 60_000,
        })
          .then(() => this.helperBinPath)
          .catch(() => null);
      }
    }

    if (this.compilePromise) {
      await this.compilePromise;
    }

    if (fs.existsSync(this.helperBinPath)) {
      const { stdout } = await execFileAsync(this.helperBinPath, args, { timeout: 180_000 });
      return stdout.trim();
    }

    const swift = findSwiftPath();
    if (!swift) {
      throw new Error('当前系统缺少 Swift 与 ffmpeg，无法解析音视频文件');
    }
    const { stdout } = await execFileAsync(swift, [scriptPath, ...args], { timeout: 180_000 });
    return stdout.trim();
  }

  async hasVideoStream(filePath: string): Promise<boolean | null> {
    const ffprobe = findFfprobePath();
    if (!ffprobe) return null;
    try {
      const { stdout } = await execFileAsync(
        ffprobe,
        [
          '-v',
          'error',
          '-select_streams',
          'v',
          '-show_entries',
          'stream=codec_type',
          '-of',
          'csv=p=0',
          filePath,
        ],
        { timeout: 15_000 },
      );
      return stdout.trim().length > 0;
    } catch {
      return null;
    }
  }

  async hasAudioStream(filePath: string): Promise<boolean | null> {
    const ffprobe = findFfprobePath();
    if (!ffprobe) return null;
    try {
      const { stdout } = await execFileAsync(
        ffprobe,
        [
          '-v',
          'error',
          '-select_streams',
          'a',
          '-show_entries',
          'stream=codec_type',
          '-of',
          'csv=p=0',
          filePath,
        ],
        { timeout: 15_000 },
      );
      return stdout.trim().length > 0;
    } catch {
      return null;
    }
  }

  async probeDurationMs(filePath: string): Promise<number> {
    const ffprobe = findFfprobePath();
    if (ffprobe) {
      try {
        const { stdout } = await execFileAsync(
          ffprobe,
          [
            '-v',
            'error',
            '-show_entries',
            'format=duration',
            '-of',
            'default=noprint_wrappers=1:nokey=1',
            filePath,
          ],
          { timeout: 15_000 },
        );
        const sec = Number(stdout.trim());
        if (Number.isFinite(sec) && sec > 0) {
          return Math.round(sec * 1000);
        }
      } catch {
        // Fall through to macOS native probe
      }
    }

    if (process.platform === 'darwin') {
      try {
        const out = await this.runSwiftHelper(['probe', filePath]);
        const ms = Number(out);
        if (Number.isFinite(ms) && ms > 0) return ms;
      } catch {
        // Ignore probe failure
      }
    }

    return 0;
  }

  /**
   * Extract a lightweight M4A audio track for floating window playback & Gemini upload.
   * Returns { audioPath, durationMs }.
   */
  async extractCachedAudio(
    inputPath: string,
    outputM4aPath: string,
  ): Promise<{ audioPath: string; durationMs: number }> {
    fs.mkdirSync(path.dirname(outputM4aPath), { recursive: true });
    const ext = path.extname(inputPath).toLowerCase();

    // If input is already a compact m4a/mp3 audio file, just copy to cache
    if (ext === '.m4a') {
      fs.copyFileSync(inputPath, outputM4aPath);
      const durationMs = await this.probeDurationMs(outputM4aPath);
      return { audioPath: outputM4aPath, durationMs };
    }

    const hasAudio = await this.hasAudioStream(inputPath);
    if (hasAudio === false) {
      throw new Error(
        '该视频文件不包含音轨（可能是仅画面的纯视频流），无法提取语音进行精听。如果是通过在线链接导入的，请删除该素材后重新粘贴链接导入。',
      );
    }

    const ffmpeg = findFfmpegPath();
    if (ffmpeg) {
      const tmpOut = `${outputM4aPath}.tmp.m4a`;
      try {
        await execFileAsync(
          ffmpeg,
          [
            '-y',
            '-i',
            inputPath,
            '-vn',
            '-ac',
            '1',
            '-ar',
            '24000',
            '-c:a',
            'aac',
            '-b:a',
            '64k',
            '-movflags',
            '+faststart',
            tmpOut,
          ],
          { timeout: 300_000 },
        );
        fs.renameSync(tmpOut, outputM4aPath);
        const durationMs = await this.probeDurationMs(outputM4aPath);
        return { audioPath: outputM4aPath, durationMs };
      } catch (err) {
        fs.rmSync(tmpOut, { force: true });
        const errText = `${(err as Error).message || ''} ${(err as { stderr?: string }).stderr || ''}`;
        if (
          errText.includes('does not contain any stream') ||
          errText.includes('matches no streams')
        ) {
          throw new Error(
            '该视频文件不包含音轨（可能是仅画面的纯视频流），无法提取语音进行精听。如果是通过在线链接导入的，请删除该素材后重新粘贴链接导入。',
          );
        }
        // Fall through to native macOS helper if supported
        if (!APPLE_NATIVE_EXTS.has(ext)) {
          throw new Error(`ffmpeg 提取音频失败：${(err as Error).message}`);
        }
      }
    }

    if (process.platform === 'darwin' && APPLE_NATIVE_EXTS.has(ext)) {
      try {
        const out = await this.runSwiftHelper(['extract-m4a', inputPath, outputM4aPath]);
        const durationMs = Number(out) || (await this.probeDurationMs(outputM4aPath));
        return { audioPath: outputM4aPath, durationMs };
      } catch (err) {
        const msg = (err as Error).message || '';
        if (msg.includes('Operation Stopped')) {
          throw new Error(
            '系统音轨提取失败（Operation Stopped）：该视频可能不含音轨、编码不受 macOS 原生导出支持或文件不完整。请确认视频有声音后重试，或删除后重新导入。',
          );
        }
        throw err;
      }
    }

    throw new Error(
      `当前视频格式 (${ext || '未知'}) 需要本机安装 ffmpeg 才能提取音轨。请在终端执行 brew install ffmpeg 后重试，或先转换为 MP4 格式。`,
    );
  }

  /**
   * Extract 16kHz 16-bit mono PCM WAV specifically required by whisper.cpp (`whisper-cli`).
   */
  async extractWhisperWav(inputPath: string, outputWavPath: string, cachedM4aPath?: string): Promise<string> {
    fs.mkdirSync(path.dirname(outputWavPath), { recursive: true });
    const ffmpeg = findFfmpegPath();

    if (ffmpeg) {
      const tmpWav = `${outputWavPath}.tmp.wav`;
      try {
        await execFileAsync(
          ffmpeg,
          ['-y', '-i', inputPath, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', tmpWav],
          { timeout: 300_000 },
        );
        fs.renameSync(tmpWav, outputWavPath);
        return outputWavPath;
      } catch (err) {
        fs.rmSync(tmpWav, { force: true });
        if (process.platform !== 'darwin') {
          throw new Error(`ffmpeg 转码 WAV 失败：${(err as Error).message}`);
        }
      }
    }

    // macOS native zero-ffmpeg path: M4A (via AVFoundation) -> 16kHz mono WAV (via /usr/bin/afconvert)
    if (process.platform === 'darwin') {
      const afconvert = findExecutable(['/usr/bin/afconvert']);
      if (!afconvert) {
        throw new Error('找不到系统 afconvert 工具，请安装 ffmpeg 后重试');
      }

      let sourceForAfconvert = cachedM4aPath && fs.existsSync(cachedM4aPath) ? cachedM4aPath : inputPath;
      const srcExt = path.extname(sourceForAfconvert).toLowerCase();

      if (!AUDIO_EXTS.has(srcExt)) {
        const tempM4a = cachedM4aPath || `${outputWavPath}.temp.m4a`;
        const extracted = await this.extractCachedAudio(inputPath, tempM4a);
        sourceForAfconvert = extracted.audioPath;
      }

      const tmpWav = `${outputWavPath}.tmp.wav`;
      try {
        await execFileAsync(
          afconvert,
          ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', sourceForAfconvert, tmpWav],
          { timeout: 180_000 },
        );
        fs.renameSync(tmpWav, outputWavPath);
        return outputWavPath;
      } catch (err) {
        fs.rmSync(tmpWav, { force: true });
        throw new Error(`macOS 音频转码 16kHz WAV 失败：${(err as Error).message}`);
      }
    }

    throw new Error('未检测到 ffmpeg，无法为 Whisper 生成 16kHz WAV 音频');
  }

  /**
   * Generates a compact JPEG cover thumbnail (~15KB) for the video library card grid.
   */
  async extractThumbnail(inputPath: string, outputJpgPath: string): Promise<string | null> {
    if (detectMediaType(inputPath) !== 'video') return null;
    fs.mkdirSync(path.dirname(outputJpgPath), { recursive: true });

    const ffmpeg = findFfmpegPath();
    if (!ffmpeg) return null;

    const trySeek = async (seekSec: string): Promise<boolean> => {
      const tmpOut = `${outputJpgPath}.tmp.jpg`;
      try {
        await execFileAsync(
          ffmpeg,
          [
            '-y',
            '-ss',
            seekSec,
            '-i',
            inputPath,
            '-frames:v',
            '1',
            '-vf',
            "scale='min(480,iw)':-2",
            '-q:v',
            '4',
            tmpOut,
          ],
          { timeout: 15_000 },
        );
        if (fs.existsSync(tmpOut) && fs.statSync(tmpOut).size > 500) {
          fs.renameSync(tmpOut, outputJpgPath);
          return true;
        }
        fs.rmSync(tmpOut, { force: true });
        return false;
      } catch {
        fs.rmSync(tmpOut, { force: true });
        return false;
      }
    };

    if (await trySeek('00:00:01')) return outputJpgPath;
    if (await trySeek('00:00:00')) return outputJpgPath;
    return null;
  }
}
