import { app, BrowserWindow, ipcMain, protocol, net } from "electron";
import { autoUpdater } from "electron-updater";
import log from "electron-log";
import path from "node:path";
import fs from "node:fs";
import { handleNodeRequest } from "./node-request.js";

let win: BrowserWindow | null = null;

// ---- Enhanced auto-update wiring (user-controlled) ----
log.initialize();
autoUpdater.logger = log;
autoUpdater.autoDownload = true; // enables differential (blockmap) updates when available

function wireAutoUpdate(channel: "alpha" | "beta" | "latest") {
  // Disable code signing validation for dev/test builds (alpha/beta)
  // IMPORTANT: Must be set BEFORE any autoUpdater operations
  // This allows auto-updates to work without Apple Developer certificates
  // For production (latest), proper code signing should be implemented
  if (channel === "alpha" || channel === "beta") {
    process.env.ELECTRON_UPDATER_ALLOW_UNSIGNED = "1";
    // Also try the alternative spelling that some versions use
    process.env.ELECTRON_UPDATER_ALLOW_DOWNGRADE = "true";
    log.warn("⚠️  Code signature validation disabled for", channel, "channel (dev/test mode)");
  } else {
    log.info("✅ Code signature validation enabled for", channel, "channel (production mode)");
  }
  
  // Additional electron-updater configuration for unsigned updates
  if (channel === "alpha" || channel === "beta") {
    // Disable signature verification entirely for alpha/beta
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
  
  // Set prerelease AFTER setFeedURL to allow alpha/beta versions but not affect filename
  autoUpdater.allowPrerelease = channel !== "latest";
  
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
    log.info("update-available:", info?.version);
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
    
    // If user already has this version installed (manually installed), don't show notification
    if (currentVersion === downloadedVersion) {
      log.info("Downloaded version matches current version - clearing stale update state");
      // Clear the cached update state by clearing any pending update info
      try {
        // Clear electron-updater's internal cache if possible
        const updateInfo = (autoUpdater as any).updateInfo;
        if (updateInfo) {
          log.info("Clearing cached update info");
          (autoUpdater as any).updateInfo = null;
        }
      } catch (e) {
        log.warn("Could not clear update cache", e);
      }
      // Don't send update-downloaded event to renderer - user already has this version
      return;
    }
    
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
      sandbox: false
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const distDir = app.isPackaged
    ? path.join(process.resourcesPath, "frontend", "dist")
    : path.resolve(__dirname, "../../frontend/dist");
  
  log.info("distDir resolved", { distDir, devUrl: devUrl || "(none)" });

  // Register loader for app:// scheme using modern handler that serves files directly
  protocol.handle("app", async (request) => {
    const u = new URL(request.url);
    
    // Log everything about the request
    log.info("app:// request received", {
      url: request.url,
      pathname: u.pathname,
      method: request.method,
      hostname: u.hostname,
      distDir: distDir,
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      __dirname: __dirname
    });
    
    // API routes: proxy to backend (localhost:8080 or env var)
    // Note: /login and /logout redirect to external Auth0, so we DON'T proxy them
    // Instead, we'll redirect the browser to the backend URL directly
    const proxyRoutes = ['/me', '/callback'];
    const isProxyRoute = proxyRoutes.includes(u.pathname) || u.pathname.startsWith('/api/');
    const isLoginLogoutRoute = ['/login', '/logout'].includes(u.pathname);
    
    // For login/logout, redirect directly to backend URL so browser can navigate to Auth0
    if (isLoginLogoutRoute) {
      const backendUrl = getBackendBase();
      const targetUrl = `${backendUrl}${u.pathname}${u.search}`;
      log.info("Redirecting to backend for auth flow", { targetUrl });
      return Response.redirect(targetUrl, 302);
    }
    
    if (isProxyRoute) {
      const backendUrl = getBackendBase();
      const targetUrl = `${backendUrl}${u.pathname}${u.search}`;
      log.info("Resolved backend URL", { backendUrl, targetUrl });
      
      log.info("Proxying to backend", { targetUrl, method: request.method });
      
      try {
        // For POST/PUT/PATCH requests, we need to forward the body
        let body = undefined;
        const fetchOptions: any = {
          method: request.method,
          headers: request.headers,
        };
        
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          body = request.body;
          fetchOptions.body = body;
          // Required when sending a ReadableStream body
          if (body) {
            fetchOptions.duplex = 'half';
          }
        }
        
        const response = await net.fetch(targetUrl, fetchOptions);
        log.info("Backend proxy response", { 
          status: response.status, 
          statusText: response.statusText,
          targetUrl,
          hasBody: !!body
        });
        return response;
      } catch (err: any) {
        log.error("Backend proxy failed", { error: err?.message, targetUrl, stack: err?.stack });
        return new Response(JSON.stringify({ error: "Backend unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" }
        });
      }
    }
    
    // For file requests with extensions, serve the actual file
    const hasFileExtension = /\.[a-z0-9]+$/i.test(u.pathname);
    
    // Strip trailing slashes and handle empty/root paths
    let targetPathname = u.pathname.replace(/\/+$/, ""); // remove trailing slashes
    if (targetPathname === "" || targetPathname === "/") {
      targetPathname = "/index.html";
    } else if (!hasFileExtension) {
      // SPA fallback: any route without a file extension should load index.html
      // This lets React Router handle client-side navigation
      log.info("SPA fallback: serving index.html for route", { pathname: u.pathname });
      targetPathname = "/index.html";
    }
    
    const filePath = path.join(distDir, decodeURIComponent(targetPathname.replace(/^\//, "")));
    
    log.info("app:// resolved path", {
      originalPathname: u.pathname,
      targetPathname: targetPathname,
      filePath: filePath,
      fileExists: fs.existsSync(filePath),
      hasFileExtension: hasFileExtension
    });
    
    // Check if distDir exists
    if (!fs.existsSync(distDir)) {
      log.error("distDir does not exist!", { distDir });
      return new Response("dist directory not found", { 
        status: 500, 
        headers: { "Content-Type": "text/plain" } 
      });
    }
    
    // List what's actually in distDir (only for index.html requests to avoid spam)
    if (targetPathname === "/index.html") {
      try {
        const files = fs.readdirSync(distDir);
        log.info("distDir contents", { distDir, files });
      } catch (err) {
        log.error("Cannot read distDir", { distDir, error: String(err) });
      }
    }

    // Minimal content-type resolution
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

    // Check if file exists before trying to read
    if (!fs.existsSync(filePath)) {
      const parentDir = path.dirname(filePath);
      const parentExists = fs.existsSync(parentDir);
      log.error("File does not exist", { 
        filePath, 
        parentDir, 
        parentExists,
        parentContents: parentExists ? fs.readdirSync(parentDir) : []
      });
      return new Response("File not found", { status: 404, headers: { "Content-Type": "text/plain" } });
    }

    try {
      const buf = await fs.promises.readFile(filePath);
      log.info("File read successfully", { filePath, size: buf.length });
      // Create standalone ArrayBuffer (not SharedArrayBuffer) from Node Buffer
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      return new Response(ab, { status: 200, headers: { "Content-Type": contentType } });
    } catch (err: any) {
      log.error("app:// handler failed reading file", { filePath, error: err?.message, stack: err?.stack });
      return new Response("Error reading file", { status: 500, headers: { "Content-Type": "text/plain" } });
    }
  });

  if (devUrl) {
    await win.loadURL(devUrl);
  } else {
    await win.loadURL("app://index.html");
  }

  // Desktop-only transport (no CORS; can hit localhost)
  ipcMain.handle("dh:request", handleNodeRequest);

  // Start auto-updates. Channel via env: DH_CHANNEL=alpha|beta|latest (default alpha)
  const channel = (process.env.DH_CHANNEL as any) || "alpha";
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

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
