import fs from 'fs';
import os from 'os';
import path from 'path';
import { parentPort } from 'worker_threads';

interface InitRequest {
  id: number;
  type: 'init';
  modelPath: string;
  tokenizerPath: string;
  voicesDir: string;
  wasmDir: string;
}

interface SynthesizeRequest {
  id: number;
  type: 'synthesize';
  text: string;
  voice: string;
  language: 'en-US' | 'en-GB';
  speed: number;
  outputFilePath: string;
}

type WorkerRequest = InitRequest | SynthesizeRequest;

interface OrtModule {
  env: {
    wasm: {
      numThreads?: number;
      wasmPaths?: string;
    };
  };
  Tensor: new (type: string, data: BigInt64Array | Float32Array, dims: number[]) => unknown;
  InferenceSession: {
    create(
      model: Uint8Array | Buffer,
      options?: {
        executionProviders?: string[];
        intraOpNumThreads?: number;
        graphOptimizationLevel?: string;
      },
    ): Promise<{
      run(feeds: Record<string, unknown>): Promise<{
        waveform: { data: Float32Array };
      }>;
    }>;
  };
}

interface PhonemizerModule {
  phonemize(text: string, language?: string): Promise<string[]>;
}

// Preserve true native ESM import inside Electron CJS worker bundles
const nativeImport = new Function('specifier', 'return import(specifier)') as <T>(
  specifier: string,
) => Promise<T>;

const PUNCTUATION = ';:,.!?¡¿—…"«»“”(){}[]';
const PUNCTUATION_PATTERN = new RegExp(
  `(\\s*[${PUNCTUATION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}]+\\s*)+`,
  'g',
);

const SAMPLE_RATE = 24_000;
const MAX_TOKENS_PER_CHUNK = 460;

let ort: OrtModule | null = null;
let phonemizer: PhonemizerModule | null = null;
let session: Awaited<ReturnType<OrtModule['InferenceSession']['create']>> | null = null;
let vocab: Record<string, number> = {};
let voicesDirPath = '';
const voiceCache = new Map<string, Float32Array>();

function splitNum(match: string): string {
  if (match.includes('.')) return match;
  if (match.includes(':')) {
    const [h, m] = match.split(':').map(Number);
    if (m === 0) return `${h} o'clock`;
    if (m < 10) return `${h} oh ${m}`;
    return `${h} ${m}`;
  }
  const year = parseInt(match.slice(0, 4), 10);
  if (year < 1100 || year % 1000 < 10) return match;
  const left = match.slice(0, 2);
  const right = parseInt(match.slice(2, 4), 10);
  const suffix = match.endsWith('s') ? 's' : '';
  if (year % 1000 >= 100 && year % 1000 <= 999) {
    if (right === 0) return `${left} hundred${suffix}`;
    if (right < 10) return `${left} oh ${right}${suffix}`;
  }
  return `${left} ${right}${suffix}`;
}

function flipMoney(match: string): string {
  const bill = match[0] === '$' ? 'dollar' : 'pound';
  if (Number.isNaN(Number(match.slice(1)))) return `${match.slice(1)} ${bill}s`;
  if (!match.includes('.')) {
    const plural = match.slice(1) === '1' ? '' : 's';
    return `${match.slice(1)} ${bill}${plural}`;
  }
  const [dollars, centsStr] = match.slice(1).split('.');
  const cents = parseInt(centsStr.padEnd(2, '0'), 10);
  const centName = match[0] === '$' ? (cents === 1 ? 'cent' : 'cents') : cents === 1 ? 'penny' : 'pence';
  return `${dollars} ${bill}${dollars === '1' ? '' : 's'} and ${cents} ${centName}`;
}

function pointNum(match: string): string {
  const [a, b] = match.split('.');
  return `${a} point ${b.split('').join(' ')}`;
}

