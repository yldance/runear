export const SRS_INTERVAL_DAYS = [1, 3, 7, 15, 30] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export function startOfLocalDayMs(nowMs: number): number {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function endOfLocalDayMs(nowMs: number): number {
  const d = new Date(nowMs);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

export function isSameLocalDay(aMs: number | null, bMs: number): boolean {
  if (aMs === null || aMs === undefined) return false;
  return startOfLocalDayMs(aMs) === startOfLocalDayMs(bMs);
}

export interface SrsScheduleResult {
  reviewStage: number;
  nextReviewAt: number;
}

/**
 * Pure Ebbinghaus spaced-repetition scheduler.
 * - 'hard': resets stage to 0, schedules review for tomorrow (+1 day).
 * - 'known': advances to long-term retention (+30 days, stage 4).
 * - 'listened': advances 1 stage at most once per calendar day (so repeating
 *   a word 10 times in one loop won't falsely jump it from Day 1 to Day 30).
 */
export function computeNextReview(
  currentStage: number,
  currentNextReviewAt: number | null,
  lastListenedAt: number | null,
  outcome: 'listened' | 'hard' | 'known',
  nowMs: number = Date.now(),
): SrsScheduleResult {
  const todayStart = startOfLocalDayMs(nowMs);
  const safeStage = Math.max(0, Math.min(SRS_INTERVAL_DAYS.length - 1, Math.floor(currentStage || 0)));

  if (outcome === 'hard') {
    return {
      reviewStage: 0,
      nextReviewAt: todayStart + SRS_INTERVAL_DAYS[0] * DAY_MS,
    };
  }

  if (outcome === 'known') {
    return {
      reviewStage: SRS_INTERVAL_DAYS.length - 1,
      nextReviewAt: todayStart + SRS_INTERVAL_DAYS[SRS_INTERVAL_DAYS.length - 1] * DAY_MS,
    };
  }

  // outcome === 'listened'
  // If already scheduled and already listened earlier today, do not double-advance stage
  if (currentNextReviewAt !== null && isSameLocalDay(lastListenedAt, nowMs)) {
    // Unless it was still due today (e.g., user just finished reviewing a due word today -> push to next stage)
    if (currentNextReviewAt > endOfLocalDayMs(nowMs)) {
      return {
        reviewStage: safeStage,
        nextReviewAt: currentNextReviewAt,
      };
    }
  }

  // First time ever listened -> schedule 1 day later (stage 0 -> tomorrow)
  if (currentNextReviewAt === null) {
    return {
      reviewStage: 0,
      nextReviewAt: todayStart + SRS_INTERVAL_DAYS[0] * DAY_MS,
    };
  }

  // Reviewed on or after due date -> advance one stage up the ladder
  const nextStage = Math.min(SRS_INTERVAL_DAYS.length - 1, safeStage + 1);
  return {
    reviewStage: nextStage,
    nextReviewAt: todayStart + SRS_INTERVAL_DAYS[nextStage] * DAY_MS,
  };
}

export function isItemDueForReview(
  masteryStatus: string,
  nextReviewAt: number | null,
  nowMs: number = Date.now(),
): boolean {
  if (masteryStatus === 'hard') return true;
  if (nextReviewAt === null || nextReviewAt === undefined) return false;
  return nextReviewAt <= endOfLocalDayMs(nowMs);
}

export function formatReviewHint(
  masteryStatus: string,
  nextReviewAt: number | null,
  nowMs: number = Date.now(),
): string {
  if (masteryStatus === 'hard') return '待攻克';
  if (nextReviewAt === null) return '';
  const todayEnd = endOfLocalDayMs(nowMs);
  if (nextReviewAt <= todayEnd) return '今日到期';
  const days = Math.max(1, Math.ceil((nextReviewAt - todayEnd) / DAY_MS));
  return `${days}天后复习`;
}
