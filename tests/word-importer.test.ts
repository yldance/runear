import { describe, expect, it } from 'vitest';
import { parseWordsInput } from '@shared/engine/word-importer';

describe('WordImporter', () => {
  it('parses JSON word arrays and deduplicates case-insensitively', () => {
    const json = JSON.stringify([
      {
        term: 'Resilient',
        meaningZh: '有韧性的',
        exampleEn: 'Build resilient systems.',
        exampleZh: '构建有韧性的系统。',
      },
      {
        term: 'resilient',
        meaningZh: '重复词条',
      },
      {
        word: 'consensus',
        meaning: '共识',
      },
    ]);

    const res = parseWordsInput(json, 'auto');
    expect(res.items).toHaveLength(2);
    expect(res.skipped).toBe(1);
    expect(res.errors).toHaveLength(0);
    expect(res.items[0].term).toBe('Resilient');
    expect(res.items[1].term).toBe('consensus');
    expect(res.items[1].meaningZh).toBe('共识');
  });

  it('parses CSV with quoted commas cleanly', () => {
    const csv = [
      'term,meaningZh,exampleEn,exampleZh',
      'trade-off,"权衡，取舍","It is a trade-off, not a bug.","这是权衡，不是缺陷。"',
      'escalate,升级处理,Please escalate this issue.,请升级处理该问题。',
    ].join('\n');

    const res = parseWordsInput(csv, 'csv');
    expect(res.items).toHaveLength(2);
    expect(res.items[0]).toMatchObject({
      term: 'trade-off',
      meaningZh: '权衡，取舍',
      exampleEn: 'It is a trade-off, not a bug.',
    });
  });

  it('parses plain text formats (dash, pipe, TSV, and bare terms)', () => {
    const raw = [
      '# comment line',
      'figure out - 弄清楚',
      'wrap up | 收尾 | Let us wrap up now. | 我们现在收尾吧。',
      'subtle\t微妙的\tA subtle difference.\t微妙的差别。',
      'seamless',
    ].join('\n');

    const res = parseWordsInput(raw, 'auto');
    expect(res.items).toHaveLength(4);
    expect(res.items[0]).toMatchObject({ term: 'figure out', meaningZh: '弄清楚' });
    expect(res.items[1]).toMatchObject({
      term: 'wrap up',
      meaningZh: '收尾',
      exampleEn: 'Let us wrap up now.',
      exampleZh: '我们现在收尾吧。',
    });
    expect(res.items[2]).toMatchObject({ term: 'subtle', meaningZh: '微妙的' });
    expect(res.items[3]).toMatchObject({ term: 'seamless', meaningZh: '待补充释义' });
  });
});
