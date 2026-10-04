#!/usr/bin/env node

/**
 * Wrapper around electron-builder that prepares signing assets when the
 * required Apple certificate env vars are present. This lets CI decode the
 * certificate on the fly without persisting CSC_LINK/APPLE_CERT_PASSWORD secrets.
 */

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CERT_ENV = "APPLE_CERTIFICATE_BASE64";
const CERT_PASSWORD_ENV = "APPLE_CERT_PASSWORD";
const SKIP_ENV = "SKIP_SIGNING_ASSETS";
const CERT_FILENAME = "certificate.p12";

let cleanupRegistered = false;
const cleanupCallbacks = [];

const registerCleanup = (cb) => {
  cleanupCallbacks.push(cb);
  if (cleanupRegistered) {
    return;
  }
  cleanupRegistered = true;
  const handler = (event) => (err) => {
    while (cleanupCallbacks.length > 0) {
      const fn = cleanupCallbacks.pop();
      try {
        fn();
      } catch (cleanupErr) {
        console.error("[signing] Cleanup error:", cleanupErr);
      }
    }
    if (event === "uncaughtException") {
      console.error(err);
      process.exit(1);
    } else if (event !== "exit") {
      process.exit(1);
    }
  };

  process.once("exit", handler("exit"));
  process.once("SIGINT", handler("SIGINT"));
  process.once("SIGTERM", handler("SIGTERM"));
  process.once("uncaughtException", handler("uncaughtException"));
};

const shouldPrepareAppleCert = () =>
  process.platform === "darwin" || process.argv.slice(2).some((arg) => arg.startsWith("--mac"));

const hasNonEmptyEnv = (key) => typeof process.env[key] === "string" && process.env[key].length > 0;

const ensureSigningAssets = () => {
  if (process.env[SKIP_ENV] === "1" || !shouldPrepareAppleCert()) {
    console.log("[signing] Apple signing assets skipped for this platform/target.");
    return;
  }

  const base64 = process.env[CERT_ENV];
  const password = process.env[CERT_PASSWORD_ENV];

  if (!base64 || !password) {
    // If CSC_LINK/CSC_KEY_PASSWORD are already provided (e.g. via CI), do NOT
    // disable identity discovery. electron-builder needs to discover the identity
    // from the imported certificate to codesign the app.
    const hasCscLink = hasNonEmptyEnv("CSC_LINK");
    const hasCscKeyPassword = hasNonEmptyEnv("CSC_KEY_PASSWORD");

    if (!hasCscLink || !hasCscKeyPassword) {
      if (!process.env.CSC_IDENTITY_AUTO_DISCOVERY) {
        process.env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
      }
      console.log(
        "[signing] Missing Apple certificate env vars and no CSC_LINK/CSC_KEY_PASSWORD provided; proceeding without signing assets."
      );
      return;
    }

    console.log("[signing] Using existing CSC_LINK/CSC_KEY_PASSWORD (certificate already provided by environment).");
    return;
  }

  const certPath = path.join(__dirname, "..", CERT_FILENAME);

  try {
    fs.writeFileSync(certPath, Buffer.from(base64, "base64"));
    fs.chmodSync(certPath, 0o600);
    process.env.CSC_LINK = certPath;
    process.env.CSC_KEY_PASSWORD = password;
    process.env.APPLE_CERT_PASSWORD = password;
    console.log(`[signing] Prepared ${CERT_FILENAME} at ${certPath}`);
  } catch (err) {
    console.error("[signing] Failed to write certificate file:", err);
    process.exit(1);
  }

  registerCleanup(() => {
    if (fs.existsSync(certPath)) {
      try {
        fs.rmSync(certPath);
        console.log("[signing] Removed temporary certificate.p12");
      } catch (err) {
        console.error("[signing] Failed to remove temporary certificate:", err);
      }
    }
  });
};

const ensureFrontendBuildPresent = () => {
  // electron-builder copies ../frontend/dist into app resources via extraResources.
  // If it's missing, the packaged app will boot to a blank/black window.
  const distIndex = path.join(__dirname, "..", "..", "frontend", "dist", "index.html");
  if (!fs.existsSync(distIndex)) {
    console.error(
      [
        "[package] ERROR: frontend build output is missing.",
        `Expected: ${distIndex}`,
        "",
        "Build it first:",
        "  npm --prefix frontend ci",
        "  npm --prefix frontend run build",
        "",
        "Then package desktop again:",
        "  npm --prefix desktop run build",
        "  npm --prefix desktop run package",
      ].join("\n")
    );
    process.exit(1);
  }
};

const targetsWindows = (args) =>
  process.platform === "win32" ||
  args.some((arg) => arg === "--win" || arg.startsWith("--win=") || /^win/i.test(arg));

const run = () => {
  ensureSigningAssets();
  ensureFrontendBuildPresent();

  const compiledMain = path.join(__dirname, "..", "out", "main.js");
  if (!fs.existsSync(compiledMain)) {
    console.error(
      [
        "[package] ERROR: compiled main process output is missing.",
        `Expected: ${compiledMain}`,
        "",
        "Build desktop first:",
        "  npm --prefix desktop run build",
      ].join("\n")
    );
    process.exit(1);
  }

  const args = process.argv.slice(2);
  // SKIP_SIGNING_ASSETS only skipped Apple cert prep; electron-builder 26 still
  // attempts Azure Trusted Signing on Windows when azureSignOptions is set.
  // CLI `--config.win.azureSignOptions=null` passes the string "null" (invalid);
  // merge a JSON override file with a real null instead.
  if (process.env[SKIP_ENV] === "1" && targetsWindows(args)) {
    // Write a temp override so azureSignOptions is JSON null (not the CLI string "null").
    // desktop/build/ is gitignored, so do not rely on a committed file here.
    const unsignedWinConfig = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "eb-unsigned-win-")),
      "electron-builder-unsigned-win.json"
    );
    fs.writeFileSync(
      unsignedWinConfig,
      JSON.stringify({
        directories: { output: "release" },
        win: { azureSignOptions: null, signAndEditExecutable: false },
      })
    );
    registerCleanup(() => {
      fs.rmSync(path.dirname(unsignedWinConfig), { recursive: true, force: true });
    });
    args.push("--config", unsignedWinConfig);
    console.log("[signing] SKIP_SIGNING_ASSETS=1: skipping Azure Trusted Signing for Windows.");
  }
  const binName = process.platform === "win32" ? "electron-builder.cmd" : "electron-builder";
  const localBin = path.join(__dirname, "..", "node_modules", ".bin", binName);
  const executable = fs.existsSync(localBin) ? localBin : binName;
  const result = spawnSync(executable, args, {
    stdio: "inherit",
    env: process.env,
    shell: process.platform === "win32"
  });

  if (result.error) {
    console.error("[signing] electron-builder failed to launch:", result.error);
    process.exit(1);
  }

  const code = result.status ?? 1;
  process.exit(code);
};

run();


