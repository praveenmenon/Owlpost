// Global type for Electron's safe preload bridge (only present in desktop builds)

export {};

// Auto-update related interfaces
interface UpdateInfo {
  version: string;
  releaseNotes?: string;
}

interface DownloadProgress {
  percent: number;
  bytesPerSecond: number;
  total: number;
  transferred: number;
}

declare global {
  interface Window {
    dh?: {
      platform: "desktop";
      apiBase?: string;
      oauthCallbackScheme?: string;
      request: (opts: {
        url: string;
        method: string;
        headers?: Record<string, string>;
        body?: string | ArrayBuffer | Uint8Array;
        bodyBase64?: string;
      }) => Promise<{
        status?: number;
        headers?: Record<string, string | string[]>;
        body?: string;
        bodyBase64?: string;
      }>;

      // Open external links in system browser (desktop only)
      openExternal?: (url: string) => Promise<boolean>;
      
      // Theme persistence (for smooth window startup without white flash)
      saveThemePreference?: (theme: string) => Promise<boolean>;
      getThemePreference?: () => Promise<string>;
      getVariablesPanelCollapsed?: (userKey?: string) => Promise<boolean>;
      saveVariablesPanelCollapsed?: (collapsed: boolean, userKey?: string) => Promise<boolean>;
      getSidebarCollapsed?: () => Promise<boolean>;
      saveSidebarCollapsed?: (collapsed: boolean) => Promise<boolean>;
      getSidebarWidth?: () => Promise<number>;
      saveSidebarWidth?: (width: number) => Promise<boolean>;
      getLocalExec?: () => Promise<boolean>;
      saveLocalExec?: (enabled: boolean) => Promise<boolean>;
      
      // App info
      getAppVersion?: () => Promise<string>;
      
      // Auto-update methods
      checkForUpdates: () => Promise<any>;
      restartAndInstall: (updateInfo?: { version: string; releaseNotes?: string }) => void;
      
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
      onUpdateChecking: (callback: () => void) => () => void;
      onUpdateAvailable: (callback: (info: UpdateInfo) => void) => () => void;
      onUpdateNotAvailable: (callback: () => void) => () => void;
      onDownloadProgress: (callback: (progress: DownloadProgress) => void) => () => void;
      onUpdateDownloaded: (callback: (info: UpdateInfo) => void) => () => void;
      onUpdateError: (callback: (error: string) => void) => () => void;
      onUpdateCheckQueued: (callback: () => void) => () => void;
      
      // Cleanup listeners
      removeAllUpdateListeners: () => void;
      
      // Menu command listeners (from native menu bar)
      onMenuCommand: (callback: (command: string) => void) => void;
      removeMenuCommandListener: () => void;

      // Analytics event forwarding (main process -> renderer -> GA4)
      onTrackEvent?: (callback: (eventName: string, params: Record<string, any>) => void) => void;
      removeTrackEventListener?: () => void;
    };
  }
}

