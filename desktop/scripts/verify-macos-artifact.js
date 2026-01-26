#!/usr/bin/env node
/* eslint-disable no-console */

const { spawnSync } = require("node:child_process");
const path = require("node:path");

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

    process.stdout.write(spctlDmg.stdout + spctlDmg.stderr);
    process.stdout.write(staplerDmg.stdout + staplerDmg.stderr);

    process.exit(spctlDmg.status === 0 && staplerDmg.status === 0 ? 0 : 1);
  }

  console.error(`Unsupported file type: ${ext}. Expected .app or .dmg`);
  process.exit(2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});


