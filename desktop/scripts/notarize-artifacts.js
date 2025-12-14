const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { notarize } = require("@electron/notarize");

const appleEnv = {
  appleId: ["DH_APPLE_ID", "APPLE_ID"],
  appleIdPassword: ["DH_APPLE_APP_SPECIFIC_PASSWORD", "APPLE_APP_SPECIFIC_PASSWORD"],
  teamId: ["DH_APPLE_TEAM_ID", "APPLE_TEAM_ID"]
};
const requiredSigningEnv = ["CSC_LINK", "CSC_KEY_PASSWORD"];

const readEnvFirst = (keys) => {
  for (const key of keys) {
    const v = process.env[key];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return "";
};

const hasAppleCredentials = () =>
  readEnvFirst(appleEnv.appleId).length > 0 &&
  readEnvFirst(appleEnv.appleIdPassword).length > 0 &&
  readEnvFirst(appleEnv.teamId).length > 0;

const hasSigningCredentials = () =>
  requiredSigningEnv.every((key) => typeof process.env[key] === "string" && process.env[key].length > 0);

const exec = (cmd, args) => {
  const result = spawnSync(cmd, args, { encoding: "utf8" });
  return {
    status: typeof result.status === "number" ? result.status : -1,
    stdout: result.stdout || "",
    stderr: result.stderr || ""
  };
};

const createTempSigningKeychain = () => {
  const cscLink = process.env.CSC_LINK;
  const cscKeyPassword = process.env.CSC_KEY_PASSWORD;
  if (typeof cscLink !== "string" || cscLink.length === 0 || typeof cscKeyPassword !== "string" || cscKeyPassword.length === 0) {
    return { keychainFile: "", identity: "" };
  }
  if (!fs.existsSync(cscLink)) {
    console.log("[notarize-artifacts] CSC_LINK file does not exist; cannot create temp keychain for DMG signing.");
    return { keychainFile: "", identity: "" };
  }

  const tmpDir = process.env.APP_BUILDER_TMP_DIR || os.tmpdir();
  const requestedKeychainFile = path.join(tmpDir, `dh-dmg-${crypto.randomBytes(8).toString("hex")}.keychain`);
  const keychainPassword = crypto.randomBytes(16).toString("base64");

  const sec = (args) => exec("/usr/bin/security", args);
  const must = (res, step) => {
    if (res.status !== 0) {
      throw new Error(`[notarize-artifacts] ${step} failed: ${res.stderr || res.stdout}`);
    }
  };

  try {
    must(sec(["create-keychain", "-p", keychainPassword, requestedKeychainFile]), "create-keychain");

    // macOS can create a "-db" suffixed keychain file on disk even if ".keychain" is provided.
    const keychainFile = fs.existsSync(requestedKeychainFile)
      ? requestedKeychainFile
      : fs.existsSync(`${requestedKeychainFile}-db`)
        ? `${requestedKeychainFile}-db`
        : requestedKeychainFile;

    must(sec(["unlock-keychain", "-p", keychainPassword, keychainFile]), "unlock-keychain");
    must(sec(["set-keychain-settings", keychainFile]), "set-keychain-settings");

    // Add to search list so codesign can resolve identity properly.
    const list = listUserKeychains();
    if (!list.includes(keychainFile)) {
      must(sec(["list-keychains", "-d", "user", "-s", keychainFile, ...list]), "list-keychains -s");
    }

    // Import cert and allow codesign to access it non-interactively.
    must(
      sec(["import", cscLink, "-k", keychainFile, "-T", "/usr/bin/codesign", "-T", "/usr/bin/productbuild", "-P", cscKeyPassword]),
      "security import"
    );
    must(
      sec(["set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", keychainPassword, keychainFile]),
      "set-key-partition-list"
    );

    // Find a Developer ID Application identity in this keychain and use the SHA-1 hash.
    const ids = sec(["find-identity", "-v", "-p", "codesigning", keychainFile]);
    const out = `${ids.stdout}\n${ids.stderr}`;
    const line = out
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.includes("Developer ID Application:"));
    const m = line ? line.match(/([0-9A-F]{40})/) : null;
    const identity = m && m[1] ? m[1] : "";

    console.log(`[notarize-artifacts] Temp keychain created for DMG signing: ${identity ? "<identity-found>" : "<identity-missing>"}`);
    return { keychainFile, identity };
  } catch (e) {
    try {
      sec(["delete-keychain", requestedKeychainFile]);
      sec(["delete-keychain", `${requestedKeychainFile}-db`]);
    } catch {
      // ignore
    }
    console.log(`[notarize-artifacts] Temp keychain setup failed: ${String(e && e.message ? e.message : e)}`);
    return { keychainFile: "", identity: "" };
  }
};

const deleteKeychainIfExists = (keychainFile) => {
  if (typeof keychainFile !== "string" || keychainFile.length === 0) return;
  try {
    exec("/usr/bin/security", ["delete-keychain", keychainFile]);
    // If caller passed ".keychain" but system created ".keychain-db", try both.
    if (!keychainFile.endsWith("-db")) {
      exec("/usr/bin/security", ["delete-keychain", `${keychainFile}-db`]);
    }
  } catch {
    // ignore
  }
};

