import { app, BrowserWindow, Menu, nativeImage, Tray } from 'electron';
import type { FloatingMode, FloatingWindowSettings } from '@shared/models/settings';
import { createMainWindow } from './main-window';
import { FloatingOverlayController } from './floating-window';

function createTrayIcon(): Electron.NativeImage {
  // Clean 18x18 monochrome headphone/wave SVG rendered as macOS template icon
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/></svg>`;
  const img = nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
  );
  img.setTemplateImage(true);
  return img;
}

export interface TrayCallbacks {
  onTogglePlay: () => void;
  onNext: () => void;
  onToggleFloating: () => void;
  onOpenMain: () => void;
}

export class WindowManager {
  private mainWin: BrowserWindow | null = null;
  private floating: FloatingOverlayController;
  private tray: Tray | null = null;
  private isPlaying = false;
  private trayCallbacks: TrayCallbacks | null = null;

  constructor(
    floatingSettings: FloatingWindowSettings,
    onFloatingBoundsChanged: (x: number, y: number) => void,
    onFloatingVisibilityChanged: (visible: boolean) => void,
  ) {
    this.floating = new FloatingOverlayController(
      floatingSettings,
      onFloatingBoundsChanged,
      (visible) => {
        onFloatingVisibilityChanged(visible);
        this.rebuildTrayMenu();
      },
    );
  }

  initTray(callbacks: TrayCallbacks): void {
    this.trayCallbacks = callbacks;
    if (this.tray) return;
    this.tray = new Tray(createTrayIcon());
    this.tray.setToolTip('RunEar · 润耳');
    this.tray.on('click', () => {
      callbacks.onToggleFloating();
    });
    this.setupAppAndDockMenus();
    this.rebuildTrayMenu();
  }

  private setupAppAndDockMenus(): void {
    if (process.platform !== 'darwin') return;
    const cb = this.trayCallbacks;

    const quitApp = (): void => {
      this.setQuitting(true);
      app.quit();
    };

    // Ensure macOS top menu bar always has RunEar -> 退出 RunEar (⌘Q) + standard Edit shortcuts
    const appMenu = Menu.buildFromTemplate([
      {
        label: 'RunEar',
        submenu: [
          { label: '打开主控台', click: () => cb?.onOpenMain() },
          { label: '显示 / 隐藏悬浮窗', accelerator: 'Option+H', click: () => cb?.onToggleFloating() },
          { type: 'separator' },
          { role: 'hide', label: '隐藏 RunEar' },
          { role: 'hideOthers', label: '隐藏其他' },
          { role: 'unhide', label: '全部显示' },
          { type: 'separator' },
          { label: '退出 RunEar', accelerator: 'Command+Q', click: quitApp },
        ],
      },
      {
        label: '编辑',
        submenu: [
          { role: 'undo', label: '撤销' },
          { role: 'redo', label: '重做' },
          { type: 'separator' },
          { role: 'cut', label: '剪切' },
          { role: 'copy', label: '拷贝' },
          { role: 'paste', label: '粘贴' },
          { role: 'selectAll', label: '全选' },
        ],
      },
      {
        label: '窗口',
        submenu: [
          { role: 'minimize', label: '最小化' },
          { role: 'close', label: '关闭窗口' },
        ],
      },
    ]);
    Menu.setApplicationMenu(appMenu);

    // Ensure macOS Dock icon right-click menu always has convenient actions alongside system Quit
    if (app.dock) {
      void app.dock.show();
      const dockMenu = Menu.buildFromTemplate([
        { label: '打开主控台', click: () => cb?.onOpenMain() },
        { label: '显示 / 隐藏悬浮窗', click: () => cb?.onToggleFloating() },
      ]);
      app.dock.setMenu(dockMenu);
    }
  }

  setPlaybackPlayingState(playing: boolean): void {
    if (this.isPlaying === playing) return;
    this.isPlaying = playing;
    this.rebuildTrayMenu();
  }

  private rebuildTrayMenu(): void {
    if (!this.tray || !this.trayCallbacks) return;
    const cb = this.trayCallbacks;
    const menu = Menu.buildFromTemplate([
      {
        label: this.isPlaying ? '暂停播放 (⌥Space)' : '继续播放 (⌥Space)',
        click: () => cb.onTogglePlay(),
      },
      {
        label: '下一个单词 (⌥→)',
        click: () => cb.onNext(),
      },
      { type: 'separator' },
      {
        label: this.floating.isVisible() ? '隐藏悬浮窗 (⌥H)' : '显示悬浮窗 (⌥H)',
        click: () => cb.onToggleFloating(),
      },
      {
        label: '打开主控台',
        click: () => cb.onOpenMain(),
      },
      { type: 'separator' },
      {
        label: '退出 RunEar',
        click: () => {
          this.setQuitting(true);
          app.quit();
        },
      },
    ]);
    this.tray.setContextMenu(menu);
  }

  getMainWindow(): BrowserWindow | null {
    return this.mainWin && !this.mainWin.isDestroyed() ? this.mainWin : null;
  }

  showMainWindow(): BrowserWindow {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      if (this.mainWin.isMinimized()) this.mainWin.restore();
      this.mainWin.show();
      this.mainWin.focus();
      return this.mainWin;
    }

    this.mainWin = createMainWindow();
    this.mainWin.on('closed', () => {
      this.mainWin = null;
    });
    return this.mainWin;
  }

  async ensureAudioHostReady(): Promise<BrowserWindow> {
    return this.floating.waitUntilReady();
  }

  async showFloating(): Promise<void> {
    await this.floating.show();
  }

  hideFloating(): void {
    this.floating.hide();
  }

  async toggleFloating(): Promise<boolean> {
    return this.floating.toggle();
  }

  setFloatingMode(mode: FloatingMode): void {
    this.floating.setMode(mode);
  }

  setFloatingOpacity(opacity: number): void {
    this.floating.setOpacity(opacity);
  }

  setFloatingPopover(expanded: boolean): void {
    this.floating.setPopoverExpanded(expanded);
  }

  setFloatingCardSize(width: number | null, height: number | null): void {
    this.floating.setCardContentSize(width, height);
  }

  setFloatingAllWorkspaces(visible: boolean): void {
    this.floating.setVisibleOnAllWorkspaces(visible);
  }

  setQuitting(quitting: boolean): void {
    this.floating.setQuitting(quitting);
  }

  broadcastToAll(channel: string, payload: unknown): void {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send(channel, payload);
    }
    const floatWin = this.floating.getWindow();
    if (floatWin && !floatWin.isDestroyed()) {
      floatWin.webContents.send(channel, payload);
    }
  }

  async sendToAudioHost(channel: string, payload?: unknown): Promise<void> {
    const hostWin = await this.ensureAudioHostReady();
    if (!hostWin.isDestroyed()) {
      hostWin.webContents.send(channel, payload);
    }
  }

  destroyAll(): void {
    this.setQuitting(true);
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}
