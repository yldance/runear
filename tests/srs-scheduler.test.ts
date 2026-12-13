import { describe, expect, it } from 'vitest';
import {
  computeNextReview,
  formatReviewHint,
  isItemDueForReview,
  startOfLocalDayMs,
} from '@shared/engine/srs-scheduler';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('SRS Scheduler (Ebbinghaus)', () => {
  const day0 = new Date(2026, 11, 13, 14, 0, 0).getTime(); // Dec 13, 2026 14:00
  const day1 = day0 + 1 * DAY_MS;
  const day4 = day0 + 4 * DAY_MS;

  it('schedules first listen for tomorrow and does not double-advance within the same day', () => {
    const first = computeNextReview(0, null, null, 'listened', day0);
    expect(first.reviewStage).toBe(0);
    expect(first.nextReviewAt).toBe(startOfLocalDayMs(day0) + 1 * DAY_MS);
    expect(isItemDueForReview('learning', first.nextReviewAt, day0)).toBe(false);
    expect(isItemDueForReview('learning', first.nextReviewAt, day1)).toBe(true);

    // Repeating same word 30 minutes later on day0 should keep stage 0 & tomorrow's date
    const sameDayRepeat = computeNextReview(
      first.reviewStage,
      first.nextReviewAt,
      day0,
      'listened',
      day0 + 30 * 60 * 1000,
    );
    expect(sameDayRepeat).toEqual(first);
  });

  it('advances along 1d -> 3d -> 7d ladder on subsequent due days and resets on hard', () => {
    const first = computeNextReview(0, null, null, 'listened', day0);

    // Reviewed on day1 -> advances to stage 1 (+3 days = day4)
    const second = computeNextReview(first.reviewStage, first.nextReviewAt, day0, 'listened', day1);
    expect(second.reviewStage).toBe(1);
    expect(second.nextReviewAt).toBe(startOfLocalDayMs(day1) + 3 * DAY_MS);
    expect(formatReviewHint('learning', second.nextReviewAt, day1)).toBe('3天后复习');

    // Reviewed on day4 -> advances to stage 2 (+7 days)
    const third = computeNextReview(second.reviewStage, second.nextReviewAt, day1, 'listened', day4);
    expect(third.reviewStage).toBe(2);
    expect(third.nextReviewAt).toBe(startOfLocalDayMs(day4) + 7 * DAY_MS);

    // Marked hard -> resets to stage 0, due tomorrow
    const reset = computeNextReview(third.reviewStage, third.nextReviewAt, day4, 'hard', day4);
    expect(reset.reviewStage).toBe(0);
    expect(reset.nextReviewAt).toBe(startOfLocalDayMs(day4) + 1 * DAY_MS);
    expect(isItemDueForReview('hard', reset.nextReviewAt, day4)).toBe(true);

    // Marked known -> jumps to 30-day retention
    const known = computeNextReview(0, reset.nextReviewAt, day4, 'known', day4);
    expect(known.reviewStage).toBe(4);
    expect(known.nextReviewAt).toBe(startOfLocalDayMs(day4) + 30 * DAY_MS);
  });
});
