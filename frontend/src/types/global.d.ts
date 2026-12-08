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
      getAuthMode?: () => Promise<'cloud' | 'local' | null>;
      saveAuthMode?: (mode: 'cloud' | 'local' | null) => Promise<boolean>;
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

      // Guest/local workspace (desktop only)
      ensureGuestWorkspace?: () => Promise<{
        installId: string;
        owlPostDir?: string;
        protos?: Record<string, string>;
        collections?: Array<Record<string, unknown>>;
      }>;
      saveGuestCollection?: (collection: Record<string, unknown>) => Promise<Record<string, unknown>>;
      deleteGuestCollection?: (collectionId: string) => Promise<{ ok: boolean }>;
      writeGuestRequest?: (payload: { collectionId: string; request: Record<string, unknown> }) => Promise<{ ok: boolean }>;
      deleteGuestRequest?: (payload: { collectionId: string; requestId: string }) => Promise<{ ok: boolean }>;
      listGuestEnvironments?: () => Promise<Array<{ name: string; variables: Record<string, string>; secretKeys?: string[] }>>;
      saveGuestEnvironment?: (env: {
        name: string;
        variables?: Record<string, string>;
        secretKeys?: string[];
        variableMeta?: Record<string, { isSecret?: boolean }>;
      }) => Promise<unknown>;
      deleteGuestEnvironment?: (name: string) => Promise<{ ok: boolean }>;
      openProtoFolder?: () => Promise<string | null>;
      copyGuestProto?: (sourcePath: string, collectionId?: string) => Promise<{ name: string; collectionId: string }>;
      writeGuestProtos?: (payload: {
        scope: 'global' | 'collection';
        collectionId?: string;
        files: Record<string, string>;
      }) => Promise<{ protos?: Record<string, string> }>;
      listGuestProtos?: (payload: {
        scope: 'global' | 'collection';
        collectionId?: string;
      }) => Promise<Array<{ name: string }>>;
      deleteGuestProto?: (payload: {
        scope: 'global' | 'collection';
        collectionId?: string;
        name: string;
      }) => Promise<{ ok: boolean }>;
      loadSidecarProtosForCollection?: (collectionId: string) => Promise<{ ok: boolean; fileCount?: number }>;
      recomputeGuestCollectionStats?: (collectionId: string) => Promise<unknown>;
      listGuestCollections?: () => Promise<Array<Record<string, unknown>>>;
      getSidecarBase?: () => Promise<string | null>;
      hasBackendSession?: () => Promise<boolean>;
      reloadSidecarProtos?: () => Promise<boolean>;

      // Analytics event forwarding (main process -> renderer -> GA4)
      onTrackEvent?: (callback: (eventName: string, params: Record<string, any>) => void) => void;
      removeTrackEventListener?: () => void;
    };
  }
}

