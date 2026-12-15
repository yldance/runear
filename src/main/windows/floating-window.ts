import path from 'path';
import { BrowserWindow, screen } from 'electron';
import type { FloatingMode, FloatingWindowSettings } from '@shared/models/settings';

const CARD_POPOVER_EXTRA_HEIGHT = 260;
const CARD_DEFAULT_WIDTH = 392;
const CARD_DEFAULT_HEIGHT = 196;
const CARD_MIN_WIDTH = 392;
const CARD_MAX_WIDTH = 480;
const CARD_MIN_HEIGHT = 196;
const CARD_MAX_HEIGHT = 380;

const FLOATING_SIZES: Record<FloatingMode, { base: [number, number]; popover: [number, number] }> = {
  pill: {
    base: [364, 54],
    popover: [364, 344],
  },
  card: {
    base: [CARD_DEFAULT_WIDTH, CARD_DEFAULT_HEIGHT],
    popover: [CARD_DEFAULT_WIDTH, CARD_DEFAULT_HEIGHT + CARD_POPOVER_EXTRA_HEIGHT],
  },
};

function clampToWorkArea(x: number | undefined, y: number | undefined, width: number, height: number): { x: number; y: number } {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay().workArea;

  if (x === undefined || y === undefined) {
    // Default: top-right corner with comfortable margin
    return {
      x: Math.round(primary.x + primary.width - width - 24),
      y: Math.round(primary.y + 24),
    };
  }

  const targetDisplay = displays.find((d) => {
    const wa = d.workArea;
    return x >= wa.x - width / 2 && x <= wa.x + wa.width && y >= wa.y - 20 && y <= wa.y + wa.height;
  });

  const wa = (targetDisplay ?? screen.getPrimaryDisplay()).workArea;
  return {
    x: Math.max(wa.x + 8, Math.min(x, wa.x + wa.width - width - 8)),
    y: Math.max(wa.y + 8, Math.min(y, wa.y + wa.height - height - 8)),
  };
}

export class FloatingOverlayController {
  private win: BrowserWindow | null = null;
  private readyPromise: Promise<void> | null = null;
  private mode: FloatingMode;
  private opacity: number;
  private visibleOnAllWorkspaces: boolean;
  private popoverExpanded = false;
  private cardWidthOverride: number | null = null;
  private cardHeightOverride: number | null = null;
  private moveDebounce: NodeJS.Timeout | null = null;
  private isQuitting = false;

  constructor(
    initialSettings: FloatingWindowSettings,
    private readonly onBoundsChanged: (x: number, y: number) => void,
    private readonly onVisibilityChanged: (visible: boolean) => void,
  ) {
    this.mode = initialSettings.mode;
    this.opacity = initialSettings.opacity;
    this.visibleOnAllWorkspaces = initialSettings.visibleOnAllWorkspaces;
    this.savedX = initialSettings.x;
    this.savedY = initialSettings.y;
  }

  private savedX?: number;
  private savedY?: number;

  setQuitting(quitting: boolean): void {
    this.isQuitting = quitting;
  }

  ensureCreated(): BrowserWindow {
    if (this.win && !this.win.isDestroyed()) {
      return this.win;
    }

    const [width, height] = this.getTargetSize();
    const pos = clampToWorkArea(this.savedX, this.savedY, width, height);

    const win = new BrowserWindow({
      width,
      height,
      x: pos.x,
      y: pos.y,
      frame: false,
      transparent: true,
      hasShadow: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false,
      vibrancy: undefined,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false,
      },
    });

    win.setAlwaysOnTop(true, 'floating', 1);
    win.setVisibleOnAllWorkspaces(this.visibleOnAllWorkspaces, {
      visibleOnFullScreen: this.visibleOnAllWorkspaces,
      skipTransformProcessType: true,
    });
    win.setOpacity(this.clampOpacity(this.opacity));

    this.readyPromise = new Promise<void>((resolve) => {
      win.webContents.once('did-finish-load', () => resolve());
    });

