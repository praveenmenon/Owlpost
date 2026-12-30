import { contextBridge, ipcRenderer } from "electron";

// Expose IPC for logging
contextBridge.exposeInMainWorld("electron", {
  ipcRenderer: {
    on: (channel: string, callback: (...args: any[]) => void) => {
      const wrapper = (event: Electron.IpcRendererEvent, ...args: unknown[]) => callback(...args);
      ipcRenderer.on(channel, wrapper);
      return () => {
        ipcRenderer.removeListener(channel, wrapper);
      };
    },
    removeAllListeners: (channel: string) => {
      ipcRenderer.removeAllListeners(channel);
    },
    send: (channel: string, ...args: any[]) => {
      ipcRenderer.send(channel, ...args);
    }
  }
});

// Expose a stable object immediately; fill apiBase asynchronously right after
// Provide a safe, synchronous default for dev so login works immediately
const defaultApiBase = process.env.DESKTOP_API_URL && process.env.DESKTOP_API_URL.trim() !== ""
  ? String(process.env.DESKTOP_API_URL).replace(/\/+$/, '')
  : 'http://localhost:8080';

// API base configuration

contextBridge.exposeInMainWorld("dh", {
  platform: "desktop" as const,
  /** datahopper:// (packaged) vs datahopper-dev:// (electron .) — avoids OAuth handler collisions on macOS. */
  oauthCallbackScheme: process.defaultApp ? "datahopper-dev" : "datahopper",
  os: process.platform as "darwin" | "win32" | "linux",
  apiBase: defaultApiBase as unknown as string,
  request: (opts: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: string | Buffer;
    bodyBase64?: string;
    timeoutMs?: number;
    allowedRedirectHosts?: string[];
  }) => ipcRenderer.invoke("dh:request", opts),
  grpcInvoke: (opts: {
    target: string;
    fullMethod: string;
    requestBase64?: string;
    requestBase64s?: string[];
    timeoutMs?: number;
    metadata?: Record<string, string>;
    useTls?: boolean;
    methodType?: string;
  }) => ipcRenderer.invoke("dh:grpc-invoke", opts),
  cancelInFlightRequest: () => ipcRenderer.invoke("dh:cancel-in-flight-request"),
  grpcStreamOpen: (opts: {
    target: string;
    fullMethod: string;
    timeoutMs?: number;
    metadata?: Record<string, string>;
    useTls?: boolean;
    collectionId?: string;
    demoMockViaSidecar?: boolean;
  }) => ipcRenderer.invoke("dh:grpc-stream-open", opts),
  grpcStreamSend: (opts: {
    streamId: string;
    requestBase64: string;
    demoFields?: Array<{ path: string; value: unknown }>;
  }) => ipcRenderer.invoke("dh:grpc-stream-send", opts),
  grpcStreamEnd: (opts: { streamId: string }) =>
    ipcRenderer.invoke("dh:grpc-stream-end", opts),
  grpcStreamCancel: (opts: { streamId: string }) =>
    ipcRenderer.invoke("dh:grpc-stream-cancel", opts),
  onClientStreamError: (callback: (data: { streamId: string; code: number; message: string }) => void) => {
    const w = (_: unknown, data: { streamId: string; code: number; message: string }) => callback(data);
    ipcRenderer.on("dh:grpc-client-stream-error", w);
    return () => ipcRenderer.removeListener("dh:grpc-client-stream-error", w);
  },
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
  }) => ipcRenderer.invoke("dh:grpc-server-stream-start", opts),
  grpcServerStreamCancel: (opts: { streamId: string }) =>
    ipcRenderer.invoke("dh:grpc-server-stream-cancel", opts),
  onServerStreamChunk: (callback: (data: { streamId: string; chunkBase64: string; index: number }) => void) => {
    const w = (_: unknown, data: { streamId: string; chunkBase64: string; index: number }) => callback(data);
    ipcRenderer.on("dh:grpc-server-stream-chunk", w);
    return () => ipcRenderer.removeListener("dh:grpc-server-stream-chunk", w);
  },
  onServerStreamEnd: (callback: (data: { streamId: string }) => void) => {
    const w = (_: unknown, data: { streamId: string }) => callback(data);
    ipcRenderer.on("dh:grpc-server-stream-end", w);
    return () => ipcRenderer.removeListener("dh:grpc-server-stream-end", w);
  },
  onServerStreamError: (callback: (data: { streamId: string; code: number; message: string }) => void) => {
    const w = (_: unknown, data: { streamId: string; code: number; message: string }) => callback(data);
    ipcRenderer.on("dh:grpc-server-stream-error", w);
    return () => ipcRenderer.removeListener("dh:grpc-server-stream-error", w);
  },
  grpcBidiStreamOpen: (opts: {
    target: string;
    fullMethod: string;
    timeoutMs?: number;
    metadata?: Record<string, string>;
    useTls?: boolean;
    collectionId?: string;
    demoMockViaSidecar?: boolean;
  }) => ipcRenderer.invoke("dh:grpc-bidi-stream-open", opts),
  grpcBidiStreamSend: (opts: {
    streamId: string;
    requestBase64: string;
    demoFields?: Array<{ path: string; value: unknown }>;
  }) => ipcRenderer.invoke("dh:grpc-bidi-stream-send", opts),
  grpcBidiStreamEnd: (opts: { streamId: string }) =>
    ipcRenderer.invoke("dh:grpc-bidi-stream-end", opts),
  grpcBidiStreamCancel: (opts: { streamId: string }) =>
    ipcRenderer.invoke("dh:grpc-bidi-stream-cancel", opts),
  onBidiStreamChunk: (callback: (data: { streamId: string; chunkBase64: string; index: number }) => void) => {
    const w = (_: unknown, data: { streamId: string; chunkBase64: string; index: number }) => callback(data);
    ipcRenderer.on("dh:grpc-bidi-stream-chunk", w);
    return () => ipcRenderer.removeListener("dh:grpc-bidi-stream-chunk", w);
  },
  onBidiStreamEnd: (callback: (data: { streamId: string }) => void) => {
    const w = (_: unknown, data: { streamId: string }) => callback(data);
    ipcRenderer.on("dh:grpc-bidi-stream-end", w);
    return () => ipcRenderer.removeListener("dh:grpc-bidi-stream-end", w);
  },
  onBidiStreamError: (callback: (data: { streamId: string; code: number; message: string }) => void) => {
    const w = (_: unknown, data: { streamId: string; code: number; message: string }) => callback(data);
    ipcRenderer.on("dh:grpc-bidi-stream-error", w);
    return () => ipcRenderer.removeListener("dh:grpc-bidi-stream-error", w);
  },
  openAuthWindow: (url: string) => ipcRenderer.invoke("dh:open-auth-window", url),
  completeLogout: (returnTo?: string) => ipcRenderer.invoke("dh:complete-logout", returnTo),
  openExternal: (url: string) => ipcRenderer.invoke("dh:open-external", url),
  
  // Theme persistence (for smooth window startup without white flash)
  saveThemePreference: (theme: string) => ipcRenderer.invoke("dh:save-theme-preference", theme),
  getThemePreference: () => ipcRenderer.invoke("dh:get-theme-preference"),
  getAuthMode: () => ipcRenderer.invoke("dh:get-auth-mode"),
  saveAuthMode: (mode: "cloud" | "local" | null) => ipcRenderer.invoke("dh:save-auth-mode", mode),
  getVariablesPanelCollapsed: (userKey?: string) => ipcRenderer.invoke("dh:get-variables-panel-collapsed", userKey),
  saveVariablesPanelCollapsed: (collapsed: boolean, userKey?: string) => ipcRenderer.invoke("dh:save-variables-panel-collapsed", collapsed, userKey),
  getSidebarCollapsed: () => ipcRenderer.invoke("dh:get-sidebar-collapsed"),
  saveSidebarCollapsed: (collapsed: boolean) => ipcRenderer.invoke("dh:save-sidebar-collapsed", collapsed),
  getSidebarWidth: () => ipcRenderer.invoke("dh:get-sidebar-width"),
  saveSidebarWidth: (width: number) => ipcRenderer.invoke("dh:save-sidebar-width", width),
  getLocalExec: () => ipcRenderer.invoke("dh:get-local-exec"),
  saveLocalExec: (enabled: boolean) => ipcRenderer.invoke("dh:save-local-exec", enabled),

  // Auto-update methods
  checkForUpdates: () => ipcRenderer.invoke("check-for-updates"),
  restartAndInstall: (updateInfo?: { version: string; releaseNotes?: string }) => 
    ipcRenderer.invoke("restart-and-install", updateInfo),
  // Version helpers
  getAppVersion: () => ipcRenderer.invoke("get-app-version"),
  isUpdateNewer: (version: string) => ipcRenderer.invoke("is-update-newer", version),
  // Release notes modal (shown after auto-update)
  getPendingReleaseNotes: () => ipcRenderer.invoke("get-pending-release-notes"),
  clearPendingReleaseNotes: () => ipcRenderer.invoke("clear-pending-release-notes"),
  
  // Update event listeners
  onUpdateChecking: (callback: () => void) => {
    const w = () => callback();
    ipcRenderer.on("checking-for-update", w);
    return () => ipcRenderer.removeListener("checking-for-update", w);
  },
  onUpdateAvailable: (callback: (info: any) => void) => {
    const w = (_: unknown, info: any) => callback(info);
    ipcRenderer.on("update-available", w);
    return () => ipcRenderer.removeListener("update-available", w);
  },
  onUpdateNotAvailable: (callback: () => void) => {
    const w = () => callback();
    ipcRenderer.on("update-not-available", w);
    return () => ipcRenderer.removeListener("update-not-available", w);
  },
  onDownloadProgress: (callback: (progress: any) => void) => {
    const w = (_: unknown, progress: any) => callback(progress);
    ipcRenderer.on("download-progress", w);
    return () => ipcRenderer.removeListener("download-progress", w);
  },
  onUpdateDownloaded: (callback: (info: any) => void) => {
    const w = (_: unknown, info: any) => callback(info);
    ipcRenderer.on("update-downloaded", w);
    return () => ipcRenderer.removeListener("update-downloaded", w);
  },
  onUpdateError: (callback: (error: string) => void) => {
    const w = (_: unknown, error: string) => callback(error);
    ipcRenderer.on("update-error", w);
    return () => ipcRenderer.removeListener("update-error", w);
  },
  onUpdateCheckQueued: (callback: () => void) => {
    const w = () => callback();
    ipcRenderer.on("update-check-queued", w);
    return () => ipcRenderer.removeListener("update-check-queued", w);
  },
  
  // Cleanup listeners
  removeAllUpdateListeners: () => {
    ipcRenderer.removeAllListeners("checking-for-update");
    ipcRenderer.removeAllListeners("update-available");
    ipcRenderer.removeAllListeners("update-not-available");
    ipcRenderer.removeAllListeners("download-progress");
    ipcRenderer.removeAllListeners("update-downloaded");
    ipcRenderer.removeAllListeners("update-error");
    ipcRenderer.removeAllListeners("update-check-queued");
  },
  
  // Menu command listeners (from native menu bar)
  onMenuCommand: (callback: (command: string) => void) => 
    ipcRenderer.on("dh:menu-command", (_, command) => callback(command)),
  removeMenuCommandListener: () => {
    ipcRenderer.removeAllListeners("dh:menu-command");
  },

  // Analytics event forwarding (main process -> renderer -> GA4)
  onTrackEvent: (callback: (eventName: string, params: Record<string, any>) => void) =>
    ipcRenderer.on("dh:track-event", (_, eventName, params) => callback(eventName, params)),
  removeTrackEventListener: () => {
    ipcRenderer.removeAllListeners("dh:track-event");
  },

  sidecarBase: "" as string,
  guestLocalMode: false as boolean,
  getSidecarBase: () => ipcRenderer.invoke("dh:get-sidecar-base") as Promise<string | null>,
  hasBackendSession: () => ipcRenderer.invoke("dh:has-backend-session") as Promise<boolean>,
  reloadSidecarProtos: (collectionId?: string) =>
    ipcRenderer.invoke("dh:reload-sidecar-protos", collectionId) as Promise<boolean>,
  ensureGuestWorkspace: () => ipcRenderer.invoke("dh:guest-workspace-bootstrap"),
  listGuestCollections: () => ipcRenderer.invoke("dh:guest-collections-list") as Promise<Record<string, unknown>[]>,
  saveGuestCollection: (collection: Record<string, unknown>) =>
    ipcRenderer.invoke("dh:guest-collection-save", collection),
  deleteGuestCollection: (collectionId: string) =>
    ipcRenderer.invoke("dh:guest-collection-delete", collectionId),
  writeGuestRequest: (payload: { collectionId: string; request: Record<string, unknown> }) =>
    ipcRenderer.invoke("dh:guest-request-write", payload),
  deleteGuestRequest: (payload: { collectionId: string; requestId: string }) =>
    ipcRenderer.invoke("dh:guest-request-delete", payload),
  listGuestEnvironments: () => ipcRenderer.invoke("dh:guest-environments-list"),
  saveGuestEnvironment: (env: {
    name: string;
    variables?: Record<string, string>;
    secretKeys?: string[];
    variableMeta?: Record<string, { isSecret?: boolean }>;
  }) => ipcRenderer.invoke("dh:guest-environment-save", env),
  deleteGuestEnvironment: (name: string) => ipcRenderer.invoke("dh:guest-environment-delete", name),
  openProtoFolder: () => ipcRenderer.invoke("dh:open-proto-folder") as Promise<string | null>,
  copyGuestProto: (sourcePath: string, collectionId?: string) =>
    ipcRenderer.invoke("dh:guest-proto-copy", sourcePath, collectionId),
  writeGuestProtos: (payload: {
    scope: "global" | "collection";
    collectionId?: string;
    files: Record<string, string>;
  }) => ipcRenderer.invoke("dh:guest-proto-write", payload),
  listGuestProtos: (payload: { scope: "global" | "collection"; collectionId?: string }) =>
    ipcRenderer.invoke("dh:guest-proto-list", payload),
  readGuestProtos: (payload: { collectionId: string }) =>
    ipcRenderer.invoke("dh:guest-proto-read", payload) as Promise<{
      collection: Record<string, string>;
      global: Record<string, string>;
      rootImports: Record<string, string[]>;
    }>,
  protoFolderHint: (folderPath: string) =>
    ipcRenderer.invoke("dh:proto-folder-hint", folderPath) as Promise<{
      folderName: string;
      gitRemote?: string;
    }>,
  pickFixtureDirectory: () =>
    ipcRenderer.invoke("dh:pick-fixture-directory") as Promise<
      { canceled: true } | { canceled: false; dir: string }
    >,
  inspectFixtureDirectory: (payload: { dir: string; rpc?: string; payload?: string }) =>
    ipcRenderer.invoke("dh:inspect-fixture-directory", payload) as Promise<{
      dir: string;
      hasManifest: boolean;
      manifestText: string;
      metadata: Record<string, string>;
      protoPaths: string[];
      payloads: string[];
      payloadExists: boolean;
      protoPathsProvideRpc: boolean | null;
      parseError?: string;
    }>,
  resolveFixtureProtoPaths: (payload: {
    fixtureDir: string;
    protoFolders: string[];
    sameRepoOnly?: boolean;
  }) =>
    ipcRenderer.invoke("dh:resolve-fixture-proto-paths", payload) as Promise<{
      protoPaths: string[];
    }>,
  writeFixtureExport: (payload: {
    dir: string;
    files: { relativePath: string; content: string }[];
  }) =>
    ipcRenderer.invoke("dh:write-fixture-export", payload) as Promise<{
      ok: boolean;
      dir: string;
      written: string[];
    }>,
  saveShareBundle: (payload: { defaultName?: string; data: Uint8Array | number[] }) =>
    ipcRenderer.invoke("dh:save-share-bundle", payload) as Promise<{
      ok: boolean;
      canceled?: boolean;
      path?: string;
    }>,
  showItemInFolder: (filePath: string) =>
    ipcRenderer.invoke("dh:show-item-in-folder", filePath) as Promise<{ ok: boolean }>,
  openShareBundle: () =>
    ipcRenderer.invoke("dh:open-share-bundle") as Promise<{
      name: string;
      data: number[];
      size: number;
    } | null>,
  deleteGuestProto: (payload: { scope: "global" | "collection"; collectionId?: string; name: string }) =>
    ipcRenderer.invoke("dh:guest-proto-delete", payload),
  loadSidecarProtosForCollection: (collectionId: string) =>
    ipcRenderer.invoke("dh:load-sidecar-protos-for-collection", collectionId) as Promise<{ ok: boolean }>,
  recomputeGuestCollectionStats: (collectionId: string) =>
    ipcRenderer.invoke("dh:recompute-guest-collection-stats", collectionId),

  secretsGetEnvironment: (ownerSub: string, envName: string) =>
    ipcRenderer.invoke("dh:secrets:get-environment", ownerSub, envName) as Promise<Record<string, string>>,
  secretsSaveEnvironment: (ownerSub: string, envName: string, variables: Record<string, string>) =>
    ipcRenderer.invoke("dh:secrets:save-environment", ownerSub, envName, variables) as Promise<boolean>,
  secretsMergeEnvironment: (ownerSub: string, envName: string, incoming: Record<string, string>) =>
    ipcRenderer.invoke("dh:secrets:merge-environment", ownerSub, envName, incoming) as Promise<Record<string, string>>,
  secretsListKeys: (ownerSub: string, envName: string) =>
    ipcRenderer.invoke("dh:secrets:list-keys", ownerSub, envName) as Promise<string[]>,
  syncMcpEnvBridge: (payload: {
    ownerSub: string;
    activeEnvironment: string;
    variables: Record<string, string>;
  }) => ipcRenderer.invoke("dh:sync-mcp-env-bridge", payload) as Promise<boolean>,

  getMcpSetup: () =>
    ipcRenderer.invoke("dh:get-mcp-setup") as Promise<{
      sidecarPath: string | null;
      sidecarAvailable: boolean;
      owlPostHome: string;
      clients: Array<{
        id: "cursor" | "claude_desktop" | "vscode" | "claude_code" | "codex" | "kiro" | "copilot_cli";
        label: string;
        configPath: string;
        copyKind: "json" | "shell";
        copyText: string;
        mergeObjectKey: "mcpServers" | "servers" | null;
        reloadHint: string;
      }>;
      errorMessage?: string;
    }>,

  getCliInstallStatus: () => ipcRenderer.invoke("dh:cli-install:status"),
  installCliCommand: () => ipcRenderer.invoke("dh:cli-install:install"),
  repairCliCommand: () => ipcRenderer.invoke("dh:cli-install:repair"),
  uninstallCliCommand: () => ipcRenderer.invoke("dh:cli-install:uninstall"),

  lastResponseGet: (ownerSub: string, requestId: string) =>
    ipcRenderer.invoke("dh:last-response:get", ownerSub, requestId) as Promise<Record<string, unknown> | null>,
  lastResponseSave: (ownerSub: string, requestId: string, response: Record<string, unknown>) =>
    ipcRenderer.invoke("dh:last-response:save", ownerSub, requestId, response) as Promise<boolean>,
  lastResponseDelete: (ownerSub: string, requestId: string) =>
    ipcRenderer.invoke("dh:last-response:delete", ownerSub, requestId) as Promise<boolean>,
});

