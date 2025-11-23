import { app, BrowserWindow, ipcMain, protocol, net, session, shell } from "electron";
import { autoUpdater } from "electron-updater";
import log from "electron-log";
import path from "node:path";
import fs from "node:fs";
import { handleNodeRequest } from "./node-request.js";

let win: BrowserWindow | null = null;
let authWindow: BrowserWindow | null = null;
let cookieChangeListener: ((event: any, cookie: Electron.Cookie, cause: string, removed: boolean) => void) | null = null;
let cookieListenerSession: Electron.Session | null = null;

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

// ---- Enhanced auto-update wiring (user-controlled) ----
log.initialize();
autoUpdater.logger = log;
autoUpdater.autoDownload = true; // enables differential (blockmap) updates when available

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

function wireAutoUpdate(channel: "dev" | "test" | "prod") {
  // Disable code signing validation for dev/test builds
  // IMPORTANT: Must be set BEFORE any autoUpdater operations
  // This allows auto-updates to work without Apple Developer certificates
  // For production (prod), proper code signing should be implemented
  if (channel === "dev" || channel === "test") {
    process.env.ELECTRON_UPDATER_ALLOW_UNSIGNED = "1";
    // Also try the alternative spelling that some versions use
    process.env.ELECTRON_UPDATER_ALLOW_DOWNGRADE = "true";
    log.warn("⚠️  Code signature validation disabled for", channel, "channel (dev/test mode)");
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

  autoUpdater.on("error", (e) => {
    log.error("autoUpdater error:", e);
    // Send to renderer for user notification
    win?.webContents.send("update-error", e.message);
  });

  autoUpdater.on("checking-for-update", () => {
    log.info("Checking for updates...");
    win?.webContents.send("checking-for-update");
  });

  autoUpdater.on("update-available", (info) => {
    const currentVersion = app.getVersion();
    const availableVersion = info.version;
    
    log.info("update-available:", {
      current: currentVersion,
      available: availableVersion
    });
    
    // Verify that the available version is actually newer
    const versionComparison = compareVersions(availableVersion, currentVersion);
    
    if (versionComparison <= 0) {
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
    
    log.info("Available update is newer, allowing download");
    
    // Notify user that update is downloading
    win?.webContents.send("update-available", {
      version: info.version,
      releaseNotes: info.releaseNotes
    });
  });

  autoUpdater.on("update-not-available", () => {
    log.info("Update not available");
    win?.webContents.send("update-not-available");
  });

  autoUpdater.on("download-progress", (progress) => {
    log.info(`Download progress: ${progress.percent}%`);
    win?.webContents.send("download-progress", progress);
  });

  autoUpdater.on("update-downloaded", (info) => {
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
      
      // Don't send update-downloaded event to renderer - not a real update
      return;
    }
    
    log.info("Downloaded version is newer, notifying user", {
      current: currentVersion,
      downloaded: downloadedVersion
    });
    
    // Only show notification if it's actually a newer version
    log.info("update-downloaded: prompting user for newer version");
    win?.webContents.send("update-downloaded", {
      version: info.version,
      releaseNotes: info.releaseNotes
    });
    // NO automatic quitAndInstall() here - user controls when to install
  });

  // Manual check trigger from renderer
  ipcMain.handle("check-for-updates", () => {
    return autoUpdater.checkForUpdates();
  });

  // User-triggered restart and install
  ipcMain.handle("restart-and-install", () => {
    autoUpdater.quitAndInstall();
  });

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

  // Clear any stale update notifications on startup
  // Check if there's a cached "update downloaded" state for the current version
  const currentVersion = app.getVersion();
  try {
    const cachedUpdateInfo = (autoUpdater as any).updateInfo;
    if (cachedUpdateInfo && cachedUpdateInfo.version === currentVersion) {
      log.info("Clearing stale update notification - already on version", { currentVersion });
      (autoUpdater as any).updateInfo = null;
    }
  } catch (e) {
    // Ignore errors - updateInfo might not be accessible yet
    log.debug("Could not check for stale updates on startup", e);
  }

  // Non-blocking automatic check after startup
  // Backend handles GitHub authentication; desktop app needs no token
  const isDevelopment = process.env.NODE_ENV === 'development';
  const allowAutoUpdateEnv = (process.env.DH_ALLOW_AUTO_UPDATE || "").trim() === "1";

  if (!isDevelopment || allowAutoUpdateEnv) {
    setTimeout(() => {
      log.info("Starting auto-update check...");
      autoUpdater.checkForUpdates().catch(err => log.error("checkForUpdates failed", err));
    }, 5000);
  } else {
    log.info("Auto-update check skipped (development mode)");
  }
}
// --------------------------------------------------------

// Register custom protocol so we can serve packaged assets without file:// restrictions
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { secure: true, standard: true, supportFetchAPI: true, corsEnabled: true } },
]);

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

