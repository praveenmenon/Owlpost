import { app, BrowserWindow, ipcMain, protocol, net, session, shell, WebContents, Menu, nativeTheme, dialog, powerMonitor } from "electron";
import { autoUpdater, type ProgressInfo, type UpdateDownloadedEvent, type UpdateInfo } from "electron-updater";
import log from "electron-log";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { UpdateRetryController } from "./update-retry-controller.js";
import {
  buildPendingUpdateMarker,
  decidePendingReleaseNotes,
  normalizeReleaseNotes,
  parsePendingUpdateMarker,
  PENDING_UPDATE_MARKER_FILENAME,
  type PendingUpdateMarkerV2,
} from "./pending-update-disk.js";
import {
  cannedMessageForTier,
  classifyUpdateNetworkError,
  getMaxRetries,
  getRetryDelayMs,
  isManualUpdateCheckSource,
  mergePendingUpdateCheckSource,
  refundSupersededTransientRetry,
  resetUpdateErrorEpisodeState,
  resolveFlushedUpdateCheckSource,
  shouldClearPendingDelayedCheckOnEpisodeReset,
  shouldEndErrorEpisodeOnUpdateAvailable,
  shouldIgnoreDuplicateUpdaterError,
  UPDATER_ERROR_DEDUPE_MS,
  type UpdateEpisodeResetReason,
  type UpdateErrorTier,
} from "./update-network-errors.js";
import {
  buildRestoredUpdateDownloadedPayload,
  getCachedUpdateVersionFromUpdater,
  parseReadyToInstallMarker,
  pickPreferredCachedUpdateVersion,
  releaseNotesForRestoredUpdate,
  resolveStartupUpdateReadyAction,
  shouldClearReadyToInstallMarkerBeforeQuitAndInstall,
  shouldClearReadyToInstallOnStaleDownload,
  type ReadyToInstallMarker,
} from "./update-ready-state.js";
import { handleNodeRequest } from "./node-request.js";
import { handleGrpcInvoke } from "./grpc-request.js";
import { cancelInFlightRequest } from "./in-flight-request.js";
import {
  handleGrpcStreamOpen,
  handleGrpcStreamSend,
  handleGrpcStreamEnd,
  handleGrpcStreamCancel,
} from "./grpc-stream.js";
import {
  handleGrpcServerStreamStart,
  handleGrpcServerStreamCancel,
} from "./grpc-server-stream.js";
import {
  handleGrpcBidiStreamOpen,
  handleGrpcBidiStreamSend,
  handleGrpcBidiStreamEnd,
  handleGrpcBidiStreamCancel,
} from "./grpc-bidi-stream.js";
import {
  clearBackendSessionCookie,
  hasBackendSessionCookie,
  setBackendSessionCookie,
  syncBackendSetCookie
} from "./session.js";
import {
  migrateUnsetAuthMode,
  nextAuthMode,
  resolveStartupPath,
  type DesktopAuthMode,
} from "./startup-route.js";
import {
  extractDeepLinkFromArgv,
  getProtocolRegistrationArgs,
  isDesktopLogoutUrl,
  parseDesktopLogoutReturnTo,
  getOAuthScheme,
  isAnyOAuthDeepLink,
  DESKTOP_LOGIN_PATH,
  DESKTOP_WORKSPACE_PATH,
} from "./deep-link-utils.js";
import {
  createAuthHandoff,
  isAuthCallbackUrl,
  type OpenAuthWindowResult,
} from "./auth-handoff.js";
import { getAppIcon, resolveAppIconPath } from "./appIcon.js";
import { startSidecar, stopSidecar, getSidecarBaseUrl, getSidecarBinaryPath } from "./sidecar-spawn.js";
import { loadWorkspaceProtosIntoSidecar } from "./sidecar-protos.js";
import {
  getEnvironmentSecrets,
  saveEnvironmentSecrets,
  mergeEnvironmentSecrets,
  listEnvironmentSecretKeys,
} from "./secrets-store.js";
import {
  getLastResponse,
  saveLastResponse,
  deleteLastResponse,
} from "./last-response-store.js";
import {
  ensureGuestWorkspace,
  saveLocalCollection,
  missingProtoDependencies,
  cleanProtoCompileError,
  deleteLocalCollection,
  writeLocalRequest,
  deleteLocalRequest,
  listLocalEnvironments,
  saveLocalEnvironment,
  deleteLocalEnvironment,
  copyProtoIntoCollectionWorkspace,
  writeGuestProtosScoped,
  listGuestProtosScoped,
  deleteGuestProtoScoped,
  loadSidecarProtosForCollection,
  validateGuestProtoFiles,
  readGlobalProtosAt,
  readCollectionProtosAt,
  recomputeGuestCollectionStats,
  recomputeAllGuestCollectionStats,
  listLocalCollections,
  OWLPOST_DIR,
  type LocalCollectionFile,
} from "./local-workspace.js";
import { syncActiveEnvironmentForMCP } from "./mcp-env-bridge.js";
import { getMcpSetup } from "./mcp-config.js";
import {
  createNodeCliInstallHost,
  getCliInstallStatus,
  installCli,
  refreshCliInstall,
  repairCli,
  uninstallCli,
  type CliInstallPlatform,
} from "./cli-install.js";
import {
  inspectFixtureDirectory,
  resolveFixtureProtoPaths,
  protoFoldersInSameRepo,
  writeFixtureExport,
} from "./fixture-export.js";

// Dev `electron .` uses the same product name as packaged builds, so userData and
// single-instance locks collide with /Applications/Owlpost.app. Use an isolated profile.
if (!app.isPackaged) {
  app.setPath("userData", path.join(app.getPath("userData"), "electron-dev"));
}

// TS 5.9+ does not surface TypedEmitter `.on()` on AppUpdater's mixin base class.
type AutoUpdaterWithEvents = typeof autoUpdater & {
  on(event: "error", listener: (error: Error, message?: string) => void): void;
  on(event: "checking-for-update", listener: () => void): void;
  on(event: "update-available", listener: (info: UpdateInfo) => void): void;
  on(event: "update-not-available", listener: (info: UpdateInfo) => void): void;
  on(event: "download-progress", listener: (info: ProgressInfo) => void): void;
  on(event: "update-downloaded", listener: (event: UpdateDownloadedEvent) => void): void;
};
const autoUpdaterEvents = autoUpdater as AutoUpdaterWithEvents;

let win: BrowserWindow | null = null;
/** Signed-in / local-only sessions open the workspace; everyone else starts on the login screen. */
let initialAppPath: string = DESKTOP_LOGIN_PATH;
let ipcHandlersRegistered = false;
let coreDesktopIpcHandlersRegistered = false;
let updaterIpcHandlersRegistered = false;
let autoUpdaterWired = false;
let autoUpdaterReady = false;
let pendingUpdateCheckRequested = false;
/** Original source of the check queued before autoUpdater was ready (manual preferred). */
let pendingUpdateCheckSource: string | null = null;

// Debounce update checks to avoid duplicates when multiple close/quit events fire
let lastUpdateCheckTimestamp = 0;
const UPDATE_CHECK_DEBOUNCE_MS = 30_000; // 30 seconds

// Periodic update checks while the app is running (like Cursor/VS Code)
const UPDATE_PERIODIC_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
let periodicUpdateInterval: ReturnType<typeof setInterval> | null = null;

// Silent retry / toast policy for sleep-wake and network flaps (see UPDATE_RETRY.md)
const updateRetryController = new UpdateRetryController();
let flapRetryCount = 0;
let dnsRetryCount = 0;
let updateErrorToastShown = false;
let updateReadyToInstall = false;
let pendingDelayedUpdateCheckTimer: ReturnType<typeof setTimeout> | null = null;
/** Source of the pending delayed check; used to refund transient-retry budget if superseded. */
let pendingDelayedUpdateCheckSource: string | null = null;
/** Tier whose budget was consumed when scheduling a pending transient-retry. */
let pendingTransientRetryTier: "flap" | "dns" | null = null;
let powerMonitorUpdateChecksWired = false;
let lastHandledUpdaterErrorAt = 0;
const OS_RESUME_UPDATE_DELAY_MS = 3000;

function clearPendingDelayedUpdateCheck(): void {
  if (pendingDelayedUpdateCheckTimer) {
    // Refund budget for an unfired silent retry; resume/unlock shares this timer.
    const next = refundSupersededTransientRetry(
      pendingDelayedUpdateCheckSource,
      pendingTransientRetryTier,
      flapRetryCount,
      dnsRetryCount,
    );
    if (next.flapRetryCount !== flapRetryCount || next.dnsRetryCount !== dnsRetryCount) {
      log.info("[UPDATE] Refunding transient-retry budget after superseded delayed check", {
        pendingSource: pendingDelayedUpdateCheckSource,
        pendingTier: pendingTransientRetryTier,
        flapRetryCount: next.flapRetryCount,
        dnsRetryCount: next.dnsRetryCount,
      });
    }
    flapRetryCount = next.flapRetryCount;
    dnsRetryCount = next.dnsRetryCount;
    clearTimeout(pendingDelayedUpdateCheckTimer);
    pendingDelayedUpdateCheckTimer = null;
  }
  pendingDelayedUpdateCheckSource = null;
  pendingTransientRetryTier = null;
}

function resetUpdateErrorEpisode(reason: UpdateEpisodeResetReason = "manual-check"): void {
  updateRetryController.resetEpisode();
  const next = resetUpdateErrorEpisodeState();
  flapRetryCount = next.flapRetryCount;
  dnsRetryCount = next.dnsRetryCount;
  updateErrorToastShown = next.updateErrorToastShown;
  lastHandledUpdaterErrorAt = next.lastHandledUpdaterErrorAt;
  if (shouldClearPendingDelayedCheckOnEpisodeReset(reason)) {
    clearPendingDelayedUpdateCheck();
  } else {
    // Keep the scheduled check, but drop budget ownership — counters were reset.
    pendingTransientRetryTier = null;
  }
}

function scheduleDelayedUpdateCheck(
  source: string,
  delayMs: number,
  bypassDebounce = false,
  consumedRetryTier?: "flap" | "dns",
): void {
  clearPendingDelayedUpdateCheck();
  pendingDelayedUpdateCheckSource = source;
  pendingTransientRetryTier =
    source === "transient-retry" && consumedRetryTier ? consumedRetryTier : null;
  pendingDelayedUpdateCheckTimer = setTimeout(() => {
    // Timer fired — do not refund; clear metadata without going through clearPending.
    pendingDelayedUpdateCheckTimer = null;
    pendingDelayedUpdateCheckSource = null;
    pendingTransientRetryTier = null;
    triggerUpdateCheckDebounced(source, bypassDebounce);
  }, delayMs);
  log.info(`[UPDATE] Scheduled delayed update check (${source}) in ${delayMs}ms`);
}

function emitUpdateErrorToast(tier: UpdateErrorTier, rawMessage: string): void {
  if (updateReadyToInstall) {
    log.info("[UPDATE] Suppressing update-error toast — update already ready to install", {
      tier,
      error: rawMessage.substring(0, 200),
    });
    return;
  }
  if (updateErrorToastShown) {
    log.info("[UPDATE] Suppressing update-error toast — already shown this episode", {
      tier,
      error: rawMessage.substring(0, 200),
    });
    return;
  }
  updateErrorToastShown = true;
  const canned = cannedMessageForTier(tier);
  win?.webContents.send("update-error", canned);
  win?.webContents.send("dh:track-event", "desktop_update_error", {
    error_message: (rawMessage || "").substring(0, 200),
    error_tier: tier,
    app_version: app.getVersion(),
    event_category: "Desktop",
  });
}

function handleAutoUpdaterFailure(rawMessage: unknown, source: string): void {
  const message = String(rawMessage || "Unknown update error");
  const now = Date.now();
  // Message-agnostic: the same failure often arrives via error event + promise.catch
  // with slightly different strings; exact-match dedupe would double-count retries.
  if (shouldIgnoreDuplicateUpdaterError(now, lastHandledUpdaterErrorAt, UPDATER_ERROR_DEDUPE_MS)) {
    log.debug(`[UPDATE] Ignoring duplicate updater error within ${UPDATER_ERROR_DEDUPE_MS}ms`, {
      source,
      error: message.substring(0, 200),
    });
    return;
  }
  lastHandledUpdaterErrorAt = now;

  // Prefer origin/dev episode counters so superseded-retry refund in
  // clearPendingDelayedUpdateCheck stays authoritative. UpdateRetryController is
  // still wired for resetEpisode + markReadyToInstall lifecycle.
  const tier = classifyUpdateNetworkError(message);
  log.error("[UPDATE] autoUpdater failure", { source, tier, error: message.substring(0, 300) });

  if (updateReadyToInstall) {
    log.info("[UPDATE] Update already ready to install — skipping retry/toast for failure", { source, tier });
    return;
  }

  if (tier === "flap" || tier === "dns") {
    const max = getMaxRetries(tier);
    const current = tier === "flap" ? flapRetryCount : dnsRetryCount;
    if (current < max) {
      const delay = getRetryDelayMs(tier, current);
      if (tier === "flap") flapRetryCount += 1;
      else dnsRetryCount += 1;
      log.info("[UPDATE] Silent retry for transient updater error", {
        tier,
        attempt: current + 1,
        max,
        delayMs: delay,
        source,
      });
      scheduleDelayedUpdateCheck("transient-retry", delay, true, tier);
      return;
    }
  }

  emitUpdateErrorToast(tier, message);
}