// Exposed window.dh with apiBase

declare global {
  interface Window {
    dh?: {
      platform: "desktop";
      oauthCallbackScheme?: "datahopper" | "datahopper-dev";
      os?: "darwin" | "win32" | "linux";
      apiBase?: string;
      request: (opts: {
        url: string;
        method: string;
        headers?: Record<string, string>;
        body?: string | Buffer;
        bodyBase64?: string;
      }) => Promise<{ status?: number; headers?: any; body?: string; bodyBase64?: string }>;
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
      openAuthWindow: (url: string) => Promise<
        | { ok: true }
        | { ok: false; blocked: true }
        | { ok: false; blocked: false }
      >;
      completeLogout?: (returnTo?: string) => Promise<{ ok: boolean }>;
      openExternal: (url: string) => Promise<boolean>;
      
      // Theme persistence (for smooth window startup without white flash)
      saveThemePreference: (theme: string) => Promise<boolean>;
      getThemePreference: () => Promise<string>;
      getAuthMode: () => Promise<"cloud" | "local" | null>;
      saveAuthMode: (mode: "cloud" | "local" | null) => Promise<boolean>;
      getVariablesPanelCollapsed: (userKey?: string) => Promise<boolean>;
      saveVariablesPanelCollapsed: (collapsed: boolean, userKey?: string) => Promise<boolean>;
      getSidebarCollapsed: () => Promise<boolean>;
      saveSidebarCollapsed: (collapsed: boolean) => Promise<boolean>;
      getSidebarWidth: () => Promise<number>;
      saveSidebarWidth: (width: number) => Promise<boolean>;
      getLocalExec: () => Promise<boolean>;
      saveLocalExec: (enabled: boolean) => Promise<boolean>;
      
      // Auto-update methods
      checkForUpdates: () => Promise<any>;
      restartAndInstall: (updateInfo?: { version: string; releaseNotes?: string }) => void;
      // Version helpers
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

      sidecarBase?: string;
      guestLocalMode?: boolean;
      getSidecarBase?: () => Promise<string | null>;
      hasBackendSession?: () => Promise<boolean>;
      reloadSidecarProtos?: () => Promise<boolean>;
      ensureGuestWorkspace?: () => Promise<{
        installId: string;
        owlPostDir: string;
        protos: Record<string, string>;
        collections: Array<Record<string, unknown>>;
      }>;
      saveGuestCollection?: (collection: Record<string, unknown>) => Promise<Record<string, unknown>>;
      copyGuestProto?: (sourcePath: string) => Promise<{ name: string; protos: Record<string, string> }>;
      writeGuestProtos?: (files: Record<string, string>) => Promise<{ protos: Record<string, string> }>;
    };
  }
}

void ipcRenderer.invoke("dh:get-sidecar-base").then((base: string | null) => {
  if (base && window.dh) {
    window.dh.sidecarBase = String(base).replace(/\/+$/, "");
  }
});

