import fs from 'fs';
import path from 'path';
import { Worker } from 'worker_threads';
import type { KokoroModelStatus } from '@shared/ipc/channels';
import type { TtsAudioProvider, TtsSynthesisRequest } from './audio-provider';

const MODEL_SUBDIR = 'kokoro-82m-v1.0-q8';
const MODEL_FILE = 'model_quantized.onnx';
const TOKENIZER_FILE = 'tokenizer.json';
const MIN_VALID_MODEL_BYTES = 50 * 1024 * 1024; // 88 MiB q8 model

const MODEL_MIRRORS = [
  {
    name: 'ModelScope 国内高速源',
    baseUrl: 'https://modelscope.cn/models/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/master',
  },
  {
    name: 'HuggingFace 官方源',
    baseUrl: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main',
  },
] as const;

interface PendingWorkerJob {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
}

interface SynthQueueItem {
  request: TtsSynthesisRequest;
  outputFilePath: string;
  highPriority: boolean;
  resolve: () => void;
  reject: (err: Error) => void;
}

type FetchFn = typeof fetch;

function resolvePackageDir(pkgName: string): string {
  // Walk up from __dirname (works in dev, vitest, and packaged RunEar.app/Contents/Resources/app/out/main)
  // without relying on require.resolve(`${pkgName}/package.json`), which fails on strict ESM "exports".
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, 'node_modules', pkgName);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  const cwdCandidate = path.join(process.cwd(), 'node_modules', pkgName);
  if (fs.existsSync(cwdCandidate)) {
    return cwdCandidate;
  }

  throw new Error(`Runtime package "${pkgName}" not found in node_modules (searched from ${__dirname})`);
}

function mapKokoroVoice(voice: string, language: 'en-US' | 'en-GB' | 'zh-CN', gender?: 'male' | 'female'): string {
  if (/^[ab][fm]_[a-z]+$/i.test(voice)) {
    return voice;
  }
  if (language === 'en-GB') {
    return gender === 'male' ? 'bm_george' : 'bf_emma';
  }
  return gender === 'male' ? 'am_michael' : 'af_heart';
}

export class KokoroTtsProvider implements TtsAudioProvider {
  readonly id = 'kokoro-local' as const;
  readonly extension = '.wav' as const;
  readonly mimeType = 'audio/wav';

  private readonly modelDir: string;
  private readonly modelPath: string;
  private readonly tokenizerPath: string;
  private readonly fetchImpl: FetchFn;
  private readonly statusListeners = new Set<(status: KokoroModelStatus) => void>();

  private status: KokoroModelStatus;
  private worker: Worker | null = null;
  private workerReady = false;
  private nextReqId = 1;
  private pendingWorkerJobs = new Map<number, PendingWorkerJob>();
  private initPromise: Promise<void> | null = null;
  private preparePromise: Promise<KokoroModelStatus> | null = null;

  private synthQueue: SynthQueueItem[] = [];
  private processingQueue = false;

  constructor(
    modelsRootDir: string,
    options?: {
      fetchImpl?: FetchFn;
    },
  ) {
    this.modelDir = path.join(modelsRootDir, MODEL_SUBDIR);
    this.modelPath = path.join(this.modelDir, MODEL_FILE);
    this.tokenizerPath = path.join(this.modelDir, TOKENIZER_FILE);
    this.fetchImpl = options?.fetchImpl ?? fetch;
    this.status = this.computeDiskStatus();
  }

