import { describe, expect, it } from 'vitest';
import { compileStudyItem } from '@shared/engine/script-compiler';
import { DEFAULT_APP_SETTINGS } from '@shared/models/settings';
import type { PlaybackScript } from '@shared/models/playback-script';
import type { WordStudyItem } from '@shared/models/study-item';

const sampleWord: WordStudyItem = {
  id: 'w1',
  collectionId: 'c1',
  itemType: 'word',
  masteryStatus: 'new',
  isStarred: false,
  listenCount: 0,
  hardCount: 0,
  reviewStage: 0,
  nextReviewAt: null,
  lastListenedAt: null,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
  payload: {
    term: 'mitigate',
    phoneticUs: '/ˈmɪtɪɡeɪt/',
    phoneticUk: '/ˈmɪtɪɡeɪt/',
    partOfSpeech: 'v.',
    meaningZh: '缓解；减轻',
    exampleEn: 'This helps mitigate the risk.',
    exampleZh: '这有助于缓解风险。',
    tags: [],
  },
};

describe('ScriptCompiler', () => {
  it('compiles enabled steps with repeats, accents, rates, spelling, and silence pauses', () => {
    const script: PlaybackScript = {
      id: 'custom',
      name: 'Custom',
      description: '',
      itemType: 'word',
      isBuiltin: false,
      createdAt: 1,
      updatedAt: 1,
      steps: [
        { id: '1', kind: 'word_en', enabled: true, repeat: 2, rate: 1.0, accent: 'en-US', pauseAfterMs: 300 },
        { id: '2', kind: 'pause', enabled: true, repeat: 1, rate: 1.0, pauseAfterMs: 0, durationMs: 900 },
        { id: '3', kind: 'spelling', enabled: true, repeat: 1, rate: 0.9, accent: 'en-GB', pauseAfterMs: 0 },
        { id: '4', kind: 'meaning_zh', enabled: false, repeat: 1, rate: 1.0, pauseAfterMs: 0 },
        { id: '5', kind: 'example_en', enabled: true, repeat: 1, rate: 0.95, accent: 'en-GB', pauseAfterMs: 500 },
        { id: '6', kind: 'example_zh', enabled: true, repeat: 1, rate: 1.1, pauseAfterMs: 0 },
      ],
    };

    const segments = compileStudyItem(sampleWord, script, 1.1, DEFAULT_APP_SETTINGS.voices);

    // word_en x2 (each with 300ms gap = 4 segs) + pause (1) + spelling (1) + example_en + gap (2) + example_zh (1) = 9
    expect(segments).toHaveLength(9);

    expect(segments[0]).toMatchObject({
      kind: 'tts',
      stepKind: 'word_en',
      text: 'mitigate',
      language: 'en-US',
      voice: DEFAULT_APP_SETTINGS.voices.enUsVoice,
      rate: 1.1,
      repeatIndex: 1,
      repeatTotal: 2,
    });
    expect(segments[1]).toMatchObject({ kind: 'silence', durationMs: 300 });
    expect(segments[2]).toMatchObject({ kind: 'tts', repeatIndex: 2, repeatTotal: 2 });
    expect(segments[4]).toMatchObject({ kind: 'silence', stepKind: 'pause', durationMs: 900 });
    expect(segments[5]).toMatchObject({
      kind: 'tts',
      stepKind: 'spelling',
      text: 'm, i, t, i, g, a, t, e',
      language: 'en-GB',
      voice: DEFAULT_APP_SETTINGS.voices.enGbVoice,
    });
    expect(segments[6]).toMatchObject({
      kind: 'tts',
      stepKind: 'example_en',
      language: 'en-GB',
    });
    expect(segments[8]).toMatchObject({
      kind: 'tts',
      stepKind: 'example_zh',
      language: 'zh-CN',
      voice: DEFAULT_APP_SETTINGS.voices.zhCnVoice,
    });
  });

  it('gracefully skips optional steps when word lacks example fields and falls back if empty', () => {
    const bareWord: WordStudyItem = {
      ...sampleWord,
      payload: {
        term: 'nuance',
        meaningZh: '细微差别',
        tags: [],
      },
    };

    const onlyExampleScript: PlaybackScript = {
      id: 'ex-only',
      name: 'Only Examples',
      description: '',
      itemType: 'word',
      isBuiltin: false,
      createdAt: 1,
      updatedAt: 1,
      steps: [
        { id: '1', kind: 'example_en', enabled: true, repeat: 1, rate: 1.0, accent: 'en-US', pauseAfterMs: 400 },
        { id: '2', kind: 'example_zh', enabled: true, repeat: 1, rate: 1.0, pauseAfterMs: 400 },
      ],
    };

    const segments = compileStudyItem(bareWord, onlyExampleScript, 1.0, DEFAULT_APP_SETTINGS.voices);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ kind: 'tts', stepKind: 'word_en', text: 'nuance' });
  });
});
