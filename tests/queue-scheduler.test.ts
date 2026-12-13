import { describe, expect, it } from 'vitest';
import { QueueScheduler } from '@shared/engine/queue-scheduler';
import type { WordStudyItem } from '@shared/models/study-item';

function makeWord(id: string): WordStudyItem {
  return {
    id,
    collectionId: 'col1',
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
    payload: { term: `word-${id}`, meaningZh: `释义-${id}`, tags: [] },
  };
}

describe('QueueScheduler', () => {
  it('respects batchSize, repeatPerItem, and loop_list wrapping', () => {
    const items = [makeWord('1'), makeWord('2'), makeWord('3'), makeWord('4')];
    const scheduler = new QueueScheduler(items, {
      batchSize: 2,
      order: 'sequential',
      loopMode: 'loop_list',
      repeatPerItem: 2,
      hardWordBoost: false,
      removeKnownFromLoop: false,
    });

    expect(scheduler.getState().items.map((i) => i.id)).toEqual(['1', '2']);
    expect(scheduler.getCurrentItem()?.id).toBe('1');
    expect(scheduler.getState().currentItemRepeat).toBe(1);

    // Pass 1 of item 1 finishes -> repeat 2 of item 1
    expect(scheduler.advanceAfterPassCompleted()?.id).toBe('1');
    expect(scheduler.getState().currentItemRepeat).toBe(2);

    // Pass 2 of item 1 finishes -> item 2 repeat 1
    expect(scheduler.advanceAfterPassCompleted()?.id).toBe('2');
    expect(scheduler.getState().currentItemRepeat).toBe(1);

    // Pass 1 & 2 of item 2 finish -> wraps back to item 1
    expect(scheduler.advanceAfterPassCompleted()?.id).toBe('2');
    expect(scheduler.advanceAfterPassCompleted()?.id).toBe('1');
    expect(scheduler.getState().finished).toBe(false);
  });

  it('stops cleanly in once mode and stays on same item in loop_single mode', () => {
    const items = [makeWord('1'), makeWord('2')];
    const onceScheduler = new QueueScheduler(items, {
      batchSize: 'all',
      order: 'sequential',
      loopMode: 'once',
      repeatPerItem: 1,
      hardWordBoost: false,
      removeKnownFromLoop: false,
    });

    expect(onceScheduler.advanceAfterPassCompleted()?.id).toBe('2');
    expect(onceScheduler.advanceAfterPassCompleted()).toBeNull();
    expect(onceScheduler.getState().finished).toBe(true);

    const singleScheduler = new QueueScheduler(items, {
      batchSize: 'all',
      order: 'sequential',
      loopMode: 'loop_single',
      repeatPerItem: 2,
      hardWordBoost: false,
      removeKnownFromLoop: false,
    });

    expect(singleScheduler.advanceAfterPassCompleted()?.id).toBe('1');
    expect(singleScheduler.advanceAfterPassCompleted()?.id).toBe('1');
    expect(singleScheduler.advanceAfterPassCompleted()?.id).toBe('1');
  });

  it('re-inserts hard words ahead and removes known words when enabled', () => {
    const items = [makeWord('1'), makeWord('2'), makeWord('3'), makeWord('4')];
    const scheduler = new QueueScheduler(items, {
      batchSize: 'all',
      order: 'sequential',
      loopMode: 'once',
      repeatPerItem: 1,
      hardWordBoost: true,
      removeKnownFromLoop: true,
    });

    // Mark word 1 hard -> inserted 3 slots ahead (index 3)
    const boosted = scheduler.applyHardWordBoost(items[0]);
    expect(boosted).toBe(true);
    expect(scheduler.getState().items.map((i) => i.id)).toEqual(['1', '2', '3', '1', '4']);

    // Duplicate boost immediately should be skipped
    expect(scheduler.applyHardWordBoost(items[0])).toBe(false);

    // Mark word 1 known -> removes all occurrences and moves to word 2
    const next = scheduler.removeItemFromQueue('1');
    expect(next?.id).toBe('2');
    expect(scheduler.getState().items.map((i) => i.id)).toEqual(['2', '3', '4']);
  });

  it('slices sequential items cleanly by groupIndex and clamps out-of-range groupIndex', () => {
    const items = [makeWord('1'), makeWord('2'), makeWord('3'), makeWord('4'), makeWord('5')];
    const g2 = new QueueScheduler(items, {
      batchSize: 2,
      groupIndex: 1,
      order: 'sequential',
      loopMode: 'once',
      repeatPerItem: 1,
      hardWordBoost: false,
      removeKnownFromLoop: false,
    });
    expect(g2.getState().items.map((i) => i.id)).toEqual(['3', '4']);

    const gLast = new QueueScheduler(items, {
      batchSize: 2,
      groupIndex: 99,
      order: 'sequential',
      loopMode: 'once',
      repeatPerItem: 1,
      hardWordBoost: false,
      removeKnownFromLoop: false,
    });
    expect(gLast.getState().items.map((i) => i.id)).toEqual(['5']);
  });
});
