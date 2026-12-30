/**
 * Unit tests for cli-install (run after `npm run build` in desktop/).
 * Usage: node scripts/cli-install.test.js
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  getCliInstallStatus,
  installCli,
  repairCli,
  uninstallCli,
  refreshCliInstall,
  cliInstallRecordPath,
  macAppIsUnstable,
} = require("../out/cli-install.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

function makeFixture(opts = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "owlpost-cli-install-"));
  const homedir = path.join(root, "home");
  const sidecarDir = path.join(root, "sidecar");
  const destDir = path.join(root, "bin");
  const userDataDir = path.join(root, "userData");
  const extraPathDir = path.join(root, "path");
  fs.mkdirSync(homedir, { recursive: true });
  fs.mkdirSync(sidecarDir, { recursive: true });
  fs.mkdirSync(destDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(extraPathDir, { recursive: true });

  const platform = opts.platform || "linux";
  const sidecarName = platform === "win32" ? "owlpost-sidecar.exe" : "owlpost-sidecar";
  const sidecarPath = path.join(sidecarDir, sidecarName);
  fs.writeFileSync(sidecarPath, opts.sidecarBody || "sidecar-v1");
  try {
    fs.chmodSync(sidecarPath, 0o755);
  } catch {
    // ignore
  }

  const delim = platform === "win32" ? ";" : ":";
  let userPath = opts.userPath ?? "";
  const host = {
    platform,
    homedir,
    userDataDir,
    sidecarPath: opts.sidecarPath === undefined ? sidecarPath : opts.sidecarPath,
    envPath: opts.envPath !== undefined ? opts.envPath : destDir,
    pathDelimiter: delim,
    destDir,
    appPath: opts.appPath || path.join(root, "Owlpost.app"),
    execPath: opts.execPath || path.join(root, "Owlpost.app", "MacOS", "Owlpost"),
    isPackaged: true,
    appVersion: "1.2.3",
    getUserPath: () => userPath,
    setUserPath: (value) => {
      userPath = value;
    },
    canWrite: opts.canWrite,
    elevateSymlink: opts.elevateSymlink,
    elevateUnlink: opts.elevateUnlink,
    extraPathDirs: opts.extraPathDirs,
  };

  return {
    root,
    destDir,
    userDataDir,
    sidecarPath,
    extraPathDir,
    delim,
    host,
    destPath: path.join(destDir, platform === "win32" ? "owlpost.exe" : "owlpost"),
    getUserPath: () => userPath,
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

console.log("cli-install tests");

test("linux copy install records dest and leaves the sidecar executable", () => {
  const fx = makeFixture({ platform: "linux" });
  try {
    const before = getCliInstallStatus(fx.host);
    assert.equal(before.state, "not_installed");
    assert.equal(before.canInstall, true);

    const result = installCli(fx.host);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.status.state, "installed");
    assert.equal(result.status.installedPath, fx.destPath);
    assert.equal(fs.readFileSync(fx.destPath, "utf8"), "sidecar-v1");
    const record = JSON.parse(fs.readFileSync(cliInstallRecordPath(fx.userDataDir), "utf8"));
    assert.equal(record.method, "copy");
    assert.equal(record.installedPath, fx.destPath);
    assert.equal(record.sourcePath, fx.sidecarPath);
    assert.equal(typeof record.contentSha256, "string");
    assert.equal(record.contentSha256.length, 64);
  } finally {
    fx.cleanup();
  }
});

test("conflict at destination refuses to overwrite another owlpost", () => {
  const fx = makeFixture({ platform: "linux" });
  try {
    fs.writeFileSync(fx.destPath, "someone-else");
    const status = getCliInstallStatus(fx.host);
    assert.equal(status.state, "conflict");
    assert.equal(status.conflictPath, fx.destPath);
    assert.equal(status.canInstall, false);

    const result = installCli(fx.host);
    assert.equal(result.ok, false);
    assert.equal(fs.readFileSync(fx.destPath, "utf8"), "someone-else");
    assert.equal(fs.existsSync(cliInstallRecordPath(fx.userDataDir)), false);
  } finally {
    fx.cleanup();
  }
});

test("conflict earlier on PATH refuses install", () => {
  const fx = makeFixture({ platform: "linux" });
  try {
    const other = path.join(fx.extraPathDir, "owlpost");
    fs.writeFileSync(other, "other-owlpost");
    fx.host.envPath = `${fx.extraPathDir}${fx.delim}${fx.destDir}`;
    const status = getCliInstallStatus(fx.host);
    assert.equal(status.state, "conflict");
    assert.equal(status.conflictPath, other);
    assert.equal(installCli(fx.host).ok, false);
    assert.equal(fs.existsSync(fx.destPath), false);
  } finally {
    fx.cleanup();
  }
});

test("repair restores a missing owned copy", () => {
  const fx = makeFixture({ platform: "linux" });
  try {
    assert.equal(installCli(fx.host).ok, true);
    fs.unlinkSync(fx.destPath);
    const broken = getCliInstallStatus(fx.host);
    assert.equal(broken.state, "needs_repair");
    assert.equal(broken.canRepair, true);

    const repaired = repairCli(fx.host);
    assert.equal(repaired.ok, true, repaired.error);
    assert.equal(repaired.status.state, "installed");
    assert.equal(fs.readFileSync(fx.destPath, "utf8"), "sidecar-v1");
  } finally {
    fx.cleanup();
  }
});

test("update replaces an outdated copy and background refresh does the same", () => {
  const fx = makeFixture({ platform: "linux" });
  try {
    assert.equal(installCli(fx.host).ok, true);
    fs.writeFileSync(fx.sidecarPath, "sidecar-v2");
    const stale = getCliInstallStatus(fx.host);
    assert.equal(stale.state, "outdated");

    const refreshed = refreshCliInstall(fx.host);
    assert.equal(refreshed.ok, true, refreshed.error);
    assert.equal(refreshed.updated, true);
    assert.equal(refreshed.status.state, "installed");
    assert.equal(fs.readFileSync(fx.destPath, "utf8"), "sidecar-v2");
  } finally {
    fx.cleanup();
  }
});

test("uninstall removes the owned command and record", () => {
  const fx = makeFixture({ platform: "linux" });
  try {
    assert.equal(installCli(fx.host).ok, true);
    const result = uninstallCli(fx.host);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.status.state, "not_installed");
    assert.equal(fs.existsSync(fx.destPath), false);
    assert.equal(fs.existsSync(cliInstallRecordPath(fx.userDataDir)), false);
  } finally {
    fx.cleanup();
  }
});

test("uninstall does not delete a foreign symlink at the destination", () => {
  const fx = makeFixture({ platform: "linux" });
  try {
    assert.equal(installCli(fx.host).ok, true);
    fs.unlinkSync(fx.destPath);
    const other = path.join(fx.extraPathDir, "other-bin");
    fs.writeFileSync(other, "foreign");
    fs.symlinkSync(other, fx.destPath);
    const status = getCliInstallStatus(fx.host);
    assert.equal(status.state, "conflict");
    const result = uninstallCli(fx.host);
    assert.equal(result.ok, true, result.error);
    assert.equal(fs.lstatSync(fx.destPath).isSymbolicLink(), true);
    assert.equal(fs.readFileSync(fx.destPath, "utf8"), "foreign");
    assert.equal(fs.existsSync(cliInstallRecordPath(fx.userDataDir)), false);
  } finally {
    fx.cleanup();
  }
});

test("macos symlink install points at the sidecar", () => {
  const fx = makeFixture({ platform: "darwin" });
  try {
    const result = installCli(fx.host);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.status.state, "installed");
    assert.equal(fs.lstatSync(fx.destPath).isSymbolicLink(), true);
    assert.equal(fs.readlinkSync(fx.destPath), fx.sidecarPath);
  } finally {
    fx.cleanup();
  }
});

test("macos refuses to install from a translocated or disk-image path", () => {
  const fx = makeFixture({
    platform: "darwin",
    execPath: "/private/var/folders/xx/AppTranslocation/abc/d/Owlpost.app/Contents/MacOS/Owlpost",
    appPath: "/private/var/folders/xx/AppTranslocation/abc/d/Owlpost.app",
  });
  try {
    assert.equal(macAppIsUnstable(fx.host.execPath, fx.host.appPath), true);
    const status = getCliInstallStatus(fx.host);
    assert.equal(status.state, "unstable_location");
    assert.equal(status.canInstall, false);
    assert.equal(installCli(fx.host).ok, false);
    assert.equal(fs.existsSync(fx.destPath), false);
  } finally {
    fx.cleanup();
  }
});

test("macos repair uses elevation when the dest dir is not writable", () => {
  let elevated = false;
  const fx = makeFixture({
    platform: "darwin",
    canWrite: () => false,
    elevateSymlink: (target, dest) => {
      elevated = true;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.symlinkSync(target, dest);
    },
  });
  try {
    const result = installCli(fx.host);
    assert.equal(result.ok, true, result.error);
    assert.equal(elevated, true);
    assert.equal(fs.readlinkSync(fx.destPath), fx.sidecarPath);
  } finally {
    fx.cleanup();
  }
});

test("windows copy install appends a dedicated bin folder to user PATH", () => {
  const fx = makeFixture({ platform: "win32", userPath: "C:\\existing\\bin" });
  try {
    const result = installCli(fx.host);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.status.state, "installed");
    assert.equal(path.basename(fx.destPath), "owlpost.exe");
    assert.equal(fs.readFileSync(fx.destPath, "utf8"), "sidecar-v1");
    assert.equal(fx.getUserPath(), `C:\\existing\\bin;${fx.destDir}`);
    const record = JSON.parse(fs.readFileSync(cliInstallRecordPath(fx.userDataDir), "utf8"));
    assert.equal(record.addedPath, true);
    assert.equal(record.pathEntry, fx.destDir);
  } finally {
    fx.cleanup();
  }
});

test("windows uninstall removes only the PATH entry OwlPost added", () => {
  const fx = makeFixture({ platform: "win32", userPath: "C:\\existing\\bin" });
  try {
    assert.equal(installCli(fx.host).ok, true);
    const result = uninstallCli(fx.host);
    assert.equal(result.ok, true, result.error);
    assert.equal(fx.getUserPath(), "C:\\existing\\bin");
    assert.equal(fs.existsSync(fx.destPath), false);
  } finally {
    fx.cleanup();
  }
});

test("windows does not add PATH twice and does not remove a pre-existing entry", () => {
  const fx = makeFixture({ platform: "win32" });
  try {
    fx.host.setUserPath(fx.destDir);
    const result = installCli(fx.host);
    assert.equal(result.ok, true, result.error);
    const record = JSON.parse(fs.readFileSync(cliInstallRecordPath(fx.userDataDir), "utf8"));
    assert.equal(record.addedPath, false);
    assert.equal(fx.getUserPath(), fx.destDir);
    assert.equal(uninstallCli(fx.host).ok, true);
    assert.equal(fx.getUserPath(), fx.destDir);
  } finally {
    fx.cleanup();
  }
});

test("linux install shows a PATH hint when dest dir is not on PATH", () => {
  const fx = makeFixture({ platform: "linux" });
  try {
    fx.host.envPath = fx.extraPathDir;
    const result = installCli(fx.host);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.status.state, "installed");
    assert.match(result.status.pathHint || "", /export PATH=/);
    assert.ok((result.status.pathHint || "").includes(fx.destDir));
  } finally {
    fx.cleanup();
  }
});

test("background refresh never throws when nothing is installed", () => {
  const fx = makeFixture({ platform: "linux" });
  try {
    const result = refreshCliInstall(fx.host);
    assert.equal(result.ok, true);
    assert.equal(result.updated, false);
    assert.equal(result.status.state, "not_installed");
  } finally {
    fx.cleanup();
  }
});

test("refresh and uninstall do not touch a replaced destination copy", () => {
  const fx = makeFixture({ platform: "linux" });
  try {
    assert.equal(installCli(fx.host).ok, true);
    fs.writeFileSync(fx.destPath, "hijacked");
    const status = getCliInstallStatus(fx.host);
    assert.equal(status.state, "conflict");
    assert.equal(status.canRepair, false);

    const refreshed = refreshCliInstall(fx.host);
    assert.equal(refreshed.updated, false);
    assert.equal(fs.readFileSync(fx.destPath, "utf8"), "hijacked");

    const repaired = repairCli(fx.host);
    assert.equal(repaired.ok, false);
    assert.equal(fs.readFileSync(fx.destPath, "utf8"), "hijacked");

    const uninstalled = uninstallCli(fx.host);
    assert.equal(uninstalled.ok, true, uninstalled.error);
    assert.equal(fs.readFileSync(fx.destPath, "utf8"), "hijacked");
    assert.equal(fs.existsSync(cliInstallRecordPath(fx.userDataDir)), false);
  } finally {
    fx.cleanup();
  }
});

test("refresh does not retarget a foreign symlink at the destination", () => {
  const fx = makeFixture({ platform: "darwin" });
  try {
    assert.equal(installCli(fx.host).ok, true);
    fs.unlinkSync(fx.destPath);
    const other = path.join(fx.extraPathDir, "other-bin");
    fs.writeFileSync(other, "foreign");
    fs.symlinkSync(other, fx.destPath);
    assert.equal(getCliInstallStatus(fx.host).state, "conflict");

    const refreshed = refreshCliInstall(fx.host);
    assert.equal(refreshed.updated, false);
    assert.equal(fs.readlinkSync(fx.destPath), other);

    assert.equal(repairCli(fx.host).ok, false);
    assert.equal(fs.readlinkSync(fx.destPath), other);
  } finally {
    fx.cleanup();
  }
});

test("windows repair preserves PATH ownership when dest is already on PATH", () => {
  const fx = makeFixture({ platform: "win32", userPath: "C:\\existing\\bin" });
  try {
    assert.equal(installCli(fx.host).ok, true);
    let record = JSON.parse(fs.readFileSync(cliInstallRecordPath(fx.userDataDir), "utf8"));
    assert.equal(record.addedPath, true);

    const repaired = repairCli(fx.host);
    assert.equal(repaired.ok, true, repaired.error);
    record = JSON.parse(fs.readFileSync(cliInstallRecordPath(fx.userDataDir), "utf8"));
    assert.equal(record.addedPath, true);
    assert.equal(fx.getUserPath(), `C:\\existing\\bin;${fx.destDir}`);

    assert.equal(uninstallCli(fx.host).ok, true);
    assert.equal(fx.getUserPath(), "C:\\existing\\bin");
  } finally {
    fx.cleanup();
  }
});

test("macos uninstall uses elevation when dest dir is not writable", () => {
  const unlinked = [];
  const fx = makeFixture({
    platform: "darwin",
    canWrite: () => false,
    elevateSymlink: (target, dest) => {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      try {
        fs.unlinkSync(dest);
      } catch {
        // dest may not exist yet
      }
      fs.symlinkSync(target, dest);
    },
    elevateUnlink: (dest) => {
      unlinked.push(dest);
      fs.unlinkSync(dest);
    },
  });
  try {
    assert.equal(installCli(fx.host).ok, true);
    const result = uninstallCli(fx.host);
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(unlinked, [fx.destPath]);
    assert.equal(fs.existsSync(fx.destPath), false);
    assert.equal(fs.existsSync(cliInstallRecordPath(fx.userDataDir)), false);
  } finally {
    fx.cleanup();
  }
});

test("install recovers a sidecar-matching dest when the record is missing", () => {
  const fx = makeFixture({ platform: "linux" });
  try {
    assert.equal(installCli(fx.host).ok, true);
    fs.unlinkSync(cliInstallRecordPath(fx.userDataDir));
    assert.equal(fs.readFileSync(fx.destPath, "utf8"), "sidecar-v1");
    const status = getCliInstallStatus(fx.host);
    assert.equal(status.state, "not_installed");
    assert.equal(status.canInstall, true);

    const recovered = installCli(fx.host);
    assert.equal(recovered.ok, true, recovered.error);
    assert.equal(recovered.status.state, "installed");
    assert.equal(fs.readFileSync(fx.destPath, "utf8"), "sidecar-v1");
    assert.equal(fs.existsSync(cliInstallRecordPath(fx.userDataDir)), true);
  } finally {
    fx.cleanup();
  }
});

test("record is written even when Windows PATH update fails", () => {
  const fx = makeFixture({ platform: "win32", userPath: "C:\\existing\\bin" });
  try {
    const originalSet = fx.host.setUserPath;
    fx.host.setUserPath = () => {
      throw new Error("path write failed");
    };
    const failed = installCli(fx.host);
    assert.equal(failed.ok, false);
    assert.equal(fs.existsSync(fx.destPath), true);
    assert.equal(fs.existsSync(cliInstallRecordPath(fx.userDataDir)), true);

    fx.host.setUserPath = originalSet;
    const repaired = repairCli(fx.host);
    assert.equal(repaired.ok, true, repaired.error);
    assert.equal(fx.getUserPath(), `C:\\existing\\bin;${fx.destDir}`);
    const record = JSON.parse(fs.readFileSync(cliInstallRecordPath(fx.userDataDir), "utf8"));
    assert.equal(record.addedPath, true);
  } finally {
    fx.cleanup();
  }
});

test("windows PATH updates keep unexpanded entries", () => {
  const fx = makeFixture({ platform: "win32", userPath: "%USERPROFILE%\\Tools" });
  try {
    assert.equal(installCli(fx.host).ok, true);
    assert.equal(fx.getUserPath(), `%USERPROFILE%\\Tools;${fx.destDir}`);
    assert.equal(uninstallCli(fx.host).ok, true);
    assert.equal(fx.getUserPath(), "%USERPROFILE%\\Tools");
  } finally {
    fx.cleanup();
  }
});

test("background refresh skips PATH reads when nothing is installed", () => {
  let reads = 0;
  const fx = makeFixture({ platform: "win32" });
  try {
    fx.host.getUserPath = () => {
      reads += 1;
      return "";
    };
    const result = refreshCliInstall(fx.host);
    assert.equal(result.ok, true);
    assert.equal(result.updated, false);
    assert.equal(result.status.state, "not_installed");
    assert.equal(reads, 0);
  } finally {
    fx.cleanup();
  }
});

test("conflict also finds owlpost in well-known dirs missing from process PATH", () => {
  const fx = makeFixture({ platform: "darwin" });
  try {
    const hidden = path.join(fx.extraPathDir, "owlpost");
    fs.writeFileSync(hidden, "homebrew-owlpost");
    fx.host.extraPathDirs = [fx.extraPathDir];
    fx.host.envPath = fx.destDir;
    const status = getCliInstallStatus(fx.host);
    assert.equal(status.state, "conflict");
    assert.equal(status.conflictPath, hidden);
    assert.equal(installCli(fx.host).ok, false);
    assert.equal(fs.existsSync(fx.destPath), false);
  } finally {
    fx.cleanup();
  }
});

test("macos does not hint PATH for /usr/local/bin", () => {
  const fx = makeFixture({ platform: "darwin" });
  try {
    fx.host.destDir = "/usr/local/bin";
    fx.host.envPath = "/usr/bin";
    const status = getCliInstallStatus(fx.host);
    assert.equal(status.pathHint, null);
  } finally {
    fx.cleanup();
  }
});

test("unavailable sidecar cannot install", () => {
  const fx = makeFixture({ platform: "linux", sidecarPath: null });
  try {
    const status = getCliInstallStatus(fx.host);
    assert.equal(status.state, "unavailable");
    assert.equal(status.canInstall, false);
    assert.equal(installCli(fx.host).ok, false);
  } finally {
    fx.cleanup();
  }
});

console.log("all cli-install tests passed");
