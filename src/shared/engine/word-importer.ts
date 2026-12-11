import type { WordItemPayload } from '../models/study-item';

export interface ParsedImportResult {
  items: WordItemPayload[];
  skipped: number;
  errors: string[];
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function normalizeRecord(raw: Record<string, unknown>, lineHint: string): WordItemPayload | string {
  const lowered: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    lowered[k.trim().toLowerCase()] = v;
  }

  const pick = (...keys: string[]): string => {
    for (const k of keys) {
      const val = lowered[k.toLowerCase()];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        return String(val).trim();
      }
    }
    return '';
  };

  const term = pick('term', 'word', 'english', 'en');
  if (!term) return `${lineHint}: 缺少单词字段 (term / word)`;

  const meaningZh = pick('meaningzh', 'meaning_zh', 'meaning', 'translation', 'zh', 'cn');

  const tagsRaw = lowered.tags;
  const tags: string[] = Array.isArray(tagsRaw)
    ? tagsRaw.map((t) => String(t).trim()).filter(Boolean)
    : typeof tagsRaw === 'string' && tagsRaw.trim()
      ? tagsRaw.split(/[;|,]/).map((t) => t.trim()).filter(Boolean)
      : [];

  return {
    term,
    phoneticUs: pick('phoneticus', 'phonetic_us', 'phonetic', 'us') || undefined,
    phoneticUk: pick('phoneticuk', 'phonetic_uk', 'uk') || undefined,
    partOfSpeech: pick('partofspeech', 'part_of_speech', 'pos') || undefined,
    meaningZh: meaningZh || '待补充释义',
    meaningEn: pick('meaningen', 'meaning_en') || undefined,
    exampleEn: pick('exampleen', 'example_en', 'example') || undefined,
    exampleZh: pick('examplezh', 'example_zh', 'exampletranslation', 'example_translation') || undefined,
    pronunciationTip: pick('pronunciationtip', 'pronunciation_tip', 'tip') || undefined,
    tags,
  };
}

function parseJsonInput(rawText: string): ParsedImportResult {
  const errors: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return { items: [], skipped: 0, errors: [`JSON 解析失败: ${(err as Error).message}`] };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { words?: unknown[] }).words)
      ? (parsed as { words: unknown[] }).words
      : null;

  if (!list) {
    return { items: [], skipped: 0, errors: ['JSON 必须是单词对象数组，或包含 words 数组字段'] };
  }

  const items: WordItemPayload[] = [];
  let skipped = 0;

  list.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      errors.push(`第 ${idx + 1} 项不是合法对象`);
      skipped++;
      return;
    }
    const res = normalizeRecord(entry as Record<string, unknown>, `第 ${idx + 1} 项`);
    if (typeof res === 'string') {
      errors.push(res);
      skipped++;
    } else {
      items.push(res);
    }
  });

  return deduplicateResult(items, skipped, errors);
}

function parseCsvInput(rawText: string): ParsedImportResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return { items: [], skipped: 0, errors: [] };

  const headerFields = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const hasHeader = headerFields.some((h) => ['term', 'word', 'english', 'meaning', 'meaningzh', 'meaning_zh'].includes(h));

  const items: WordItemPayload[] = [];
  const errors: string[] = [];
  let skipped = 0;

  const startIdx = hasHeader ? 1 : 0;
  for (let i = startIdx; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    if (cols.every((c) => !c)) continue;

    let record: Record<string, unknown>;
    if (hasHeader) {
      record = {};
      headerFields.forEach((h, colIdx) => {
        record[h] = cols[colIdx] ?? '';
      });
    } else {
      // Positional fallback: term, meaningZh, exampleEn, exampleZh, phoneticUs
      record = {
        term: cols[0] ?? '',
        meaningZh: cols[1] ?? '',
        exampleEn: cols[2] ?? '',
        exampleZh: cols[3] ?? '',
        phoneticUs: cols[4] ?? '',
      };
    }

    const res = normalizeRecord(record, `第 ${i + 1} 行`);
    if (typeof res === 'string') {
      errors.push(res);
      skipped++;
    } else {
      items.push(res);
    }
  }

  return deduplicateResult(items, skipped, errors);
}

function parsePlainTextInput(rawText: string): ParsedImportResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  const items: WordItemPayload[] = [];
  const errors: string[] = [];
  let skipped = 0;

  lines.forEach((line, idx) => {
    // Support TSV: term \t meaningZh [\t exampleEn [\t exampleZh]]
    if (line.includes('\t')) {
      const cols = line.split('\t').map((c) => c.trim());
      const res = normalizeRecord(
        {
          term: cols[0] ?? '',
          meaningZh: cols[1] ?? '',
          exampleEn: cols[2] ?? '',
          exampleZh: cols[3] ?? '',
          phoneticUs: cols[4] ?? '',
        },
        `第 ${idx + 1} 行`,
      );
      if (typeof res === 'string') {
        errors.push(res);
        skipped++;
      } else {
        items.push(res);
      }
      return;
    }

    // Support `word - 释义`, `word: 释义`, `word | 释义 | 例句 | 例句翻译`
    if (line.includes('|')) {
      const cols = line.split('|').map((c) => c.trim());
      const res = normalizeRecord(
        {
          term: cols[0] ?? '',
          meaningZh: cols[1] ?? '',
          exampleEn: cols[2] ?? '',
          exampleZh: cols[3] ?? '',
          phoneticUs: cols[4] ?? '',
        },
        `第 ${idx + 1} 行`,
      );
      if (typeof res === 'string') {
        errors.push(res);
        skipped++;
      } else {
        items.push(res);
      }
      return;
    }

    const match = line.match(/^([A-Za-z][A-Za-z0-9\s'’-]*?)\s*(?:-|—|:|：)\s*(.+)$/);
    if (match) {
      items.push({
        term: match[1].trim(),
        meaningZh: match[2].trim(),
        tags: [],
      });
      return;
    }

    // Single bare English word/phrase per line
    if (/^[A-Za-z][A-Za-z0-9\s'’-]*$/.test(line)) {
      items.push({
        term: line,
        meaningZh: '待补充释义',
        tags: [],
      });
      return;
    }

    errors.push(`第 ${idx + 1} 行无法解析: "${line.slice(0, 32)}"`);
    skipped++;
  });

  return deduplicateResult(items, skipped, errors);
}

function deduplicateResult(items: WordItemPayload[], skipped: number, errors: string[]): ParsedImportResult {
  const seen = new Set<string>();
  const unique: WordItemPayload[] = [];
  let dupCount = 0;

  for (const item of items) {
    const key = item.term.toLowerCase();
    if (seen.has(key)) {
      dupCount++;
      continue;
    }
    seen.add(key);
    unique.push(item);
  }

  return {
    items: unique,
    skipped: skipped + dupCount,
    errors,
  };
}

export function parseWordsInput(
  rawText: string,
  format: 'auto' | 'json' | 'csv' | 'text' = 'auto',
): ParsedImportResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { items: [], skipped: 0, errors: ['输入内容为空'] };
  }

  if (format === 'json') return parseJsonInput(trimmed);
  if (format === 'csv') return parseCsvInput(trimmed);
  if (format === 'text') return parsePlainTextInput(trimmed);

  // Auto-detect
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    return parseJsonInput(trimmed);
  }
  const firstLine = trimmed.split(/\r?\n/)[0] ?? '';
  if (firstLine.includes(',') && !firstLine.includes('\t') && !firstLine.includes('|')) {
    return parseCsvInput(trimmed);
  }
  return parsePlainTextInput(trimmed);
}
