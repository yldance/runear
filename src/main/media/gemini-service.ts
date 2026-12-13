import fs from 'fs';
import type { ChunkStudyItem } from '@shared/models/study-item';
import type { GeminiConfig } from '@shared/models/settings';
import type { MediaTaskProgress, WordContextLookupResult } from '@shared/models/media';
import type { RawSubtitleCue } from '@shared/engine/subtitle-parser';

interface GeminiEnhanceItem {
  index: number;
  translationZh: string;
  linkingNotes: string[];
}

interface GeminiTranscribeItem {
  startMs: number;
  endMs: number;
  transcript: string;
  translationZh?: string;
  linkingNotes?: string[];
}

function normalizeBaseUrl(baseUrl: string): string {
  return (baseUrl || 'https://generativelanguage.googleapis.com').trim().replace(/\/+$/, '');
}

function extractTextFromGeminiResponse(data: unknown): string {
  const payload = data as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
    error?: { message?: string };
  };
  if (payload?.error?.message) {
    throw new Error(payload.error.message);
  }
  const parts = payload?.candidates?.[0]?.content?.parts ?? [];
  return parts
    .map((p) => p.text ?? '')
    .join('')
    .trim();
}

function parseJsonLoose<T>(raw: string): T {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned) as T;
}

export class GeminiService {
  private async callGenerateContent(
    config: GeminiConfig,
    body: Record<string, unknown>,
    timeoutMs = 90_000,
  ): Promise<string> {
    const apiKey = config.apiKey.trim();
    if (!apiKey) {
      throw new Error('尚未配置 Gemini API Key，请先在「偏好设置」填入免费 Google AI Studio API Key');
    }

    const baseUrl = normalizeBaseUrl(config.baseUrl);
    const model = (config.model || 'gemini-2.5-flash').trim();
    const url = `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const text = await res.text();
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(text) as { error?: { message?: string } };
          if (parsed?.error?.message) msg = parsed.error.message;
        } catch {
          msg = text.slice(0, 200) || msg;
        }
        throw new Error(`Gemini API 请求失败：${msg}`);
      }

      const json = JSON.parse(text) as unknown;
      const out = extractTextFromGeminiResponse(json);
      if (!out) {
        throw new Error('Gemini 返回内容为空');
      }
      return out;
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        throw new Error('Gemini API 请求超时，请检查网络或代理设置');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async testConnection(config: GeminiConfig): Promise<{ ok: boolean; message: string }> {
    try {
      const reply = await this.callGenerateContent(
        config,
        {
          contents: [{ parts: [{ text: 'Reply with exactly: OK' }] }],
          generationConfig: { maxOutputTokens: 16, temperature: 0 },
        },
        20_000,
      );
      return {
        ok: true,
        message: `连接成功！模型 ${config.model || 'gemini-2.5-flash'} 响应正常 (${reply.slice(0, 20)})`,
      };
    } catch (err) {
      return {
        ok: false,
        message: (err as Error).message,
      };
    }
  }

  /**
   * Batch translate & generate spoken English linking/weak-form listening notes
   * for sentences transcribed by Whisper or imported from SRT/VTT.
   */
  async enhanceSentences(
    config: GeminiConfig,
    mediaSourceId: string,
    sentences: ChunkStudyItem[],
    onProgress: (progress: MediaTaskProgress) => void,
  ): Promise<Array<{ id: string; translationZh: string; linkingNotes: string[] }>> {
    if (sentences.length === 0) return [];

    const batchSize = 20;
    const results: Array<{ id: string; translationZh: string; linkingNotes: string[] }> = [];
    const totalBatches = Math.ceil(sentences.length / batchSize);

    for (let b = 0; b < totalBatches; b++) {
      const batch = sentences.slice(b * batchSize, (b + 1) * batchSize);
      const pct = Math.round((b / totalBatches) * 90);
      onProgress({
        mediaSourceId,
        taskType: 'ai_enhance',
        stage: 'enhancing',
        percent: pct,
        message: `Gemini AI 正在翻译并标注连读/弱读（第 ${b + 1}/${totalBatches} 批，共 ${sentences.length} 句）...`,
        done: false,
      });

      const inputPayload = batch.map((s, idx) => ({
        index: idx,
        transcript: s.payload.transcript,
      }));

      const prompt = [
        'You are an expert American English listening coach for Chinese learners.',
        'For each English sentence below, return a JSON array with the exact same "index" values:',
        '- "translationZh": natural, idiomatic Simplified Chinese translation (concise, accurate to spoken context).',
        '- "linkingNotes": 0 to 2 concise Chinese tips pointing out real spoken-English listening traps in this sentence (e.g. linking 连读, weak forms 弱读, flap-t, elision 失爆, or key colloquial expression), each <= 28 Chinese chars. Example: "kind of → /ˈkaɪndə/（弱读）" or "check it out → 辅元连读".',
        'Return ONLY a valid JSON array: [{"index":0,"translationZh":"...","linkingNotes":["..."]}]',
        '',
        JSON.stringify(inputPayload),
      ].join('\n');

      const raw = await this.callGenerateContent(config, {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      });

      const parsed = parseJsonLoose<GeminiEnhanceItem[]>(raw);
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          const item = batch[entry.index];
          if (!item) continue;
          results.push({
            id: item.id,
            translationZh: String(entry.translationZh ?? '').trim(),
            linkingNotes: Array.isArray(entry.linkingNotes)
              ? entry.linkingNotes.map((n) => String(n).trim()).filter(Boolean).slice(0, 3)
              : [],
          });
        }
      }
    }

    onProgress({
      mediaSourceId,
      taskType: 'ai_enhance',
      stage: 'done',
      percent: 100,
      message: `已完成 ${results.length} 句的中文翻译与连读标注，已永久保存到本地！`,
      done: true,
    });

    return results;
  }

  /**
   * Optional direct multimodal audio transcription via Gemini (great fallback if local whisper isn't installed yet).
   */
  async transcribeAudioDirect(
    config: GeminiConfig,
    mediaSourceId: string,
    audioPath: string,
    onProgress: (progress: MediaTaskProgress) => void,
  ): Promise<
    Array<
      RawSubtitleCue & {
        translationZh?: string;
        linkingNotes?: string[];
      }
    >
  > {
    const stat = fs.statSync(audioPath);
    if (stat.size > 18 * 1024 * 1024) {
      throw new Error(
        '该音轨超过 18MB（约 35 分钟以上），建议安装本地 Whisper 离线转写（无时长限制、精度更高、100% 免费）',
      );
    }

    onProgress({
      mediaSourceId,
      taskType: 'transcribe',
      stage: 'gemini',
      percent: 30,
      message: '正在上传轻音轨给 Gemini 进行多模态识别、翻译与连读标注...',
      done: false,
    });

    const audioBase64 = fs.readFileSync(audioPath).toString('base64');
    const mimeType = audioPath.endsWith('.mp3')
      ? 'audio/mpeg'
      : audioPath.endsWith('.wav')
        ? 'audio/wav'
        : 'audio/mp4';

    const prompt = [
      'Transcribe this English audio into complete, natural spoken sentences with accurate millisecond timestamps for intensive listening practice.',
      'Return ONLY a valid JSON array where each element has:',
      '- "startMs": integer start time in milliseconds',
      '- "endMs": integer end time in milliseconds (must be > startMs)',
      '- "transcript": exact spoken English sentence',
      '- "translationZh": natural Simplified Chinese translation',
      '- "linkingNotes": 0 to 2 concise Chinese tips on linking/weak forms/phrases in this sentence',
      'Ensure chronological order, no overlapping timestamps, and every complete spoken sentence is covered.',
    ].join('\n');

    const raw = await this.callGenerateContent(
      config,
      {
        contents: [
          {
            parts: [
              { inlineData: { mimeType, data: audioBase64 } },
              { text: prompt },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      },
      180_000,
    );

    const parsed = parseJsonLoose<GeminiTranscribeItem[]>(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error('Gemini 未识别到有效英文句子');
    }

    return parsed
      .map((entry) => ({
        startMs: Math.max(0, Math.round(Number(entry.startMs) || 0)),
        endMs: Math.max(200, Math.round(Number(entry.endMs) || 0)),
        text: String(entry.transcript ?? '').trim(),
        translationZh: entry.translationZh ? String(entry.translationZh).trim() : undefined,
        linkingNotes: Array.isArray(entry.linkingNotes)
          ? entry.linkingNotes.map((n) => String(n).trim()).filter(Boolean)
          : [],
      }))
      .filter((c) => c.text && c.endMs > c.startMs)
      .sort((a, b) => a.startMs - b.startMs);
  }

  /**
   * Look up a clicked word from a video subtitle sentence in context so user can
   * add it directly to any RunEar wordbook with rich phonetics & meaning.
   */
  async lookupWordInContext(
    config: GeminiConfig,
    word: string,
    sentence: string,
  ): Promise<WordContextLookupResult> {
    const cleanWord = word.trim();
    const cleanSentence = sentence.trim();
    if (!cleanWord) throw new Error('单词为空');

    if (!config.apiKey.trim()) {
      return {
        term: cleanWord,
        meaningZh: '',
        exampleEn: cleanSentence,
      };
    }

    const prompt = [
      `Analyze the English word/phrase "${cleanWord}" in the context of this spoken sentence:`,
      `"${cleanSentence}"`,
      'Return ONLY a JSON object:',
      '{',
      '  "term": "canonical base form or phrase",',
      '  "phoneticUs": "/IPA/",',
      '  "partOfSpeech": "n./v./adj./adv./phr.",',
      '  "meaningZh": "concise Simplified Chinese meaning matching this context (and main meaning if helpful)",',
      '  "exampleEn": "the exact sentence above",',
      '  "exampleZh": "natural Chinese translation of the sentence",',
      '  "pronunciationTip": "optional short tip on stress or linking in Chinese"',
      '}',
    ].join('\n');

    const raw = await this.callGenerateContent(
      config,
      {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      },
      25_000,
    );

    const parsed = parseJsonLoose<Partial<WordContextLookupResult>>(raw);
    return {
      term: (parsed.term || cleanWord).trim(),
      phoneticUs: parsed.phoneticUs?.trim() || undefined,
      phoneticUk: parsed.phoneticUk?.trim() || undefined,
      partOfSpeech: parsed.partOfSpeech?.trim() || undefined,
      meaningZh: (parsed.meaningZh || '').trim(),
      exampleEn: (parsed.exampleEn || cleanSentence).trim(),
      exampleZh: parsed.exampleZh?.trim() || undefined,
      pronunciationTip: parsed.pronunciationTip?.trim() || undefined,
    };
  }
}
