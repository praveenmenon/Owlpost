#!/usr/bin/env node
/* eslint-disable no-console */

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SERVER_ENDPOINT = "http://127.0.0.1:7242/ingest/a236fb0f-37d2-4289-acee-57e067810d07";
const SESSION_ID = "debug-session";
const runId = process.env.DH_DEBUG_RUN_ID || "afterpack-xattrs";

async function postLog(payload) {
  try {
    const res = await fetch(SERVER_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    return res.status;
  } catch {
    return null;
  }
}

function exec(cmd, args) {
  const res = spawnSync(cmd, args, { encoding: "utf8" });
  return {
    status: typeof res.status === "number" ? res.status : -1,
    stdout: (res.stdout || "").toString(),
    stderr: (res.stderr || "").toString()
  };
}

function countMatches(haystack, needleRe) {
  const m = haystack.match(needleRe);
  return m ? m.length : 0;
}

function collectOffendingPaths(xattrOutput, limit = 5) {
  // xattr -lr output format varies; sometimes it prints:
  //   /path/to/file:
  // and sometimes:
  //   /path/to/file
  const lines = (xattrOutput || "").split("\n");
  let currentPath = "";
  const offenders = [];
  let currentHasBad = false;
  const pushIfBad = () => {
    if (currentPath && currentHasBad) offenders.push(currentPath);
    currentHasBad = false;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.startsWith("/")) {
      pushIfBad();
      currentPath = line.replace(/:$/, "").trim();
      if (offenders.length >= limit) break;
      continue;
    }
    if (line.includes("com.apple.FinderInfo") || line.includes("com.apple.ResourceFork")) {
      currentHasBad = true;
    }
  }
  pushIfBad();
  return offenders.slice(0, limit);
}

function countFindOutput(out) {
  const lines = (out || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length;
}

function firstLine(s) {
  const line = (s || "").toString().split("\n")[0] || "";
  return line.length > 220 ? `${line.slice(0, 220)}…` : line;
}

function firstNonEmptyLine(s) {
  const line =
    (s || "")
      .toString()
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length > 0) || "";
  return line.length > 220 ? `${line.slice(0, 220)}…` : line;
}

function truncate(s, max = 800) {
  const str = (s || "").toString();
  return str.length > max ? `${str.slice(0, max)}…` : str;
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
  // --norsrc: don't copy resource forks or extended attributes.
  // --hfsCompression: preserve HFS+ compression if present (harmless if not).
  const dittoToTmp = exec("/usr/bin/ditto", ["--norsrc", "--hfsCompression", bundlePath, tmpBundlePath]);
  if (dittoToTmp.status !== 0) {
    safeRmDir(tmpParent);
    return { ok: false, cpToTmpStatus: dittoToTmp.status, cpBackStatus: null, method: "ditto" };
  }

  // Replace original contents with sanitized copy (copy back avoids cross-device rename issues).
  safeRmDir(bundlePath);
  const dittoBack = exec("/usr/bin/ditto", ["--norsrc", "--hfsCompression", tmpBundlePath, bundlePath]);
  safeRmDir(tmpParent);
  return {
    ok: dittoBack.status === 0,
    cpToTmpStatus: dittoToTmp.status,
    cpBackStatus: dittoBack.status,
    method: "ditto"
  };
}

function xattrCountsForPath(p) {
  if (!p) return { status: -1, finderInfoCount: 0, resourceForkCount: 0 };
  const res = exec("xattr", ["-l", p]);
  const out = `${res.stdout}\n${res.stderr}`;
  return {
    status: res.status,
    finderInfoCount: countMatches(out, /com\.apple\.FinderInfo/g),
    resourceForkCount: countMatches(out, /com\.apple\.ResourceFork/g)
  };
}

function scanRecursiveXattrOwners(rootPath, attrName, limit = 6) {
  if (!rootPath) return { status: -1, count: 0, sample: [] };
  // Output format: "<path>: <attr>"
  const res = exec("xattr", ["-r", rootPath]);
  const out = `${res.stdout}\n${res.stderr}`;
  const lines = out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => l.includes(`: ${attrName}`));
  const sample = lines.slice(0, limit);
  return { status: res.status, count: lines.length, sample };
}

function listXattrKeys(p, limit = 12) {
  if (!p) return { status: -1, keys: [] };
  // Use name-only output (no values) to avoid spewing binary data and to keep logs safe.
  const res = exec("xattr", [p]);
  const out = `${res.stdout}\n${res.stderr}`;
  const keys = out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  // unique + cap
  const uniq = [];
  for (const k of keys) {
    if (!uniq.includes(k)) uniq.push(k);
    if (uniq.length >= limit) break;
  }
  return { status: res.status, keys: uniq };
}