function normalizeText(raw: string): string {
  return raw
    .replace(/[‘’]/g, "'")
    .replace(/«/g, '“')
    .replace(/»/g, '”')
    .replace(/[“”]/g, '"')
    .replace(/\(/g, '«')
    .replace(/\)/g, '»')
    .replace(/、/g, ', ')
    .replace(/。/g, '. ')
    .replace(/！/g, '! ')
    .replace(/，/g, ', ')
    .replace(/：/g, ': ')
    .replace(/；/g, '; ')
    .replace(/？/g, '? ')
    .replace(/[^\S \n]/g, ' ')
    .replace(/  +/g, ' ')
    .replace(/(?<=\n) +(?=\n)/g, '')
    .replace(/\bD[Rr]\.(?= [A-Z])/g, 'Doctor')
    .replace(/\b(?:Mr\.|MR\.(?= [A-Z]))/g, 'Mister')
    .replace(/\b(?:Ms\.|MS\.(?= [A-Z]))/g, 'Miss')
    .replace(/\b(?:Mrs\.|MRS\.(?= [A-Z]))/g, 'Mrs')
    .replace(/\betc\.(?! [A-Z])/gi, 'etc')
    .replace(/\b(y)eah?\b/gi, "$1e'a")
    .replace(/\d*\.\d+|\b\d{4}s?\b|(?<!:)\b(?:[1-9]|1[0-2]):[0-5]\d\b(?!:)/g, splitNum)
    .replace(/(?<=\d),(?=\d)/g, '')
    .replace(/[$£]\d+(?:\.\d+)?(?: hundred| thousand| (?:[bm]|tr)illion)*\b|[$£]\d+\.\d\d?\b/gi, flipMoney)
    .replace(/\d*\.\d+/g, pointNum)
    .replace(/(?<=\d)-(?=\d)/g, ' to ')
    .replace(/(?<=\d)S/g, ' S')
    .replace(/(?<=[BCDFGHJ-NP-TV-Z])'?s\b/g, "'S")
    .replace(/(?<=X')S\b/g, 's')
    .replace(/(?:[A-Za-z]\.){2,} [a-z]/g, (m) => m.replace(/\./g, '-'))
    .replace(/(?<=[A-Z])\.(?=[A-Z])/gi, '-')
    .trim();
}

async function textToPhonemes(text: string, langCode: 'a' | 'b'): Promise<string> {
  if (!phonemizer) throw new Error('Phonemizer not initialized');
  const normalized = normalizeText(text);
  if (!normalized) return '';

  const sections: Array<{ match: boolean; text: string }> = [];
  let prevIndex = 0;
  for (const m of normalized.matchAll(PUNCTUATION_PATTERN)) {
    const token = m[0];
    const idx = m.index ?? 0;
    if (prevIndex < idx) {
      sections.push({ match: false, text: normalized.slice(prevIndex, idx) });
    }
    if (token.length > 0) {
      sections.push({ match: true, text: token });
    }
    prevIndex = idx + token.length;
  }
  if (prevIndex < normalized.length) {
    sections.push({ match: false, text: normalized.slice(prevIndex) });
  }

  const espeakLang = langCode === 'a' ? 'en-us' : 'en';
  const parts = await Promise.all(
    sections.map(async (sec) => {
      if (sec.match) return sec.text;
      const out = await phonemizer!.phonemize(sec.text, espeakLang);
      return out.join(' ');
    }),
  );

  let ps = parts
    .join('')
    .replace(/kəkˈoːɹoʊ/g, 'kˈoʊkəɹoʊ')
    .replace(/kəkˈɔːɹəʊ/g, 'kˈəʊkəɹəʊ')
    .replace(/ʲ/g, 'j')
    .replace(/r/g, 'ɹ')
    .replace(/x/g, 'k')
    .replace(/ɬ/g, 'l')
    .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
    .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, 'z');

  if (langCode === 'a') {
    ps = ps.replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di');
  }
  return ps.trim();
}

function loadVoiceEmbedding(voiceId: string): Float32Array {
  const cached = voiceCache.get(voiceId);
  if (cached) return cached;

  const safeVoice = voiceId.replace(/[^a-z0-9_]/gi, '');
  let filePath = path.join(voicesDirPath, `${safeVoice}.bin`);
  if (!fs.existsSync(filePath)) {
    // Graceful fallback to default high-quality US voice if unknown ID passed
    filePath = path.join(voicesDirPath, 'af_heart.bin');
  }
  const buf = fs.readFileSync(filePath);
  const floats = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  // Copy into standalone ArrayBuffer so Buffer pool memory isn't pinned
  const copy = new Float32Array(floats);
  voiceCache.set(voiceId, copy);
  return copy;
}

function splitLongText(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed.length <= 220) return [trimmed];
  const sentences = trimmed.match(/[^.!?;\n]+[.!?;\n]*/g) ?? [trimmed];
  const chunks: string[] = [];
  let current = '';
  for (const s of sentences) {
    if (current.length + s.length > 220 && current.trim()) {
      chunks.push(current.trim());
      current = s;
    } else {
      current += s;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.length > 0 ? chunks : [trimmed];
}

function trimExcessSilence(samples: Float32Array): Float32Array {
  const threshold = 0.003;
  const padSamples = Math.floor(SAMPLE_RATE * 0.08); // Keep 80ms natural breath padding
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < threshold) {
    start++;
  }
  let end = samples.length - 1;
  while (end > start && Math.abs(samples[end]) < threshold) {
    end--;
  }
  if (start >= end) return samples;
  const trimmedStart = Math.max(0, start - padSamples);
  const trimmedEnd = Math.min(samples.length, end + padSamples);
  return samples.subarray(trimmedStart, trimmedEnd);
}

function encodeWavPcm16(samples: Float32Array, sampleRate: number): Buffer {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataBytes);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  buffer.writeUInt16LE(2, 32); // Block align
  buffer.writeUInt16LE(16, 34); // Bits per sample
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    buffer.writeInt16LE(int16, offset);
    offset += 2;
  }

  return buffer;
}

