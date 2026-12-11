import { globalShortcut } from 'electron';
import type { ShortcutSettings } from '@shared/models/settings';

export interface ShortcutHandlers {
  playPause: () => void;
  nextItem: () => void;
  prevItem: () => void;
  replayItem: () => void;
  markHard: () => void;
  toggleBlind: () => void;
  toggleFloating: () => void;
}

export class GlobalShortcutManager {
  private registeredKeys: string[] = [];

  register(settings: ShortcutSettings, handlers: ShortcutHandlers): void {
    this.unregisterAll();
    if (!settings.enabled) return;

    const pairs: Array<[string, () => void]> = [
      [settings.playPause, handlers.playPause],
      [settings.nextItem, handlers.nextItem],
      [settings.prevItem, handlers.prevItem],
      [settings.replayItem, handlers.replayItem],
      [settings.markHard, handlers.markHard],
      [settings.toggleBlind, handlers.toggleBlind],
      [settings.toggleFloating, handlers.toggleFloating],
    ];

    for (const [accelerator, handler] of pairs) {
      if (!accelerator?.trim()) continue;
      try {
        const ok = globalShortcut.register(accelerator, handler);
        if (ok) {
          this.registeredKeys.push(accelerator);
        } else {
          console.warn(`[ShortcutManager] Failed to register global shortcut: ${accelerator}`);
        }
      } catch (err) {
        console.warn(`[ShortcutManager] Invalid shortcut "${accelerator}":`, (err as Error).message);
      }
    }
  }

  unregisterAll(): void {
    for (const key of this.registeredKeys) {
      try {
        globalShortcut.unregister(key);
      } catch {
        // Ignore cleanup errors
      }
    }
    this.registeredKeys = [];
  }
}