function wirePowerMonitorUpdateChecks(): void {
  if (powerMonitorUpdateChecksWired) return;
  powerMonitorUpdateChecksWired = true;

  powerMonitor.on("resume", () => {
    log.info("[UPDATE] System resume — scheduling update check");
    // Bypass debounce: a failed pre-sleep check may have just stamped lastUpdateCheckTimestamp.
    // Replacing a pending transient-retry refunds that attempt's budget in clearPending.
    scheduleDelayedUpdateCheck("os-resume", OS_RESUME_UPDATE_DELAY_MS, true);
  });

  if (process.platform === "darwin" || process.platform === "win32") {
    powerMonitor.on("unlock-screen", () => {
      log.info("[UPDATE] Screen unlock — scheduling update check");
      scheduleDelayedUpdateCheck("os-unlock", OS_RESUME_UPDATE_DELAY_MS, true);
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Theme Settings Persistence (for smooth window startup without white flash)
// ─────────────────────────────────────────────────────────────────────────────

type ThemeMode = 'light' | 'dark' | 'system' | 'sky-sand' | 'sky-ember';

interface DesktopSettings {
  theme: ThemeMode;
  variablesPanelCollapsed?: boolean;
  variablesPanelCollapsedByUser?: Record<string, boolean>;
  sidebarCollapsed?: boolean;
  sidebarWidth?: number;
  localExec?: boolean;
  authMode?: DesktopAuthMode;
  /** True once we have decided whether to migrate a pre-authMode install. */
  authPromptInitialized?: boolean;
}

const DEFAULT_SETTINGS: DesktopSettings = { theme: 'dark' };
const DESKTOP_SETTINGS_FLUSH_DELAY_MS = 200;
let desktopSettingsCache: DesktopSettings | null = null;
let desktopSettingsFlushTimer: ReturnType<typeof setTimeout> | null = null;

// Background colors matching CSS tokens in frontend/src/index.css
// Light: --bg: 255 255 255 → #ffffff
// Dark:  --bg: 17 20 24    → #111418
const THEME_BACKGROUNDS: Record<ThemeMode | 'resolved-dark' | 'resolved-light', string> = {
  dark: '#111418',
  light: '#ffffff',
  system: '#111418', // Fallback, will be resolved dynamically
  'sky-sand': '#ffffff',
  'sky-ember': '#13110f',
  'resolved-dark': '#111418',
  'resolved-light': '#ffffff',
};

// Titlebar overlay icon colors (Windows/Linux) tuned to match our theme tokens.
// Light symbols on dark background; dark symbols on light background.
const TITLEBAR_SYMBOL_COLORS = {
  dark: '#e6edf3',
  light: '#111827',
} as const;

const TITLEBAR_OVERLAY_HEIGHT_PX = 44;
// macOS traffic lights are positioned relative to the window content area.
// With a custom titlebar/header, we align them vertically to the header height.
const MAC_TRAFFIC_LIGHT_Y_PX = 14;

function getTitlebarSymbolColorForBackground(backgroundColor: string): string {
  const normalized = String(backgroundColor || '').toLowerCase();
  if (normalized === THEME_BACKGROUNDS['resolved-light'] || normalized === THEME_BACKGROUNDS['sky-sand']) {
    return TITLEBAR_SYMBOL_COLORS.light;
  }
  return TITLEBAR_SYMBOL_COLORS.dark;
}

function applyThemeToWindow(targetWin: BrowserWindow | null): void {
  if (!targetWin) return;
  const bg = getBackgroundColorForTheme();
  try {
    targetWin.setBackgroundColor(bg);
  } catch (err) {
    log.warn('[WINDOW] Failed to setBackgroundColor', { error: (err as any)?.message });
  }
  if (process.platform !== 'darwin') {
    try {
      targetWin.setTitleBarOverlay({
        color: bg,
        symbolColor: getTitlebarSymbolColorForBackground(bg),
        height: TITLEBAR_OVERLAY_HEIGHT_PX,
      });
    } catch (err) {
      // Older Electron or unsupported platform; ignore.
      log.debug('[WINDOW] setTitleBarOverlay not supported', { error: (err as any)?.message });
    }
  }
}

function getSettingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

const RESERVED_SETTINGS_OBJECT_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function isSafeSettingsObjectKey(input: unknown): input is string {
  return typeof input === 'string' && input.length > 0 && !RESERVED_SETTINGS_OBJECT_KEYS.has(input);
}

function normalizeCollapsedByUserMap(input: unknown): Record<string, boolean> {
  const out = Object.create(null) as Record<string, boolean>;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (isSafeSettingsObjectKey(key) && typeof value === 'boolean') {
      out[key] = value;
    }
  }
  return out;
}

function readDesktopSettingsFromDisk(): DesktopSettings {
  try {
    const settingsPath = getSettingsPath();
    if (fs.existsSync(settingsPath)) {
      const raw = fs.readFileSync(settingsPath, 'utf-8');
      const parsed = JSON.parse(raw);
      const out: DesktopSettings = { ...DEFAULT_SETTINGS };
      if (parsed && typeof parsed.theme === 'string' && ['light', 'dark', 'system', 'sky-sand', 'sky-ember'].includes(parsed.theme)) {
        out.theme = parsed.theme as ThemeMode;
      }
      if (parsed && typeof parsed.variablesPanelCollapsed === 'boolean') {
        out.variablesPanelCollapsed = parsed.variablesPanelCollapsed;
      }
      if (parsed && parsed.variablesPanelCollapsedByUser && typeof parsed.variablesPanelCollapsedByUser === 'object' && !Array.isArray(parsed.variablesPanelCollapsedByUser)) {
        const byUser = normalizeCollapsedByUserMap(parsed.variablesPanelCollapsedByUser);
        out.variablesPanelCollapsedByUser = byUser;
      }
      if (parsed && typeof parsed.sidebarCollapsed === 'boolean') {
        out.sidebarCollapsed = parsed.sidebarCollapsed;
      }
      if (parsed && typeof parsed.sidebarWidth === 'number' && parsed.sidebarWidth >= 200 && parsed.sidebarWidth <= 600) {
        out.sidebarWidth = parsed.sidebarWidth;
      }
      if (parsed && typeof parsed.localExec === 'boolean') {
        out.localExec = parsed.localExec;
      }
      if (parsed && (parsed.authMode === 'cloud' || parsed.authMode === 'local')) {
        out.authMode = parsed.authMode;
      }
      if (parsed && typeof parsed.authPromptInitialized === 'boolean') {
        out.authPromptInitialized = parsed.authPromptInitialized;
      }
      return out;
    }
  } catch (err) {
    log.warn('[SETTINGS] Failed to read settings.json:', err);
  }
  return { ...DEFAULT_SETTINGS };
}

function writeDesktopSettingsToDisk(settings: DesktopSettings): boolean {
  try {
    const settingsPath = getSettingsPath();
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf-8');
    log.info('[SETTINGS] Saved settings:', settings);
    return true;
  } catch (err) {
    log.error('[SETTINGS] Failed to write settings.json:', err);
    return false;
  }
}

function getDesktopSettingsCached(): DesktopSettings {
  if (!desktopSettingsCache) {
    desktopSettingsCache = readDesktopSettingsFromDisk();
  }
  return desktopSettingsCache;
}

function flushDesktopSettingsNow(): boolean {
  if (desktopSettingsFlushTimer) {
    clearTimeout(desktopSettingsFlushTimer);
    desktopSettingsFlushTimer = null;
  }
  if (!desktopSettingsCache) return true;
  return writeDesktopSettingsToDisk(desktopSettingsCache);
}

function scheduleDesktopSettingsFlush(): void {
  if (desktopSettingsFlushTimer) return;
  desktopSettingsFlushTimer = setTimeout(() => {
    desktopSettingsFlushTimer = null;
    if (!desktopSettingsCache) return;
    const ok = writeDesktopSettingsToDisk(desktopSettingsCache);
    if (!ok) {
      // Flushing settings is non-critical; failure is logged in writer.
    }
  }, DESKTOP_SETTINGS_FLUSH_DELAY_MS);
}

function readDesktopSettings(): DesktopSettings {
  const settings = getDesktopSettingsCached();
  return {
    ...settings,
    variablesPanelCollapsedByUser: settings.variablesPanelCollapsedByUser
      ? normalizeCollapsedByUserMap(settings.variablesPanelCollapsedByUser)
      : undefined,
  };
}

function writeDesktopSettings(settings: DesktopSettings): boolean {
  desktopSettingsCache = {
    ...settings,
    variablesPanelCollapsedByUser: settings.variablesPanelCollapsedByUser
      ? normalizeCollapsedByUserMap(settings.variablesPanelCollapsedByUser)
      : undefined,
  };
  scheduleDesktopSettingsFlush();
  // We report success for queuing the update; disk write is debounced.
  return true;
}

function getStoredAuthMode(): DesktopAuthMode | undefined {
  return readDesktopSettings().authMode;
}

/** Pass `undefined` to forget the choice, which re-shows the welcome screen. */
function setStoredAuthMode(mode: DesktopAuthMode | undefined): boolean {
  const settings = readDesktopSettings();
  if (settings.authMode === mode) return true;
  settings.authMode = mode;
  log.info('[SETTINGS] Auth mode set to:', mode ?? 'unset');
  return writeDesktopSettings(settings);
}

function isAuthPromptInitialized(): boolean {
  return readDesktopSettings().authPromptInitialized === true;
}

function markAuthPromptInitialized(): boolean {
  const settings = readDesktopSettings();
  if (settings.authPromptInitialized === true) return true;
  settings.authPromptInitialized = true;
  return writeDesktopSettings(settings);
}

function getBackgroundColorForTheme(): string {
  const settings = readDesktopSettings();
  const theme = settings.theme;

  if (theme === 'system') {
    // Use Electron's nativeTheme to check system preference
    const isDark = nativeTheme.shouldUseDarkColors;
    log.info('[SETTINGS] System theme detected:', isDark ? 'dark' : 'light');
    return isDark ? THEME_BACKGROUNDS['resolved-dark'] : THEME_BACKGROUNDS['resolved-light'];
  }

  return THEME_BACKGROUNDS[theme] || THEME_BACKGROUNDS.dark;
}

// ─────────────────────────────────────────────────────────────────────────────
// Dev/Prod URL Helper (ensures OAuth callbacks use dev server in dev mode)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns the correct frontend URL for a given path, using the Vite dev server
 * when in development mode or the app:// protocol in production.
 */
function getFrontendUrl(pathSuffix: string = '/'): string {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    const normalizedDevUrl = devUrl.endsWith('/') ? devUrl.slice(0, -1) : devUrl;
    return pathSuffix === '/' ? devUrl : `${normalizedDevUrl}${pathSuffix}`;
  }
  return pathSuffix === '/' ? 'app://index.html' : `app://index.html${pathSuffix}`;
}

type RendererLogLevel = "info" | "warn" | "error";

type QueuedRendererLog = {
  level: RendererLogLevel;
  message: string;
  data?: Record<string, unknown>;
};

let rendererReady = false;
const pendingRendererLogs: QueuedRendererLog[] = [];
type SessionChangePayload = { authenticated: boolean };
const pendingSessionEvents: SessionChangePayload[] = [];
let backendBaseCache: string | null = null;

async function resolveInitialPath(): Promise<string> {
  let authMode: DesktopAuthMode | undefined;
  try {
    authMode = getStoredAuthMode();
    const hasSessionCookie = await hasBackendSessionCookie();

    const migrated = migrateUnsetAuthMode({
      authMode,
      alreadyInitialized: isAuthPromptInitialized(),
    });
    if (migrated.authMode !== authMode) {
      setStoredAuthMode(migrated.authMode);
      authMode = migrated.authMode;
    }
    if (migrated.markInitialized) {
      markAuthPromptInitialized();
    }

    // Self-heal settings for users who signed in before authMode existed.
    if (hasSessionCookie && authMode !== 'cloud') {
      setStoredAuthMode('cloud');
      authMode = 'cloud';
    }

    const initialPath = resolveStartupPath({ hasSessionCookie, authMode });
    log.info('[STARTUP] initialAppPath selected:', initialPath);
    emitRendererLog('info', '[STARTUP] Resolved initial path', {
      initialPath,
      hasSessionCookie,
      authMode: authMode ?? 'unset',
    });
    return initialPath;
  } catch (err: any) {
    log.error('[STARTUP] Failed to resolve initial path:', err?.message);
    // Only a confirmed local-only choice justifies skipping the welcome screen.
    const fallback = authMode === 'local' ? DESKTOP_WORKSPACE_PATH : DESKTOP_LOGIN_PATH;
    emitRendererLog('error', '[STARTUP] Failed to resolve initial path', {
      error: err?.message,
      fallback,
    });
    return fallback;
  }
}

function flushRendererLogs(target?: WebContents) {
  const webContents =
    target ||
    ((win && !win.isDestroyed() ? win.webContents : undefined) ??
      BrowserWindow.getAllWindows()[0]?.webContents);

  if (!webContents || webContents.isDestroyed()) {
    return;
  }

  while (pendingRendererLogs.length > 0) {
    const logEntry = pendingRendererLogs.shift()!;
    webContents.send("log", logEntry);
  }
}

function flushSessionEvents(target?: WebContents) {
  const webContents =
    target ||
    ((win && !win.isDestroyed() ? win.webContents : undefined) ??
      BrowserWindow.getAllWindows()[0]?.webContents);

  if (!webContents || webContents.isDestroyed()) {
    return;
  }

  while (pendingSessionEvents.length > 0) {
    const payload = pendingSessionEvents.shift()!;
    webContents.send("dh:session-changed", payload);
  }
}

ipcMain.on('dh:renderer-ready', (event) => {
  rendererReady = true;
  flushRendererLogs(event.sender);
  flushSessionEvents(event.sender);
});

function emitRendererLog(level: RendererLogLevel, message: string, data?: Record<string, unknown>) {
  const target =
    (win && !win.isDestroyed() ? win : BrowserWindow.getAllWindows()[0]) || null;

  if (!target || target.isDestroyed() || !rendererReady) {
    pendingRendererLogs.push({ level, message, data });
    return;
  }

  target.webContents.send("log", {
    level,
    message,
    data,
  });
}

function emitRendererSessionChanged(authenticated: boolean) {
  // Remember how the user reached the workspace so the next launch can skip the
  // welcome screen.
  setStoredAuthMode(nextAuthMode(authenticated, getStoredAuthMode()));

  const target =
    (win && !win.isDestroyed() ? win : BrowserWindow.getAllWindows()[0]) || null;

  if (!target || target.isDestroyed() || !rendererReady) {
    pendingSessionEvents.push({ authenticated });
    return;
  }

  target.webContents.send("dh:session-changed", { authenticated });
}

// Google OAuth relies on third-party cookies. Modern Chromium blocks them via
// the SameSite defaults, so disable those flags globally for the desktop app.
app.commandLine.appendSwitch(
  "disable-features",
  [
    "SameSiteByDefaultCookies",
    "CookiesWithoutSameSiteMustBeSecure",
    "BlockInsecurePrivateNetworkRequests"
  ].join(",")
);

// Use a modern Chrome user agent so Google treats this webview like a normal browser.
const DESKTOP_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 13_6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
app.userAgentFallback = DESKTOP_USER_AGENT;

const STATIC_ASSET_EXTENSIONS = new Set([
  ".html",
  ".js",
  ".mjs",
  ".cjs",
  ".css",
  ".json",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".ico",
  ".webp",
  ".avif",
  ".bmp",
  ".txt",
  ".map",
  ".webmanifest",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".wasm"
]);

// ---- Utility: Simple semver comparison ----
/**
 * Compare two semantic version strings
 * Returns: 1 if a > b, -1 if a < b, 0 if equal
 * Handles prerelease tags (e.g., 0.1.44-dev vs 0.1.43-dev)
 */
function compareVersions(a: string, b: string): number {
  // Remove 'v' prefix if present
  a = a.replace(/^v/, '');
  b = b.replace(/^v/, '');
  
  // Split into [base, prerelease]
  const splitA = a.split('-');
  const splitB = b.split('-');
  const baseA = splitA[0].split('.').map(Number);
  const baseB = splitB[0].split('.').map(Number);
  
  // Compare base version (major.minor.patch)
  for (let i = 0; i < Math.max(baseA.length, baseB.length); i++) {
    const numA = baseA[i] || 0;
    const numB = baseB[i] || 0;
    if (numA > numB) return 1;
    if (numA < numB) return -1;
  }
  
  // Base versions are equal, check prerelease
  const preA = splitA[1] || '';
  const preB = splitB[1] || '';
  
  // No prerelease = stable = higher than prerelease
  if (!preA && preB) return 1;
  if (preA && !preB) return -1;
  if (!preA && !preB) return 0;
  
  // Both have prerelease, compare alphabetically
  if (preA > preB) return 1;
  if (preA < preB) return -1;
  return 0;
}

function pendingUpdateMarkerPath(): string {
  return path.join(app.getPath("userData"), PENDING_UPDATE_MARKER_FILENAME);
}

function readyToInstallMarkerPath(): string {
  return path.join(app.getPath("userData"), "ready-to-install-update.json");
}

function readReadyToInstallMarker(): ReadyToInstallMarker | null {
  const markerPath = readyToInstallMarkerPath();
  if (!fs.existsSync(markerPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(markerPath, "utf-8")) as unknown;
    return parseReadyToInstallMarker(raw);
  } catch (e) {
    log.warn("[UPDATE] Failed to read ready-to-install marker", e);
    return null;
  }
}

function writeReadyToInstallMarker(info: { version: string; releaseNotes?: string }): void {
  const marker: ReadyToInstallMarker = {
    version: info.version,
    releaseNotes: info.releaseNotes,
    savedAt: Date.now(),
  };
  try {
    fs.writeFileSync(readyToInstallMarkerPath(), JSON.stringify(marker, null, 2));
  } catch (e) {
    log.warn("[UPDATE] Failed to persist ready-to-install marker", e);
  }
}

function clearReadyToInstallMarker(): void {
  const markerPath = readyToInstallMarkerPath();
  try {
    if (fs.existsSync(markerPath)) {
      fs.unlinkSync(markerPath);
    }
  } catch (e) {
    log.warn("[UPDATE] Failed to clear ready-to-install marker", e);
  }
}

/**
 * Restore `updateReadyToInstall` after restart when a newer update was already
 * downloaded, or clear stale cache/marker once that version is installed.
 */
function restoreUpdateReadyStateOnStartup(currentVersion: string): void {
  const fromUpdater = getCachedUpdateVersionFromUpdater(autoUpdater as any);
  const fromDisk = readReadyToInstallMarker();
  const cachedVersion = pickPreferredCachedUpdateVersion(
    fromUpdater,
    fromDisk?.version,
    compareVersions,
  );
  const action = resolveStartupUpdateReadyAction(currentVersion, cachedVersion, compareVersions);

  if (action === "restore" && cachedVersion) {
    updateReadyToInstall = true;
    updateRetryController.markReadyToInstall();
    // Notes must match the preferred version — never reuse an older disk marker's notes.
    const updaterNotes =
      fromUpdater === cachedVersion
        ? normalizeReleaseNotes((autoUpdater as any).updateInfo?.releaseNotes)
        : undefined;
    const releaseNotes = releaseNotesForRestoredUpdate(
      cachedVersion,
      fromDisk,
      updaterNotes || undefined,
    );
    // Keep disk marker in sync so later cold starts still restore without a check.
    if (!fromDisk || fromDisk.version !== cachedVersion) {
      writeReadyToInstallMarker({
        version: cachedVersion,
        releaseNotes,
      });
    }
    const source =
      fromDisk?.version === cachedVersion
        ? fromUpdater === cachedVersion
          ? "both"
          : "disk-marker"
        : "autoUpdater";
    log.info("[UPDATE] Restored updateReadyToInstall — pending update already downloaded", {
      currentVersion,
      pendingVersion: cachedVersion,
      source,
    });
    // Mirror the live update-downloaded path so Install Now / Settings reflect the pending update.
    // Send now and once more shortly after so subscriptions that attach post-loadURL still receive it.
    const notifyPayload = buildRestoredUpdateDownloadedPayload(
      cachedVersion,
      releaseNotes,
    );
    const sendRestoredNotify = () => {
      if (!updateReadyToInstall) return;
      if (!win || win.isDestroyed()) return;
      win.webContents.send("update-downloaded", notifyPayload);
      log.info("[UPDATE] Sent update-downloaded for restored ready-to-install", {
        version: notifyPayload.version,
      });
    };
    sendRestoredNotify();
    setTimeout(sendRestoredNotify, 1500);
    return;
  }

  if (action === "clear-stale") {
    log.info("[UPDATE] Clearing stale ready-to-install state — already on version", {
      currentVersion,
      cachedVersion,
    });
    clearReadyToInstallMarker();
    try {
      if ((autoUpdater as any).updateInfo) {
        (autoUpdater as any).updateInfo = null;
      }
      if ((autoUpdater as any).updateInfoAndProvider) {
        (autoUpdater as any).updateInfoAndProvider = null;
      }
    } catch (e) {
      log.debug("[UPDATE] Could not clear autoUpdater cached update info", e);
    }
  }
}


function readPendingUpdateMarker(pendingUpdatePath: string): PendingUpdateMarkerV2 | null {
  if (!fs.existsSync(pendingUpdatePath)) {
    return null;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(pendingUpdatePath, "utf-8")) as unknown;
    const parsed = parsePendingUpdateMarker(raw);
    if (parsed.ok) {
      return parsed.marker;
    }
    log.warn("[AUTO-UPDATE] Found corrupt pending update marker; clearing.", {});
    fs.unlinkSync(pendingUpdatePath);
    return null;
  } catch (err: any) {
    log.warn("[AUTO-UPDATE] Failed to parse pending update marker; clearing.", { error: err?.message });
    try {
      fs.unlinkSync(pendingUpdatePath);
    } catch {}
    return null;
  }
}

// ---- Enhanced auto-update wiring (user-controlled) ----
log.initialize();
autoUpdater.logger = log;
autoUpdater.autoDownload = true; // enables differential (blockmap) updates when available

function inferChannelFromVersion(versionRaw: string): "dev" | "test" | "prod" {
  const v = String(versionRaw || "").trim().toLowerCase();
  if (v.includes("-dev")) return "dev";
  if (v.includes("-test")) return "test";
  // Default stable builds (no suffix) to prod
  return "prod";
}

function resolveUpdateChannel(): "dev" | "test" | "prod" {
  const raw = String(process.env.DH_CHANNEL || "").trim().toLowerCase();
  if (raw === "dev" || raw === "test" || raw === "prod") return raw;
  // If env is missing/invalid, infer from app version.
  // This prevents packaged prod builds from accidentally defaulting to dev.
  return inferChannelFromVersion(app.getVersion());
}

// Self-test version comparison on startup (dev only)
if (process.env.NODE_ENV !== 'production') {
  log.info("=== Version Comparison Self-Test ===");
  const tests = [
    { a: "0.1.44-dev", b: "0.1.43-dev", expected: 1, desc: "0.1.44-dev > 0.1.43-dev" },
    { a: "0.1.43-dev", b: "0.1.44-dev", expected: -1, desc: "0.1.43-dev < 0.1.44-dev" },
    { a: "0.1.44-dev", b: "0.1.44-dev", expected: 0, desc: "0.1.44-dev = 0.1.44-dev" },
    { a: "0.2.0", b: "0.1.44-dev", expected: 1, desc: "0.2.0 > 0.1.44-dev (major bump)" },
    { a: "0.1.44", b: "0.1.44-dev", expected: 1, desc: "0.1.44 > 0.1.44-dev (stable > pre)" },
    { a: "v0.1.44-dev", b: "0.1.43-dev", expected: 1, desc: "v prefix handling" },
  ];
  
  tests.forEach(({ a, b, expected, desc }) => {
    const result = compareVersions(a, b);
    const pass = result === expected;
    log.info(`${pass ? '✓' : '✗'} ${desc}: ${result} (expected ${expected})`);
  });
  log.info("=== End Self-Test ===");
}

function assertAutoUpdaterReady(action: string): void {
  if (autoUpdaterReady) return;
  const err = new Error("Auto-updater is still initializing. Please retry in a few seconds.");
  log.warn("[AUTO-UPDATE] Renderer requested updater action before ready", { action });
  throw err;
}

function isAutoUpdateAllowedInCurrentRuntime(): boolean {
  const isDevelopment = process.env.NODE_ENV === 'development';
  const allowAutoUpdateEnv = (process.env.DH_ALLOW_AUTO_UPDATE || "").trim() === "1";
  return !isDevelopment || allowAutoUpdateEnv;
}

function desktopCliPlatform(): CliInstallPlatform {
  if (process.platform === "win32" || process.platform === "darwin") {
    return process.platform;
  }
  return "linux";
}

function desktopCliHost() {
  return createNodeCliInstallHost({
    platform: desktopCliPlatform(),
    homedir: os.homedir(),
    userDataDir: app.getPath("userData"),
    sidecarPath: getSidecarBinaryPath(),
    envPath: process.env.PATH ?? "",
    appPath: app.getAppPath(),
    execPath: app.getPath("exe"),
    isPackaged: app.isPackaged,
    appVersion: app.getVersion(),
  });
}

function registerCoreDesktopIpcHandlers(): void {
  if (coreDesktopIpcHandlersRegistered) return;

  // Runtime version helpers for renderer (avoid relying on build-time constants)
  ipcMain.handle("get-app-version", () => {
    return app.getVersion();
  });
  ipcMain.handle("is-update-newer", (_evt, version: string) => {
    try {
      return compareVersions(version, app.getVersion()) > 0;
    } catch {
      return false;
    }
  });

  ipcMain.handle("dh:open-external", async (_evt, url: string) => {
    try {
      const raw = String(url || "").trim();
      if (!raw) return false;
      // Allow only safe schemes
      const u = new URL(raw);
      const allowed = u.protocol === "https:" || u.protocol === "http:" || u.protocol === "mailto:";
      if (!allowed) {
        log.warn("[MENU] Blocked openExternal for disallowed protocol", { url: raw, protocol: u.protocol });
        return false;
      }
      await shell.openExternal(raw);
      return true;
    } catch (err: any) {
      log.error("[MENU] Failed to openExternal", { url, error: err?.message });
      return false;
    }
  });

  // Save theme preference to settings file (used for smooth window startup)
  ipcMain.handle("dh:save-theme-preference", (_evt, theme: string) => {
    const validThemes: ThemeMode[] = ['light', 'dark', 'system', 'sky-sand', 'sky-ember'];
    if (!validThemes.includes(theme as ThemeMode)) {
      log.warn('[SETTINGS] Invalid theme received:', theme);
      return false;
    }
    const settings = readDesktopSettings();
    settings.theme = theme as ThemeMode;
    const ok = writeDesktopSettings(settings);
    // Apply immediately so the titlebar/overlay matches the current theme without restart.
    if (ok) {
      applyThemeToWindow(win);
    }
    return ok;
  });

  // Get current stored theme preference
  ipcMain.handle("dh:get-theme-preference", () => {
    const settings = readDesktopSettings();
    return settings.theme;
  });

  // Variables panel collapsed state (persists across quit; renderer localStorage may not)
  ipcMain.handle("dh:get-variables-panel-collapsed", (_evt, userKey?: unknown) => {
    const settings = readDesktopSettings();
    if (isSafeSettingsObjectKey(userKey)) {
      return settings.variablesPanelCollapsedByUser?.[userKey] === true;
    }
    return settings.variablesPanelCollapsed === true;
  });
  ipcMain.handle("dh:save-variables-panel-collapsed", (_evt, collapsed: unknown, userKey?: unknown) => {
    if (typeof collapsed !== 'boolean') return false;
    const settings = readDesktopSettings();
    if (isSafeSettingsObjectKey(userKey)) {
      const byUser = normalizeCollapsedByUserMap(settings.variablesPanelCollapsedByUser);
      byUser[userKey] = collapsed;
      settings.variablesPanelCollapsedByUser = byUser;
    } else if (typeof userKey === 'string' && userKey.length > 0) {
      log.warn('[SETTINGS] Rejected unsafe variables panel user key', { userKey });
      return false;
    } else {
      settings.variablesPanelCollapsed = collapsed;
    }
    return writeDesktopSettings(settings);
  });

  // Sidebar layout state
  ipcMain.handle("dh:get-sidebar-collapsed", () => {
    return readDesktopSettings().sidebarCollapsed === true;
  });
  ipcMain.handle("dh:save-sidebar-collapsed", (_evt, collapsed: unknown) => {
    if (typeof collapsed !== 'boolean') return false;
    const settings = readDesktopSettings();
    settings.sidebarCollapsed = collapsed;
    return writeDesktopSettings(settings);
  });
  ipcMain.handle("dh:get-sidebar-width", () => {
    return readDesktopSettings().sidebarWidth ?? 320;
  });
  ipcMain.handle("dh:save-sidebar-width", (_evt, width: number) => {
    if (typeof width !== 'number' || !Number.isFinite(width) || width < 200 || width > 600) return false;
    const settings = readDesktopSettings();
    settings.sidebarWidth = width;
    return writeDesktopSettings(settings);
  });

  // Local exec preference (desktop-only: route requests through Electron main process)
  ipcMain.handle("dh:get-local-exec", () => {
    const v = readDesktopSettings().localExec;
    return v === undefined ? true : v;
  });
  ipcMain.handle("dh:save-local-exec", (_evt, enabled: unknown) => {
    if (typeof enabled !== 'boolean') return false;
    const settings = readDesktopSettings();
    settings.localExec = enabled;
    return writeDesktopSettings(settings);
  });

  // Welcome-screen choice: 'cloud' (signed in), 'local' (skipped), null (never asked)
  ipcMain.handle("dh:get-auth-mode", () => getStoredAuthMode() ?? null);
  ipcMain.handle("dh:save-auth-mode", (_evt, mode: unknown) => {
    if (mode !== 'cloud' && mode !== 'local' && mode !== null && mode !== undefined) {
      log.warn('[SETTINGS] Rejected invalid auth mode', { mode });
      return false;
    }
    return setStoredAuthMode(mode ?? undefined);
  });

  ipcMain.handle("dh:secrets:get-environment", (_evt, ownerSub: unknown, envName: unknown) => {
    if (typeof ownerSub !== "string" || typeof envName !== "string") return {};
    return getEnvironmentSecrets(app.getPath("userData"), ownerSub, envName);
  });
  ipcMain.handle("dh:secrets:save-environment", (_evt, ownerSub: unknown, envName: unknown, variables: unknown) => {
    if (typeof ownerSub !== "string" || typeof envName !== "string" || !variables || typeof variables !== "object") {
      throw new Error("invalid secrets save payload");
    }
    saveEnvironmentSecrets(app.getPath("userData"), ownerSub, envName, variables as Record<string, string>);
    return true;
  });
  ipcMain.handle("dh:secrets:merge-environment", (_evt, ownerSub: unknown, envName: unknown, incoming: unknown) => {
    if (typeof ownerSub !== "string" || typeof envName !== "string" || !incoming || typeof incoming !== "object") {
      throw new Error("invalid secrets merge payload");
    }
    return mergeEnvironmentSecrets(app.getPath("userData"), ownerSub, envName, incoming as Record<string, string>);
  });
  ipcMain.handle("dh:secrets:list-keys", (_evt, ownerSub: unknown, envName: unknown) => {
    if (typeof ownerSub !== "string" || typeof envName !== "string") return [];
    return listEnvironmentSecretKeys(app.getPath("userData"), ownerSub, envName);
  });

  ipcMain.handle("dh:sync-mcp-env-bridge", (_evt, payload: unknown) => {
    if (!payload || typeof payload !== "object") {
      throw new Error("invalid MCP env bridge payload");
    }
    const p = payload as {
      ownerSub?: unknown;
      activeEnvironment?: unknown;
      variables?: unknown;
    };
    if (typeof p.ownerSub !== "string" || typeof p.activeEnvironment !== "string") {
      throw new Error("ownerSub and activeEnvironment are required");
    }
    if (!p.variables || typeof p.variables !== "object") {
      throw new Error("variables object is required");
    }
    syncActiveEnvironmentForMCP({
      owlPostDir: OWLPOST_DIR,
      userDataDir: app.getPath("userData"),
      ownerSub: p.ownerSub,
      activeEnvironment: p.activeEnvironment,
      variables: p.variables as Record<string, string>,
    });
    return true;
  });

  ipcMain.handle("dh:get-mcp-setup", () => getMcpSetup());

  ipcMain.handle("dh:cli-install:status", () => getCliInstallStatus(desktopCliHost()));
  ipcMain.handle("dh:cli-install:install", () => installCli(desktopCliHost()));
  ipcMain.handle("dh:cli-install:repair", () => repairCli(desktopCliHost()));
  ipcMain.handle("dh:cli-install:uninstall", () => uninstallCli(desktopCliHost()));

  ipcMain.handle("dh:last-response:get", (_evt, ownerSub: unknown, requestId: unknown) => {
    if (typeof ownerSub !== "string" || typeof requestId !== "string") return null;
    return getLastResponse(app.getPath("userData"), ownerSub, requestId);
  });
  ipcMain.handle("dh:last-response:save", (_evt, ownerSub: unknown, requestId: unknown, response: unknown) => {
    if (typeof ownerSub !== "string" || typeof requestId !== "string" || !response || typeof response !== "object") {
      throw new Error("invalid last-response save payload");
    }
    saveLastResponse(app.getPath("userData"), ownerSub, requestId, response as Record<string, unknown>);
    return true;
  });
  ipcMain.handle("dh:last-response:delete", (_evt, ownerSub: unknown, requestId: unknown) => {
    if (typeof ownerSub !== "string" || typeof requestId !== "string") return false;
    deleteLastResponse(app.getPath("userData"), ownerSub, requestId);
    return true;
  });

  // Check for pending release notes (shown after auto-update restart)
  ipcMain.handle("get-pending-release-notes", () => {
    try {
      const pendingUpdatePath = pendingUpdateMarkerPath();
      const marker = readPendingUpdateMarker(pendingUpdatePath);
      if (!marker) {
        return null;
      }

      const decision = decidePendingReleaseNotes(marker, app.getVersion());
      if (decision.action === "clear") {
        log.warn("[AUTO-UPDATE] Pending update marker cleared by policy", {
          reason: decision.reason,
          currentVersion: app.getVersion(),
          targetVersion: marker.targetVersion,
        });
        try {
          fs.unlinkSync(pendingUpdatePath);
        } catch {}
        return null;
      }

      // One-shot consumption: return once, then delete so it won't show on future launches
      try {
        fs.unlinkSync(pendingUpdatePath);
        log.info("[AUTO-UPDATE] Consumed pending release notes marker", {
          targetVersion: decision.marker.targetVersion,
        });
      } catch {}
      return decision.marker;
    } catch (err: any) {
      log.error('[AUTO-UPDATE] Failed to read pending update info:', err?.message);
    }
    return null;
  });

  // Clear pending release notes after modal is shown
  ipcMain.handle("clear-pending-release-notes", () => {
    try {
      const pendingUpdatePath = pendingUpdateMarkerPath();
      if (fs.existsSync(pendingUpdatePath)) {
        fs.unlinkSync(pendingUpdatePath);
        log.info('[AUTO-UPDATE] Cleared pending release notes');
        return true;
      }
    } catch (err: any) {
      log.error('[AUTO-UPDATE] Failed to clear pending update info:', err?.message);
    }
    return false;
  });

  ipcMain.handle("dh:get-sidecar-base", () => getSidecarBaseUrl());
  ipcMain.handle("dh:has-backend-session", () => hasBackendSessionCookie());
  ipcMain.handle("dh:reload-sidecar-protos", (_evt, collectionId?: unknown) => {
    const id = typeof collectionId === "string" && collectionId.trim() ? collectionId.trim() : "sample";
    return loadWorkspaceProtosIntoSidecar(id);
  });
  ipcMain.handle("dh:guest-workspace-bootstrap", async () => {
    const boot = ensureGuestWorkspace();
    await recomputeAllGuestCollectionStats().catch((err) => {
      log.warn("[workspace] stats recompute on bootstrap failed", err);
    });
    return {
      ...boot,
      collections: listLocalCollections(),
    };
  });
  ipcMain.handle("dh:guest-collection-save", (_evt, collection: LocalCollectionFile) => saveLocalCollection(collection));
  ipcMain.handle("dh:guest-collections-list", () => listLocalCollections());
  ipcMain.handle("dh:guest-collection-delete", (_evt, collectionId: unknown) => {
    if (typeof collectionId !== "string" || !collectionId.trim()) throw new Error("collectionId is required");
    deleteLocalCollection(collectionId.trim());
    return { ok: true };
  });
  ipcMain.handle("dh:guest-request-write", (_evt, payload: { collectionId?: string; request?: Record<string, unknown> }) => {
    if (!payload?.collectionId || !payload.request) throw new Error("collectionId and request are required");
    writeLocalRequest(payload.collectionId, payload.request);
    return { ok: true };
  });
  ipcMain.handle("dh:guest-request-delete", (_evt, payload: { collectionId?: string; requestId?: string }) => {
    if (!payload?.collectionId || !payload.requestId) throw new Error("collectionId and requestId are required");
    deleteLocalRequest(payload.collectionId, payload.requestId);
    return { ok: true };
  });
  ipcMain.handle("dh:guest-environments-list", () => listLocalEnvironments());
  ipcMain.handle("dh:guest-environment-save", (_evt, env: {
    name: string;
    variables?: Record<string, string>;
    secretKeys?: string[];
    variableMeta?: Record<string, { isSecret?: boolean }>;
  }) => {
    if (!env?.name) throw new Error("environment name is required");
    return saveLocalEnvironment({
      name: env.name,
      variables: env.variables || {},
      secretKeys: env.secretKeys,
      variableMeta: env.variableMeta,
    });
  });
  ipcMain.handle("dh:guest-environment-delete", (_evt, name: unknown) => {
    if (typeof name !== "string" || !name.trim()) throw new Error("environment name is required");
    deleteLocalEnvironment(name.trim());
    return { ok: true };
  });
  // File → Open Proto Folder: returns a path only. Never writes into that folder;
  // the renderer stores it as protoRoots on the selected collection in ~/OwlPost.
  ipcMain.handle("dh:open-proto-folder", async () => {
    const result = await dialog.showOpenDialog({ properties: ["openDirectory"] });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  // Share: read collection + global proto contents (and import lines from protoRoots).
  ipcMain.handle("dh:guest-proto-read", async (_evt, payload: { collectionId?: string }) => {
    const collectionId = typeof payload?.collectionId === "string" ? payload.collectionId.trim() : "";
    if (!collectionId) throw new Error("collectionId is required");
    const collection = readCollectionProtosAt(OWLPOST_DIR, collectionId);
    const global = readGlobalProtosAt(OWLPOST_DIR);
    const rootImports: Record<string, string[]> = {};
    const col = listLocalCollections().find((c) => c.id === collectionId);
    const importRe = /^\s*import\s+(?:public\s+|weak\s+)?"([^"]+\.proto)"\s*;/gm;
    let fileCount = 0;
    const maxFiles = 5000;
    for (const root of col?.protoRoots || []) {
      if (!root || !fs.existsSync(root)) continue;
      const walk = (dir: string, relBase: string) => {
        if (fileCount >= maxFiles) return;
        let entries: fs.Dirent[];
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const ent of entries) {
          if (fileCount >= maxFiles) return;
          if (ent.name.startsWith(".")) continue;
          const abs = path.join(dir, ent.name);
          const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
          if (ent.isDirectory()) {
            walk(abs, rel);
            continue;
          }
          if (!ent.name.endsWith(".proto")) continue;
          fileCount += 1;
          try {
            const text = fs.readFileSync(abs, "utf8");
            const imports: string[] = [];
            importRe.lastIndex = 0;
            let m: RegExpExecArray | null;
            while ((m = importRe.exec(text))) imports.push(m[1]);
            rootImports[rel.replace(/\\/g, "/")] = imports;
          } catch {
            // skip unreadable
          }
        }
      };
      walk(root, "");
    }
    return { collection, global, rootImports };
  });

  ipcMain.handle("dh:proto-folder-hint", async (_evt, folderPath: unknown) => {
    const root = typeof folderPath === "string" ? folderPath.trim() : "";
    if (!root) throw new Error("path is required");
    const folderName = path.basename(root);
    let gitRemote: string | undefined;
    try {
      const cfg = fs.readFileSync(path.join(root, ".git", "config"), "utf8");
      const m = cfg.match(/\[remote "origin"\][\s\S]*?url\s*=\s*(.+)/);
      if (m) {
        gitRemote = m[1].trim().replace(/^(https?:\/\/)([^/@]+@)/, "$1");
      }
    } catch {
      // no git remote
    }
    return { folderName, ...(gitRemote ? { gitRemote } : {}) };
  });

  ipcMain.handle("dh:pick-fixture-directory", async () => {
    const result = await dialog.showOpenDialog({
      title: "Export fixture",
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true as const };
    return { canceled: false as const, dir: result.filePaths[0] };
  });

  ipcMain.handle("dh:inspect-fixture-directory", (_evt, payload: unknown) => {
    const rec = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    return inspectFixtureDirectory({
      dir: rec.dir,
      rpc: rec.rpc,
      payload: rec.payload,
    });
  });

  ipcMain.handle("dh:resolve-fixture-proto-paths", (_evt, payload: unknown) => {
    const rec = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const fixtureDir = typeof rec.fixtureDir === "string" ? rec.fixtureDir : "";
    const protoFolders = Array.isArray(rec.protoFolders)
      ? rec.protoFolders.map((p) => String(p))
      : [];
    if (rec.sameRepoOnly) {
      return resolveFixtureProtoPaths({
        fixtureDir,
        protoFolders: protoFoldersInSameRepo(fixtureDir, protoFolders),
      });
    }
    return resolveFixtureProtoPaths({ fixtureDir, protoFolders });
  });

  ipcMain.handle("dh:write-fixture-export", (_evt, payload: unknown) => {
    const rec = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    return writeFixtureExport({ dir: rec.dir, files: rec.files });
  });

  ipcMain.handle("dh:save-share-bundle", async (_evt, payload: { defaultName?: string; data?: Uint8Array | number[] | ArrayBuffer }) => {
    const result = await dialog.showSaveDialog({
      defaultPath: payload?.defaultName || "owlpost-share.owlpost.zip",
      filters: [{ name: "Owlpost share", extensions: ["zip"] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    let bytes: Buffer;
    if (payload?.data instanceof Uint8Array) {
      bytes = Buffer.from(payload.data);
    } else if (Array.isArray(payload?.data)) {
      bytes = Buffer.from(payload.data);
    } else if (payload?.data instanceof ArrayBuffer) {
      bytes = Buffer.from(new Uint8Array(payload.data));
    } else {
      throw new Error("invalid share bundle payload");
    }
    fs.writeFileSync(result.filePath, bytes);
    return { ok: true, path: result.filePath };
  });

  ipcMain.handle("dh:show-item-in-folder", async (_evt, filePath: unknown) => {
    if (typeof filePath !== "string" || !filePath.trim()) {
      return { ok: false };
    }
    shell.showItemInFolder(filePath);
    return { ok: true };
  });

  ipcMain.handle("dh:open-share-bundle", async () => {
    const result = await dialog.showOpenDialog({
      properties: ["openFile"],
      filters: [{ name: "Owlpost share", extensions: ["zip"] }],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const filePath = result.filePaths[0];
    const st = fs.statSync(filePath);
    if (st.size > 20 * 1024 * 1024) {
      throw new Error("Zip is too large (max 20 MB)");
    }
    const data = fs.readFileSync(filePath);
    return { name: path.basename(filePath), data: Array.from(data), size: st.size };
  });

  ipcMain.handle("dh:guest-proto-copy", async (_evt, sourcePath: string, collectionId?: unknown) => {
    const colId = typeof collectionId === "string" && collectionId.trim() ? collectionId.trim() : "sample";
    const name = copyProtoIntoCollectionWorkspace(sourcePath, colId);
    // Files are saved even when the compile set is incomplete (missing import).
    // Report that as data, not a thrown IPC error, so the UI can name the
    // missing dependency instead of showing a raw sidecar failure.
    let compileError: string | undefined;
    let missing: string[] = [];
    try {
      await loadSidecarProtosForCollection(colId);
    } catch (err) {
      compileError = cleanProtoCompileError(err);
      missing = missingProtoDependencies(compileError);
      log.warn("[workspace] protos saved but compile incomplete", { collectionId: colId, missing });
    }
    await recomputeGuestCollectionStats(colId);
    return { name, collectionId: colId, compileError, missing };
  });
  ipcMain.handle(
    "dh:guest-proto-write",
    async (
      _evt,
      payload: { scope?: string; collectionId?: string; files?: Record<string, string> },
    ) => {
      const scope = payload?.scope === "global" ? "global" : "collection";
      const files = payload?.files || {};
      const protos = writeGuestProtosScoped({
        scope,
        collectionId: payload?.collectionId,
        files,
      });
      const collectionId =
        scope === "collection" && payload?.collectionId?.trim()
          ? payload.collectionId.trim()
          : "sample";
      // Files are saved even when the compile set is incomplete (missing
      // import). Report that as data, not a thrown IPC error, so the UI can
      // name the missing dependency instead of a raw sidecar failure.
      let compileError: string | undefined;
      let missing: string[] = [];
      if (scope === "collection") {
        try {
          await loadSidecarProtosForCollection(collectionId);
        } catch (err) {
          compileError = cleanProtoCompileError(err);
          missing = missingProtoDependencies(compileError);
          log.warn("[workspace] protos saved but compile incomplete", { collectionId, missing });
        }
        await recomputeGuestCollectionStats(collectionId);
      } else {
        // Global uploads also need diagnostics: validate the global set
        // on its own so an incomplete upload names the missing file
        // instead of looking like it saved cleanly.
        try {
          await validateGuestProtoFiles(readGlobalProtosAt(OWLPOST_DIR));
        } catch (err) {
          compileError = cleanProtoCompileError(err);
          missing = missingProtoDependencies(compileError);
          log.warn("[workspace] global protos saved but compile incomplete", { missing });
        }
        for (const col of listLocalCollections()) {
          await recomputeGuestCollectionStats(col.id);
        }
      }
      return { protos, scope, collectionId: payload?.collectionId, compileError, missing };
    },
  );
  ipcMain.handle(
    "dh:guest-proto-list",
    (_evt, payload: { scope?: string; collectionId?: string }) => {
      const scope = payload?.scope === "global" ? "global" : "collection";
      return listGuestProtosScoped({ scope, collectionId: payload?.collectionId });
    },
  );
  ipcMain.handle(
    "dh:guest-proto-delete",
    async (_evt, payload: { scope?: string; collectionId?: string; name?: string }) => {
      const scope = payload?.scope === "global" ? "global" : "collection";
      if (!payload?.name?.trim()) {
        throw new Error("proto name is required");
      }
      deleteGuestProtoScoped({
        scope,
        collectionId: payload?.collectionId,
        name: payload.name,
      });
      try {
        if (scope === "collection" && payload.collectionId?.trim()) {
          await loadSidecarProtosForCollection(payload.collectionId);
          await recomputeGuestCollectionStats(payload.collectionId);
        } else if (scope === "global") {
          for (const col of listLocalCollections()) {
            await recomputeGuestCollectionStats(col.id);
          }
        }
      } catch (err) {
        log.warn("[workspace] sidecar reload after proto delete failed", {
          scope,
          collectionId: payload?.collectionId,
          name: payload?.name,
          err,
        });
      }
      return { ok: true };
    },
  );
  ipcMain.handle("dh:load-sidecar-protos-for-collection", async (_evt, collectionId: unknown) => {
    if (typeof collectionId !== "string" || !collectionId.trim()) {
      throw new Error("collectionId is required");
    }
    const merged = await loadSidecarProtosForCollection(collectionId.trim());
    return { ok: true, fileCount: Object.keys(merged).length };
  });
  ipcMain.handle("dh:recompute-guest-collection-stats", async (_evt, collectionId: unknown) => {
    if (typeof collectionId !== "string" || !collectionId.trim()) {
      throw new Error("collectionId is required");
    }
    return recomputeGuestCollectionStats(collectionId.trim());
  });

  coreDesktopIpcHandlersRegistered = true;
  log.info("[IPC] Core desktop IPC handlers registered");
}

function registerUpdaterIpcHandlers(): void {
  if (updaterIpcHandlersRegistered) return;

  // Manual check trigger from renderer
  ipcMain.handle("check-for-updates", () => {
    if (!isAutoUpdateAllowedInCurrentRuntime()) {
      const err = new Error("Update checks are disabled in development. Set DH_ALLOW_AUTO_UPDATE=1 to enable.");
      log.info("[AUTO-UPDATE] Skipping manual update check in development mode");
      throw err;
    }
    triggerUpdateCheckDebounced("renderer-check-for-updates", true, true);
    return;
  });

  // User-triggered restart and install
  // Store update info before restart so we can show release notes after update
  ipcMain.handle("restart-and-install", async (_event, updateInfoArg?: { version: string; releaseNotes?: unknown }) => {
    assertAutoUpdaterReady("restart-and-install");
    try {
      // Get update info from argument or from autoUpdater cache
      const updateInfo = updateInfoArg || (autoUpdater as any).updateInfo;
      if (updateInfo) {
        const pendingUpdatePath = pendingUpdateMarkerPath();
        const pendingData = buildPendingUpdateMarker({
          previousVersion: app.getVersion(),
          targetVersion: String(updateInfo.version || "").trim(),
          releaseNotes: updateInfo.releaseNotes,
        });
        fs.writeFileSync(pendingUpdatePath, JSON.stringify(pendingData, null, 2));
        log.info('[AUTO-UPDATE] Saved pending update info for post-restart modal', {
          previousVersion: pendingData.previousVersion,
          targetVersion: pendingData.targetVersion,
        });
      }
    } catch (err: any) {
      log.error('[AUTO-UPDATE] Failed to save pending update info:', err?.message);
    }
    // Do not clear ready-to-install-update.json here. If quit/install aborts,
    // the downloaded package can remain on disk while startup restore / Install
    // Now would be lost. Startup clear-stale removes the marker after install.
    if (shouldClearReadyToInstallMarkerBeforeQuitAndInstall()) {
      clearReadyToInstallMarker();
    }
    autoUpdater.quitAndInstall();
  });

  updaterIpcHandlersRegistered = true;
  log.info("[IPC] Auto-updater IPC handlers registered");
}

function wireAutoUpdate(channel: "dev" | "test" | "prod") {
  const shouldWireAutoUpdater = !autoUpdaterWired;
  if (!shouldWireAutoUpdater) {
    log.info("[AUTO-UPDATE] Auto-updater already wired; skipping duplicate initialization", { channel });
  }

  if (shouldWireAutoUpdater) {
    // Disable code signing validation for dev/test builds
    // IMPORTANT: Must be set BEFORE any autoUpdater operations
    // This allows auto-updates to work without Apple Developer certificates
    // For production (prod), proper code signing should be implemented
    if (channel === "dev" || channel === "test") {
      process.env.ELECTRON_UPDATER_ALLOW_UNSIGNED = "1";
      log.warn("⚠️  Unsigned update checks enabled for", channel, "channel (dev/test mode)");
    } else {
      log.info("✅ Code signature validation enabled for", channel, "channel (production mode)");
    }
    
    // Additional electron-updater configuration for unsigned updates
    if (channel === "dev" || channel === "test") {
      // Disable signature verification entirely for dev/test
      (autoUpdater as any).autoInstallOnAppQuit = false; // Don't auto-install, let user control
    }

    // Override the feed URL to use our backend proxy instead of GitHub directly
    const backendBase = getBackendBase();
    const feedURL = `${backendBase}/api/desktop-updates/${channel}`;
    log.info("🔧 [AUTO-UPDATE] Setting feed URL to backend proxy", { 
      backendBase, 
      feedURL, 
      channel,
      timestamp: new Date().toISOString()
    });
    
    // For generic provider, electron-updater always looks for "latest-mac.yml", "latest.yml", etc.
    // We must NOT set channel or allowPrerelease before setFeedURL as it affects the filename
    autoUpdater.setFeedURL({
      provider: "generic",
      url: feedURL
    });
    
    // Set prerelease AFTER setFeedURL to allow dev/test versions but not affect filename
    autoUpdater.allowPrerelease = channel !== "prod";
    
    log.info("🔧 [AUTO-UPDATE] Feed URL has been set successfully", {
      currentFeedURL: (autoUpdater as any).getFeedURL?.() || "N/A",
      willRequestFile: `${feedURL}/latest-mac.yml (on macOS)`,
      allowPrerelease: autoUpdater.allowPrerelease
    });

    autoUpdaterEvents.on("error", (e) => {
      handleAutoUpdaterFailure(e?.message || String(e), "autoUpdater-error-event");
    });

    autoUpdaterEvents.on("checking-for-update", () => {
    log.info("Checking for updates...");
    win?.webContents.send("checking-for-update");
  });

    autoUpdaterEvents.on("update-available", (info) => {
    const currentVersion = app.getVersion();
    const availableVersion = info.version;
    
    log.info("update-available:", {
      current: currentVersion,
      available: availableVersion
    });

    // Verify that the available version is actually newer before ending the
    // error episode. Resetting early would wipe retry counters and cancel a
    // pending silent retry when the report is stale/equal.
    const versionComparison = compareVersions(availableVersion, currentVersion);
    
    if (!shouldEndErrorEpisodeOnUpdateAvailable(versionComparison)) {
      log.warn("Available update is not newer than current version - canceling download", {
        current: currentVersion,
        available: availableVersion,
        comparison: versionComparison === 0 ? 'equal' : 'older'
      });
      
      // Cancel the automatic download
      try {
        (autoUpdater as any).downloadUpdate = () => {
          log.info("Download blocked for stale update");
        };
      } catch (e) {
        log.warn("Could not cancel auto-download", e);
      }
      
      return;
    }

    resetUpdateErrorEpisode("update-available");
    
    log.info("Available update is newer, allowing download");
    
    // Notify user that update is downloading
    win?.webContents.send("update-available", {
      version: info.version,
      releaseNotes: info.releaseNotes
    });
  });

    autoUpdaterEvents.on("update-not-available", () => {
    log.info("Update not available");
    resetUpdateErrorEpisode("update-not-available");
    win?.webContents.send("update-not-available");
  });

    autoUpdaterEvents.on("download-progress", (progress) => {
    log.info(`Download progress: ${progress.percent}%`);
    win?.webContents.send("download-progress", progress);
  });

    autoUpdaterEvents.on("update-downloaded", (info) => {
    const currentVersion = app.getVersion();
    const downloadedVersion = info.version;
    
    log.info("update-downloaded: checking version", {
      currentVersion,
      downloadedVersion,
      alreadyInstalled: currentVersion === downloadedVersion
    });
    
    // Compare versions to ensure downloaded version is actually newer
    const versionComparison = compareVersions(downloadedVersion, currentVersion);
    
    if (versionComparison <= 0) {
      // Downloaded version is older or equal to current version
      log.warn("Downloaded version is not newer than current version - ignoring stale update", {
        current: currentVersion,
        downloaded: downloadedVersion,
        comparison: versionComparison === 0 ? 'equal' : 'older'
      });
      
      // Clear the cached update state
      try {
        const updateInfo = (autoUpdater as any).updateInfo;
        if (updateInfo) {
          log.info("Clearing cached update info");
          (autoUpdater as any).updateInfo = null;
        }
      } catch (e) {
        log.warn("Could not clear update cache", e);
      }

      // Do not wipe a newer pending ready-to-install marker. A stale/equal
      // update-downloaded event must not delete Install Now across restart.
      const pendingMarker = readReadyToInstallMarker();
      if (
        shouldClearReadyToInstallOnStaleDownload(
          currentVersion,
          downloadedVersion,
          pendingMarker?.version,
          compareVersions,
        )
      ) {
        clearReadyToInstallMarker();
        updateReadyToInstall = false;
      } else {
        // Keep Install Now in this session as well as across restart.
        updateReadyToInstall = true;
        updateRetryController.markReadyToInstall();
        log.info("Preserving ready-to-install marker despite stale update-downloaded", {
          current: currentVersion,
          staleDownloaded: downloadedVersion,
          pendingVersion: pendingMarker?.version,
        });
      }
      
      // Don't send update-downloaded event to renderer - not a real update
      return;
    }
    
    log.info("Downloaded version is newer, notifying user", {
      current: currentVersion,
      downloaded: downloadedVersion
    });

    resetUpdateErrorEpisode("update-downloaded");
    updateReadyToInstall = true;
    updateRetryController.markReadyToInstall();
    writeReadyToInstallMarker({
      version: info.version,
      releaseNotes: normalizeReleaseNotes(info.releaseNotes),
    });
    
    // Only show notification if it's actually a newer version
    log.info("update-downloaded: prompting user for newer version");
    win?.webContents.send("update-downloaded", {
      version: info.version,
      releaseNotes: normalizeReleaseNotes(info.releaseNotes)
    });
    // Track update downloaded via analytics
    win?.webContents.send("dh:track-event", "desktop_update_downloaded", {
      current_version: currentVersion,
      new_version: downloadedVersion,
      event_category: 'Desktop',
    });
    // NO automatic quitAndInstall() here - user controls when to install
  });

    // Restore ready-to-install across restarts (or clear stale after install)
    restoreUpdateReadyStateOnStartup(app.getVersion());

    autoUpdaterWired = true;
    autoUpdaterReady = true;
    log.info("[AUTO-UPDATE] Auto-updater is ready to serve renderer requests");
    if (pendingUpdateCheckRequested) {
      pendingUpdateCheckRequested = false;
      const queuedSource = resolveFlushedUpdateCheckSource(pendingUpdateCheckSource);
      pendingUpdateCheckSource = null;
      log.info("[AUTO-UPDATE] Running update check queued before updater initialization", {
        source: queuedSource,
      });
      triggerUpdateCheckDebounced(queuedSource, true);
    }
  }

  // Non-blocking automatic check after startup
  // Backend handles GitHub authentication; desktop app needs no token
  if (isAutoUpdateAllowedInCurrentRuntime()) {
    wirePowerMonitorUpdateChecks();
    setTimeout(() => {
      log.info("Starting auto-update check...");
      triggerUpdateCheckDebounced("startup");
    }, 5000);

    // Periodic background check so users discover updates without restarting.
    // Guard: on macOS `createWindow` (→ wireAutoUpdate) can be called again from
    // app.on("activate"), so clear any existing interval before creating a new one.
    clearPeriodicUpdateInterval();
    periodicUpdateInterval = setInterval(() => {
      triggerUpdateCheckDebounced("periodic");
    }, UPDATE_PERIODIC_INTERVAL_MS);
    log.info(`[UPDATE] Periodic update check scheduled every ${UPDATE_PERIODIC_INTERVAL_MS / 60_000} minutes`);
  } else {
    log.info("Auto-update check skipped (development mode)");
  }
}

/**
 * Trigger an update check with debouncing to avoid duplicate checks
 * when multiple events fire (e.g., close + quit in quick succession).
 * 
 * @param source - Identifier for logging (e.g., "startup", "macos-window-close")
 * @param bypassDebounce - If true, skip the debounce check (useful for window-close events)
 * @param notifyRendererWhenQueued - If true, emit an IPC event when check is queued during updater init
 */
function triggerUpdateCheckDebounced(source: string, bypassDebounce = false, notifyRendererWhenQueued = false): void {
  if (!autoUpdaterReady) {
    pendingUpdateCheckRequested = true;
    pendingUpdateCheckSource = mergePendingUpdateCheckSource(pendingUpdateCheckSource, source);
    if (notifyRendererWhenQueued) {
      win?.webContents.send("update-check-queued");
    }
    log.info(`[UPDATE] Queueing update check (${source}) — auto-updater not ready yet`);
    return;
  }

  if (!isAutoUpdateAllowedInCurrentRuntime()) {
    log.info(`[UPDATE] Skipping update check (${source}) — development mode. Set DH_ALLOW_AUTO_UPDATE=1 to enable.`);
    return;
  }

  if (isManualUpdateCheckSource(source)) {
    resetUpdateErrorEpisode("manual-check");
  }
  
  const now = Date.now();
  const elapsed = now - lastUpdateCheckTimestamp;
  
  if (!bypassDebounce && elapsed < UPDATE_CHECK_DEBOUNCE_MS) {
    log.info(`[UPDATE] Skipping update check (${source}) — last check was ${Math.round(elapsed / 1000)}s ago`);
    return;
  }
  
  lastUpdateCheckTimestamp = now;
  log.info(`[UPDATE] Triggering update check (${source})`);
  autoUpdater
    .checkForUpdates()
    .then((result) => {
      const downloadPromise = (result as { downloadPromise?: Promise<unknown> } | null)?.downloadPromise;
      if (downloadPromise) {
        downloadPromise.catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          handleAutoUpdaterFailure(msg, `downloadPromise:${source}`);
        });
      }
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      handleAutoUpdaterFailure(msg, `checkForUpdates:${source}`);
    });
}

// --------------------------------------------------------
// Application Menu Setup
// --------------------------------------------------------

/**
 * Send a command to the renderer to navigate/open a specific view
 */
function sendMenuCommand(command: string): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send("dh:menu-command", command);
  }
}

/**
 * Set up the custom application menu with proper branding and menu items
 */
function setupApplicationMenu(): void {
  const isMac = process.platform === "darwin";
  
  const template: Electron.MenuItemConstructorOptions[] = [
    // App menu (macOS only)
    ...(isMac ? [{
      label: "Owlpost",
      submenu: [
        { 
          label: "About Owlpost",
          role: "about" as const
        },
        {
          label: "Check for Updates…",
          click: () => {
            log.info("[MENU] Check for Updates clicked");
            triggerUpdateCheckDebounced("menu-check-for-updates", true);
          }
        },
        { type: "separator" as const },
        {
          label: "Settings…",
          accelerator: "Cmd+,",
          click: () => {
            log.info("[MENU] Settings clicked");
            sendMenuCommand("open-settings");
          }
        },
        { type: "separator" as const },
        { role: "services" as const },
        { type: "separator" as const },
        { role: "hide" as const },
        { role: "hideOthers" as const },
        { role: "unhide" as const },
        { type: "separator" as const },
        { role: "quit" as const }
      ]
    }] : []),
    
    // File menu
    {
      label: "File",
      submenu: [
        {
          label: "Open Proto Folder…",
          click: () => {
            log.info("[MENU] Open Proto Folder clicked");
            sendMenuCommand("open-proto-folder");
          }
        },
        {
          label: "Export All Collections…",
          click: () => {
            log.info("[MENU] Export All Collections clicked");
            sendMenuCommand("export-all-collections");
          }
        },
        {
          label: "Import Owlpost Bundle…",
          click: () => {
            log.info("[MENU] Import Owlpost Bundle clicked");
            sendMenuCommand("import-owlpost-bundle");
          }
        },
        { type: "separator" as const },
        isMac ? { role: "close" as const } : { role: "quit" as const }
      ]
    },
    
    // Edit menu
    {
      label: "Edit",
      submenu: [
        { role: "undo" as const },
        { role: "redo" as const },
        { type: "separator" as const },
        { role: "cut" as const },
        { role: "copy" as const },
        { role: "paste" as const },
        ...(isMac ? [
          { role: "pasteAndMatchStyle" as const },
          { role: "delete" as const },
          { role: "selectAll" as const }
        ] : [
          { role: "delete" as const },
          { type: "separator" as const },
          { role: "selectAll" as const }
        ])
      ]
    },
    
    // View menu
    {
      label: "View",
      submenu: [
        { role: "reload" as const },
        { role: "forceReload" as const },
        { role: "toggleDevTools" as const },
        { type: "separator" as const },
        { role: "resetZoom" as const },
        { role: "zoomIn" as const },
        { role: "zoomOut" as const },
        { type: "separator" as const },
        { role: "togglefullscreen" as const }
      ]
    },
    
    // Window menu
    {
      label: "Window",
      submenu: [
        { role: "minimize" as const },
        { role: "zoom" as const },
        ...(isMac ? [
          { type: "separator" as const },
          { role: "front" as const },
          { type: "separator" as const },
          { role: "window" as const }
        ] : [
          { role: "close" as const }
        ])
      ]
    },
    
    // Help menu
    {
      label: "Help",
      submenu: [
        ...(!isMac ? [{
          label: "Check for Updates…",
          click: () => {
            log.info("[MENU] Check for Updates clicked");
            triggerUpdateCheckDebounced("menu-check-for-updates", true);
          }
        }, { type: "separator" as const }] : []),
        {
          label: "Help Guide",
          click: () => {
            sendMenuCommand("open-help-guide");
          }
        },
        {
          label: "Help Center",
          click: () => {
            const url = getFrontendUrl("/support");
            if (win && !win.isDestroyed()) {
              win.loadURL(url);
              win.focus();
            } else {
              createWindow("/support");
            }
          }
        },
        { type: "separator" as const },
        {
          label: "Report an Issue",
          click: () => {
            const url = getFrontendUrl("/contact");
            if (win && !win.isDestroyed()) {
              win.loadURL(url);
              win.focus();
            } else {
              createWindow("/contact");
            }
          }
        }
      ]
    }
  ];
  
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
  log.info("[MENU] Application menu set up");
}

// --------------------------------------------------------

// Register custom protocol so we can serve packaged assets without file:// restrictions
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { secure: true, standard: true, supportFetchAPI: true, corsEnabled: true } },
]);

