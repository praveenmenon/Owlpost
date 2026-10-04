#!/usr/bin/env node
/**
 * afterPack (Windows): copy electron-builder's generated .ico into resources
 * so the main process can load it at runtime for the title-bar/window icon.
 */
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function stageWinIcon(context) {
  if (context.electronPlatformName !== "win32") return;

  const resourcesDir = path.join(context.appOutDir, "resources");
  const dest = path.join(resourcesDir, "app-icon.ico");

  const sources = [
    path.join(resourcesDir, "icon.ico"),
    path.join(resourcesDir, "app.ico"),
    path.join(context.appOutDir, "icon.ico"),
  ];

  for (const src of sources) {
    if (!fs.existsSync(src)) continue;
    fs.copyFileSync(src, dest);
    console.log(`[stage-win-icon] Copied ${src} -> ${dest}`);
    return;
  }

  console.warn("[stage-win-icon] No .ico found to stage; window icon may fall back to PNG");
};