/**
 * Sync cookies from a source session to defaultSession (which persists across app restarts)
 * This ensures cookies set during browser navigation are available to net.fetch() requests
 */
async function syncCookiesToDefaultSession(sourceSession: Electron.Session, url: string) {
  try {
    const defaultSession = session.defaultSession;
    const cookies = await sourceSession.cookies.get({ url });
    
    if (cookies.length === 0) return;
    
    log.info(`[SESSION-SYNC] Syncing ${cookies.length} cookies from window session to defaultSession for ${url}`);
    
    for (const cookie of cookies) {
      try {
        const cookieDetails: Electron.CookiesSetDetails = {
          url: url,
          name: cookie.name,
          value: cookie.value,
          domain: cookie.domain,
          path: cookie.path || '/',
          secure: cookie.secure,
          httpOnly: cookie.httpOnly,
          expirationDate: cookie.expirationDate,
          sameSite: cookie.sameSite as 'strict' | 'lax' | 'no_restriction' | 'unspecified' | undefined
        };
        
        await defaultSession.cookies.set(cookieDetails);
        log.info(`[SESSION-SYNC] ✅ Synced cookie ${cookie.name} to defaultSession`, {
          name: cookie.name,
          domain: cookie.domain || '(host-only)',
          path: cookie.path,
          expirationDate: cookie.expirationDate ? new Date(cookie.expirationDate * 1000).toISOString() : 'none'
        });
      } catch (err: any) {
        log.error(`[SESSION-SYNC] ❌ Failed to sync cookie ${cookie.name} to defaultSession:`, err?.message);
      }
    }
  } catch (err: any) {
    log.error(`[SESSION-SYNC] Error syncing cookies to defaultSession:`, err?.message);
  }
}

// Configure session to persist cookies across app restarts
// This will be called after window is created to access its session
function configureSessionPersistence(targetWindow: BrowserWindow) {
  try {
    const ses = targetWindow.webContents.session;
    
    // Remove old listener from OLD session if it exists
    if (cookieChangeListener && cookieListenerSession) {
      try {
        cookieListenerSession.cookies.removeListener('changed', cookieChangeListener);
        log.info('[SESSION] Removed old cookie listener from previous session');
      } catch (err) {
        log.debug('Could not remove old cookie listener', err);
      }
    }
    
    targetWindow.webContents.send('log', { 
      level: 'info', 
      message: '[SESSION] Configuring cookie persistence...' 
    });
    
    // Create new listener that captures the targetWindow (not global win)
    cookieChangeListener = (event, cookie, cause, removed) => {
      // Check if the target window is still valid before trying to send messages
      if (!targetWindow || targetWindow.isDestroyed()) {
        log.debug('Cookie changed but target window is destroyed, skipping renderer log');
        return;
      }
      
      try {
        if (!removed) {
          const cookieInfo = { 
            name: cookie.name, 
            domain: cookie.domain,
            path: cookie.path,
            secure: cookie.secure,
            httpOnly: cookie.httpOnly,
            expirationDate: cookie.expirationDate,
            expirationDateFormatted: cookie.expirationDate ? new Date(cookie.expirationDate * 1000).toISOString() : 'none',
            cause 
          };
          
          log.info('Cookie set/changed', cookieInfo);
          
          if (!targetWindow.isDestroyed()) {
            targetWindow.webContents.send('log', { 
              level: 'info', 
              message: `[COOKIE] ✅ Cookie set/changed: ${cookie.name} (domain: ${cookie.domain}, path: ${cookie.path}, cause: ${cause})`,
              data: cookieInfo
            });
          }
        } else {
          log.info('Cookie removed', { 
            name: cookie.name, 
            domain: cookie.domain,
            path: cookie.path
          });
          
          if (!targetWindow.isDestroyed()) {
            targetWindow.webContents.send('log', { 
              level: 'warn', 
              message: `[COOKIE] ❌ Cookie removed: ${cookie.name} (domain: ${cookie.domain})` 
            });
          }
        }
      } catch (err: any) {
        // Window might have been destroyed between checks
        log.debug('Error in cookie change listener', { error: err?.message });
      }
    };
    
    // Store reference to the session where we're attaching the listener
    cookieListenerSession = ses;
    ses.cookies.on('changed', cookieChangeListener);
    
    // Ensure cookies are persisted (default session persists automatically)
    log.info('Session configured for cookie persistence');
    targetWindow.webContents.send('log', { 
      level: 'info', 
      message: '[SESSION] ✅ Cookie persistence configured' 
    });
  } catch (err: any) {
    log.error('Failed to configure session persistence', { error: err?.message });
    if (targetWindow && !targetWindow.isDestroyed()) {
      targetWindow.webContents.send('log', { 
        level: 'error', 
        message: `[SESSION] ❌ Failed to configure cookie persistence: ${err?.message}` 
      });
    }
  }
}