    if (process.env.ELECTRON_RENDERER_URL) {
      void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/floating.html`);
    } else {
      void win.loadFile(path.join(__dirname, '../renderer/floating.html'));
    }

    win.on('moved', () => {
      if (win.isDestroyed()) return;
      const [bx, by] = win.getPosition();
      this.savedX = bx;
      this.savedY = by;
      if (this.moveDebounce) clearTimeout(this.moveDebounce);
      this.moveDebounce = setTimeout(() => {
        this.onBoundsChanged(bx, by);
      }, 300);
    });

    win.on('close', (e) => {
      if (!this.isQuitting) {
        e.preventDefault();
        this.hide();
      }
    });

    this.win = win;
    return win;
  }

  async waitUntilReady(): Promise<BrowserWindow> {
    const win = this.ensureCreated();
    if (this.readyPromise) {
      await this.readyPromise;
    }
    return win;
  }

  getWindow(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null;
  }

  isVisible(): boolean {
    return Boolean(this.win && !this.win.isDestroyed() && this.win.isVisible());
  }

  async show(): Promise<void> {
    const win = await this.waitUntilReady();
    if (!win.isVisible()) {
      win.setVisibleOnAllWorkspaces(this.visibleOnAllWorkspaces, {
        visibleOnFullScreen: this.visibleOnAllWorkspaces,
        skipTransformProcessType: true,
      });
      // showInactive avoids stealing focus from the user's coding/writing window!
      win.showInactive();
      this.onVisibilityChanged(true);
    }
  }

  hide(): void {
    const win = this.getWindow();
    if (win && win.isVisible()) {
      this.popoverExpanded = false;
      this.applySize();
      win.hide();
      this.onVisibilityChanged(false);
    }
  }

  async toggle(): Promise<boolean> {
    if (this.isVisible()) {
      this.hide();
      return false;
    }
    await this.show();
    return true;
  }

  setMode(mode: FloatingMode): void {
    this.mode = mode;
    this.popoverExpanded = false;
    this.applySize();
  }

  setPopoverExpanded(expanded: boolean): void {
    this.popoverExpanded = expanded;
    this.applySize();
  }

  setCardContentSize(width: number | null, height: number | null): void {
    const nextWidth =
      width === null ? null : Math.max(CARD_MIN_WIDTH, Math.min(CARD_MAX_WIDTH, Math.round(width)));
    const nextHeight =
      height === null
        ? null
        : Math.max(CARD_MIN_HEIGHT, Math.min(CARD_MAX_HEIGHT, Math.round(height)));

    if (this.cardWidthOverride === nextWidth && this.cardHeightOverride === nextHeight) {
      return;
    }
    this.cardWidthOverride = nextWidth;
    this.cardHeightOverride = nextHeight;
    if (this.mode === 'card') {
      this.applySize();
    }
  }

  setOpacity(opacity: number): void {
    this.opacity = this.clampOpacity(opacity);
    const win = this.getWindow();
    if (win) {
      win.setOpacity(this.opacity);
    }
  }

  setVisibleOnAllWorkspaces(visible: boolean): void {
    if (this.visibleOnAllWorkspaces === visible) return;
    this.visibleOnAllWorkspaces = visible;
    const win = this.getWindow();
    // Only update Space flags while visible; calling this on a hidden macOS window can deactivate/hide the Main Window
    if (win && win.isVisible()) {
      win.setVisibleOnAllWorkspaces(visible, {
        visibleOnFullScreen: visible,
        skipTransformProcessType: true,
      });
    }
  }

  private getTargetSize(): [number, number] {
    if (this.mode === 'card') {
      const width = this.cardWidthOverride ?? CARD_DEFAULT_WIDTH;
      const baseHeight = this.cardHeightOverride ?? CARD_DEFAULT_HEIGHT;
      return this.popoverExpanded ? [width, baseHeight + CARD_POPOVER_EXTRA_HEIGHT] : [width, baseHeight];
    }
    return this.popoverExpanded ? FLOATING_SIZES[this.mode].popover : FLOATING_SIZES[this.mode].base;
  }

  private applySize(): void {
    const win = this.getWindow();
    if (!win) return;
    const [width, height] = this.getTargetSize();
    const cur = win.getBounds();
    const clamped = clampToWorkArea(cur.x, cur.y, width, height);
    if (
      cur.x === clamped.x &&
      cur.y === clamped.y &&
      cur.width === width &&
      cur.height === height
    ) {
      return;
    }
    win.setBounds({ x: clamped.x, y: clamped.y, width, height }, true);
  }

  private clampOpacity(value: number): number {
    return Math.max(0.5, Math.min(1.0, Number(value.toFixed(2))));
  }
}
