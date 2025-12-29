#!/usr/bin/env node
/* eslint-disable no-console */

const { spawnSync } = require("node:child_process");
const path = require("node:path");

const SERVER_ENDPOINT = "http://127.0.0.1:7242/ingest/a236fb0f-37d2-4289-acee-57e067810d07";
const SESSION_ID = "debug-session";

const runId = process.env.DH_DEBUG_RUN_ID || "verify-pre";

async function postLog(payload) {
  try {
    const res = await fetch(SERVER_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    return res.status;
  } catch (err) {
    // Keep verifier behavior identical even if ingest is unavailable.
    // Intentionally no secrets/PII here.
    console.error("[debug-ingest] log post failed:", String(err && err.message ? err.message : err));
    return null;
  }
}

function exec(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  return {
    status: typeof res.status === "number" ? res.status : -1,
    stdout: (res.stdout || "").toString(),
    stderr: (res.stderr || "").toString()
  };
}

function truncate(s, max = 800) {
  const str = (s || "").toString();
  return str.length > max ? `${str.slice(0, max)}…` : str;
}

function exitWithUsage() {
  console.error("Usage: node scripts/verify-macos-artifact.js <path-to-.app-or-.dmg>");
  process.exit(2);
}

async function main() {
  const target = process.argv[2];
  if (!target) exitWithUsage();

  const resolved = path.resolve(process.cwd(), target);
  const ext = path.extname(resolved).toLowerCase();

  // #region agent log H1
  await postLog({
    sessionId: SESSION_ID,
    runId,
    hypothesisId: "H1",
    location: "desktop/scripts/verify-macos-artifact.js:main",
    message: "Starting macOS artifact verification",
    data: { target: resolved, ext, platform: process.platform },
    timestamp: Date.now()
  });
  // #endregion agent log H1

  if (process.platform !== "darwin") {
    console.error("This verifier must be run on macOS (darwin).");
    process.exit(2);
  }

  if (ext === ".app") {
    const codesignVerify = exec("codesign", ["--verify", "--deep", "--strict", "--verbose=4", resolved], {
      stdio: ["ignore", "pipe", "pipe"]
    });
    const codesignDisplay = exec("codesign", ["-dv", "--verbose=4", resolved], { stdio: ["ignore", "pipe", "pipe"] });
    const spctlApp = exec("spctl", ["-a", "-vv", resolved], { stdio: ["ignore", "pipe", "pipe"] });
    const staplerApp = exec("xcrun", ["stapler", "validate", "-v", resolved], { stdio: ["ignore", "pipe", "pipe"] });

    // #region agent log H2
    await postLog({
      sessionId: SESSION_ID,
      runId,
      hypothesisId: "H2",
      location: "desktop/scripts/verify-macos-artifact.js:app",
      message: "App signing / Gatekeeper verdicts",
      data: {
        codesignVerifyStatus: codesignVerify.status,
        spctlStatus: spctlApp.status,
        staplerStatus: staplerApp.status,
        codesignDisplay: truncate(codesignDisplay.stdout + codesignDisplay.stderr),
        codesignVerifyErr: truncate(codesignVerify.stderr),
        spctlOut: truncate(spctlApp.stdout + spctlApp.stderr),
        staplerOut: truncate(staplerApp.stdout + staplerApp.stderr)
      },
      timestamp: Date.now()
    });
    // #endregion agent log H2

    process.stdout.write(codesignDisplay.stdout + codesignDisplay.stderr);
    if (codesignVerify.status !== 0) {
      console.error(codesignVerify.stderr || "codesign verify failed");
    }
    process.stdout.write(spctlApp.stdout + spctlApp.stderr);
    process.stdout.write(staplerApp.stdout + staplerApp.stderr);

    process.exit(codesignVerify.status === 0 && spctlApp.status === 0 && staplerApp.status === 0 ? 0 : 1);
  }

  if (ext === ".dmg") {
    const spctlDmg = exec("spctl", ["-a", "-vv", "--type", "install", resolved], { stdio: ["ignore", "pipe", "pipe"] });
    const staplerDmg = exec("xcrun", ["stapler", "validate", "-v", resolved], { stdio: ["ignore", "pipe", "pipe"] });

    // #region agent log H3
    await postLog({
      sessionId: SESSION_ID,
      runId,
      hypothesisId: "H3",
      location: "desktop/scripts/verify-macos-artifact.js:dmg",
      message: "DMG Gatekeeper / stapler verdicts",
      data: {
        spctlStatus: spctlDmg.status,
        staplerStatus: staplerDmg.status,
        spctlOut: truncate(spctlDmg.stdout + spctlDmg.stderr),
        staplerOut: truncate(staplerDmg.stdout + staplerDmg.stderr)
      },
      timestamp: Date.now()
    });
    // #endregion agent log H3

    process.stdout.write(spctlDmg.stdout + spctlDmg.stderr);
    process.stdout.write(staplerDmg.stdout + staplerDmg.stderr);

    process.exit(spctlDmg.status === 0 && staplerDmg.status === 0 ? 0 : 1);
  }

  // #region agent log H4
  await postLog({
    sessionId: SESSION_ID,
    runId,
    hypothesisId: "H4",
    location: "desktop/scripts/verify-macos-artifact.js:unsupported",
    message: "Unsupported artifact extension",
    data: { target: resolved, ext },
    timestamp: Date.now()
  });
  // #endregion agent log H4

  console.error(`Unsupported file type: ${ext}. Expected .app or .dmg`);
  process.exit(2);
}

main().catch((err) => {
  // #region agent log H5
  postLog({
    sessionId: SESSION_ID,
    runId,
    hypothesisId: "H5",
    location: "desktop/scripts/verify-macos-artifact.js:catch",
    message: "Verifier crashed",
    data: { error: String(err && err.message ? err.message : err) },
    timestamp: Date.now()
  }).catch(() => {});
  // #endregion agent log H5

  console.error(err);
  process.exit(1);
});