async function handleInit(req: InitRequest): Promise<void> {
  if (session) return;

  ort = await nativeImport<OrtModule>('onnxruntime-web');
  phonemizer = await nativeImport<PhonemizerModule>('phonemizer');

  const tokenizerJson = JSON.parse(fs.readFileSync(req.tokenizerPath, 'utf8')) as {
    model?: { vocab?: Record<string, number> };
  };
  vocab = tokenizerJson.model?.vocab ?? {};
  voicesDirPath = req.voicesDir;

  const threads = Math.max(2, Math.min(4, os.cpus().length || 4));
  ort.env.wasm.numThreads = threads;
  ort.env.wasm.wasmPaths = req.wasmDir.endsWith(path.sep) ? req.wasmDir : `${req.wasmDir}${path.sep}`;

  const modelBytes = fs.readFileSync(req.modelPath);
  session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ['wasm'],
    intraOpNumThreads: threads,
    graphOptimizationLevel: 'all',
  });
}

async function synthesizeChunk(
  text: string,
  voiceData: Float32Array,
  langCode: 'a' | 'b',
  speed: number,
): Promise<Float32Array> {
  if (!ort || !session) throw new Error('Kokoro session not initialized');

  const phonemes = await textToPhonemes(text, langCode);
  const ids: bigint[] = [0n];
  for (const ch of phonemes) {
    const tokenId = vocab[ch];
    if (tokenId !== undefined) {
      ids.push(BigInt(tokenId));
      if (ids.length >= MAX_TOKENS_PER_CHUNK + 1) break;
    }
  }
  ids.push(0n);

  const tokenLen = Math.min(Math.max(ids.length - 2, 0), 509);
  const styleOffset = tokenLen * 256;
  const style = voiceData.slice(styleOffset, styleOffset + 256);

  const output = await session.run({
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids), [1, ids.length]),
    style: new ort.Tensor('float32', style, [1, 256]),
    speed: new ort.Tensor('float32', Float32Array.from([speed]), [1]),
  });

  return output.waveform.data;
}

async function handleSynthesize(req: SynthesizeRequest): Promise<{ durationMs: number }> {
  if (!session) throw new Error('Kokoro worker not initialized');

  const langCode: 'a' | 'b' = req.language === 'en-GB' || req.voice.startsWith('b') ? 'b' : 'a';
  const clampedSpeed = Math.max(0.6, Math.min(1.6, Number(req.speed || 1.0)));
  const voiceData = loadVoiceEmbedding(req.voice);

  const chunks = splitLongText(req.text);
  const waveforms: Float32Array[] = [];
  let totalSamples = 0;

  for (const chunk of chunks) {
    const wave = await synthesizeChunk(chunk, voiceData, langCode, clampedSpeed);
    waveforms.push(wave);
    totalSamples += wave.length;
  }

  let merged: Float32Array;
  if (waveforms.length === 1) {
    merged = waveforms[0];
  } else {
    merged = new Float32Array(totalSamples);
    let pos = 0;
    for (const w of waveforms) {
      merged.set(w, pos);
      pos += w.length;
    }
  }

  const trimmed = trimExcessSilence(merged);
  const wavBuffer = encodeWavPcm16(trimmed, SAMPLE_RATE);

  fs.mkdirSync(path.dirname(req.outputFilePath), { recursive: true });
  const tmpPath = `${req.outputFilePath}.${Date.now()}.tmp.wav`;
  fs.writeFileSync(tmpPath, wavBuffer);
  fs.renameSync(tmpPath, req.outputFilePath);

  return { durationMs: Math.round((trimmed.length / SAMPLE_RATE) * 1000) };
}

if (parentPort) {
  parentPort.on('message', async (req: WorkerRequest) => {
    try {
      if (req.type === 'init') {
        await handleInit(req);
        parentPort!.postMessage({ id: req.id, ok: true });
      } else if (req.type === 'synthesize') {
        const res = await handleSynthesize(req);
        parentPort!.postMessage({ id: req.id, ok: true, data: res });
      }
    } catch (err) {
      parentPort!.postMessage({
        id: req.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
