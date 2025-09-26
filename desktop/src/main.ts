import { app, BrowserWindow, ipcMain } from "electron";
import { autoUpdater } from "electron-updater";
import log from "electron-log";
import path from "node:path";
import { handleNodeRequest } from "./node-request.js";

let win: BrowserWindow | null = null;

// ---- Minimal auto-update wiring (channel-controlled) ----
log.initialize();
autoUpdater.logger = log;
autoUpdater.autoDownload = true; // enables differential (blockmap) updates when available

function wireAutoUpdate(channel: "alpha" | "beta" | "latest") {
  // prereleases (alpha/beta) allowed unless 'latest'
  autoUpdater.allowPrerelease = channel !== "latest";
  // channel hint for providers that support it (electron-updater sets it internally)
  (autoUpdater as any).channel = channel;

  autoUpdater.on("error", (e) => log.error("autoUpdater error:", e));
  autoUpdater.on("update-available", (info) => log.info("update-available:", info?.version));
  autoUpdater.on("update-downloaded", () => {
    log.info("update-downloaded: quitting to install");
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
      sandbox: true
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

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
