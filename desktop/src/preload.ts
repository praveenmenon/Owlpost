import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("dh", {
  platform: "desktop" as const,
  request: (opts: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: string | Buffer;
  }) => ipcRenderer.invoke("dh:request", opts)
});

declare global {
  interface Window {
    dh?: {
      platform: "desktop";
      request: (opts: {
        url: string;
        method: string;
        headers?: Record<string, string>;
        body?: string | Buffer;
      }) => Promise<{ status?: number; headers?: any; body?: string }>;
    };
  }
}

