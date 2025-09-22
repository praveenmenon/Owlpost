import { app, BrowserWindow, ipcMain } from "electron";
import path from "node:path";
import { handleNodeRequest } from "./node-request";

let win: BrowserWindow | null = null;

async function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    title: "DataHopper",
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
}

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