function renderFatalHtml(title: string, details: Record<string, unknown>) {
  const safe = (v: unknown) => {
    try {
      return String(v ?? "");
    } catch {
      return "";
    }
  };
  const rows = Object.entries(details)
    .map(([k, v]) => `<tr><td style="padding:6px 10px;color:#aab4bf;">${k}</td><td style="padding:6px 10px;color:#e6edf3;word-break:break-all;">${safe(v)}</td></tr>`)
    .join("");
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <title>${title}</title>
  </head>
  <body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#111418;color:#e6edf3;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:24px;">
    <div style="max-width:820px;width:100%;background:#161b22;border:1px solid #2a3139;border-radius:12px;padding:18px 18px 14px;">
      <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;">
        <div>
          <div style="font-size:16px;font-weight:700;line-height:1.25;">${title}</div>
          <div style="margin-top:6px;color:#aab4bf;font-size:13px;line-height:1.4;">
            The desktop app couldn't load its UI bundle. This usually means the packaged build is missing <code style="color:#e6edf3;">frontend/dist</code>.
          </div>
        </div>
      </div>
      <div style="margin-top:14px;overflow:auto;">
        <table style="width:100%;border-collapse:collapse;font-size:12px;">
          ${rows}
        </table>
      </div>
      <div style="margin-top:14px;color:#aab4bf;font-size:12px;line-height:1.4;">
        If this happened right after an auto-update, please reinstall the previous version and re-run the release build ensuring the frontend is built before packaging.
      </div>
    </div>
  </body>
</html>`;
}

/**
 * Parse a Set-Cookie header string into an Electron CookiesSetDetails object
 * Handles all cookie attributes: domain, path, expires, max-age, secure, httpOnly, sameSite
 */
function parseSetCookieHeader(cookieStr: string, baseUrl: string): Electron.CookiesSetDetails | null {
  try {
    const parts = cookieStr.split(';').map(s => s.trim());
    if (parts.length === 0) return null;
    
    const nameValuePart = parts[0];
    const equalsIndex = nameValuePart.indexOf('=');
    if (equalsIndex === -1) return null;
    
    const name = nameValuePart.substring(0, equalsIndex).trim();
    const value = nameValuePart.substring(equalsIndex + 1).trim();
    
    if (!name) return null;
    
    const urlObj = new URL(baseUrl);
    const cookieObj: any = {
      url: baseUrl.split('?')[0],
      name: name,
      value: value,
    };
    
    for (let i = 1; i < parts.length; i++) {
      const attr = parts[i];
      const equalsIdx = attr.indexOf('=');
      const keyLower = (equalsIdx === -1 ? attr : attr.substring(0, equalsIdx)).toLowerCase().trim();
      const val = equalsIdx === -1 ? '' : attr.substring(equalsIdx + 1).trim().replace(/^["']|["']$/g, '');
      
      if (keyLower === 'domain') {
        cookieObj.domain = val;
      } else if (keyLower === 'path') {
        cookieObj.path = val || '/';
      } else if (keyLower === 'max-age') {
        const maxAge = parseInt(val, 10);
        if (!isNaN(maxAge)) {
          cookieObj.expirationDate = Date.now() / 1000 + maxAge;
        }
      } else if (keyLower === 'expires') {
        const expiresDate = new Date(val);
        if (!isNaN(expiresDate.getTime())) {
          cookieObj.expirationDate = expiresDate.getTime() / 1000;
        }
      } else if (keyLower === 'secure') {
        cookieObj.secure = true;
      } else if (keyLower === 'httponly' || keyLower === 'http-only') {
        cookieObj.httpOnly = true;
      } else if (keyLower === 'samesite') {
        const sameSiteLower = val.toLowerCase();
        if (sameSiteLower === 'strict') {
          cookieObj.sameSite = 'strict';
        } else if (sameSiteLower === 'lax') {
          cookieObj.sameSite = 'lax';
        } else if (sameSiteLower === 'none') {
          cookieObj.sameSite = 'no_restriction';
        } else {
          cookieObj.sameSite = 'lax';
        }
      }
    }
    
    // Default to root path if not specified
    // Session cookies from backend (like __session) should be available site-wide
    if (!cookieObj.path) {
      cookieObj.path = '/';
    }
    
    if (!cookieObj.expirationDate) {
      cookieObj.expirationDate = Date.now() / 1000 + (7 * 24 * 60 * 60);
    }
    
    if (cookieObj.secure === undefined) {
      cookieObj.secure = urlObj.protocol === 'https:';
    }
    
    return cookieObj;
  } catch (err: any) {
    log.error(`[SESSION-SYNC] Failed to parse Set-Cookie header:`, err?.message, cookieStr);
    return null;
  }
}

async function handleBackendSetCookieHeader(header: string, sourceUrl: string) {
  const parsed = parseSetCookieHeader(header, sourceUrl);
  if (!parsed) {
    return;
  }
  const syncResult = await syncBackendSetCookie(parsed, sourceUrl);

  if (syncResult === "signed-in") {
    emitRendererSessionChanged(true);
  } else if (syncResult === "signed-out") {
    emitRendererSessionChanged(false);
  }
}

async function completeAuthCallback(callbackUrl: string): Promise<{ nextLocation?: string }> {
  log.info('[AUTH] Completing OAuth callback via net.fetch', { callbackUrl });
  const response = await net.fetch(callbackUrl, {
    method: "GET",
    credentials: "include",
    redirect: "manual",
  } as any);

  const setCookieHeaders = response.headers.getSetCookie?.() || [];
  log.info('[AUTH] Callback response received', {
    status: response.status,
    hasCookies: setCookieHeaders.length > 0,
    location: response.headers.get("location"),
  });

  for (const header of setCookieHeaders) {
    await handleBackendSetCookieHeader(header, callbackUrl);
  }

  return { nextLocation: response.headers.get("location") || undefined };
}

function normalizeDesktopOAuthLoginUrl(loginUrl: string): string {
  const registeredScheme = getOAuthScheme(!!process.defaultApp);
  try {
    const u = new URL(loginUrl);
    if (u.searchParams.get("source") !== "desktop") {
      return loginUrl;
    }
    const normalizedReturnTo = `${registeredScheme}://callback`;
    if (u.searchParams.get("returnTo") !== normalizedReturnTo) {
      u.searchParams.set("returnTo", normalizedReturnTo);
      return u.toString();
    }
  } catch {
    /* keep original loginUrl */
  }
  return loginUrl;
}

