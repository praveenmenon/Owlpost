// Global type for Electron's safe preload bridge (only present in desktop builds)

export {};

declare global {
  interface Window {
    dh?: {
      platform: "desktop";
      request: (opts: {
        url: string;
        method: string;
        headers?: Record<string, string>;
        body?: string | ArrayBuffer | Uint8Array;
      }) => Promise<{
        status?: number;
        headers?: Record<string, string | string[]>;
        body?: string;
      }>;
    };
  }
}

