#!/usr/bin/env node

/**
 * Wrapper around electron-builder that prepares signing assets when the
 * required Apple certificate env vars are present. This lets CI decode the
 * certificate on the fly without persisting CSC_LINK/APPLE_CERT_PASSWORD secrets.
 */

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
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

const ensureSigningAssets = () => {
  if (process.env[SKIP_ENV] === "1") {
    console.log("[signing] SKIP_SIGNING_ASSETS=1, skipping certificate preparation.");
    return;
  }

  const base64 = process.env[CERT_ENV];
  const password = process.env[CERT_PASSWORD_ENV];

  if (!base64 || !password) {
    if (!process.env.CSC_IDENTITY_AUTO_DISCOVERY) {
      process.env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
    }
    console.log("[signing] Missing Apple certificate env vars; proceeding without signing assets.");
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

const run = () => {
  ensureSigningAssets();

  const args = process.argv.slice(2);
  const result = spawnSync(
    "electron-builder",
    args,
    {
      stdio: "inherit",
      env: process.env
    }
  );

  const code = result.status ?? 1;
  process.exit(code);
};

run();


