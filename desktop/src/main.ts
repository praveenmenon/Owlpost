import { app, BrowserWindow, ipcMain } from "electron";
import { autoUpdater } from "electron-updater";
import log from "electron-log";
import path from "node:path";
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

async function createWindow() {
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
      // Sandbox blocks top-level file:// navigations; disable for packaged app
      sandbox: false
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const prodIndexHtml = path.resolve(__dirname, "../../frontend/dist/index.html");

  if (devUrl) {
    await win.loadURL(devUrl);
  } else {
    await win.loadFile(prodIndexHtml);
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
