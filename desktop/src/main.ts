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
  // prereleases (alpha/beta) allowed unless 'latest'
  autoUpdater.allowPrerelease = channel !== "latest";
  // channel hint for providers that support it (electron-updater sets it internally)
  (autoUpdater as any).channel = channel;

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
    log.info("update-downloaded: prompting user");
    // Ask user if they want to restart now or later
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

  // non-blocking check after startup
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(err => log.error("checkForUpdates failed", err));
  }, 5000);
}
// --------------------------------------------------------

// Register custom protocol so we can serve packaged assets without file:// restrictions
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { secure: true, standard: true, supportFetchAPI: true, corsEnabled: true } },
]);

function getBackendBase(): string {
  // Prefer runtime config → APP_URL → localhost
  const envUrl = (process.env.DESKTOP_API_URL || "").trim();
  let cfgUrl: string | undefined;
  try {
    const cfgPath = app.isPackaged
      ? path.join(process.resourcesPath, "config", "runtime.json")
      : path.resolve(__dirname, "../../desktop/config/runtime.json");
    if (fs.existsSync(cfgPath)) {
      const raw = fs.readFileSync(cfgPath, "utf8");
      const cfg = JSON.parse(raw);
      if (cfg?.apiBaseUrl) cfgUrl = String(cfg.apiBaseUrl);
    }
  } catch (e) {
    log.warn("runtime config read failed", String(e));
  }
  const base = (cfgUrl || envUrl || "http://localhost:8080").replace(/\/+$/, "");
  log.info("Using backend base", { base, fromConfig: !!cfgUrl, fromEnv: !!envUrl });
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
    
    // Normalize pathname: strip /index.html prefix if present
    // This handles cases where frontend navigates to /login from app://index.html
    // which creates app://index.html/login with pathname /index.html/login
    let normalizedPathname = u.pathname;
    if (normalizedPathname.startsWith('/index.html')) {
      normalizedPathname = normalizedPathname.substring('/index.html'.length) || '/';
    }
    
    // Log everything about the request
    log.info("app:// request received", {
      url: request.url,
      pathname: u.pathname,
      normalizedPathname: normalizedPathname,
      method: request.method,
      hostname: u.hostname,
      distDir: distDir,
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      __dirname: __dirname
    });
    
    // API routes: proxy to backend (localhost:8080 or env var) - use normalized pathname
    // Note: /login and /logout redirect to external Auth0, so we DON'T proxy them
    // Instead, we'll redirect the browser to the backend URL directly
    const proxyRoutes = ['/me', '/callback'];
    const isProxyRoute = proxyRoutes.includes(normalizedPathname) || normalizedPathname.startsWith('/api/');
    const isLoginLogoutRoute = ['/login', '/logout'].includes(normalizedPathname);
    
    // For login/logout, redirect directly to backend URL so browser can navigate to Auth0
    if (isLoginLogoutRoute) {
      const backendUrl = getBackendBase();
      const targetUrl = `${backendUrl}${normalizedPathname}${u.search}`;
      log.info("Redirecting to backend for auth flow", { targetUrl });
      return Response.redirect(targetUrl, 302);
    }
    
    if (isProxyRoute) {
      const backendUrl = getBackendBase();
      const targetUrl = `${backendUrl}${normalizedPathname}${u.search}`;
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
    // Use normalizedPathname to check for file extensions
    const hasFileExtension = /\.[a-z0-9]+$/i.test(normalizedPathname);
    
    // Strip trailing slashes and handle empty/root paths
    let targetPathname = normalizedPathname.replace(/\/+$/, ""); // remove trailing slashes
    if (targetPathname === "" || targetPathname === "/") {
      targetPathname = "/index.html";
    } else if (!hasFileExtension) {
      // SPA fallback: any route without a file extension should load index.html
      // This lets React Router handle client-side navigation
      log.info("SPA fallback: serving index.html for route", { originalPath: u.pathname, normalizedPath: normalizedPathname });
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
  wireAutoUpdate((process.env.DH_CHANNEL as any) || "alpha");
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