const listUserKeychains = () => {
  const res = exec("/usr/bin/security", ["list-keychains", "-d", "user"]);
  const out = `${res.stdout}\n${res.stderr}`.trim();
  // Output is typically quoted paths, one per line.
  return out
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^"+|"+$/g, ""))
    .filter((p) => p.endsWith(".keychain") || p.endsWith(".keychain-db"));
};

const getSigningKeychainArgs = (keychainFile) => {
  // electron-builder imports CSC_LINK into a temporary keychain (keychainFile).
  // It is not always exported via CSC_KEYCHAIN, so we accept an explicit arg.
  const keychain =
    typeof keychainFile === "string" && keychainFile.length > 0 ? keychainFile : process.env.CSC_KEYCHAIN;
  return typeof keychain === "string" && keychain.length > 0 ? ["--keychain", keychain] : [];
};

const computeElectronBuilderKeychainFile = () => {
  // Mirrors app-builder-lib's createKeychain() implementation:
  // path.join(APP_BUILDER_TMP_DIR || os.tmpdir(), sha256(currentDir + "app-builder") + ".keychain")
  // Where currentDir is the project directory electron-builder runs from.
  const tmpDir = process.env.APP_BUILDER_TMP_DIR || os.tmpdir();
  const currentDir = process.cwd();
  const hex = crypto.createHash("sha256").update(currentDir).update("app-builder").digest("hex");
  return path.join(tmpDir, `${hex}.keychain`);
};

const resolveSigningKeychains = (packagerKeychainFile) => {
  const keychains = new Set();
  if (typeof process.env.CSC_KEYCHAIN === "string" && process.env.CSC_KEYCHAIN.length > 0) {
    keychains.add(process.env.CSC_KEYCHAIN);
  }
  if (typeof packagerKeychainFile === "string" && packagerKeychainFile.length > 0) {
    keychains.add(packagerKeychainFile);
  }
  const computed = computeElectronBuilderKeychainFile();
  if (computed && fs.existsSync(computed)) {
    keychains.add(computed);
  }
  for (const kc of listUserKeychains()) {
    // Heuristic: prefer temporary keychains in /var/folders or /tmp.
    if (kc.includes("/var/folders/") || kc.includes("/tmp/") || kc.includes(os.tmpdir())) {
      keychains.add(kc);
    }
  }
  return Array.from(keychains);
};

const staple = (targetPath) => {
  const result = spawnSync("xcrun", ["stapler", "staple", targetPath], { stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`Stapling failed for ${targetPath}`);
  }
};

function findSigningIdentity(appName) {
  const candidates = [
    path.join(process.cwd(), "dist", "mac", `${appName}.app`),
    path.join(process.cwd(), "dist", "mac-arm64", `${appName}.app`),
    path.join(process.cwd(), "dist", "mac-x64", `${appName}.app`)
  ];

  for (const candidate of candidates) {
    const dv = exec("codesign", ["-dv", "--verbose=4", candidate]);
    if (dv.status === 0 || (dv.stderr && dv.stderr.includes("Authority="))) {
      const out = `${dv.stdout}\n${dv.stderr}`;
      const m = out.match(/^Authority=(Developer ID Application:.*)$/m);
      if (m && m[1]) {
        return m[1].trim();
      }
    }
  }
  return "";
}

function signDmgIfNeeded(dmgPath, identity, keychains) {
  const probe = exec("codesign", ["-dv", "--verbose=2", dmgPath]);
  const alreadySigned =
    probe.status === 0 &&
    !/code object is not signed at all/i.test(`${probe.stdout}\n${probe.stderr}`) &&
    !/source=no usable signature/i.test(`${probe.stdout}\n${probe.stderr}`);

  if (alreadySigned) {
    console.log(`[notarize-artifacts] DMG already signed: ${dmgPath}`);
    return;
  }

  if (!identity) {
    throw new Error(`[notarize-artifacts] Cannot sign DMG (no Developer ID Application identity found): ${dmgPath}`);
  }

  console.log(`[notarize-artifacts] Signing DMG with ${identity}`);
  const attempts = Array.isArray(keychains) && keychains.length > 0 ? keychains : [""];
  let lastErr = "";
  for (const kc of attempts) {
    const args = ["--force", "--sign", identity, "--timestamp"];
    if (kc) args.push("--keychain", kc);
    args.push(dmgPath);
    const res = exec("codesign", args);
    if (res.status === 0) return;
    lastErr = res.stderr || res.stdout || `codesign failed with status ${res.status}`;
  }
  throw new Error(`[notarize-artifacts] DMG codesign failed: ${dmgPath}\n${lastErr}`);
}

