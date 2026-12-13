import { describe, expect, it } from 'vitest';
import {
  cuesToChunkPayloads,
  exportChunksToSrt,
  formatMsDisplay,
  mergeCuesIntoSentences,
  parseSrtOrVtt,
  parseWhisperJson,
} from '../src/shared/engine/subtitle-parser';

describe('subtitle-parser', () => {
  it('parses SRT with BOM, multi-line cues, HTML/SSA tags, and strips sound effects', () => {
    const srt = `\uFEFF1
00:00:01,200 --> 00:00:03,450
<i>Hello everyone,</i>
welcome back!

2
00:00:03,600 --> 00:00:04,500
[Music]

3
00:00:05,000 --> 00:00:07,800
{\\an8}Let's figure out &amp; test this.
`;

    const cues = parseSrtOrVtt(srt);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({
      startMs: 1200,
      endMs: 3450,
      text: 'Hello everyone, welcome back!',
    });
    expect(cues[1]).toEqual({
      startMs: 5000,
      endMs: 7800,
      text: "Let's figure out & test this.",
    });
  });

  it('parses WebVTT including short MM:SS.mmm timestamps and NOTE blocks', () => {
    const vtt = `WEBVTT

NOTE This is a comment block

00:12.500 --> 00:15.250 align:start position:0%
First <c>sentence</c> here.

01:02:03.100 --> 01:02:05.900
Second sentence after an hour.
`;

    const cues = parseSrtOrVtt(vtt);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({ startMs: 12500, endMs: 15250, text: 'First sentence here.' });
    expect(cues[1]).toEqual({
      startMs: 3723100,
      endMs: 3725900,
      text: 'Second sentence after an hour.',
    });
  });

  it('parses whisper.cpp JSON output', () => {
    const json = JSON.stringify({
      transcription: [
        { offsets: { from: 0, to: 2150 }, text: ' Give me ten minutes' },
        { offsets: { from: 2150, to: 4300 }, text: ' to figure out why.' },
        { offsets: { from: 4500, to: 5200 }, text: ' [BLANK_AUDIO]' },
      ],
    });

    const cues = parseWhisperJson(json);
    expect(cues).toHaveLength(2);
    expect(cues[0].text).toBe('Give me ten minutes');
    expect(cues[1].endMs).toBe(4300);
  });

  it('merges fragmented cues into complete sentences while respecting punctuation, gaps, and speakers', () => {
    const cues = [
      { startMs: 1000, endMs: 2500, text: 'Give me ten minutes' },
      { startMs: 2600, endMs: 4200, text: 'to figure out why the cache missed.' },
      { startMs: 4300, endMs: 5800, text: 'Dr.' },
      { startMs: 5850, endMs: 7500, text: 'Smith agreed with the plan.' },
      { startMs: 7600, endMs: 9000, text: '- Are you sure?' },
      { startMs: 12000, endMs: 14000, text: 'After a long pause' },
    ];

    const merged = mergeCuesIntoSentences(cues);
    expect(merged).toHaveLength(4);
    expect(merged[0]).toEqual({
      startMs: 1000,
      endMs: 4200,
      text: 'Give me ten minutes to figure out why the cache missed.',
    });
    expect(merged[1]).toEqual({
      startMs: 4300,
      endMs: 7500,
      text: 'Dr. Smith agreed with the plan.',
    });
    expect(merged[2].text).toBe('- Are you sure?');
    expect(merged[3].text).toBe('After a long pause');
  });

  it('exports chunks to valid SRT and formats timestamps cleanly', () => {
    const payloads = cuesToChunkPayloads('media-1', [
      { startMs: 1250, endMs: 4800, text: 'Keep it pragmatic.' },
    ]);
    payloads[0].translationZh = '保持务实。';

    const srt = exportChunksToSrt(payloads, true);
    expect(srt).toContain('00:00:01,250 --> 00:00:04,800');
    expect(srt).toContain('Keep it pragmatic.');
    expect(srt).toContain('保持务实。');
    expect(formatMsDisplay(65400)).toBe('01:05.4');
  });
});