  onStatusChange(listener: (status: KokoroModelStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private emitStatus(patch: Partial<KokoroModelStatus>): KokoroModelStatus {
    this.status = { ...this.status, ...patch };
    const snap = { ...this.status };
    for (const listener of this.statusListeners) {
      try {
        listener(snap);
      } catch {
        // Ignore subscriber error
      }
    }
    return snap;
  }

  private isModelOnDisk(): boolean {
    try {
      if (!fs.existsSync(this.modelPath) || !fs.existsSync(this.tokenizerPath)) return false;
      const modelSize = fs.statSync(this.modelPath).size;
      const tokSize = fs.statSync(this.tokenizerPath).size;
      return modelSize >= MIN_VALID_MODEL_BYTES && tokSize > 500;
    } catch {
      return false;
    }
  }

  private computeDiskStatus(): KokoroModelStatus {
    if (this.isModelOnDisk()) {
      const size = fs.statSync(this.modelPath).size + fs.statSync(this.tokenizerPath).size;
      return {
        state: 'ready',
        progressPct: 100,
        downloadedBytes: size,
        totalBytes: size,
        modelDir: this.modelDir,
        mirrorName: '',
        error: null,
      };
    }
    return {
      state: 'not_downloaded',
      progressPct: 0,
      downloadedBytes: 0,
      totalBytes: 92_400_000,
      modelDir: this.modelDir,
      mirrorName: '',
      error: null,
    };
  }

  getStatus(): KokoroModelStatus {
    if (this.status.state !== 'downloading' && this.status.state !== 'initializing') {
      this.status = this.computeDiskStatus();
    }
    return { ...this.status };
  }

  isInstalled(): boolean {
    return this.isModelOnDisk();
  }

  /**
   * Silently boots the Kokoro ONNX worker in the background right after app startup
   * when the model is already cached on disk, making the very first play instant.
   */
  prewarmIfInstalled(): void {
    if (!this.isModelOnDisk()) return;
    void this.ensureWorkerInitialized().catch((err) => {
      console.warn('[KokoroTtsProvider] Background prewarm failed:', (err as Error).message);
    });
  }

  async prepareModel(): Promise<KokoroModelStatus> {
    if (this.preparePromise) return this.preparePromise;

    this.preparePromise = (async () => {
      try {
        if (!this.isModelOnDisk()) {
          await this.downloadModelWithFallback();
        }
        this.emitStatus({
          state: 'initializing',
          progressPct: 100,
          error: null,
        });
        await this.ensureWorkerInitialized();
        const size = fs.statSync(this.modelPath).size + fs.statSync(this.tokenizerPath).size;
        return this.emitStatus({
          state: 'ready',
          progressPct: 100,
          downloadedBytes: size,
          totalBytes: size,
          error: null,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return this.emitStatus({
          state: 'error',
          error: msg,
        });
      } finally {
        this.preparePromise = null;
      }
    })();

    return this.preparePromise;
  }

  private async downloadFile(
    url: string,
    destPath: string,
    onBytes?: (received: number, total: number) => void,
  ): Promise<void> {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmpPath = `${destPath}.part`;

    const controller = new AbortController();
    const connectTimer = setTimeout(() => controller.abort(), 15_000);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        redirect: 'follow',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(connectTimer);
    }

    if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status} downloading ${url}`);
    }

    const contentLength = Number(response.headers.get('content-length') || '0');
    const totalBytes = contentLength > 0 ? contentLength : 92_400_000;
    const reader = response.body.getReader();
    const outStream = fs.createWriteStream(tmpPath);

    let received = 0;
    let lastEmitAt = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          received += value.byteLength;
          if (!outStream.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => outStream.once('drain', resolve));
          }
          const now = Date.now();
          if (onBytes && (now - lastEmitAt >= 180 || received >= totalBytes)) {
            lastEmitAt = now;
            onBytes(received, totalBytes);
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        outStream.end(() => resolve());
        outStream.on('error', reject);
      });
      fs.renameSync(tmpPath, destPath);
    } catch (err) {
      outStream.destroy();
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup
      }
      throw err;
    }
  }

  private async downloadModelWithFallback(): Promise<void> {
    let lastError: Error | null = null;

    for (const mirror of MODEL_MIRRORS) {
      this.emitStatus({
        state: 'downloading',
        progressPct: 1,
        downloadedBytes: 0,
        totalBytes: 92_400_000,
        mirrorName: mirror.name,
        error: null,
      });

      try {
        await this.downloadFile(
          `${mirror.baseUrl}/${TOKENIZER_FILE}`,
          this.tokenizerPath,
        );
        await this.downloadFile(
          `${mirror.baseUrl}/onnx/${MODEL_FILE}`,
          this.modelPath,
          (received, total) => {
            const pct = Math.min(99, Math.max(1, Math.round((received / Math.max(1, total)) * 100)));
            this.emitStatus({
              state: 'downloading',
              progressPct: pct,
              downloadedBytes: received,
              totalBytes: total,
              mirrorName: mirror.name,
              error: null,
            });
          },
        );
        if (!this.isModelOnDisk()) {
          throw new Error('下载后的模型文件不完整');
        }
        return;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        console.warn(`[KokoroTtsProvider] Mirror ${mirror.name} failed:`, lastError.message);
      }
    }

    throw lastError ?? new Error('本地语音模型下载失败，请检查网络连接后重试');
  }

  private ensureWorkerInitialized(): Promise<void> {
    if (this.workerReady && this.worker) return Promise.resolve();
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const workerScriptPath = path.join(__dirname, 'kokoro-worker.js');
      if (!fs.existsSync(workerScriptPath)) {
        throw new Error(`Kokoro worker script not found at ${workerScriptPath}`);
      }

      const voicesDir = path.join(resolvePackageDir('kokoro-js'), 'voices');
      const wasmDir = path.join(resolvePackageDir('onnxruntime-web'), 'dist');

      const worker = new Worker(workerScriptPath);
      worker.on('message', (msg: { id: number; ok: boolean; data?: unknown; error?: string }) => {
        const job = this.pendingWorkerJobs.get(msg.id);
        if (!job) return;
        this.pendingWorkerJobs.delete(msg.id);
        if (msg.ok) {
          job.resolve(msg.data);
        } else {
          job.reject(new Error(msg.error || 'Kokoro worker error'));
        }
      });

      worker.on('error', (err) => {
        this.resetWorker(err);
      });

      worker.on('exit', (code) => {
        if (code !== 0) {
          this.resetWorker(new Error(`Kokoro worker exited with code ${code}`));
        }
      });

      this.worker = worker;

      await this.sendWorkerRequest({
        type: 'init',
        modelPath: this.modelPath,
        tokenizerPath: this.tokenizerPath,
        voicesDir,
        wasmDir,
      });

      this.workerReady = true;
    })().finally(() => {
      this.initPromise = null;
    });

    return this.initPromise;
  }

  private resetWorker(err: Error): void {
    this.workerReady = false;
    this.worker = null;
    for (const [, job] of this.pendingWorkerJobs) {
      job.reject(err);
    }
    this.pendingWorkerJobs.clear();
  }

  private sendWorkerRequest(payload: Record<string, unknown>): Promise<unknown> {
    if (!this.worker) {
      return Promise.reject(new Error('Kokoro worker is not running'));
    }
    const id = this.nextReqId++;
    return new Promise((resolve, reject) => {
      this.pendingWorkerJobs.set(id, { resolve, reject });
      this.worker!.postMessage({ id, ...payload });
    });
  }

  async synthesizeToFile(
    request: TtsSynthesisRequest,
    outputFilePath: string,
    highPriority = true,
  ): Promise<void> {
    if (request.language === 'zh-CN') {
      throw new Error('Kokoro-82M v1.0 is English-only');
    }

    // Ensure model is downloaded & initialized (if user starts playing before pressing download)
    if (!this.isModelOnDisk()) {
      const prepared = await this.prepareModel();
      if (prepared.state !== 'ready') {
        throw new Error(prepared.error || 'Kokoro 本地语音模型未就绪');
      }
    } else if (!this.workerReady) {
      await this.ensureWorkerInitialized();
    }

    return new Promise<void>((resolve, reject) => {
      const item: SynthQueueItem = {
        request,
        outputFilePath,
        highPriority,
        resolve,
        reject,
      };
      if (highPriority) {
        // Insert before any low-priority prefetch/warmup tasks so active playback never waits
        const firstLowIdx = this.synthQueue.findIndex((q) => !q.highPriority);
        if (firstLowIdx === -1) {
          this.synthQueue.push(item);
        } else {
          this.synthQueue.splice(firstLowIdx, 0, item);
        }
      } else {
        this.synthQueue.push(item);
      }
      void this.drainQueue();
    });
  }

  private async drainQueue(): Promise<void> {
    if (this.processingQueue) return;
    this.processingQueue = true;

    try {
      while (this.synthQueue.length > 0) {
        const next = this.synthQueue.shift()!;
        try {
          await this.ensureWorkerInitialized();
          const kokoroVoice = mapKokoroVoice(
            next.request.voice,
            next.request.language,
            next.request.gender,
          );
          await this.sendWorkerRequest({
            type: 'synthesize',
            text: next.request.text,
            voice: kokoroVoice,
            language: next.request.language === 'en-GB' ? 'en-GB' : 'en-US',
            speed: next.request.rate ?? 1.0,
            outputFilePath: next.outputFilePath,
          });
          next.resolve();
        } catch (err) {
          next.reject(err instanceof Error ? err : new Error(String(err)));
        }
      }
    } finally {
      this.processingQueue = false;
    }
  }

  async dispose(): Promise<void> {
    if (this.worker) {
      const w = this.worker;
      this.resetWorker(new Error('Kokoro worker disposed'));
      await w.terminate().catch(() => {});
    }
  }
}