async function openAuthWindow(loginUrl: string): Promise<OpenAuthWindowResult> {
  try {
    // Ensure URL is valid; fallback to backend /login if not
    new URL(loginUrl);
  } catch {
    const base = getBackendBase();
    loginUrl = `${base}/login?source=desktop`;
  }

  loginUrl = normalizeDesktopOAuthLoginUrl(loginUrl);

  const backendBase = getBackendBase();
  let healthStatus: number | null = null;
  let healthError: string | null = null;
  try {
    const healthResp = await fetch(`${backendBase}/health`, { signal: AbortSignal.timeout(3000) });
    healthStatus = healthResp.status;
  } catch (err: any) {
    healthError = err?.message || String(err);
  }

  if (healthStatus !== 200) {
    const detail = healthError || `HTTP ${healthStatus ?? 'unreachable'}`;
    log.error('[AUTH] Backend not reachable; refusing to open browser', { backendBase, detail });
    emitRendererLog('error', '[AUTH] Backend not reachable', { backendBase, detail });
    const isLocalDevApi = /localhost|127\.0\.0\.1/.test(backendBase);
    const helpText = isLocalDevApi
      ? 'This build is pointed at a local API. To sign in from source, run "make desktop" from the repo (starts the API on :8080). Downloaded builds should use the cloud API — reinstall from owlpostapp.com/download or rebuild with DESKTOP_API_URL set.\n\nTo use Owlpost without signing in, choose "Continue without account" on the welcome screen.'
      : 'Check your internet connection and try again. If the problem persists, visit owlpostapp.com/support.';
    dialog.showErrorBox(
      'Backend not reachable',
      `Owlpost could not reach the API at ${backendBase}.\n\n${helpText}\n\n(${detail})`
    );
    return { ok: false, blocked: true };
  }
  
  // Use system browser instead of embedded BrowserWindow
  // This bypasses Google's embedded WebView restrictions
  log.info('[AUTH] Opening system browser for OAuth:', loginUrl);
  emitRendererLog('info', '[AUTH] Opening system browser for OAuth', { loginUrl });
  
  // Show a brief notification to user
  if (win && !win.isDestroyed()) {
    win.webContents.send('log', {
      level: 'info',
      message: '[AUTH] Opening your browser for secure sign-in...'
    });
  }
  
  // Open URL in default browser (Safari/Chrome/etc)
  try {
    await shell.openExternal(loginUrl);
    log.info('[AUTH] System browser openExternal resolved');
    emitRendererLog('info', '[AUTH] System browser openExternal resolved');
  } catch (err: any) {
    log.error('[AUTH] Failed to open system browser:', err?.message);
    emitRendererLog('error', '[AUTH] Failed to open system browser', { error: err?.message });
    dialog.showErrorBox(
      'Could not open browser',
      'Owlpost could not open your default browser for sign-in. Check that a default browser is configured and try again.'
    );
    return { ok: false, blocked: true };
  }

  // Callback is handled by open-url (macOS) or second-instance/argv (Windows/Linux).
  return { ok: true };
}

