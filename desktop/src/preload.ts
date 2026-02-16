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
  os: process.platform as "darwin" | "win32" | "linux",
  apiBase: defaultApiBase as unknown as string,
  request: (opts: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: string | Buffer;
    bodyBase64?: string;
    timeoutMs?: number;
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
  openAuthWindow: (url: string) => ipcRenderer.invoke("dh:open-auth-window", url),
  openExternal: (url: string) => ipcRenderer.invoke("dh:open-external", url),
  
  // Theme persistence (for smooth window startup without white flash)
  saveThemePreference: (theme: string) => ipcRenderer.invoke("dh:save-theme-preference", theme),
  getThemePreference: () => ipcRenderer.invoke("dh:get-theme-preference"),
  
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
  onUpdateChecking: (callback: () => void) => 
    ipcRenderer.on("checking-for-update", callback),
  onUpdateAvailable: (callback: (info: any) => void) => 
    ipcRenderer.on("update-available", (_, info) => callback(info)),
  onUpdateNotAvailable: (callback: () => void) => 
    ipcRenderer.on("update-not-available", callback),
  onDownloadProgress: (callback: (progress: any) => void) => 
    ipcRenderer.on("download-progress", (_, progress) => callback(progress)),
  onUpdateDownloaded: (callback: (info: any) => void) => 
    ipcRenderer.on("update-downloaded", (_, info) => callback(info)),
  onUpdateError: (callback: (error: string) => void) => 
    ipcRenderer.on("update-error", (_, error) => callback(error)),
  
  // Cleanup listeners
  removeAllUpdateListeners: () => {
    ipcRenderer.removeAllListeners("checking-for-update");
    ipcRenderer.removeAllListeners("update-available");
    ipcRenderer.removeAllListeners("update-not-available");
    ipcRenderer.removeAllListeners("download-progress");
    ipcRenderer.removeAllListeners("update-downloaded");
    ipcRenderer.removeAllListeners("update-error");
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
  }
});

// Exposed window.dh with apiBase

declare global {
  interface Window {
    dh?: {
      platform: "desktop";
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
      openAuthWindow: (url: string) => Promise<void>;
      openExternal: (url: string) => Promise<boolean>;
      
      // Theme persistence (for smooth window startup without white flash)
      saveThemePreference: (theme: string) => Promise<boolean>;
      getThemePreference: () => Promise<string>;
      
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
  }
}

