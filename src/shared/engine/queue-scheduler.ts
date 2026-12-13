import type { StudyItem } from '../models/study-item';
import type { ListeningSessionConfig, LoopMode } from '../models/session';

export interface QueueState {
  items: StudyItem[];
  currentIndex: number;
  currentItemRepeat: number;
  totalItemRepeats: number;
  loopMode: LoopMode;
  finished: boolean;
}

function shuffleArray<T>(input: T[], rng: () => number): T[] {
  const arr = [...input];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export class QueueScheduler {
  private items: StudyItem[];
  private currentIndex = 0;
  private currentItemRepeat = 1;
  private totalItemRepeats: number;
  private loopMode: LoopMode;
  private hardWordBoost: boolean;
  private removeKnownFromLoop: boolean;
  private finished = false;
  private rng: () => number;

  constructor(
    sourceItems: StudyItem[],
    config: Pick<
      ListeningSessionConfig,
      'batchSize' | 'groupIndex' | 'order' | 'loopMode' | 'repeatPerItem' | 'hardWordBoost' | 'removeKnownFromLoop'
    >,
    rng: () => number = Math.random,
  ) {
    this.rng = rng;
    this.loopMode = config.loopMode;
    this.totalItemRepeats = Math.max(1, Math.min(10, Math.floor(config.repeatPerItem || 1)));
    this.hardWordBoost = config.hardWordBoost;
    this.removeKnownFromLoop = config.removeKnownFromLoop;

    let selected = [...sourceItems];
    if (config.order === 'random') {
      selected = shuffleArray(selected, this.rng);
      if (config.batchSize !== 'all' && config.batchSize > 0) {
        selected = selected.slice(0, config.batchSize);
      }
    } else if (config.batchSize !== 'all' && config.batchSize > 0) {
      const totalGroups = Math.max(1, Math.ceil(selected.length / config.batchSize));
      const safeGroup = Math.max(0, Math.min(totalGroups - 1, Math.floor(config.groupIndex ?? 0)));
      const start = safeGroup * config.batchSize;
      selected = selected.slice(start, start + config.batchSize);
    }

    this.items = selected;
    this.finished = this.items.length === 0;
  }

  getState(): QueueState {
    return {
      items: this.items,
      currentIndex: this.currentIndex,
      currentItemRepeat: this.currentItemRepeat,
      totalItemRepeats: this.totalItemRepeats,
      loopMode: this.loopMode,
      finished: this.finished,
    };
  }

  getCurrentItem(): StudyItem | null {
    if (this.finished || this.items.length === 0) return null;
    return this.items[this.currentIndex] ?? null;
  }

  peekUpcoming(count: number): StudyItem[] {
    if (this.items.length === 0 || count <= 0) return [];
    const upcoming: StudyItem[] = [];
    for (let offset = 1; offset <= count; offset++) {
      const idx = this.currentIndex + offset;
      if (idx < this.items.length) {
        upcoming.push(this.items[idx]);
      } else if (this.loopMode === 'loop_list' && this.items.length > 0) {
        upcoming.push(this.items[idx % this.items.length]);
      }
    }
    return upcoming;
  }

  setLoopMode(mode: LoopMode): void {
    this.loopMode = mode;
    if (this.items.length > 0 && mode !== 'once') {
      this.finished = false;
    }
  }

  updateItemInQueue(updated: StudyItem): void {
    this.items = this.items.map((item) => (item.id === updated.id ? updated : item));
  }

  /**
   * Called when one full pass of the current item's PlaybackScript completes.
   * Returns the next item to play, or null if the session is finished.
   */
  advanceAfterPassCompleted(): StudyItem | null {
    if (this.items.length === 0) {
      this.finished = true;
      return null;
    }

    if (this.loopMode === 'loop_single') {
      this.currentItemRepeat = (this.currentItemRepeat % this.totalItemRepeats) + 1;
      return this.getCurrentItem();
    }

    if (this.currentItemRepeat < this.totalItemRepeats) {
      this.currentItemRepeat += 1;
      return this.getCurrentItem();
    }

    // Move to next item
    this.currentItemRepeat = 1;
    if (this.currentIndex + 1 < this.items.length) {
      this.currentIndex += 1;
      return this.getCurrentItem();
    }

    if (this.loopMode === 'loop_list') {
      this.currentIndex = 0;
      return this.getCurrentItem();
    }

    this.finished = true;
    return null;
  }

  nextItem(): StudyItem | null {
    if (this.items.length === 0) return null;
    this.finished = false;
    this.currentItemRepeat = 1;
    if (this.currentIndex + 1 < this.items.length) {
      this.currentIndex += 1;
    } else if (this.loopMode === 'loop_list' || this.loopMode === 'loop_single') {
      this.currentIndex = 0;
    } else {
      this.currentIndex = 0;
    }
    return this.getCurrentItem();
  }

  prevItem(): StudyItem | null {
    if (this.items.length === 0) return null;
    this.finished = false;
    this.currentItemRepeat = 1;
    if (this.currentIndex > 0) {
      this.currentIndex -= 1;
    } else {
      this.currentIndex = this.items.length - 1;
    }
    return this.getCurrentItem();
  }

  replayCurrentItem(): StudyItem | null {
    if (this.items.length === 0) return null;
    this.finished = false;
    this.currentItemRepeat = 1;
    return this.getCurrentItem();
  }

  /**
   * When user marks current word as "hard", optionally boost it by inserting
   * an extra review slot 3 positions ahead (avoiding immediate duplicates).
   */
  applyHardWordBoost(item: StudyItem): boolean {
    if (!this.hardWordBoost || this.items.length === 0) return false;
    const insertIdx = Math.min(this.items.length, this.currentIndex + 3);
    const nearbyDuplicate = this.items
      .slice(this.currentIndex + 1, insertIdx + 1)
      .some((entry) => entry.id === item.id);
    if (nearbyDuplicate) return false;

    this.items.splice(insertIdx, 0, item);
    return true;
  }

  /**
   * When user marks current word as "known" and removeKnownFromLoop is enabled,
   * removes all occurrences of this word from the active queue and returns the next item.
   */
  removeItemFromQueue(itemId: string): StudyItem | null {
    if (!this.removeKnownFromLoop) return this.getCurrentItem();

    const wasCurrent = this.getCurrentItem()?.id === itemId;
    let removedBeforeCurrent = 0;
    const nextItems: StudyItem[] = [];

    this.items.forEach((entry, idx) => {
      if (entry.id === itemId) {
        if (idx < this.currentIndex) removedBeforeCurrent++;
      } else {
        nextItems.push(entry);
      }
    });

    this.items = nextItems;
    if (this.items.length === 0) {
      this.currentIndex = 0;
      this.finished = true;
      return null;
    }

    this.currentIndex = Math.max(0, this.currentIndex - removedBeforeCurrent);
    if (this.currentIndex >= this.items.length) {
      if (this.loopMode === 'loop_list') {
        this.currentIndex = 0;
      } else {
        this.finished = true;
        return null;
      }
    }

    if (wasCurrent) {
      this.currentItemRepeat = 1;
    }
    return this.getCurrentItem();
  }
}
