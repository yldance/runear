import { describe, expect, it } from 'vitest';
import {
  computeSplitSentence,
  cuesToChunkPayloads,
  exportChunksToSrt,
  formatMsDisplay,
  mergeCuesIntoSentences,
  mergeShortSentences,
  parseSrtOrVtt,
  parseWhisperJson,
  resegmentCues,
  segmentTimedWords,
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

  it('splits multi-sentence blocks and heals broken cross-cue sentence boundaries', () => {
    const messyCues = [
      {
        startMs: 0,
        endMs: 11000,
        text: "Welcome back to another video guys. Today we're going to be learning easy beginner English with beautiful nature. Start to work count and let's go. You can",
      },
      {
        startMs: 11000,
        endMs: 20800,
        text: 'see here this guy is riding his bicycle. So this right here on this side of the road is a bicycle path. So this is just for bicycles and then that one is a',
      },
      {
        startMs: 20800,
        endMs: 24000,
        text: 'walking path for pedestrians.',
      },
    ];

    const cleaned = mergeCuesIntoSentences(messyCues);
    expect(cleaned.map((c) => c.text)).toEqual([
      'Welcome back to another video guys.',
      "Today we're going to be learning easy beginner English with beautiful nature.",
      "Start to work count and let's go.",
      'You can see here this guy is riding his bicycle.',
      'So this right here on this side of the road is a bicycle path.',
      'So this is just for bicycles and then that one is a walking path for pedestrians.',
    ]);
    // Timestamps remain monotonic and non-overlapping
    for (let i = 1; i < cleaned.length; i++) {
      expect(cleaned[i].startMs).toBeGreaterThanOrEqual(cleaned[i - 1].startMs);
      expect(cleaned[i].endMs).toBeGreaterThan(cleaned[i].startMs);
    }
  });

  it('re-segments whisper.cpp -ojf token-level JSON into exact sentence boundaries across segments', () => {
    const ojfJson = JSON.stringify({
      transcription: [
        {
          offsets: { from: 0, to: 11000 },
          text: ' Welcome back guys. You can',
          tokens: [
            { text: '[_BEG_]', offsets: { from: 0, to: 0 } },
            { text: ' Welcome', offsets: { from: 120, to: 600 } },
            { text: ' back', offsets: { from: 600, to: 950 } },
            { text: ' guys', offsets: { from: 950, to: 1450 } },
            { text: '.', offsets: { from: 1450, to: 1520 } },
            { text: ' You', offsets: { from: 9800, to: 10200 } },
            { text: ' can', offsets: { from: 10200, to: 10900 } },
            { text: '[_TT_550]', offsets: { from: 11000, to: 11000 } },
          ],
        },
        {
          offsets: { from: 11000, to: 15000 },
          text: ' see this bicycle. Version 3.5 is out!',
          tokens: [
            { text: ' see', offsets: { from: 11020, to: 11400 } },
            { text: ' this', offsets: { from: 11400, to: 11700 } },
            { text: ' bicycle', offsets: { from: 11700, to: 12450 } },
            { text: '.', offsets: { from: 12450, to: 12550 } },
            { text: ' Version', offsets: { from: 12900, to: 13400 } },
            { text: ' 3', offsets: { from: 13400, to: 13600 } },
            { text: '.', offsets: { from: 13600, to: 13650 } },
            { text: '5', offsets: { from: 13650, to: 13800 } },
            { text: ' is', offsets: { from: 13800, to: 14050 } },
            { text: ' out', offsets: { from: 14050, to: 14500 } },
            { text: '!', offsets: { from: 14500, to: 14650 } },
          ],
        },
      ],
    });

    const sentences = parseWhisperJson(ojfJson);
    expect(sentences.map((s) => s.text)).toEqual([
      'Welcome back guys.',
      'You can see this bicycle.',
      'Version 3.5 is out!',
    ]);
    // Sentence 1 ends right around 1.52s (not 11s!) and Sentence 2 starts right around 9.8s!
    expect(sentences[0].endMs).toBeLessThan(1800);
    expect(sentences[1].startMs).toBeGreaterThan(9500);
    expect(sentences[1].endMs).toBeLessThan(12800);
    expect(sentences[2].startMs).toBeGreaterThan(12500);
  });

  it('merges overly short sentences according to fine / standard / chunk granularity while respecting pauses', () => {
    const cues = [
      { startMs: 0, endMs: 600, text: 'Yeah.' },
      { startMs: 700, endMs: 1800, text: 'Look at this.' },
      { startMs: 2000, endMs: 5200, text: 'A giant sea lion is sleeping right on the wooden bench.' },
      // 1.5s topic pause -> must NOT merge across pause
      { startMs: 6700, endMs: 7900, text: 'Pretty cool.' },
      { startMs: 8100, endMs: 11200, text: 'Let us walk down to the harbor and see the boats.' },
    ];

    const fine = mergeShortSentences(cues, 'fine');
    expect(fine.map((c) => c.text)).toEqual([
      'Yeah. Look at this.',
      'A giant sea lion is sleeping right on the wooden bench.',
      'Pretty cool. Let us walk down to the harbor and see the boats.',
    ]);

    const standard = resegmentCues(cues, 'standard');
    expect(standard).toHaveLength(2);
    expect(standard[0].text).toBe(
      'Yeah. Look at this. A giant sea lion is sleeping right on the wooden bench.',
    );
    expect(standard[1].text).toBe(
      'Pretty cool. Let us walk down to the harbor and see the boats.',
    );

    // Chunk mode groups longer stretches while still honoring >= 1.2s speaker/topic pause
    const words = [
      { text: 'First', startMs: 0, endMs: 500 },
      { text: 'short', startMs: 500, endMs: 1000 },
      { text: 'sentence.', startMs: 1000, endMs: 1800 },
      { text: 'Second', startMs: 2100, endMs: 2600 },
      { text: 'medium', startMs: 2600, endMs: 3200 },
      { text: 'listening', startMs: 3200, endMs: 4000 },
      { text: 'line.', startMs: 4000, endMs: 4800 },
      { text: 'Third', startMs: 5100, endMs: 5700 },
      { text: 'related', startMs: 5700, endMs: 6400 },
      { text: 'thought', startMs: 6400, endMs: 7100 },
      { text: 'here.', startMs: 7100, endMs: 7900 },
    ];
    const chunked = segmentTimedWords(words, 'chunk');
    expect(chunked).toHaveLength(1);
    expect(chunked[0].text).toBe('First short sentence. Second medium listening line. Third related thought here.');
  });

  it('computes split sentence timestamp accurately using cached words and proportional fallback', () => {
    const cachedWords = [
      { text: 'Welcome', startMs: 100, endMs: 500 },
      { text: 'back.', startMs: 500, endMs: 900 },
      { text: 'Today', startMs: 1500, endMs: 1900 },
      { text: 'we', startMs: 1900, endMs: 2100 },
      { text: 'learn.', startMs: 2100, endMs: 2600 },
    ];

    const exact = computeSplitSentence(
      'Welcome back. Today we learn.',
      100,
      2600,
      2,
      cachedWords,
    );
    expect(exact.leftText).toBe('Welcome back.');
    expect(exact.rightText).toBe('Today we learn.');
    expect(exact.splitMs).toBe(1200); // midpoint of 900ms and 1500ms

    const fallback = computeSplitSentence('Hello world how are you', 1000, 5000, 2);
    expect(fallback.leftText).toBe('Hello world');
    expect(fallback.rightText).toBe('how are you');
    expect(fallback.splitMs).toBeGreaterThan(2000);
    expect(fallback.splitMs).toBeLessThan(3800);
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