exports.default = async function cleanXattrs(context) {
  if (process.platform !== "darwin") return;

  const { appOutDir, packager, arch } = context || {};
  const appName = packager?.appInfo?.productFilename || "DataHopper";
  const appPath = appOutDir ? path.join(appOutDir, `${appName}.app`) : "";
  const gpuHelperApp = appPath ? path.join(appPath, "Contents", "Frameworks", `${appName} Helper (GPU).app`) : "";
  const gpuHelperBin = appPath
    ? path.join(
        appPath,
        "Contents",
        "Frameworks",
        `${appName} Helper (GPU).app`,
        "Contents",
        "MacOS",
        `${appName} Helper (GPU)`
      )
    : "";

  // Detect if we're in a FileProvider/iCloud-synced directory (these re-materialize FinderInfo xattrs).
  const isFileProviderDir =
    appOutDir &&
    (appOutDir.includes("/Library/Mobile Documents") ||
      appOutDir.includes("/iCloud") ||
      fs.existsSync(path.join(appOutDir, ".icloud")));

  // #region agent log H1
  await postLog({
    sessionId: SESSION_ID,
    runId,
    hypothesisId: "H1",
    location: "desktop/scripts/clean-xattrs.js:entry",
    message: "afterPack hook invoked (will inspect/clear xattrs)",
    data: {
      arch: typeof arch === "number" ? arch : null,
      appOutDir: appOutDir ? "<set>" : "<unset>",
      appPath: appPath ? "<set>" : "<unset>",
      gpuHelperBin: gpuHelperBin ? "<set>" : "<unset>",
      isFileProviderDir: isFileProviderDir
    },
    timestamp: Date.now()
  });
  // #endregion agent log H1

  if (!appPath) return;

  // When signing is enabled, avoid *reading* xattrs after cleanup (xattr listing/recursive scans)
  // because FileProvider-backed folders can re-materialize FinderInfo during reads.
  // We'll rely on codesign preflights as the ground truth in that mode.
  // NOTE: Do NOT gate this on CSC_IDENTITY_AUTO_DISCOVERY. Users sometimes export it as "false"
  // during troubleshooting, but they still intend a signing run when CSC_LINK is present.
  const signingIntended =
    process.env.SKIP_SIGNING_ASSETS !== "1" &&
    typeof process.env.CSC_LINK === "string" &&
    process.env.CSC_LINK.length > 0 &&
    typeof process.env.CSC_KEY_PASSWORD === "string" &&
    process.env.CSC_KEY_PASSWORD.length > 0;

  // Track cleanup command exit codes (no xattr reads) so we can debug failures deterministically.
  const cleanupStatus = {
    xattrCrApp: null,
    xattrCrGpuApp: null,
    xattrCApp: null,
    xattrCGpuApp: null,
    xattrCGpuBin: null,
    delFinderRootApp: null,
    delFinderRecApp: null,
    delFinderRootGpuApp: null,
    delFinderRecGpuApp: null,
    delFpRootApp: null,
    delFpRecApp: null,
    delFpRootGpuApp: null,
    delFpRecGpuApp: null
  };

  // Look for AppleDouble sidecars (._*) which can also trigger "detritus not allowed".
  const appleDoubleBefore = exec("find", [appPath, "-name", "._*", "-print"]);
  const dsStoreBefore = exec("find", [appPath, "-name", ".DS_Store", "-print"]);
  const appleDoubleCount = countFindOutput(appleDoubleBefore.stdout);
  const dsStoreCount = countFindOutput(dsStoreBefore.stdout);

  // #region agent log H5
  await postLog({
    sessionId: SESSION_ID,
    runId,
    hypothesisId: "H5",
    location: "desktop/scripts/clean-xattrs.js:find-before",
    message: "AppleDouble/DS_Store scan before cleanup",
    data: { appleDoubleCount, dsStoreCount },
    timestamp: Date.now()
  });
  // #endregion agent log H5

  // xattr -lr can be big; we only count the problematic attribute names.
  const before = exec("xattr", ["-lr", appPath]);
  const beforeOut = `${before.stdout}\n${before.stderr}`;
  const finderInfoCount = countMatches(beforeOut, /com\.apple\.FinderInfo/g);
  const resourceForkCount = countMatches(beforeOut, /com\.apple\.ResourceFork/g);
  const beforeOffenders = collectOffendingPaths(beforeOut, 5);

  // Also inspect the specific GPU helper binary that codesign reported.
  const gpuBefore = gpuHelperBin ? exec("xattr", ["-l", gpuHelperBin]) : { status: -1, stdout: "", stderr: "" };
  const gpuBeforeOut = `${gpuBefore.stdout}\n${gpuBefore.stderr}`;
  const gpuFinderBefore = countMatches(gpuBeforeOut, /com\.apple\.FinderInfo/g);
  const gpuRsrcBefore = countMatches(gpuBeforeOut, /com\.apple\.ResourceFork/g);
  const gpuAppBefore = xattrCountsForPath(gpuHelperApp);

  // #region agent log H2
  await postLog({
    sessionId: SESSION_ID,
    runId,
    hypothesisId: "H2",
    location: "desktop/scripts/clean-xattrs.js:before",
    message: "xattr scan before cleanup",
    data: {
      status: before.status,
      finderInfoCount,
      resourceForkCount,
      offenders: beforeOffenders,
      gpuStatus: gpuBefore.status,
      gpuFinderInfoCount: gpuFinderBefore,
      gpuResourceForkCount: gpuRsrcBefore,
      gpuAppStatus: gpuAppBefore.status,
      gpuAppFinderInfoCount: gpuAppBefore.finderInfoCount,
      gpuAppResourceForkCount: gpuAppBefore.resourceForkCount
    },
    timestamp: Date.now()
  });
  // #endregion agent log H2

  if (isFileProviderDir) {
    console.log(
      `[clean-xattrs] WARNING: App bundle is in a FileProvider/iCloud-synced directory. ` +
        `FinderInfo xattrs may re-materialize between cleanup and electron-builder signing. ` +
        `Consider building in a non-synced location (e.g., ~/Library/Caches or /tmp).`
    );
  }

  if (before.status === 0 && (finderInfoCount > 0 || resourceForkCount > 0)) {
    console.log(`[clean-xattrs] Detected FinderInfo/ResourceFork xattrs. Cleaning recursively: ${appPath}`);
  }

  // Delete AppleDouble + DS_Store files pre-signing.
  exec("find", [appPath, "-name", "._*", "-delete"]);
  exec("find", [appPath, "-name", ".DS_Store", "-delete"]);

  const cleaned = exec("xattr", ["-cr", appPath]);
  cleanupStatus.xattrCrApp = cleaned.status;
  if (cleaned.status !== 0) {
    console.log(`[clean-xattrs] WARNING: xattr -cr failed (status=${cleaned.status}).`);
  }

  // codesign can reject specific xattrs even if a broad clear appears to succeed.
  // Explicitly remove FinderInfo/ResourceFork recursively from the app bundle (and GPU helper bundle).
  // Important: xattr -r may not remove attributes on the *root directory itself*.
  // So we do both: delete on root + delete recursively.
  const rmFinderRoot = exec("xattr", ["-d", "com.apple.FinderInfo", appPath]);
  cleanupStatus.delFinderRootApp = rmFinderRoot.status;
  const rmRsrcRoot = exec("xattr", ["-d", "com.apple.ResourceFork", appPath]);
  const rmProvRoot = exec("xattr", ["-d", "com.apple.provenance", appPath]);
  const rmFinder = exec("xattr", ["-r", "-d", "com.apple.FinderInfo", appPath]);
  cleanupStatus.delFinderRecApp = rmFinder.status;
  const rmRsrc = exec("xattr", ["-r", "-d", "com.apple.ResourceFork", appPath]);
  const rmProv = exec("xattr", ["-r", "-d", "com.apple.provenance", appPath]);
  // IMPORTANT: codesign reports the disallowed xattr on the GPU helper *bundle directory*,
  // so we must delete recursively on that bundle as well.
  const rmFinderGpuRoot = gpuHelperApp ? exec("xattr", ["-d", "com.apple.FinderInfo", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };
  cleanupStatus.delFinderRootGpuApp = rmFinderGpuRoot.status;
  const rmRsrcGpuRoot = gpuHelperApp ? exec("xattr", ["-d", "com.apple.ResourceFork", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };
  const rmProvGpuRoot = gpuHelperApp ? exec("xattr", ["-d", "com.apple.provenance", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };
  const rmFinderGpu = gpuHelperApp ? exec("xattr", ["-r", "-d", "com.apple.FinderInfo", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };
  cleanupStatus.delFinderRecGpuApp = rmFinderGpu.status;
  const rmRsrcGpu = gpuHelperApp ? exec("xattr", ["-r", "-d", "com.apple.ResourceFork", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };
  const rmProvGpu = gpuHelperApp ? exec("xattr", ["-r", "-d", "com.apple.provenance", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };

  // Final pass: clear xattrs on the root paths themselves (we've observed FinderInfo
  // can remain on the GPU helper .app directory even after recursive deletes).
  const clearRootApp = exec("xattr", ["-c", appPath]);
  cleanupStatus.xattrCApp = clearRootApp.status;
  const clearRootGpuApp = gpuHelperApp ? exec("xattr", ["-c", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };
  cleanupStatus.xattrCGpuApp = clearRootGpuApp.status;
  const clearRootGpuBin = gpuHelperBin ? exec("xattr", ["-c", gpuHelperBin]) : { status: -1, stdout: "", stderr: "" };
  cleanupStatus.xattrCGpuBin = clearRootGpuBin.status;

  // Some xattrs (notably FinderInfo) can reappear on directory roots after other cleanup steps.
  // Re-run recursive clear to ensure nested bundles/binaries are clean right before signing.
  const clearRecAppFinal = exec("xattr", ["-cr", appPath]);
  cleanupStatus.xattrCrApp = clearRecAppFinal.status;
  const clearRecGpuFinal = gpuHelperApp ? exec("xattr", ["-cr", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };
  cleanupStatus.xattrCrGpuApp = clearRecGpuFinal.status;

  // FileProvider attributes can correlate with FinderInfo being restored. Try deleting them too.
  const rmFpRoot = exec("xattr", ["-d", "com.apple.fileprovider.fpfs#P", appPath]);
  cleanupStatus.delFpRootApp = rmFpRoot.status;
  const rmFpRec = exec("xattr", ["-r", "-d", "com.apple.fileprovider.fpfs#P", appPath]);
  cleanupStatus.delFpRecApp = rmFpRec.status;
  const rmFpGpuRoot = gpuHelperApp ? exec("xattr", ["-d", "com.apple.fileprovider.fpfs#P", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };
  cleanupStatus.delFpRootGpuApp = rmFpGpuRoot.status;
  const rmFpGpuRec = gpuHelperApp ? exec("xattr", ["-r", "-d", "com.apple.fileprovider.fpfs#P", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };
  cleanupStatus.delFpRecGpuApp = rmFpGpuRec.status;

  // FINAL FINAL: explicitly delete FinderInfo again (recursive + root).
  // We have runtime evidence that this exact attribute is what causes `codesign` to fail.
  const rmFinderRootFinal = exec("xattr", ["-d", "com.apple.FinderInfo", appPath]);
  cleanupStatus.delFinderRootApp = rmFinderRootFinal.status;
  const rmFinderRecFinal = exec("xattr", ["-r", "-d", "com.apple.FinderInfo", appPath]);
  cleanupStatus.delFinderRecApp = rmFinderRecFinal.status;
  const rmFinderGpuRootFinal = gpuHelperApp ? exec("xattr", ["-d", "com.apple.FinderInfo", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };
  cleanupStatus.delFinderRootGpuApp = rmFinderGpuRootFinal.status;
  const rmFinderGpuRecFinal = gpuHelperApp ? exec("xattr", ["-r", "-d", "com.apple.FinderInfo", gpuHelperApp]) : { status: -1, stdout: "", stderr: "" };
  cleanupStatus.delFinderRecGpuApp = rmFinderGpuRecFinal.status;

  console.log(
    `[clean-xattrs] rm-xattrs status: app root FinderInfo=${rmFinderRoot.status} ResourceFork=${rmRsrcRoot.status} ` +
      `Provenance=${rmProvRoot.status} ` +
      `app -r FinderInfo=${rmFinder.status} ResourceFork=${rmRsrc.status} Provenance=${rmProv.status} ` +
      `gpuHelperApp root FinderInfo=${rmFinderGpuRoot.status} ResourceFork=${rmRsrcGpuRoot.status} Provenance=${rmProvGpuRoot.status} ` +
      `gpuHelperApp -r FinderInfo=${rmFinderGpu.status} ResourceFork=${rmRsrcGpu.status} Provenance=${rmProvGpu.status}`
  );
  console.log(
    `[clean-xattrs] xattr -c status: app=${clearRootApp.status} gpuApp=${clearRootGpuApp.status} gpuBin=${clearRootGpuBin.status}`
  );
  console.log(
    `[clean-xattrs] xattr -cr final status: app=${clearRecAppFinal.status} gpuApp=${clearRecGpuFinal.status}`
  );
  console.log(
    `[clean-xattrs] FileProvider delete status: app root=${rmFpRoot.status} app -r=${rmFpRec.status} ` +
      `gpuApp root=${rmFpGpuRoot.status} gpuApp -r=${rmFpGpuRec.status}`
  );
  console.log(
    `[clean-xattrs] FinderInfo final delete status: app root=${rmFinderRootFinal.status} app -r=${rmFinderRecFinal.status} ` +
      `gpuApp root=${rmFinderGpuRootFinal.status} gpuApp -r=${rmFinderGpuRecFinal.status}`
  );

  // In signing mode, do not enumerate xattrs after cleanup; go straight to codesign preflight and exit.
  if (signingIntended) {
    // #region agent log H12
    await postLog({
      sessionId: SESSION_ID,
      runId,
      hypothesisId: "H12",
      location: "desktop/scripts/clean-xattrs.js:cleanup-status",
      message: "Cleanup command exit codes (signingIntended)",
      data: cleanupStatus,
      timestamp: Date.now()
    });
    // #endregion agent log H12

    // If root-level deletes are failing (common under FileProvider), sanitize the whole .app bundle
    // by copying without extended attributes and copying back. Then proceed to codesign preflights.
    const shouldSanitize =
      cleanupStatus.delFinderRootGpuApp === 1 ||
      cleanupStatus.delFpRootApp === 1 ||
      cleanupStatus.delFpRootGpuApp === 1;

    let sanitizeResult = { attempted: false, ok: false, cpToTmpStatus: null, cpBackStatus: null };
    if (shouldSanitize) {
      const res = sanitizeBundleViaCpNoXattr(appPath);
      sanitizeResult = { attempted: true, ...res };
      console.log(
        `[clean-xattrs] sanitize bundle via cp -X attempted=${sanitizeResult.attempted} ok=${sanitizeResult.ok} ` +
          `cpToTmp=${sanitizeResult.cpToTmpStatus} cpBack=${sanitizeResult.cpBackStatus}`
      );
    }

    // #region agent log H13
    await postLog({
      sessionId: SESSION_ID,
      runId,
      hypothesisId: "H13",
      location: "desktop/scripts/clean-xattrs.js:sanitize",
      message: "Sanitize app bundle via cp -R -X and copy back",
      data: sanitizeResult,
      timestamp: Date.now()
    });
    // #endregion agent log H13

    // Preflight 3 (no secrets): try ad-hoc signing with hardened runtime + entitlements.
    if (gpuHelperBin) {
      const adhocRuntime = exec("codesign", [
        "--force",
        "--sign",
        "-",
        "--options",
        "runtime",
        "--entitlements",
        "entitlements.mac.plist",
        "--verbose=4",
        gpuHelperBin
      ]);
      const out = `${adhocRuntime.stdout}\n${adhocRuntime.stderr}`;
      const nonEmpty = firstNonEmptyLine(out);
      if (adhocRuntime.status !== 0) {
        console.log(`[clean-xattrs] adhoc-runtime preflight failed: ${nonEmpty || "<no-message>"}`);
      }
      // Don't remove ad-hoc signature - it proves the binary is clean.
      // electron-builder's --force will overwrite it anyway.
      // else {
      //   exec("codesign", ["--remove-signature", gpuHelperBin]);
      // }

      // #region agent log H10
      await postLog({
        sessionId: SESSION_ID,
        runId,
        hypothesisId: "H10",
        location: "desktop/scripts/clean-xattrs.js:codesign-adhoc-runtime",
        message: "Ad-hoc codesign with runtime+entitlements preflight on GPU helper",
        data: { status: adhocRuntime.status, stderrFirstNonEmpty: nonEmpty ? nonEmpty : "<empty>" },
        timestamp: Date.now()
      });
      // #endregion agent log H10
    }

    // Preflight 2: electron-builder-like signing.
    // (Existing H8 logic already runs later in the file, but running it here avoids post-cleanup xattr reads.)
    // NOTE: Keep this in sync with the later implementation if that block changes.
    let eb = {
      ran: false,
      keychainFileName: "",
      identityPrefix: "",
      status: null,
      stderrFirstLine: "",
      stderrFirstNonEmpty: "",
      outSnippet: "",
      hasDetritusString: false
    };
    try {
      const keychainFile = (await packager?.codeSigningInfo?.value)?.keychainFile || "";
      if (keychainFile && gpuHelperBin) {
        const ids = exec("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning", keychainFile]);
        const idOut = `${ids.stdout}\n${ids.stderr}`;
        const line = idOut
          .split("\n")
          .map((l) => l.trim())
          .find((l) => l.includes("Developer ID Application:"));
        const m = line ? line.match(/([0-9A-F]{40})/) : null;
        const identity = m && m[1] ? m[1] : "";
        if (identity) {
          const res = exec("codesign", [
            "--sign",
            identity,
            "--force",
            "--keychain",
            keychainFile,
            "--timestamp",
            "--options",
            "runtime",
            "--entitlements",
            "entitlements.mac.plist",
            "--verbose=4",
            gpuHelperBin
          ]);
          const out = `${res.stdout}\n${res.stderr}`;
          // Don't remove signature - let electron-builder's --force overwrite it.
          // Removing signature may trigger FileProvider to re-add FinderInfo xattrs.
          // if (res.status === 0) {
          //   exec("codesign", ["--remove-signature", gpuHelperBin]);
          // }
          const outTrim = out.toString();
          eb = {
            ran: true,
            keychainFileName: path.basename(keychainFile),
            identityPrefix: identity.slice(0, 10),
            status: res.status,
            stderrFirstLine: firstLine(res.stderr),
            stderrFirstNonEmpty: firstNonEmptyLine(outTrim),
            outSnippet: truncate(outTrim),
            hasDetritusString: outTrim.includes("detritus not allowed") || outTrim.includes("resource fork")
          };
        }
      }
    } catch {
      // ignore
    }

    // #region agent log H8
    await postLog({
      sessionId: SESSION_ID,
      runId,
      hypothesisId: "H8",
      location: "desktop/scripts/clean-xattrs.js:codesign-eb-preflight",
      message: "Electron-builder-like codesign preflight on GPU helper binary (signingIntended path)",
      data: eb,
      timestamp: Date.now()
    });
    // #endregion agent log H8

    if (eb.ran && typeof eb.status === "number" && eb.status !== 0) {
      console.log(`[clean-xattrs] eb-preflight failed: ${eb.stderrFirstNonEmpty || "<no-message>"}`);
    }

    // Final cleanup pass: aggressively remove xattrs one more time right before electron-builder signs.
    // For the GPU helper app specifically (which often has root-level FinderInfo we can't delete),
    // temporarily move it to /tmp, clean it there, and move it back to break FileProvider tracking.
    let gpuHelperSanitized = false;
    let gpuHelperSanitizeStatus = { moveToTmp: null, cleanInTmp: null, moveBack: null };
    if (gpuHelperApp && fs.existsSync(gpuHelperApp)) {
      const tmpGpuPath = path.join(os.tmpdir(), `dh-gpu-helper-${Date.now()}.app`);
      // Move to /tmp (rename is atomic, breaks FileProvider tracking)
      try {
        fs.renameSync(gpuHelperApp, tmpGpuPath);
        gpuHelperSanitizeStatus.moveToTmp = 0;
        // Clean in /tmp (non-FileProvider location)
        exec("xattr", ["-cr", tmpGpuPath]);
        exec("xattr", ["-r", "-d", "com.apple.FinderInfo", tmpGpuPath]);
        exec("xattr", ["-r", "-d", "com.apple.fileprovider.fpfs#P", tmpGpuPath]);
        gpuHelperSanitizeStatus.cleanInTmp = 0;
        // Move back
        fs.renameSync(tmpGpuPath, gpuHelperApp);
        gpuHelperSanitizeStatus.moveBack = 0;
        gpuHelperSanitized = true;
      } catch (err) {
        // If rename fails, try to restore
        if (fs.existsSync(tmpGpuPath) && !fs.existsSync(gpuHelperApp)) {
          try {
            fs.renameSync(tmpGpuPath, gpuHelperApp);
          } catch {
            // ignore
          }
        }
        gpuHelperSanitizeStatus.moveToTmp = -1;
      }
    }

    // Clean main app (usual cleanup)
    const finalClearApp = exec("xattr", ["-cr", appPath]);
    const finalDelFinderApp = exec("xattr", ["-r", "-d", "com.apple.FinderInfo", appPath]);
    const finalDelFpApp = exec("xattr", ["-r", "-d", "com.apple.fileprovider.fpfs#P", appPath]);

    // #region agent log H14
    await postLog({
      sessionId: SESSION_ID,
      runId,
      hypothesisId: "H14",
      location: "desktop/scripts/clean-xattrs.js:final-cleanup",
      message: "Final aggressive xattr cleanup pass before returning (GPU helper moved to /tmp and back to break FileProvider tracking)",
      data: {
        gpuHelperSanitized,
        gpuHelperSanitizeStatus,
        finalClearAppStatus: finalClearApp.status,
        finalDelFinderAppStatus: finalDelFinderApp.status,
        finalDelFpAppStatus: finalDelFpApp.status
      },
      timestamp: Date.now()
    });
    // #endregion agent log H14

    console.log(
      `[clean-xattrs] final cleanup pass: gpuHelperSanitized=${gpuHelperSanitized} ` +
        `(moveToTmp=${gpuHelperSanitizeStatus.moveToTmp} cleanInTmp=${gpuHelperSanitizeStatus.cleanInTmp} moveBack=${gpuHelperSanitizeStatus.moveBack}) ` +
        `clear app=${finalClearApp.status} delFinder app=${finalDelFinderApp.status} delFp app=${finalDelFpApp.status}`
    );

    // Warn if building in FileProvider-backed directory (FinderInfo may re-materialize and cause codesign to fail).
    if (isFileProviderDir) {
      console.log(
        `[clean-xattrs] WARNING: Building in FileProvider/iCloud-synced directory. ` +
          `If codesign fails with "detritus not allowed", this is likely due to FileProvider re-materializing FinderInfo. ` +
          `Workaround: Build in a non-synced location (move workspace out of ~/Documents, or disable iCloud sync for this directory).`
      );
    }

    // Critical: don't read xattrs after this point in signing mode (would trigger FileProvider re-materialization).
    return;
  }

  const appKeysAfter = listXattrKeys(appPath);
  const gpuAppKeysAfter = listXattrKeys(gpuHelperApp);
  const gpuBinKeysAfter = listXattrKeys(gpuHelperBin);
  console.log(
    `[clean-xattrs] xattr keys after cleanup: app=${appKeysAfter.keys.length} gpuApp=${gpuAppKeysAfter.keys.length} gpuBin=${gpuBinKeysAfter.keys.length}`
  );
  if (appKeysAfter.keys.length > 0 || gpuAppKeysAfter.keys.length > 0 || gpuBinKeysAfter.keys.length > 0) {
    console.log(`[clean-xattrs] xattr keys (names only): app=[${appKeysAfter.keys.join(",")}]`);
    console.log(`[clean-xattrs] xattr keys (names only): gpuApp=[${gpuAppKeysAfter.keys.join(",")}]`);
    console.log(`[clean-xattrs] xattr keys (names only): gpuBin=[${gpuBinKeysAfter.keys.join(",")}]`);
  }

  // Locate any remaining FinderInfo recursively (this is what codesign is failing on).
  const finderInGpu = scanRecursiveXattrOwners(gpuHelperApp, "com.apple.FinderInfo");
  const finderInApp = scanRecursiveXattrOwners(appPath, "com.apple.FinderInfo");
  if (finderInGpu.count > 0 || finderInApp.count > 0) {
    console.log(`[clean-xattrs] FinderInfo remains: app=${finderInApp.count} gpuApp=${finderInGpu.count}`);
    if (finderInGpu.sample.length > 0) console.log(`[clean-xattrs] FinderInfo sample (gpuApp): ${finderInGpu.sample[0]}`);
    if (finderInApp.sample.length > 0) console.log(`[clean-xattrs] FinderInfo sample (app): ${finderInApp.sample[0]}`);
  }

  // #region agent log H11
  await postLog({
    sessionId: SESSION_ID,
    runId,
    hypothesisId: "H11",
    location: "desktop/scripts/clean-xattrs.js:finder-scan",
    message: "Recursive FinderInfo scan after cleanup",
    data: {
      appStatus: finderInApp.status,
      appCount: finderInApp.count,
      appSample: finderInApp.sample,
      gpuStatus: finderInGpu.status,
      gpuCount: finderInGpu.count,
      gpuSample: finderInGpu.sample
    },
    timestamp: Date.now()
  });
  // #endregion agent log H11

  // #region agent log H9
  await postLog({
    sessionId: SESSION_ID,
    runId,
    hypothesisId: "H9",
    location: "desktop/scripts/clean-xattrs.js:rm-xattrs",
    message: "Explicitly removed disallowed xattrs (FinderInfo/ResourceFork)",
    data: {
      rmFinderRootStatus: rmFinderRoot.status,
      rmRsrcRootStatus: rmRsrcRoot.status,
      rmProvRootStatus: rmProvRoot.status,
      rmFinderStatus: rmFinder.status,
      rmRsrcStatus: rmRsrc.status,
      rmProvStatus: rmProv.status,
      rmFinderGpuRootStatus: rmFinderGpuRoot.status,
      rmRsrcGpuRootStatus: rmRsrcGpuRoot.status,
      rmProvGpuRootStatus: rmProvGpuRoot.status,
      rmFinderGpuStatus: rmFinderGpu.status,
      rmRsrcGpuStatus: rmRsrcGpu.status,
      rmProvGpuStatus: rmProvGpu.status,
      clearRootAppStatus: clearRootApp.status,
      clearRootGpuAppStatus: clearRootGpuApp.status,
      clearRootGpuBinStatus: clearRootGpuBin.status,
      gpuHelperApp: gpuHelperApp ? "<set>" : "<unset>",
      appXattrKeys: appKeysAfter.keys,
      gpuAppXattrKeys: gpuAppKeysAfter.keys,
      gpuBinXattrKeys: gpuBinKeysAfter.keys
    },
    timestamp: Date.now()
  });
  // #endregion agent log H9

  // #region agent log H3
  await postLog({
    sessionId: SESSION_ID,
    runId,
    hypothesisId: "H3",
    location: "desktop/scripts/clean-xattrs.js:clean",
    message: "xattr -cr executed",
    data: { status: cleaned.status, stderr: cleaned.stderr ? "<nonempty>" : "<empty>" },
    timestamp: Date.now()
  });
  // #endregion agent log H3

  // Re-scan quickly (still may be large, but we only count names).
  const after = exec("xattr", ["-lr", appPath]);
  const afterOut = `${after.stdout}\n${after.stderr}`;
  const finderInfoAfter = countMatches(afterOut, /com\.apple\.FinderInfo/g);
  const resourceForkAfter = countMatches(afterOut, /com\.apple\.ResourceFork/g);
  const afterOffenders = collectOffendingPaths(afterOut, 5);

  const gpuAfter = gpuHelperBin ? exec("xattr", ["-l", gpuHelperBin]) : { status: -1, stdout: "", stderr: "" };
  const gpuAfterOut = `${gpuAfter.stdout}\n${gpuAfter.stderr}`;
  const gpuFinderAfter = countMatches(gpuAfterOut, /com\.apple\.FinderInfo/g);
  const gpuRsrcAfter = countMatches(gpuAfterOut, /com\.apple\.ResourceFork/g);
  const gpuAppAfter = xattrCountsForPath(gpuHelperApp);

  // #region agent log H4
  await postLog({
    sessionId: SESSION_ID,
    runId,
    hypothesisId: "H4",
    location: "desktop/scripts/clean-xattrs.js:after",
    message: "xattr scan after cleanup",
    data: {
      status: after.status,
      finderInfoCount: finderInfoAfter,
      resourceForkCount: resourceForkAfter,
      offenders: afterOffenders,
      gpuStatus: gpuAfter.status,
      gpuFinderInfoCount: gpuFinderAfter,
      gpuResourceForkCount: gpuRsrcAfter,
      gpuAppStatus: gpuAppAfter.status,
      gpuAppFinderInfoCount: gpuAppAfter.finderInfoCount,
      gpuAppResourceForkCount: gpuAppAfter.resourceForkCount
    },
    timestamp: Date.now()
  });
  // #endregion agent log H4

  if (after.status === 0 && (finderInfoAfter > 0 || resourceForkAfter > 0)) {
    console.log(
      `[clean-xattrs] WARNING: xattrs still present after cleanup ` +
        `(FinderInfo=${finderInfoAfter}, ResourceFork=${resourceForkAfter}).`
    );
  }

  // Preflight: attempt an ad-hoc codesign on the specific GPU helper binary to
  // see if codesign still detects "detritus" at this moment. Then remove signature
  // so electron-builder's real signing step can proceed cleanly.
  if (gpuHelperBin) {
    const adhoc = exec("codesign", ["--force", "--sign", "-", gpuHelperBin]);
    const adhocOut = `${adhoc.stdout}\n${adhoc.stderr}`;

    // #region agent log H6
    await postLog({
      sessionId: SESSION_ID,
      runId,
      hypothesisId: "H6",
      location: "desktop/scripts/clean-xattrs.js:codesign-adhoc",
      message: "Ad-hoc codesign preflight on GPU helper binary",
      data: { status: adhoc.status, stderrFirstLine: firstLine(adhocOut) },
      timestamp: Date.now()
    });
    // #endregion agent log H6

    if (adhoc.status === 0) {
      const removed = exec("codesign", ["--remove-signature", gpuHelperBin]);
      const removedOut = `${removed.stdout}\n${removed.stderr}`;

      // #region agent log H7
      await postLog({
        sessionId: SESSION_ID,
        runId,
        hypothesisId: "H7",
        location: "desktop/scripts/clean-xattrs.js:codesign-remove",
        message: "Removed ad-hoc signature from GPU helper binary",
        data: { status: removed.status, stderrFirstLine: firstLine(removedOut) },
        timestamp: Date.now()
      });
      // #endregion agent log H7
    }
  }

  // Preflight 3 (no secrets): try ad-hoc signing with hardened runtime + entitlements.
  // This should reproduce the "Disallowed xattr com.apple.FinderInfo" error if any remains.
  if (gpuHelperBin) {
    const adhocRuntime = exec("codesign", [
      "--force",
      "--sign",
      "-",
      "--options",
      "runtime",
      "--entitlements",
      "entitlements.mac.plist",
      "--verbose=4",
      gpuHelperBin
    ]);
    const out = `${adhocRuntime.stdout}\n${adhocRuntime.stderr}`;
    const nonEmpty = firstNonEmptyLine(out);
    if (adhocRuntime.status !== 0) {
      console.log(`[clean-xattrs] adhoc-runtime preflight failed: ${nonEmpty || "<no-message>"}`);
    } else {
      exec("codesign", ["--remove-signature", gpuHelperBin]);
    }

    // #region agent log H10
    await postLog({
      sessionId: SESSION_ID,
      runId,
      hypothesisId: "H10",
      location: "desktop/scripts/clean-xattrs.js:codesign-adhoc-runtime",
      message: "Ad-hoc codesign with runtime+entitlements preflight on GPU helper",
      data: { status: adhocRuntime.status, stderrFirstNonEmpty: nonEmpty ? nonEmpty : "<empty>" },
      timestamp: Date.now()
    });
    // #endregion agent log H10
  }

  // Preflight 2: reproduce electron-builder signing flags using the same temp keychain
  // electron-builder will use. This tells us whether the "detritus not allowed" error
  // is tied to these flags/keychain, even though ad-hoc signing succeeds.
  let eb = {
    ran: false,
    keychainFileName: "",
    identityPrefix: "",
    status: null,
    stderrFirstLine: "",
    stderrFirstNonEmpty: "",
    outSnippet: "",
    hasDetritusString: false
  };
  try {
    const keychainFile = (await packager?.codeSigningInfo?.value)?.keychainFile || "";
    if (keychainFile && gpuHelperBin) {
      const ids = exec("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning", keychainFile]);
      const idOut = `${ids.stdout}\n${ids.stderr}`;
      const line = idOut
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l.includes("Developer ID Application:"));
      const m = line ? line.match(/([0-9A-F]{40})/) : null;
      const identity = m && m[1] ? m[1] : "";
      if (identity) {
        const res = exec("codesign", [
          "--sign",
          identity,
          "--force",
          "--keychain",
          keychainFile,
          "--timestamp",
          "--options",
          "runtime",
          "--entitlements",
          "entitlements.mac.plist",
          "--verbose=4",
          gpuHelperBin
        ]);
        const out = `${res.stdout}\n${res.stderr}`;
        if (res.status === 0) {
          exec("codesign", ["--remove-signature", gpuHelperBin]);
        }
        const outTrim = out.toString();
        eb = {
          ran: true,
          keychainFileName: path.basename(keychainFile),
          identityPrefix: identity.slice(0, 10),
          status: res.status,
          stderrFirstLine: firstLine(res.stderr),
          stderrFirstNonEmpty: firstNonEmptyLine(outTrim),
          outSnippet: truncate(outTrim),
          hasDetritusString: outTrim.includes("detritus not allowed") || outTrim.includes("resource fork")
        };
      }
    }
  } catch {
    // ignore - diagnostic only
  }

  // #region agent log H8
  await postLog({
    sessionId: SESSION_ID,
    runId,
    hypothesisId: "H8",
    location: "desktop/scripts/clean-xattrs.js:codesign-eb-preflight",
    message: "Electron-builder-like codesign preflight on GPU helper binary",
    data: eb,
    timestamp: Date.now()
  });
  // #endregion agent log H8

  if (eb.ran && typeof eb.status === "number" && eb.status !== 0) {
    console.log(`[clean-xattrs] eb-preflight failed: ${eb.stderrFirstNonEmpty || "<no-message>"}`);
  }
};


