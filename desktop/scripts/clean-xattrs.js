#!/usr/bin/env node
/* eslint-disable no-console */

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function exec(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: "utf8" });
  return {
    status: typeof res.status === "number" ? res.status : -1,
    stdout: (res.stdout || "").toString(),
    stderr: (res.stderr || "").toString()
  };
}

function safeRmDir(p) {
  try {
    fs.rmSync(p, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

function sanitizeBundleViaCpNoXattr(bundlePath) {
  const tmpParent = fs.mkdtempSync(path.join(os.tmpdir(), "dh-sanitize-"));
  const tmpBundlePath = path.join(tmpParent, path.basename(bundlePath));

  // Use ditto --norsrc to copy without resource forks and extended attributes.
  const dittoToTmp = exec("/usr/bin/ditto", ["--norsrc", "--hfsCompression", bundlePath, tmpBundlePath]);
  if (dittoToTmp.status !== 0) {
    safeRmDir(tmpParent);
    return { ok: false, cpToTmpStatus: dittoToTmp.status, cpBackStatus: null };
  }

  // Replace original contents with sanitized copy
  safeRmDir(bundlePath);
  const dittoBack = exec("/usr/bin/ditto", ["--norsrc", "--hfsCompression", tmpBundlePath, bundlePath]);
  safeRmDir(tmpParent);
  return {
    ok: dittoBack.status === 0,
    cpToTmpStatus: dittoToTmp.status,
    cpBackStatus: dittoBack.status
  };
}

/**
 * afterPack hook for electron-builder.
 * Removes extended attributes (FinderInfo, ResourceFork, etc.) from the app bundle
 * before codesign runs, preventing "resource fork, Finder information, or similar
 * detritus not allowed" errors.
 */
exports.default = async function cleanXattrs(context) {
  if (context?.electronPlatformName === "win32") {
    await require("./stage-win-icon.js").default(context);
  }

  // Unsigned/local pack checks skip xattr sanitization (only needed before codesign).
  if (process.env.SKIP_SIGNING_ASSETS === "1") {
    return;
  }

  if (process.platform !== "darwin") return;

  const { appOutDir, packager } = context || {};
  const appName = packager?.appInfo?.productFilename || "Owlpost";
  const appPath = appOutDir ? path.join(appOutDir, `${appName}.app`) : "";
  const gpuHelperApp = appPath ? path.join(appPath, "Contents", "Frameworks", `${appName} Helper (GPU).app`) : "";
  const gpuHelperBin = appPath
    ? path.join(appPath, "Contents", "Frameworks", `${appName} Helper (GPU).app`, "Contents", "MacOS", `${appName} Helper (GPU)`)
    : "";

  if (!appPath) return;

  // Detect if we're in a FileProvider/iCloud-synced directory (these re-materialize FinderInfo xattrs).
  const isFileProviderDir =
    appOutDir &&
    (appOutDir.includes("/Library/Mobile Documents") ||
      appOutDir.includes("/iCloud") ||
      fs.existsSync(path.join(appOutDir, ".icloud")));

  if (isFileProviderDir) {
    console.log(
      `[clean-xattrs] WARNING: App bundle is in a FileProvider/iCloud-synced directory. ` +
        `FinderInfo xattrs may re-materialize between cleanup and signing. ` +
        `Consider building in a non-synced location (e.g., ~/Library/Caches or /tmp).`
    );
  }

  // Delete AppleDouble + DS_Store files
  exec("find", [appPath, "-name", "._*", "-delete"]);
  exec("find", [appPath, "-name", ".DS_Store", "-delete"]);

  // Clear all xattrs recursively
  exec("xattr", ["-cr", appPath]);

  // Explicitly remove problematic xattrs (FinderInfo, ResourceFork, provenance) on root + recursive
  exec("xattr", ["-d", "com.apple.FinderInfo", appPath]);
  exec("xattr", ["-d", "com.apple.ResourceFork", appPath]);
  exec("xattr", ["-d", "com.apple.provenance", appPath]);
  exec("xattr", ["-r", "-d", "com.apple.FinderInfo", appPath]);
  exec("xattr", ["-r", "-d", "com.apple.ResourceFork", appPath]);
  exec("xattr", ["-r", "-d", "com.apple.provenance", appPath]);

  // GPU helper bundle specifically
  if (gpuHelperApp) {
    exec("xattr", ["-d", "com.apple.FinderInfo", gpuHelperApp]);
    exec("xattr", ["-d", "com.apple.ResourceFork", gpuHelperApp]);
    exec("xattr", ["-d", "com.apple.provenance", gpuHelperApp]);
    exec("xattr", ["-r", "-d", "com.apple.FinderInfo", gpuHelperApp]);
    exec("xattr", ["-r", "-d", "com.apple.ResourceFork", gpuHelperApp]);
    exec("xattr", ["-r", "-d", "com.apple.provenance", gpuHelperApp]);
  }

  // Clear xattrs on root paths
  exec("xattr", ["-c", appPath]);
  if (gpuHelperApp) exec("xattr", ["-c", gpuHelperApp]);
  if (gpuHelperBin) exec("xattr", ["-c", gpuHelperBin]);

  // Re-run recursive clear
  exec("xattr", ["-cr", appPath]);
  if (gpuHelperApp) exec("xattr", ["-cr", gpuHelperApp]);

  // FileProvider attributes
  exec("xattr", ["-d", "com.apple.fileprovider.fpfs#P", appPath]);
  exec("xattr", ["-r", "-d", "com.apple.fileprovider.fpfs#P", appPath]);
  if (gpuHelperApp) {
    exec("xattr", ["-d", "com.apple.fileprovider.fpfs#P", gpuHelperApp]);
    exec("xattr", ["-r", "-d", "com.apple.fileprovider.fpfs#P", gpuHelperApp]);
  }

  // Final pass: delete FinderInfo again
  exec("xattr", ["-d", "com.apple.FinderInfo", appPath]);
  exec("xattr", ["-r", "-d", "com.apple.FinderInfo", appPath]);
  if (gpuHelperApp) {
    exec("xattr", ["-d", "com.apple.FinderInfo", gpuHelperApp]);
    exec("xattr", ["-r", "-d", "com.apple.FinderInfo", gpuHelperApp]);
  }

  // For FileProvider-backed directories: move GPU helper to /tmp, clean it there, move it back
  // This breaks FileProvider tracking and prevents xattrs from re-materializing.
  if (gpuHelperApp && fs.existsSync(gpuHelperApp)) {
    const tmpGpuPath = path.join(os.tmpdir(), `dh-gpu-helper-${Date.now()}.app`);
    try {
      fs.renameSync(gpuHelperApp, tmpGpuPath);
      exec("xattr", ["-cr", tmpGpuPath]);
      exec("xattr", ["-r", "-d", "com.apple.FinderInfo", tmpGpuPath]);
      exec("xattr", ["-r", "-d", "com.apple.fileprovider.fpfs#P", tmpGpuPath]);
      fs.renameSync(tmpGpuPath, gpuHelperApp);
      console.log(`[clean-xattrs] GPU helper app sanitized (moved to /tmp and back)`);
    } catch {
      // If rename fails, try to restore
      if (fs.existsSync(tmpGpuPath) && !fs.existsSync(gpuHelperApp)) {
        try {
          fs.renameSync(tmpGpuPath, gpuHelperApp);
        } catch {
          // ignore
        }
      }
    }
  }

  // Final cleanup on main app
  exec("xattr", ["-cr", appPath]);
  exec("xattr", ["-r", "-d", "com.apple.FinderInfo", appPath]);
  exec("xattr", ["-r", "-d", "com.apple.fileprovider.fpfs#P", appPath]);

  if (isFileProviderDir) {
    console.log(
      `[clean-xattrs] WARNING: Building in FileProvider/iCloud-synced directory. ` +
        `If codesign fails with "detritus not allowed", build in a non-synced location.`
    );
  }
};