function getBackendBase(): string {
  if (backendBaseCache) {
    return backendBaseCache;
  }
  // DESKTOP_API_URL is injected at build time by scripts/inject-env.js
  const envUrl = (process.env.DESKTOP_API_URL || "").trim();
  backendBaseCache = (envUrl || "http://localhost:8080").replace(/\/+$/, "");
  log.info("Using backend base", { base: backendBaseCache });
  return backendBaseCache;
}

async function createWindow(pathSuffix: string = '/') {
  if (win && !win.isDestroyed()) {
    log.info('[WINDOW] Reusing existing window', { pathSuffix });
    const targetUrl = getFrontendUrl(pathSuffix);
    await win.loadURL(targetUrl);
    focusMainWindow();
    return;
  }

  log.info("createWindow starting", {
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    __dirname: __dirname,
    cwd: process.cwd()
  });
  const backendBaseForWindow = getBackendBase();

  // Get the background color matching the user's stored theme preference
  // This prevents the white flash on startup
  const backgroundColor = getBackgroundColorForTheme();
  log.info('[WINDOW] Creating window with background color:', backgroundColor);

  const isMac = process.platform === 'darwin';
  const isWinOrLinux = process.platform === 'win32' || process.platform === 'linux';
  const windowIcon = getAppIcon();
  const iconPath = resolveAppIconPath();
  log.info("[WINDOW] App icon", {
    platform: process.platform,
    isPackaged: app.isPackaged,
    iconPath: iconPath ?? "(not found)",
    hasIcon: Boolean(windowIcon),
  });

  win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: "Owlpost",
    ...(windowIcon ? { icon: windowIcon } : {}),
    // Prevent white flash: don't show until content is ready
    show: false,
    // Match user's theme preference as fallback color
    backgroundColor,
    // Postman-style: let the renderer draw into the titlebar area (native controls remain).
    ...(isMac ? {
      titleBarStyle: 'hiddenInset' as const,
      trafficLightPosition: { x: 14, y: MAC_TRAFFIC_LIGHT_Y_PX },
    } : {}),
    ...(isWinOrLinux ? {
      titleBarOverlay: {
        color: backgroundColor,
        symbolColor: getTitlebarSymbolColorForBackground(backgroundColor),
        height: TITLEBAR_OVERLAY_HEIGHT_PX,
      }
    } : {}),
    webPreferences: {
      // Preload runs in isolated context — safest bridge to renderer
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      // Disable sandbox to simplify file-based renderer in packaged app
      sandbox: false,
      // Enable WebAuthn/passkey support for Google sign-in
      // This allows system prompts (Touch ID, Face ID, etc.) to appear
      webSecurity: true,
      // Use default session (persists cookies automatically)
      // Don't specify partition - use default session for cookie persistence
    }
  });

  // Show window only when content is fully rendered (prevents white flash)
  win.once('ready-to-show', () => {
    log.info('[WINDOW] ready-to-show fired, showing window');
    win?.show();
  });
  
  win.webContents.setUserAgent(DESKTOP_USER_AGENT);
  rendererReady = false;
  win.webContents.once('did-finish-load', () => {
    rendererReady = true;
    flushRendererLogs();
    flushSessionEvents();
  });

  // Configure window session to handle OAuth cookies properly
  // This ensures Google OAuth cookies work across redirects (accounts.google.com -> Auth0 -> backend)
  win.webContents.session.webRequest.onBeforeSendHeaders(
    { urls: ['https://accounts.google.com/*', 'https://*.google.com/*', 'https://*.auth0.com/*'] },
    (details, callback) => {
      // Ensure cookies are included in requests to OAuth providers
      const headers = details.requestHeaders || {};
      log.debug(`[OAUTH] Sending request to ${details.url}`);
      callback({ requestHeaders: headers });
    }
  );
  
  // Intercept navigation to datahopper:// URLs (OAuth callback from browser)
  // This prevents the WebView from trying to load datahopper:// URLs
  // and instead triggers the protocol handler
  win.webContents.on('will-navigate', (event, navigationUrl) => {
    if (isAnyOAuthDeepLink(navigationUrl)) {
      event.preventDefault();
      log.info('[NAVIGATION] Intercepted OAuth deep-link navigation in WebView:', navigationUrl);
      log.info('[NAVIGATION] Re-routing intercepted URL through app protocol handler');
      emitRendererLog('info', '[NAVIGATION] Intercepted deep-link inside WebView', { navigationUrl });
      enqueueDeepLink(navigationUrl);
      return;
    }

    if (isDesktopLogoutUrl(navigationUrl)) {
      void handleDesktopLogoutNavigation(event, navigationUrl, "will-navigate");
      return;
    }

    log.info('[NAVIGATION] will-navigate ->', navigationUrl);
    emitRendererLog('info', '[NAVIGATION] will-navigate', { navigationUrl });
  });

  win.webContents.on('will-redirect', (event, navigationUrl) => {
    if (isAnyOAuthDeepLink(navigationUrl)) {
      event.preventDefault();
      log.info('[NAVIGATION] Intercepted OAuth deep-link redirect in WebView:', navigationUrl);
      emitRendererLog('info', '[NAVIGATION] Intercepted deep-link redirect inside WebView', { navigationUrl });
      enqueueDeepLink(navigationUrl);
      return;
    }

    if (isDesktopLogoutUrl(navigationUrl)) {
      void handleDesktopLogoutNavigation(event, navigationUrl, "will-redirect");
      return;
    }
  });
  
  // Trigger update check when user closes the window (before destroy).
  if (process.platform === "darwin" || process.platform === "win32") {
    win.on('close', () => {
      log.info("[UPDATE] Main window closing — triggering update check", { platform: process.platform });
      triggerUpdateCheckDebounced(`${process.platform}-window-close`, true);
    });
  }
  
  // Clean up when window is closed
  win.on('closed', () => {
    rendererReady = false;
    pendingRendererLogs.length = 0;
    win = null;
  });

  // If user selected "system" theme, keep window chrome in sync when OS theme changes.
  nativeTheme.on('updated', () => {
    try {
      const settings = readDesktopSettings();
      if (settings.theme === 'system') {
        applyThemeToWindow(win);
      }
    } catch {
      // ignore
    }
  });
  
  // Monitor navigation and response headers to catch cookies set during redirects
  // Monitor Set-Cookie headers from backend responses
  win.webContents.session.webRequest.onHeadersReceived({ urls: ['*://*/*'] }, async (details, callback) => {
    try {
      const setCookieHeaders =
        details.responseHeaders?.['set-cookie'] || details.responseHeaders?.['Set-Cookie'];
      if (setCookieHeaders) {
        const cookieStrings = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
        for (const cookieStr of cookieStrings) {
          await handleBackendSetCookieHeader(cookieStr, details.url);
        }
      }
    } catch (err: any) {
      log.error('[SESSION] onHeadersReceived cookie handling failed', {
        url: details.url,
        error: err?.message
      });
    } finally {
      callback({ responseHeaders: details.responseHeaders });
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const distDir = app.isPackaged
    ? path.join(process.resourcesPath, "frontend", "dist")
    : path.resolve(__dirname, "../../frontend/dist");
  
  log.info("distDir resolved", { distDir, devUrl: devUrl || "(none)" });
  
  if (devUrl) {
    const normalizedDevUrl = devUrl.endsWith('/') ? devUrl.slice(0, -1) : devUrl;
    const targetDevUrl = pathSuffix === '/' ? devUrl : `${normalizedDevUrl}${pathSuffix}`;
    log.info('[WINDOW] Loading dev URL', { targetDevUrl, pathSuffix });
    await win.loadURL(targetDevUrl);
  } else {
    const targetProdUrl = pathSuffix === '/' ? "app://index.html" : `app://index.html${pathSuffix}`;
    log.info('[WINDOW] Loading packaged URL', { targetProdUrl, pathSuffix });
    await win.loadURL(targetProdUrl);
  }

  // Start auto-updates. Channel via env: DH_CHANNEL=dev|test|prod; if missing/invalid, infer from app version.
  const channel = resolveUpdateChannel();
  log.info("🚀 [AUTO-UPDATE] Initializing auto-updater", { 
    channel,
    DH_CHANNEL_env: process.env.DH_CHANNEL,
    timestamp: new Date().toISOString()
  });
  wireAutoUpdate(channel);
  log.info("✅ [AUTO-UPDATE] Auto-updater initialization complete");
}

// Allow local file access for file:// loaded frontend (harmless for desktop app)
app.commandLine.appendSwitch('allow-file-access-from-files');

// Register protocol handler BEFORE creating window
async function registerProtocolHandler() {
  const distDir = app.isPackaged
    ? path.join(process.resourcesPath, "frontend", "dist")
    : path.resolve(__dirname, "../../frontend/dist");
  
  protocol.handle("app", async (request) => {
    const u = new URL(request.url);
    
    log.info("app:// request received", {
      url: request.url,
      pathname: u.pathname,
      method: request.method,
      distDir: distDir
    });
    
    // API routes: proxy to backend
    const proxyRoutes = ['/me', '/callback'];
    const isProxyRoute = proxyRoutes.includes(u.pathname) || u.pathname.startsWith('/api/');
    const isLoginLogoutRoute = ['/login', '/logout'].includes(u.pathname);
    
    if (isLoginLogoutRoute) {
      const backendUrl = getBackendBase();
      const targetUrl = `${backendUrl}${u.pathname}${u.search}`;
      log.info("Redirecting to backend for auth flow", { targetUrl });
      return Response.redirect(targetUrl, 302);
    }
    
    if (isProxyRoute) {
      const backendUrl = getBackendBase();
      const targetUrl = `${backendUrl}${u.pathname}${u.search}`;
      try {
        let body = undefined;
        const fetchOptions: any = {
          method: request.method,
          headers: request.headers,
        };
        
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          body = request.body;
          fetchOptions.body = body;
          if (body && typeof (body as any).getReader === 'function') {
            fetchOptions.duplex = 'half';
          }
        }
        
        (fetchOptions as any).credentials = 'include';
        const response = await net.fetch(targetUrl, fetchOptions);
        return response;
      } catch (err: any) {
        log.error("Backend proxy failed", { error: err?.message, targetUrl });
        return new Response(JSON.stringify({ error: "Backend unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" }
        });
      }
    }
    
    // File serving
    let targetPathname = u.pathname.replace(/\/+$/, "");
    if (targetPathname === "" || targetPathname === "/") {
      targetPathname = "/index.html";
    } else {
      const ext = path.extname(targetPathname).toLowerCase();
      const isStaticAssetRequest = ext !== "" && STATIC_ASSET_EXTENSIONS.has(ext);
      if (!isStaticAssetRequest) {
        // Treat non-asset paths (e.g. /app, /settings) as SPA routes → serve index.html
        targetPathname = "/index.html";
      }
    }
    
    const filePath = path.join(distDir, decodeURIComponent(targetPathname.replace(/^\//, "")));
    
    if (!fs.existsSync(distDir)) {
      log.error("distDir does not exist!", { distDir, isPackaged: app.isPackaged, resourcesPath: process.resourcesPath });
      const html = renderFatalHtml("Owlpost failed to load", {
        distDir,
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        appPath: app.getAppPath(),
        cwd: process.cwd(),
      });
      return new Response(html, {
        status: 500,
        headers: { "Content-Type": "text/html; charset=UTF-8" },
      });
    }
    
    if (!fs.existsSync(filePath)) {
      log.error("File does not exist", { filePath });
      const html = renderFatalHtml("Owlpost UI file missing", {
        filePath,
        distDir,
      });
      return new Response(html, { status: 404, headers: { "Content-Type": "text/html; charset=UTF-8" } });
    }
    
    try {
      const buf = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType =
        ext === ".html" ? "text/html; charset=UTF-8" :
        ext === ".js"   ? "text/javascript; charset=UTF-8" :
        ext === ".css"  ? "text/css; charset=UTF-8" :
        ext === ".json" ? "application/json; charset=UTF-8" :
        ext === ".svg"  ? "image/svg+xml" :
        ext === ".png"  ? "image/png" :
        ext === ".ico"  ? "image/x-icon" :
        "application/octet-stream";
      
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      return new Response(ab, { status: 200, headers: { "Content-Type": contentType } });
    } catch (err: any) {
      log.error("app:// handler failed reading file", { filePath, error: err?.message });
      return new Response("Error reading file", { status: 500, headers: { "Content-Type": "text/plain" } });
    }
  });
}

let deepLinkQueue: string[] = [];
let deepLinkDrainPromise: Promise<void> | null = null;

const focusMainWindow = () => {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
};

async function ensureMainWindow(pathSuffix: string = DESKTOP_WORKSPACE_PATH): Promise<BrowserWindow> {
  if (win && !win.isDestroyed()) {
    focusMainWindow();
    return win;
  }
  await createWindow(pathSuffix);
  if (!win || win.isDestroyed()) {
    throw new Error("Failed to create main window");
  }
  return win;
}

function registerDatahopperProtocol() {
  const defaultApp = !!process.defaultApp;
  const scheme = getOAuthScheme(defaultApp);
  const reg = getProtocolRegistrationArgs(process.argv, process.execPath, defaultApp);

  // Packaged builds always reclaim datahopper:// so dev Electron cannot steal OAuth callbacks.
  if (!defaultApp) {
    app.setAsDefaultProtocolClient(scheme);
    log.info("[PROTOCOL] Registered packaged OAuth scheme", { scheme });
    return;
  }

  const isRegistered =
    reg.execPath && reg.args
      ? app.isDefaultProtocolClient(scheme, reg.execPath, reg.args)
      : app.isDefaultProtocolClient(scheme);
  if (isRegistered) {
    log.info("[PROTOCOL] OAuth scheme already registered", { scheme, defaultApp });
    return;
  }

  if (reg.execPath && reg.args) {
    app.setAsDefaultProtocolClient(scheme, reg.execPath, reg.args);
  } else {
    app.setAsDefaultProtocolClient(scheme);
  }
  log.info("[PROTOCOL] Registered OAuth scheme", { scheme, defaultApp });
}

function enqueueDeepLink(url: string) {
  if (!deepLinkQueue.includes(url)) {
    deepLinkQueue.push(url);
  }
  if (!app.isReady()) {
    return;
  }
  void drainDeepLinkQueue();
}

async function drainDeepLinkQueue(): Promise<void> {
  if (deepLinkDrainPromise) {
    return deepLinkDrainPromise;
  }

  deepLinkDrainPromise = (async () => {
    while (deepLinkQueue.length > 0) {
      const url = deepLinkQueue.shift()!;
      await handleDeepLink(url);
    }
  })().finally(() => {
    deepLinkDrainPromise = null;
  });

  return deepLinkDrainPromise;
}

async function navigateMainWindow(pathSuffix: string): Promise<void> {
  const mainWin = await ensureMainWindow(pathSuffix);
  const targetUrl = getFrontendUrl(pathSuffix);
  log.info("[PROTOCOL] Navigating main window", { targetUrl, pathSuffix });
  await mainWin.loadURL(targetUrl);
  focusMainWindow();
}

const authHandoff = createAuthHandoff({
  defaultApp: !!process.defaultApp,
  openAuthWindow,
  setSessionCookie: setBackendSessionCookie,
  completeAuthCallback,
  getBackendBase,
  clearBackendSessionCookie,
  emitSessionChanged: emitRendererSessionChanged,
  emitRendererLog,
  navigateMainWindow,
  loadCallbackFallback: async (callbackUrl: string) => {
    const mainWin = await ensureMainWindow(DESKTOP_WORKSPACE_PATH);
    await mainWin.loadURL(callbackUrl);
    focusMainWindow();
  },
  log,
});

async function handleDesktopLogoutNavigation(
  event: { preventDefault: () => void },
  navigationUrl: string,
  source: "will-navigate" | "will-redirect",
): Promise<void> {
  if (!isDesktopLogoutUrl(navigationUrl)) {
    return;
  }
  event.preventDefault();
  const returnTo = parseDesktopLogoutReturnTo(navigationUrl);
  log.info(`[NAVIGATION] Intercepted desktop logout ${source}:`, navigationUrl);
  emitRendererLog("info", `[NAVIGATION] Intercepted desktop logout ${source}`, { navigationUrl, returnTo });
  void authHandoff.completeLogout(returnTo);
}

async function handleDeepLink(url: string): Promise<void> {
  log.info("[PROTOCOL] Received deep-link:", url);
  emitRendererLog("info", "[PROTOCOL] Received deep-link", { url });
  const isAuthCallback = isAuthCallbackUrl(url, !!process.defaultApp);
  win?.webContents.send("dh:track-event", "desktop_deep_link_received", {
    link_type: isAuthCallback ? "auth_callback" : "other",
    event_category: "Desktop",
  });

  if (await authHandoff.onProtocolUrl(url)) {
    return;
  }

  if (isAnyOAuthDeepLink(url)) {
    log.info("[PROTOCOL] Other deep-link route:", url);
    await ensureMainWindow("/");
    focusMainWindow();
  }
}

// Windows/Linux: reuse the running instance when the browser opens datahopper://
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  log.warn(
    "[APP] Another Owlpost instance is already running. Close Owlpost.app (or other Electron dev instances) and retry.",
  );
  app.quit();
} else {
  app.on("second-instance", (_event, commandLine) => {
    log.info("[PROTOCOL] second-instance", { commandLine });
    const url = extractDeepLinkFromArgv(commandLine);
    if (url) {
      enqueueDeepLink(url);
    }
    focusMainWindow();
  });

  if (process.platform === "win32" || process.platform === "linux") {
    const url = extractDeepLinkFromArgv(process.argv);
    if (url) {
      enqueueDeepLink(url);
    }
  }
}

// Handle deep-link activation (macOS: open-url event)
app.on("open-url", (event, url) => {
  event.preventDefault();
  enqueueDeepLink(url);
});

if (gotSingleInstanceLock) {
app.whenReady().then(async () => {
  // Ensure userData directory is set for persistent storage
  const userDataPath = app.getPath('userData');
  log.info('[APP] userData path:', userDataPath);
  
  // Verify session persistence is enabled
  const storagePath = await session.defaultSession.getStoragePath();
  log.info('[SESSION] Storage path:', storagePath || '(in-memory)');
  if (!storagePath) {
    log.warn('[SESSION] Storage path is empty; cookies may not persist to disk');
  }
  
  registerDatahopperProtocol();
  
  await registerProtocolHandler();
  
  // Configure defaultSession to allow third-party cookies for OAuth flows
  // Google OAuth requires cookies to work across domains (accounts.google.com -> Auth0 -> backend)
  const defaultSession = session.defaultSession;
  defaultSession.setUserAgent(DESKTOP_USER_AGENT);
  
  // Set up webRequest handler to allow cookies for OAuth domains
  defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    // Ensure cookies are sent with requests to OAuth providers
    const headers = details.requestHeaders || {};
    // Don't modify headers, just ensure cookies are included
    callback({ requestHeaders: headers });
  });
  
  // Allow all permissions for OAuth flows (camera, microphone, etc. for WebAuthn/passkeys)
  defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    log.info(`[SESSION] Permission requested: ${permission}`);
    callback(true); // Allow all permissions for OAuth flows
  });

  // Register stable desktop IPC handlers before renderer boot to avoid startup races.
  registerCoreDesktopIpcHandlers();
  registerUpdaterIpcHandlers();

  const sidecarBase = await startSidecar();
  if (!sidecarBase) {
    log.warn("[STARTUP] Sidecar unavailable; guest-local API features degraded");
  } else {
    await loadWorkspaceProtosIntoSidecar();
  }

  initialAppPath = await resolveInitialPath();
  
  if (!ipcHandlersRegistered) {
    ipcMain.handle("dh:request", handleNodeRequest);
    ipcMain.handle("dh:grpc-invoke", handleGrpcInvoke);
    ipcMain.handle("dh:cancel-in-flight-request", () => cancelInFlightRequest());
    ipcMain.handle("dh:grpc-stream-open", handleGrpcStreamOpen);
    ipcMain.handle("dh:grpc-stream-send", handleGrpcStreamSend);
    ipcMain.handle("dh:grpc-stream-end", handleGrpcStreamEnd);
    ipcMain.handle("dh:grpc-stream-cancel", handleGrpcStreamCancel);
    ipcMain.handle("dh:grpc-server-stream-start", (event, opts) => handleGrpcServerStreamStart(event, opts));
    ipcMain.handle("dh:grpc-server-stream-cancel", handleGrpcServerStreamCancel);
    ipcMain.handle("dh:grpc-bidi-stream-open", (event, opts) => handleGrpcBidiStreamOpen(event, opts));
    ipcMain.handle("dh:grpc-bidi-stream-send", handleGrpcBidiStreamSend);
    ipcMain.handle("dh:grpc-bidi-stream-end", handleGrpcBidiStreamEnd);
    ipcMain.handle("dh:grpc-bidi-stream-cancel", handleGrpcBidiStreamCancel);
    ipcMain.handle("dh:open-auth-window", (_event, loginUrl: string) => {
      return authHandoff.beginLogin(loginUrl);
    });
    ipcMain.handle("dh:complete-logout", async (_event, returnTo?: string) => {
      await authHandoff.completeLogout(returnTo);
      return { ok: true };
    });
    ipcHandlersRegistered = true;
  }
  
  // Set up custom application menu (macOS)
  setupApplicationMenu();
  
  await createWindow(initialAppPath);
  await drainDeepLinkQueue();

  setImmediate(() => {
    void Promise.resolve()
      .then(() => refreshCliInstall(desktopCliHost()))
      .then((result) => {
        if (result.error) {
          log.warn("[cli-install] background refresh failed:", result.error);
        } else if (result.updated) {
          log.info("[cli-install] refreshed installed owlpost command");
        }
      })
      .catch((err: unknown) => {
        log.warn("[cli-install] background refresh failed:", err);
      });
  });
});
}

/** Stop periodic update polling (idempotent). */
function clearPeriodicUpdateInterval() {
  if (periodicUpdateInterval) {
    clearInterval(periodicUpdateInterval);
    periodicUpdateInterval = null;
  }
}

app.on("window-all-closed", () => {
  clearPeriodicUpdateInterval();
  if (process.platform !== "darwin") app.quit();
});

// On macOS `window-all-closed` does NOT quit the app, so the interval could
// keep running.  `will-quit` fires on every platform right before the process
// exits, guaranteeing we clean up.
app.on("will-quit", () => {
  clearPeriodicUpdateInterval();
  flushDesktopSettingsNow();
  stopSidecar();
});

app.on("activate", async () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    const pathSuffix = await resolveInitialPath();
    await createWindow(pathSuffix);
  }
});
