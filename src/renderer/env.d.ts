import type { ElsApi } from '@shared/ipc/channels';

declare global {
  interface Window {
    elsApi: ElsApi;
  }
}

export {};
