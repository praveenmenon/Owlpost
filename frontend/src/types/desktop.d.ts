export {};

type CliInstallState =
  | "not_installed"
  | "installed"
  | "needs_repair"
  | "outdated"
  | "conflict"
  | "unavailable"
  | "unstable_location";

interface CliInstallStatus {
  state: CliInstallState;
  installedPath: string | null;
  conflictPath: string | null;
  pathHint: string | null;
  message: string;
  canInstall: boolean;
  canRepair: boolean;
  canUninstall: boolean;
  method: "symlink" | "copy" | null;
}

interface CliInstallActionResult {
  ok: boolean;
  status: CliInstallStatus;
  error?: string;
  updated?: boolean;
}

declare global {
  interface Window {
    dh?: {
      platform: "desktop";
      os?: "darwin" | "win32" | "linux";
      apiBase?: string;
      /** datahopper (packaged) or datahopper-dev (make desktop) — must match Auth0 redirect */
      oauthCallbackScheme?: string;
      // Core request bridge
      request: (opts: {
        url: string;
        method: string;
        headers?: Record<string, string>;
        body?: string | ArrayBuffer | Uint8Array;
        bodyBase64?: string;
        timeoutMs?: number;
        allowedRedirectHosts?: string[];
      }) => Promise<{ status?: number; headers?: any; body?: string; bodyBase64?: string }>;

      // gRPC unary/streaming call (desktop only — runs directly from Electron main process)
      grpcInvoke: (opts: {
        target: string;
        fullMethod: string;
        requestBase64?: string;
        requestBase64s?: string[];
        timeoutMs?: number;
        metadata?: Record<string, string>;
        useTls?: boolean;
        methodType?: string;
      }) => Promise<{
        grpcStatus: number;
        grpcMessage: string;
        responseBase64: string;
        streamResponsesBase64?: string[];
        trailerMetadata?: Record<string, string>;
        networkDurationMs: number;
      }>;

      cancelInFlightRequest: () => Promise<{ grpc: boolean; http: boolean }>;

      // Client streaming session (open stream, send messages one-by-one, end or cancel)
      grpcStreamOpen: (opts: {
        target: string;
        fullMethod: string;
        timeoutMs?: number;
        metadata?: Record<string, string>;
        useTls?: boolean;
        collectionId?: string;
        demoMockViaSidecar?: boolean;
      }) => Promise<{ streamId: string }>;
      grpcStreamSend: (opts: {
        streamId: string;
        requestBase64: string;
        demoFields?: Array<{ path: string; value: unknown }>;
      }) => Promise<{
        ok: boolean;
        sentAt: number;
        error?: string;
      }>;
      grpcStreamEnd: (opts: { streamId: string }) => Promise<{
        grpcStatus: number;
        grpcMessage: string;
        responseBase64: string;
        trailerMetadata?: Record<string, string>;
        networkDurationMs: number;
      }>;
      grpcStreamCancel: (opts: { streamId: string }) => Promise<{ cancelled: boolean }>;
      onClientStreamError: (callback: (data: { streamId: string; code: number; message: string }) => void) => () => void;

      grpcServerStreamStart: (opts: {
        target: string;
        fullMethod: string;
        requestBase64: string;
        timeoutMs?: number;
        metadata?: Record<string, string>;
        useTls?: boolean;
        demoRun?: {
          url: string;
          protoMessage?: string;
          body?: Array<{ path: string; value: unknown }>;
          collectionId?: string;
          demoMockViaSidecar?: boolean;
        };
      }) => Promise<{ streamId: string }>;
      grpcServerStreamCancel: (opts: { streamId: string }) => Promise<{ cancelled: boolean }>;
      onServerStreamChunk: (callback: (data: { streamId: string; chunkBase64: string; index: number }) => void) => () => void;
      onServerStreamEnd: (callback: (data: { streamId: string }) => void) => () => void;
      onServerStreamError: (callback: (data: { streamId: string; code: number; message: string }) => void) => () => void;

      grpcBidiStreamOpen: (opts: {
        target: string;
        fullMethod: string;
        timeoutMs?: number;
        metadata?: Record<string, string>;
        useTls?: boolean;
        collectionId?: string;
        demoMockViaSidecar?: boolean;
      }) => Promise<{ streamId: string }>;
      grpcBidiStreamSend: (opts: {
        streamId: string;
        requestBase64: string;
        demoFields?: Array<{ path: string; value: unknown }>;
      }) => Promise<{ ok: boolean; sentAt: number; error?: string }>;
      grpcBidiStreamEnd: (opts: { streamId: string }) => Promise<{ ok: boolean }>;
      grpcBidiStreamCancel: (opts: { streamId: string }) => Promise<{ cancelled: boolean }>;
      onBidiStreamChunk: (callback: (data: { streamId: string; chunkBase64: string; index: number }) => void) => () => void;
      onBidiStreamEnd: (callback: (data: { streamId: string }) => void) => () => void;
      onBidiStreamError: (callback: (data: { streamId: string; code: number; message: string }) => void) => () => void;

      // OAuth deep-link support
      openAuthWindow: (url: string) => Promise<
        | { ok: true }
        | { ok: false; blocked: true }
        | { ok: false; blocked: false }
      >;
      completeLogout?: (returnTo?: string) => Promise<{ ok: boolean }>;
      // Open external links in system browser (desktop only)
      openExternal?: (url: string) => Promise<boolean>;

      getCliInstallStatus?: () => Promise<CliInstallStatus>;
      installCliCommand?: () => Promise<CliInstallActionResult>;
      repairCliCommand?: () => Promise<CliInstallActionResult>;
      uninstallCliCommand?: () => Promise<CliInstallActionResult>;

      /** MCP setup JSON for Settings copy-to-clipboard */
      getMcpSetup?: () => Promise<{
        sidecarPath: string | null;
        sidecarAvailable: boolean;
        owlPostHome: string;
        clients: Array<{
          id: 'cursor' | 'claude_desktop' | 'vscode' | 'claude_code' | 'codex' | 'kiro' | 'copilot_cli';
          label: string;
          configPath: string;
          copyKind: 'json' | 'shell';
          copyText: string;
          mergeObjectKey: 'mcpServers' | 'servers' | null;
          reloadHint: string;
        }>;
        errorMessage?: string;
      }>;

      // Settings persistence (survives full app quit via main-process settings.json)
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
      getAuthMode?: () => Promise<'cloud' | 'local' | null>;
      saveAuthMode?: (mode: 'cloud' | 'local' | null) => Promise<boolean>;
      hasBackendSession?: () => Promise<boolean>;
      openProtoFolder?: () => Promise<string | null>;
      readGuestProtos?: (payload: {
        collectionId: string;
      }) => Promise<{
        collection: Record<string, string>;
        global: Record<string, string>;
        rootImports: Record<string, string[]>;
      }>;
      protoFolderHint?: (folderPath: string) => Promise<{ folderName: string; gitRemote?: string }>;
      pickFixtureDirectory?: () => Promise<
        { canceled: true } | { canceled: false; dir: string }
      >;
      inspectFixtureDirectory?: (payload: {
        dir: string;
        rpc?: string;
        payload?: string;
      }) => Promise<{
        dir: string;
        hasManifest: boolean;
        manifestText: string;
        metadata: Record<string, string>;
        protoPaths: string[];
        payloads: string[];
        payloadExists: boolean;
        protoPathsProvideRpc: boolean | null;
        parseError?: string;
      }>;
      resolveFixtureProtoPaths?: (payload: {
        fixtureDir: string;
        protoFolders: string[];
        sameRepoOnly?: boolean;
      }) => Promise<{ protoPaths: string[] }>;
      writeFixtureExport?: (payload: {
        dir: string;
        files: { relativePath: string; content: string }[];
      }) => Promise<{ ok: boolean; dir: string; written: string[] }>;
      saveShareBundle?: (payload: {
        defaultName?: string;
        data: Uint8Array | number[];
      }) => Promise<{ ok: boolean; canceled?: boolean; path?: string }>;
      showItemInFolder?: (filePath: string) => Promise<{ ok: boolean }>;
      openShareBundle?: () => Promise<{ name: string; data: number[]; size: number } | null>;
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
      onUpdateChecking: (callback: () => void) => () => void;
      onUpdateAvailable: (callback: (info: any) => void) => () => void;
      onUpdateNotAvailable: (callback: () => void) => () => void;
      onDownloadProgress: (callback: (progress: any) => void) => () => void;
      onUpdateDownloaded: (callback: (info: any) => void) => () => void;
      onUpdateError: (callback: (error: string) => void) => () => void;
      onUpdateCheckQueued: (callback: () => void) => () => void;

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



