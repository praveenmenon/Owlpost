export {};

declare global {
  interface Window {
    dh?: {
      platform: "desktop";
      os?: "darwin" | "win32" | "linux";
      apiBase?: string;
      // Core request bridge
      request: (opts: {
        url: string;
        method: string;
        headers?: Record<string, string>;
        body?: string | ArrayBuffer | Uint8Array;
        bodyBase64?: string;
        timeoutMs?: number;
      }) => Promise<{ status?: number; headers?: any; body?: string; bodyBase64?: string }>;

      // gRPC unary call (desktop only — runs directly from Electron main process)
      grpcInvoke: (opts: {
        target: string;
        fullMethod: string;
        requestBase64: string;
        timeoutMs?: number;
        metadata?: Record<string, string>;
        useTls?: boolean;
      }) => Promise<{
        grpcStatus: number;
        grpcMessage: string;
        responseBase64: string;
        trailerMetadata?: Record<string, string>;
        networkDurationMs: number;
      }>;

      // OAuth deep-link support
      openAuthWindow: (url: string) => Promise<void>;
      // Open external links in system browser (desktop only)
      openExternal?: (url: string) => Promise<boolean>;

      // Auto-update methods
      checkForUpdates: () => Promise<any>;
      restartAndInstall: (updateInfo?: { version: string; releaseNotes?: string }) => void;

      // Version helpers (runtime truth from main)
      getAppVersion: () => Promise<string>;
      isUpdateNewer: (version: string) => Promise<boolean>;

      // Release notes modal (shown after auto-update)
      getPendingReleaseNotes: () => Promise<{
        schemaVersion: 2;
        previousVersion: string;
        targetVersion: string;
        releaseNotes: string;
        createdAt: number;
        source: "auto-update";
      } | null>;
      clearPendingReleaseNotes: () => Promise<boolean>;

      // Update event listeners
      onUpdateChecking: (callback: () => void) => void;
      onUpdateAvailable: (callback: (info: any) => void) => void;
      onUpdateNotAvailable: (callback: () => void) => void;
      onDownloadProgress: (callback: (progress: any) => void) => void;
      onUpdateDownloaded: (callback: (info: any) => void) => void;
      onUpdateError: (callback: (error: string) => void) => void;

      // Cleanup listeners
      removeAllUpdateListeners: () => void;
      
      // Menu command listeners (from native menu bar)
      onMenuCommand: (callback: (command: string) => void) => void;
      removeMenuCommandListener: () => void;

      // Analytics event forwarding (main process -> renderer -> GA4)
      onTrackEvent: (callback: (eventName: string, params: Record<string, any>) => void) => void;
      removeTrackEventListener: () => void;
    };
    electron?: {
      ipcRenderer: {
        on(channel: string, callback: (...args: any[]) => void): () => void;
        removeAllListeners(channel: string): void;
        send(channel: string, ...args: any[]): void;
      };
    };
  }
}