exports.default = async function notarizeArtifacts(context) {
  const { artifactPaths, packager } = context;

  // NOTE: Some electron-builder hook contexts don't include electronPlatformName reliably.
  // Use process.platform as the source of truth.
  if (process.platform !== "darwin") {
    console.log("[notarize-artifacts] Skipping – non-mac build.");
    return;
  }

  if (!Array.isArray(artifactPaths) || artifactPaths.length === 0) {
    console.log("[notarize-artifacts] No artifacts to process.");
    return;
  }

  if (!hasAppleCredentials() || !hasSigningCredentials()) {
    console.log("[notarize-artifacts] Skipping – missing Apple ID or signing credentials.");
    console.log(`[notarize-artifacts] hasAppleCredentials=${hasAppleCredentials()} hasSigningCredentials=${hasSigningCredentials()}`);
    console.log(
      `[notarize-artifacts] env: DH_APPLE_ID=${process.env.DH_APPLE_ID ? "<set>" : "<unset>"} ` +
        `DH_APPLE_APP_SPECIFIC_PASSWORD=${process.env.DH_APPLE_APP_SPECIFIC_PASSWORD ? "<set>" : "<unset>"} ` +
        `DH_APPLE_TEAM_ID=${process.env.DH_APPLE_TEAM_ID ? "<set>" : "<unset>"} ` +
        `CSC_LINK=${process.env.CSC_LINK ? "<set>" : "<unset>"} CSC_KEY_PASSWORD=${process.env.CSC_KEY_PASSWORD ? "<set>" : "<unset>"}`
    );
    return;
  }

  const appName = packager?.appInfo?.productFilename || "DataHopper";
  const identity = findSigningIdentity(appName);
  let keychainFile = "";
  try {
    keychainFile = (await packager?.codeSigningInfo?.value)?.keychainFile || "";
  } catch {
    keychainFile = "";
  }
  const computedKeychainFile = computeElectronBuilderKeychainFile();
  const computedExists = fs.existsSync(computedKeychainFile);
  const keychains = resolveSigningKeychains(keychainFile);
  const tempKeychain = createTempSigningKeychain();
  if (tempKeychain.keychainFile) {
    keychains.unshift(tempKeychain.keychainFile);
  }
  console.log(
    `[notarize-artifacts] keychainFile=${keychainFile ? "<set>" : "<unset>"} ` +
      `CSC_KEYCHAIN=${process.env.CSC_KEYCHAIN ? "<set>" : "<unset>"} ` +
      `computedKeychain=${computedExists ? "<exists>" : "<missing>"} ` +
      `keychains=${keychains.length}`
  );
  console.log(`[notarize-artifacts] Using appName=${appName} identity=${identity ? "<found>" : "<missing>"}`);

  // Only DMG files can be signed and notarized. ZIP files are just archives of the already-signed .app bundle
  // and cannot be signed/notarized themselves. The .app bundle inside the ZIP is already signed and notarized.
  const notarizable = artifactPaths.filter((artifact) => {
    const ext = path.extname(artifact).toLowerCase();
    return ext === ".dmg";
  });

  // Log which artifacts we're skipping (ZIP files)
  const skipped = artifactPaths.filter((artifact) => {
    const ext = path.extname(artifact).toLowerCase();
    return ext === ".zip";
  });
  if (skipped.length > 0) {
    console.log(`[notarize-artifacts] Skipping ZIP files (cannot be signed/notarized): ${skipped.join(", ")}`);
    console.log(`[notarize-artifacts] ZIP files contain already-signed .app bundles and don't need notarization.`);
  }

  let appBundleId = packager?.appInfo?.bundleId || "";
  if (!appBundleId) {
    try {
      // Fallback for hook contexts where packager is undefined.
      // This file lives at desktop/scripts/, so ../package.json is desktop/package.json.
      const pkg = require("../package.json");
      appBundleId = (pkg && pkg.build && typeof pkg.build.appId === "string" && pkg.build.appId) || "";
    } catch {
      appBundleId = "";
    }
  }
  console.log(`[notarize-artifacts] appBundleId=${appBundleId ? "<set>" : "<unset>"} (packager=${packager ? "<set>" : "<unset>"})`);
  if (!appBundleId) {
    throw new Error("[notarize-artifacts] Cannot notarize artifacts: appBundleId is not available.");
  }

  if (notarizable.length === 0) {
    console.log("[notarize-artifacts] No DMG files to notarize.");
    return;
  }

  try {
    for (const artifact of notarizable) {
      const ext = path.extname(artifact).toLowerCase();
      if (ext === ".dmg") {
        const dmgIdentity = tempKeychain.identity || identity;
        signDmgIfNeeded(artifact, dmgIdentity, keychains);
      }
      console.log(`[notarize-artifacts] Submitting ${artifact} for notarization...`);
      await notarize({
        tool: "notarytool",
        appBundleId,
        appPath: artifact,
        appleId: readEnvFirst(appleEnv.appleId),
        appleIdPassword: readEnvFirst(appleEnv.appleIdPassword),
        teamId: readEnvFirst(appleEnv.teamId)
      });
      console.log(`[notarize-artifacts] Notarization complete. Stapling ${artifact}...`);
      staple(artifact);
      console.log(`[notarize-artifacts] Staple succeeded for ${artifact}`);
    }
  } finally {
    deleteKeychainIfExists(tempKeychain.keychainFile);
  }
};

