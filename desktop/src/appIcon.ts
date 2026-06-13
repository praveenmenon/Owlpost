import { app, nativeImage } from "electron";
import fs from "node:fs";
import path from "node:path";

const LOGO_REL = path.join("assets", "owlpost_logo");

function fileExists(candidate: string): boolean {
  try {
    return fs.existsSync(candidate);
  } catch {
    return false;
  }
}

/** Candidate icon paths in priority order (platform-aware). */
export function resolveAppIconCandidates(): string[] {
  const candidates: string[] = [];

  if (process.platform === "win32") {
    if (app.isPackaged) {
      candidates.push(
        path.join(process.resourcesPath, "app-icon.ico"),
        path.join(process.resourcesPath, "icon.ico"),
        path.join(process.resourcesPath, "app.ico"),
      );
    }
    candidates.push(path.resolve(__dirname, "../build/app-icon.ico"));
  }

  if (app.isPackaged) {
    const distRoot = path.join(process.resourcesPath, "frontend", "dist");
    candidates.push(
      path.join(distRoot, LOGO_REL, "owlpost_logo_512x512.png"),
      path.join(distRoot, LOGO_REL, "owlpost_logo_256x256.png"),
      path.join(process.resourcesPath, "icons", "owlpost_logo_512x512.png"),
      path.join(process.resourcesPath, "icons", "owlpost_logo_256x256.png"),
    );
  } else {
    const publicRoot = path.resolve(__dirname, "../../frontend/public");
    candidates.push(
      path.join(publicRoot, LOGO_REL, "owlpost_logo_512x512.png"),
      path.join(publicRoot, LOGO_REL, "owlpost_logo_256x256.png"),
    );
  }

  return candidates;
}

export function resolveAppIconPath(): string | undefined {
  return resolveAppIconCandidates().find(fileExists);
}

/** Window/taskbar icon for BrowserWindow (prefer .ico on Windows). */
export function getAppIcon(): Electron.NativeImage | undefined {
  const iconPath = resolveAppIconPath();
  if (!iconPath) {
    return undefined;
  }

  const image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) {
    return undefined;
  }
  return image;
}