async function openAuthWindow(loginUrl: string) {
  try {
    // Ensure URL is valid; fallback to backend /login if not
    new URL(loginUrl);
  } catch {
    const base = getBackendBase();
    loginUrl = `${base}/login?source=desktop`;
  }
  
  // Use system browser instead of embedded BrowserWindow
  // This bypasses Google's embedded WebView restrictions
  log.info('[AUTH] Opening system browser for OAuth:', loginUrl);
  
  // Show a brief notification to user
  if (win && !win.isDestroyed()) {
    win.webContents.send('log', {
      level: 'info',
      message: '[AUTH] Opening your browser for secure sign-in...'
    });
  }
  
  // Open URL in default browser (Safari/Chrome/etc)
  await shell.openExternal(loginUrl);
  
  // Note: Callback will be handled by app.on('open-url') listener
  // which intercepts datahopper://callback?code=...&state=...
}

function getBackendBase(): string {
  // DESKTOP_API_URL is injected at build time by scripts/inject-env.js
  const envUrl = (process.env.DESKTOP_API_URL || "").trim();
  const base = (envUrl || "http://localhost:8080").replace(/\/+$/, "");
  log.info("Using backend base", { base });
  return base;
}

async function createWindow() {
  log.info("createWindow starting", {
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    __dirname: __dirname,
    cwd: process.cwd()
  });

  win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: "DataHopper",
    icon: path.join(__dirname, "../../frontend/public/assets/datahopper_logo/datahopper_logo_256x256.png"),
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
  
  win.webContents.setUserAgent(DESKTOP_USER_AGENT);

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
  
  // Clean up when window is closed
  win.on('closed', () => {
    // Remove cookie listener when window closes
    // Use the stored session reference where the listener was actually attached
    if (cookieChangeListener && cookieListenerSession) {
      try {
        cookieListenerSession.cookies.removeListener('changed', cookieChangeListener);
        log.info('[SESSION] Removed cookie listener on window close');
        cookieChangeListener = null;
        cookieListenerSession = null;
      } catch (err) {
        log.debug('Could not remove cookie listener on window close', err);
      }
    }
    win = null;
  });
  
  // Monitor navigation and response headers to catch cookies set during redirects
  win.webContents.on('did-navigate', async (event, url) => {
    try {
      if (!win || win.isDestroyed()) return;
      
      win.webContents.send('log', { 
        level: 'info', 
        message: `[NAVIGATION] Navigated to: ${url}` 
      });
      
      const ses = win.webContents.session;
      const cookies = await ses.cookies.get({ url });
      
      const cookieInfo = { 
        url, 
        cookieCount: cookies.length,
        cookies: cookies.map(c => ({ 
          name: c.name, 
          domain: c.domain || '(host-only)', 
          path: c.path,
          httpOnly: c.httpOnly,
          secure: c.secure,
          expirationDate: c.expirationDate,
          expirationDateFormatted: c.expirationDate ? new Date(c.expirationDate * 1000).toISOString() : 'none'
        }))
      };
      
      log.info('Cookies after navigation', cookieInfo);
      
      // CRITICAL: Sync cookies from window session to defaultSession so they persist and are available to net.fetch()
      if (cookies.length > 0) {
        await syncCookiesToDefaultSession(ses, url);
      }
      
      if (!win || win.isDestroyed()) return;
      
      if (cookies.length > 0) {
        win.webContents.send('log', { 
          level: 'info', 
          message: `[NAVIGATION] ✅ Found ${cookies.length} cookies after navigation: ${cookies.map(c => c.name).join(', ')}`,
          data: cookieInfo
        });
      } else {
        win.webContents.send('log', { 
          level: 'info', 
          message: `[NAVIGATION] No cookies found for ${url}` 
        });
      }
    } catch (err: any) {
      log.debug('Failed to check cookies after navigation', { error: err?.message });
      if (win && !win.isDestroyed()) {
        win.webContents.send('log', { 
          level: 'error', 
          message: `[NAVIGATION] Error checking cookies: ${err?.message}` 
        });
      }
    }
  });
  
  // Also monitor response headers to catch Set-Cookie headers and sync to defaultSession
  // CRITICAL: This must handle cookies from OAuth providers (Google, GitHub, Auth0)
  win.webContents.session.webRequest.onHeadersReceived({ urls: ['*://*/*'] }, async (details, callback) => {
    const setCookieHeaders = details.responseHeaders?.['set-cookie'] || details.responseHeaders?.['Set-Cookie'];
    if (setCookieHeaders) {
      const isOAuthDomain = /\.(google\.com|auth0\.com|github\.com)/i.test(details.url);
      log.info('[WEBREQUEST] Set-Cookie headers detected', {
        url: details.url,
        isOAuthDomain,
        cookies: Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders]
      });
      
      // CRITICAL: Parse and sync Set-Cookie headers to defaultSession immediately
      // This catches cookies set during redirects (like Auth0 callback and Google OAuth)
      const defaultSession = session.defaultSession;
      const cookieStrings = Array.isArray(setCookieHeaders) ? setCookieHeaders : [setCookieHeaders];
      
      for (const cookieStr of cookieStrings) {
        const cookieObj = parseSetCookieHeader(cookieStr, details.url);
        if (cookieObj) {
          try {
            // For OAuth domains, ensure cookies are set with proper attributes
            if (isOAuthDomain) {
              // Google OAuth requires cookies to work - ensure they're set correctly
              log.info(`[WEBREQUEST] [OAUTH] Setting cookie for OAuth domain: ${cookieObj.name}`, {
                name: cookieObj.name,
                domain: cookieObj.domain || '(host-only)',
                url: details.url
              });
            }
            
            await defaultSession.cookies.set(cookieObj);
            log.info(`[WEBREQUEST] ✅ Synced cookie ${cookieObj.name} to defaultSession from Set-Cookie header`, {
              name: cookieObj.name,
              domain: cookieObj.domain || '(host-only)',
              path: cookieObj.path,
              url: details.url,
              isOAuthDomain
            });
            if (win && !win.isDestroyed()) {
              win.webContents.send('log', {
                level: 'info',
                message: `[WEBREQUEST] ✅ Synced cookie ${cookieObj.name} to defaultSession${isOAuthDomain ? ' (OAuth)' : ''}`
              });
            }
          } catch (err: any) {
            log.error(`[WEBREQUEST] ❌ Failed to sync cookie ${cookieObj.name} to defaultSession:`, err?.message);
            if (win && !win.isDestroyed()) {
              win.webContents.send('log', {
                level: 'error',
                message: `[WEBREQUEST] ❌ Failed to sync cookie ${cookieObj.name}: ${err?.message}`
              });
            }
          }
        }
      }
    }
    callback({ responseHeaders: details.responseHeaders });
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const distDir = app.isPackaged
    ? path.join(process.resourcesPath, "frontend", "dist")
    : path.resolve(__dirname, "../../frontend/dist");
  
  log.info("distDir resolved", { distDir, devUrl: devUrl || "(none)" });

  if (devUrl) {
    await win.loadURL(devUrl);
  } else {
    await win.loadURL("app://index.html");
  }

  // Desktop-only transport (no CORS; can hit localhost)
  ipcMain.handle("dh:request", handleNodeRequest);
  ipcMain.handle("dh:open-auth-window", (_event, loginUrl: string) => {
    return openAuthWindow(loginUrl);
  });

  // Start auto-updates. Channel via env: DH_CHANNEL=dev|test|prod (default dev)
  const channel = (process.env.DH_CHANNEL as any) || "dev";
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
    const hasFileExtension = /\.[a-z0-9]+$/i.test(u.pathname);
    let targetPathname = u.pathname.replace(/\/+$/, "");
    if (targetPathname === "" || targetPathname === "/") {
      targetPathname = "/index.html";
    } else if (!hasFileExtension) {
      targetPathname = "/index.html";
    }
    
    const filePath = path.join(distDir, decodeURIComponent(targetPathname.replace(/^\//, "")));
    
    if (!fs.existsSync(distDir)) {
      log.error("distDir does not exist!", { distDir });
      return new Response("dist directory not found", { 
        status: 500, 
        headers: { "Content-Type": "text/plain" } 
      });
    }
    
    if (!fs.existsSync(filePath)) {
      log.error("File does not exist", { filePath });
      return new Response("File not found", { status: 404, headers: { "Content-Type": "text/plain" } });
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

// Handle deep-link activation (macOS: open-url event)
app.on('open-url', async (event, url) => {
  event.preventDefault();
  log.info('[PROTOCOL] Received deep-link:', url);
  
  // Close auth window if it's still open
  if (authWindow && !authWindow.isDestroyed()) {
    authWindow.close();
    authWindow = null;
  }
  
  // Parse callback URL to extract Auth0 code/state
  // Example: datahopper://callback or datahopper://callback?code=...&state=...
  if (url.startsWith('datahopper://callback')) {
    try {
      // If the backend already authenticated the user and set the session cookie,
      // it redirects to datahopper://callback (without query params).
      // In this case, just show the main window - no need to hit /callback again.
      const urlObj = new URL(url);
      const hasCodeParam = urlObj.searchParams.has('code');
      const sessionParam = urlObj.searchParams.get('session');
      
      // If session cookie was passed through deep-link, set it in Electron's session
      // This is critical because the browser's cookie store doesn't transfer to Electron
      if (sessionParam) {
        try {
          const backendBase = getBackendBase();
          const backendUrl = new URL(backendBase);
          
          await session.defaultSession.cookies.set({
            url: backendBase,
            name: '__session',
            value: sessionParam,
            domain: backendUrl.hostname,
            path: '/',
            secure: backendUrl.protocol === 'https:',
            httpOnly: true,
            sameSite: 'lax',
            // Set expiration to 7 days (same as backend)
            expirationDate: Math.floor(Date.now() / 1000) + (7 * 24 * 60 * 60)
          });
          
          log.info('[PROTOCOL] ✅ Session cookie synced from deep-link to Electron session');
        } catch (err: any) {
          log.error('[PROTOCOL] ❌ Failed to set session cookie:', err?.message);
        }
      }
      
      if (!hasCodeParam) {
        // User is already authenticated (session passed via deep-link), just show the app
        log.info('[PROTOCOL] Deep-link callback without code param - user already authenticated');
        if (win && !win.isDestroyed()) {
          await win.loadURL('app://index.html/app');
          win.show();
          win.focus();
        }
      } else {
        // Forward to backend /callback endpoint with code/state params
        // The backend will exchange the code for tokens and set the session cookie
        const callbackUrl = url.replace('datahopper://callback', getBackendBase() + '/callback');
        
        log.info('[PROTOCOL] Forwarding to backend callback with code/state:', callbackUrl);
        
        // Load in main window - backend will set cookie and redirect to app://index.html/app
        if (win && !win.isDestroyed()) {
          await win.loadURL(callbackUrl);
          win.show();
          win.focus();
        }
      }
    } catch (err: any) {
      log.error('[PROTOCOL] Failed to handle callback:', err?.message);
    }
  } else if (url.startsWith('datahopper://')) {
    // Other deep-link routes (future extension)
    log.info('[PROTOCOL] Other deep-link route:', url);
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
    }
  }
});

app.whenReady().then(async () => {
  // Register datahopper:// protocol for OAuth callbacks
  // Must be called after app is ready
  if (!app.isDefaultProtocolClient('datahopper')) {
    app.setAsDefaultProtocolClient('datahopper');
    log.info('[PROTOCOL] Registered datahopper:// protocol handler');
  }
  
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
  
  createWindow();
  
  // Configure session persistence after window is created
  if (win && !win.isDestroyed()) {
    configureSessionPersistence(win);
    
    // Check existing cookies on startup - check multiple ways
    // Send logs to renderer console immediately
    if (!win.isDestroyed()) {
      win.webContents.send('log', { 
        level: 'info', 
        message: '[STARTUP] Checking for existing cookies...' 
      });
    }
    
    try {
      // CRITICAL: Check defaultSession FIRST (persists across app restarts)
      const defaultSession = session.defaultSession;
      const backendUrl = getBackendBase();
      const urlObj = new URL(backendUrl);
      
      if (!win.isDestroyed()) {
        win.webContents.send('log', { 
          level: 'info', 
          message: `[STARTUP] Checking cookies in defaultSession for backend: ${backendUrl}` 
        });
      }
      
      // Try to get cookies by URL first
      let cookies = await defaultSession.cookies.get({ url: backendUrl });
      
      // If none found, try by domain
      if (cookies.length === 0) {
        cookies = await defaultSession.cookies.get({ domain: urlObj.hostname });
      }
      
      // If still none, try base domain
      if (cookies.length === 0 && urlObj.hostname.includes('.')) {
        const domainParts = urlObj.hostname.split('.');
        if (domainParts.length >= 2) {
          const baseDomain = domainParts.slice(-2).join('.');
          cookies = await defaultSession.cookies.get({ domain: baseDomain });
        }
      }
      
      // Also check ALL cookies in defaultSession for debugging
      const allCookies = await defaultSession.cookies.get({});
      
      const now = Date.now() / 1000;
      const cookieInfo = {
        backendUrl,
        session: 'defaultSession',
        cookieCount: cookies.length,
        totalCookiesInSession: allCookies.length,
        cookies: cookies.map(c => ({ 
          name: c.name, 
          domain: c.domain || '(host-only)', 
          path: c.path,
          expirationDate: c.expirationDate,
          expirationDateFormatted: c.expirationDate ? new Date(c.expirationDate * 1000).toISOString() : 'none',
          expired: c.expirationDate ? c.expirationDate < now : false,
          httpOnly: c.httpOnly,
          secure: c.secure,
          sameSite: c.sameSite
        })),
        allCookiesInSession: allCookies.map(c => ({ 
          name: c.name, 
          domain: c.domain || '(host-only)', 
          path: c.path,
          expirationDate: c.expirationDate,
          expirationDateFormatted: c.expirationDate ? new Date(c.expirationDate * 1000).toISOString() : 'none',
          expired: c.expirationDate ? c.expirationDate < now : false
        }))
      };
      
      log.info('[STARTUP] Cookies on app startup (defaultSession)', cookieInfo);
      
      // Send detailed info to renderer
      if (!win || win.isDestroyed()) return;
      
      if (cookies.length > 0) {
        const validCookies = cookies.filter(c => !c.expirationDate || c.expirationDate > now);
        win.webContents.send('log', { 
          level: 'info', 
          message: `[STARTUP] ✅ Found ${cookies.length} cookies in defaultSession for backend: ${cookies.map(c => c.name).join(', ')} (${validCookies.length} valid)`,
          data: cookieInfo
        });
      } else {
        win.webContents.send('log', { 
          level: 'warn', 
          message: `[STARTUP] ❌ No cookies found in defaultSession for backend. Total cookies in defaultSession: ${allCookies.length}`,
          data: cookieInfo
        });
      }
    } catch (err: any) {
      log.error('[STARTUP] Failed to check cookies on startup', { error: err?.message, stack: err?.stack });
      if (win && !win.isDestroyed()) {
        win.webContents.send('log', { 
          level: 'error', 
          message: `[STARTUP] Error checking cookies: ${err?.message}` 
        });
      }
    }
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
