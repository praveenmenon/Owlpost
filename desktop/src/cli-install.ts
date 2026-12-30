import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type CliInstallPlatform = "darwin" | "win32" | "linux";
export type CliInstallMethod = "symlink" | "copy";

export type CliInstallState =
  | "not_installed"
  | "installed"
  | "needs_repair"
  | "outdated"
  | "conflict"
  | "unavailable"
  | "unstable_location";

export interface CliInstallRecord {
  version: 1;
  platform: CliInstallPlatform;
  method: CliInstallMethod;
  installedPath: string;
  sourcePath: string;
  pathEntry?: string;
  addedPath?: boolean;
  contentSha256?: string;
  appVersion?: string;
}

export interface CliInstallStatus {
  state: CliInstallState;
  installedPath: string | null;
  conflictPath: string | null;
  pathHint: string | null;
  message: string;
  canInstall: boolean;
  canRepair: boolean;
  canUninstall: boolean;
  method: CliInstallMethod | null;
}

export interface CliInstallActionResult {
  ok: boolean;
  status: CliInstallStatus;
  error?: string;
  updated?: boolean;
}

export interface CliInstallHost {
  platform: CliInstallPlatform;
  homedir: string;
  userDataDir: string;
  sidecarPath: string | null;
  envPath: string;
  pathDelimiter?: string;
  /** Override the platform default destination directory (tests). */
  destDir?: string;
  appPath?: string;
  execPath?: string;
  isPackaged?: boolean;
  appVersion?: string;
  getUserPath?: () => string;
  setUserPath?: (value: string) => void;
  canWrite?: (dir: string) => boolean;
  elevateSymlink?: (target: string, dest: string) => void;
  elevateUnlink?: (dest: string) => void;
  /** Extra directories to scan for another owlpost (tests and well-known PATH dirs). */
  extraPathDirs?: string[];
}

const RECORD_NAME = "cli-install.json";
const COMMAND = "owlpost";

export function cliInstallRecordPath(userDataDir: string): string {
  return path.join(userDataDir, RECORD_NAME);
}

export function defaultCliInstallDest(
  platform: CliInstallPlatform,
  homedir: string,
  userDataDir: string,
): { destDir: string; destPath: string; method: CliInstallMethod; pathEntry?: string } {
  if (platform === "darwin") {
    return {
      destDir: "/usr/local/bin",
      destPath: path.join("/usr/local/bin", COMMAND),
      method: "symlink",
    };
  }
  if (platform === "win32") {
    const destDir = path.join(userDataDir, "cli", "bin");
    return {
      destDir,
      destPath: path.join(destDir, `${COMMAND}.exe`),
      method: "copy",
      pathEntry: destDir,
    };
  }
  const destDir = path.join(homedir, ".local", "bin");
  return {
    destDir,
    destPath: path.join(destDir, COMMAND),
    method: "copy",
  };
}

export function macAppIsUnstable(execPath?: string, appPath?: string): boolean {
  const hay = `${execPath ?? ""}\n${appPath ?? ""}`.replace(/\\/g, "/");
  return hay.includes("/AppTranslocation/") || hay.includes("/Volumes/");
}

export function createNodeCliInstallHost(input: CliInstallHost): CliInstallHost {
  const host: CliInstallHost = { ...input };
  if (host.platform === "win32") {
    host.getUserPath ??= windowsGetUserPath;
    host.setUserPath ??= windowsSetUserPath;
  }
  if (host.platform === "darwin") {
    host.elevateSymlink ??= macosElevateSymlink;
    host.elevateUnlink ??= macosElevateUnlink;
  }
  host.canWrite ??= (dir) => directoryIsWritable(dir);
  return host;
}

export function getCliInstallStatus(host: CliInstallHost): CliInstallStatus {
  const resolved = resolveDest(host);
  const record = readRecord(host.userDataDir);
  const sidecar = host.sidecarPath && destExists(host.sidecarPath) ? host.sidecarPath : null;
  const owned = isOwnedDestination(host, resolved.destPath, record);
  const conflictPath = findConflict(host, resolved, owned);
  const pathHint = pathHintFor(host, resolved);

  if (host.platform === "darwin" && macAppIsUnstable(host.execPath, host.appPath) && !owned) {
    return status({
      state: "unstable_location",
      installedPath: null,
      conflictPath: null,
      pathHint,
      message: "Copy OwlPost to Applications before installing the owlpost command.",
      canInstall: false,
      canRepair: false,
      canUninstall: Boolean(record),
      method: resolved.method,
    });
  }

  if (!sidecar) {
    return status({
      state: "unavailable",
      installedPath: owned ? resolved.destPath : null,
      conflictPath,
      pathHint,
      message: "The bundled CLI is missing. Reinstall OwlPost.",
      canInstall: false,
      canRepair: false,
      canUninstall: Boolean(record),
      method: record?.method ?? resolved.method,
    });
  }

  if (conflictPath) {
    return status({
      state: "conflict",
      installedPath: owned ? resolved.destPath : null,
      conflictPath,
      pathHint,
      message: `Another owlpost already exists at ${conflictPath}.`,
      canInstall: false,
      canRepair: false,
      canUninstall: Boolean(record),
      method: record?.method ?? resolved.method,
    });
  }

  if (!record) {
    return status({
      state: "not_installed",
      installedPath: null,
      conflictPath: null,
      pathHint,
      message: "The owlpost command is not installed.",
      canInstall: true,
      canRepair: false,
      canUninstall: false,
      method: resolved.method,
    });
  }

  if (!destExists(resolved.destPath) || !owned) {
    return status({
      state: "needs_repair",
      installedPath: record.installedPath,
      conflictPath: null,
      pathHint,
      message: "The owlpost command is missing or broken. Repair to restore it.",
      canInstall: false,
      canRepair: true,
      canUninstall: true,
      method: record.method,
    });
  }

  if (isOutdated(host, resolved, sidecar)) {
    return status({
      state: "outdated",
      installedPath: resolved.destPath,
      conflictPath: null,
      pathHint,
      message: "A newer owlpost command is available from this app.",
      canInstall: false,
      canRepair: true,
      canUninstall: true,
      method: record.method,
    });
  }

  return status({
    state: "installed",
    installedPath: resolved.destPath,
    conflictPath: null,
    pathHint,
    message: `Installed at ${resolved.destPath}.`,
    canInstall: false,
    canRepair: false,
    canUninstall: true,
    method: record.method,
  });
}

export function installCli(host: CliInstallHost): CliInstallActionResult {
  return placeCli(host, { elevate: true, requireNotInstalled: true });
}

export function repairCli(host: CliInstallHost, opts?: { elevate?: boolean }): CliInstallActionResult {
  return placeCli(host, { elevate: opts?.elevate !== false, requireNotInstalled: false });
}

export function uninstallCli(host: CliInstallHost): CliInstallActionResult {
  const record = readRecord(host.userDataDir);
  const resolved = resolveDest(host);
  try {
    if (record && isOwnedDestination(host, record.installedPath, record) && destExists(record.installedPath)) {
      removeOwnedDest(host, record.installedPath);
    }
    if (record?.addedPath && record.pathEntry && host.getUserPath && host.setUserPath) {
      const current = host.getUserPath();
      const next = removePathEntry(current, record.pathEntry, pathDelim(host), host.platform === "win32");
      if (next !== current) {
        host.setUserPath(next);
      }
    }
    clearRecord(host.userDataDir);
    if (record?.pathEntry && resolved.method === "copy" && host.platform === "win32") {
      removeEmptyDir(record.pathEntry);
    }
    return { ok: true, status: getCliInstallStatus(host) };
  } catch (err) {
    return {
      ok: false,
      status: getCliInstallStatus(host),
      error: errorMessage(err),
    };
  }
}

/** Refresh an OwlPost-owned install. Failures never throw. */
export function refreshCliInstall(host: CliInstallHost): CliInstallActionResult {
  try {
    if (!readRecord(host.userDataDir)) {
      const resolved = resolveDest(host);
      return {
        ok: true,
        updated: false,
        status: status({
          state: "not_installed",
          installedPath: null,
          conflictPath: null,
          pathHint: null,
          message: "The owlpost command is not installed.",
          canInstall: true,
          canRepair: false,
          canUninstall: false,
          method: resolved.method,
        }),
      };
    }
    const current = getCliInstallStatus(host);
    if (current.state !== "outdated" && current.state !== "needs_repair") {
      return { ok: true, status: current, updated: false };
    }
    const result = repairCli(host, { elevate: false });
    return { ...result, updated: result.ok };
  } catch (err) {
    return {
      ok: false,
      status: getCliInstallStatus(host),
      error: errorMessage(err),
      updated: false,
    };
  }
}

function placeCli(
  host: CliInstallHost,
  opts: { elevate: boolean; requireNotInstalled: boolean },
): CliInstallActionResult {
  const before = getCliInstallStatus(host);
  if (opts.requireNotInstalled && !before.canInstall) {
    return { ok: false, status: before, error: before.message };
  }
  if (!opts.requireNotInstalled && !before.canRepair && before.state !== "installed") {
    return { ok: false, status: before, error: before.message };
  }
  const sidecar = host.sidecarPath;
  if (!sidecar || !destExists(sidecar)) {
    return { ok: false, status: before, error: "The bundled CLI is missing. Reinstall OwlPost." };
  }
  if (host.platform === "darwin" && macAppIsUnstable(host.execPath, host.appPath)) {
    return { ok: false, status: before, error: before.message };
  }

  const resolved = resolveDest(host);
  const previous = readRecord(host.userDataDir);
  try {
    if (destExists(resolved.destPath) && !isOwnedDestination(host, resolved.destPath, previous)) {
      return {
        ok: false,
        status: getCliInstallStatus(host),
        error: `Another owlpost already exists at ${resolved.destPath}.`,
      };
    }
    const record: CliInstallRecord = {
      version: 1,
      platform: host.platform,
      method: resolved.method,
      installedPath: resolved.destPath,
      sourcePath: sidecar,
      appVersion: host.appVersion,
    };
    if (resolved.method === "copy") {
      const hash = fileSha256(sidecar);
      if (!hash) {
        throw new Error("Could not fingerprint the bundled CLI.");
      }
      record.contentSha256 = hash;
    }
    if (resolved.pathEntry) {
      record.pathEntry = resolved.pathEntry;
      record.addedPath = Boolean(previous?.addedPath);
    }
    writeRecord(host.userDataDir, record);
    ensureDest(host, resolved, sidecar, opts.elevate);
    const pathChange = maybeAddWindowsPath(host, resolved);
    if (resolved.pathEntry) {
      record.addedPath = Boolean(previous?.addedPath) || pathChange.added;
      writeRecord(host.userDataDir, record);
    }
    return { ok: true, status: getCliInstallStatus(host) };
  } catch (err) {
    return {
      ok: false,
      status: getCliInstallStatus(host),
      error: errorMessage(err),
    };
  }
}

function resolveDest(host: CliInstallHost): {
  destDir: string;
  destPath: string;
  method: CliInstallMethod;
  pathEntry?: string;
} {
  const defaults = defaultCliInstallDest(host.platform, host.homedir, host.userDataDir);
  if (!host.destDir) {
    return defaults;
  }
  const destPath = path.join(
    host.destDir,
    host.platform === "win32" ? `${COMMAND}.exe` : COMMAND,
  );
  return {
    destDir: host.destDir,
    destPath,
    method: defaults.method,
    pathEntry: defaults.pathEntry ? host.destDir : undefined,
  };
}

function ensureDest(
  host: CliInstallHost,
  resolved: { destDir: string; destPath: string; method: CliInstallMethod },
  sidecar: string,
  elevate: boolean,
): void {
  const canWrite = host.canWrite ?? directoryIsWritable;
  if (resolved.method === "symlink") {
    if (!directoryExists(resolved.destDir) || !canWrite(resolved.destDir) || (destExists(resolved.destPath) && !canWrite(resolved.destDir))) {
      if (elevate && host.elevateSymlink) {
        host.elevateSymlink(sidecar, resolved.destPath);
        return;
      }
      throw new Error(`Cannot write ${resolved.destPath}.`);
    }
    fs.mkdirSync(resolved.destDir, { recursive: true });
    if (destExists(resolved.destPath)) {
      removeOwnedDest(host, resolved.destPath);
    }
    fs.symlinkSync(sidecar, resolved.destPath);
    return;
  }

  fs.mkdirSync(resolved.destDir, { recursive: true });
  copyAtomic(sidecar, resolved.destPath);
}

function copyAtomic(src: string, dest: string): void {
  const tmp = `${dest}.tmp-${process.pid}`;
  fs.copyFileSync(src, tmp);
  try {
    fs.chmodSync(tmp, 0o755);
  } catch {
    // Windows and some filesystems ignore chmod.
  }
  try {
    fs.renameSync(tmp, dest);
  } catch (err) {
    try {
      fs.unlinkSync(dest);
      fs.renameSync(tmp, dest);
    } catch {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore
      }
      throw err;
    }
  }
}

function maybeAddWindowsPath(
  host: CliInstallHost,
  resolved: { destDir: string; pathEntry?: string },
): { added: boolean } {
  if (host.platform !== "win32" || !resolved.pathEntry || !host.getUserPath || !host.setUserPath) {
    return { added: false };
  }
  const current = host.getUserPath();
  const { next, added } = appendPathEntry(
    current,
    resolved.pathEntry,
    pathDelim(host),
    true,
  );
  if (added) {
    host.setUserPath(next);
  }
  return { added };
}

function isOwnedDestination(
  host: CliInstallHost,
  destPath: string,
  record: CliInstallRecord | null,
): boolean {
  if (!destExists(destPath)) {
    return false;
  }
  if (!record) {
    return destMatchesSidecar(host, destPath);
  }
  const win = host.platform === "win32";
  if (!samePath(record.installedPath, destPath, win)) {
    return false;
  }
  let st: fs.Stats;
  try {
    st = fs.lstatSync(destPath);
  } catch {
    return false;
  }
  if (record.method === "symlink") {
    if (!st.isSymbolicLink()) {
      return false;
    }
    const target = resolveSymlinkTarget(destPath);
    if (!target) {
      return false;
    }
    if (samePath(target, path.normalize(record.sourcePath), win)) {
      return true;
    }
    return Boolean(host.sidecarPath && samePath(target, path.normalize(host.sidecarPath), win));
  }
  if (!st.isFile() || st.isSymbolicLink()) {
    return false;
  }
  const destHash = fileSha256(destPath);
  if (!destHash) {
    return false;
  }
  if (record.contentSha256 && destHash === record.contentSha256) {
    return true;
  }
  if (host.sidecarPath) {
    const sidecarHash = fileSha256(host.sidecarPath);
    if (sidecarHash && destHash === sidecarHash) {
      return true;
    }
  }
  return false;
}

function destMatchesSidecar(host: CliInstallHost, destPath: string): boolean {
  if (!host.sidecarPath) {
    return false;
  }
  let st: fs.Stats;
  try {
    st = fs.lstatSync(destPath);
  } catch {
    return false;
  }
  const win = host.platform === "win32";
  if (st.isSymbolicLink()) {
    const target = resolveSymlinkTarget(destPath);
    return Boolean(target && samePath(target, path.normalize(host.sidecarPath), win));
  }
  if (!st.isFile()) {
    return false;
  }
  const destHash = fileSha256(destPath);
  const sidecarHash = fileSha256(host.sidecarPath);
  return Boolean(destHash && sidecarHash && destHash === sidecarHash);
}

function isOutdated(
  host: CliInstallHost,
  resolved: { destPath: string; method: CliInstallMethod },
  sidecar: string,
): boolean {
  if (resolved.method === "symlink") {
    const target = readLinkTarget(resolved.destPath);
    if (!target) {
      return true;
    }
    const resolvedTarget = path.isAbsolute(target)
      ? path.normalize(target)
      : path.normalize(path.join(path.dirname(resolved.destPath), target));
    return !samePath(resolvedTarget, path.normalize(sidecar), host.platform === "win32");
  }
  return filesDiffer(sidecar, resolved.destPath);
}

function findConflict(
  host: CliInstallHost,
  resolved: { destDir: string; destPath: string },
  ownedDest: boolean,
): string | null {
  const win = host.platform === "win32";
  if (destExists(resolved.destPath) && !ownedDest) {
    return resolved.destPath;
  }
  const dirs = pathSearchDirs(host);
  let seenDestDir = false;
  for (const dir of dirs) {
    if (!dir) {
      continue;
    }
    if (samePath(dir, resolved.destDir, win)) {
      seenDestDir = true;
      continue;
    }
    const found = owlpostInDir(dir, host.platform);
    if (!found) {
      continue;
    }
    if (ownedDest && samePath(found, resolved.destPath, win)) {
      continue;
    }
    if (!seenDestDir) {
      return found;
    }
  }
  if (!seenDestDir) {
    for (const dir of dirs) {
      if (!dir) {
        continue;
      }
      const found = owlpostInDir(dir, host.platform);
      if (!found) {
        continue;
      }
      if (ownedDest && samePath(found, resolved.destPath, win)) {
        continue;
      }
      return found;
    }
  }
  for (const dir of extraConflictDirs(host, dirs)) {
    if (samePath(dir, resolved.destDir, win)) {
      continue;
    }
    const found = owlpostInDir(dir, host.platform);
    if (!found) {
      continue;
    }
    if (ownedDest && samePath(found, resolved.destPath, win)) {
      continue;
    }
    return found;
  }
  return null;
}

function pathSearchDirs(host: CliInstallHost): string[] {
  const delim = pathDelim(host);
  const dirs = splitPath(host.envPath, delim);
  if (host.platform === "win32" && host.getUserPath) {
    dirs.push(...splitPath(host.getUserPath(), delim));
  }
  return dirs;
}

function extraConflictDirs(host: CliInstallHost, already: string[]): string[] {
  const win = host.platform === "win32";
  const extras = host.extraPathDirs ?? (host.destDir ? [] : defaultExtraPathDirs(host));
  return extras.filter((dir) => dir && !already.some((seen) => seen && samePath(seen, dir, win)));
}

function defaultExtraPathDirs(host: CliInstallHost): string[] {
  if (host.platform === "darwin") {
    return [
      "/opt/homebrew/bin",
      "/usr/local/bin",
      path.join(host.homedir, ".local", "bin"),
      path.join(host.homedir, "bin"),
    ];
  }
  if (host.platform === "linux") {
    return [
      path.join(host.homedir, ".local", "bin"),
      path.join(host.homedir, "bin"),
      "/usr/local/bin",
      "/usr/bin",
    ];
  }
  return [];
}

function owlpostInDir(dir: string, platform: CliInstallPlatform): string | null {
  const names = platform === "win32"
    ? [`${COMMAND}.exe`, `${COMMAND}.cmd`, `${COMMAND}.bat`, COMMAND]
    : [COMMAND];
  for (const name of names) {
    const candidate = path.join(dir, name);
    if (!destExists(candidate)) {
      continue;
    }
    try {
      const st = fs.lstatSync(candidate);
      if (st.isFile() || st.isSymbolicLink()) {
        return candidate;
      }
    } catch {
      // skip
    }
  }
  return null;
}

function pathHintFor(
  host: CliInstallHost,
  resolved: { destDir: string },
): string | null {
  if (host.platform === "win32") {
    const delim = pathDelim(host);
    const onProcessPath = splitPath(host.envPath, delim).some((dir) =>
      samePath(dir, resolved.destDir, true),
    );
    if (!onProcessPath) {
      const userPath = host.getUserPath?.() ?? "";
      const onUserPath = splitPath(userPath, delim).some((dir) =>
        samePath(dir, resolved.destDir, true),
      );
      return onUserPath
        ? "Open a new terminal so PATH picks up the owlpost command."
        : `OwlPost will add ${resolved.destDir} to your user PATH.`;
    }
    return null;
  }
  if (host.platform === "darwin" && samePath(resolved.destDir, "/usr/local/bin", false)) {
    return null;
  }
  const onPath = splitPath(host.envPath, pathDelim(host)).some((dir) =>
    samePath(dir, resolved.destDir, false),
  );
  if (onPath) {
    return null;
  }
  return `export PATH="${resolved.destDir}:$PATH"`;
}

function readRecord(userDataDir: string): CliInstallRecord | null {
  const file = cliInstallRecordPath(userDataDir);
  try {
    const raw = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<CliInstallRecord>;
    if (parsed.version !== 1) {
      return null;
    }
    if (parsed.platform !== "darwin" && parsed.platform !== "win32" && parsed.platform !== "linux") {
      return null;
    }
    if (parsed.method !== "symlink" && parsed.method !== "copy") {
      return null;
    }
    if (typeof parsed.installedPath !== "string" || typeof parsed.sourcePath !== "string") {
      return null;
    }
    return {
      version: 1,
      platform: parsed.platform,
      method: parsed.method,
      installedPath: parsed.installedPath,
      sourcePath: parsed.sourcePath,
      pathEntry: typeof parsed.pathEntry === "string" ? parsed.pathEntry : undefined,
      addedPath: parsed.addedPath === true,
      contentSha256: typeof parsed.contentSha256 === "string" ? parsed.contentSha256 : undefined,
      appVersion: typeof parsed.appVersion === "string" ? parsed.appVersion : undefined,
    };
  } catch {
    return null;
  }
}

function writeRecord(userDataDir: string, record: CliInstallRecord): void {
  fs.mkdirSync(userDataDir, { recursive: true });
  const file = cliInstallRecordPath(userDataDir);
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function clearRecord(userDataDir: string): void {
  const file = cliInstallRecordPath(userDataDir);
  try {
    fs.unlinkSync(file);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      throw err;
    }
  }
}

function destExists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function directoryExists(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function directoryIsWritable(dir: string): boolean {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function readLinkTarget(p: string): string | null {
  try {
    const st = fs.lstatSync(p);
    if (!st.isSymbolicLink()) {
      return null;
    }
    return fs.readlinkSync(p);
  } catch {
    return null;
  }
}

function filesDiffer(a: string, b: string): boolean {
  try {
    const sa = fs.statSync(a);
    const sb = fs.statSync(b);
    if (sa.size !== sb.size) {
      return true;
    }
    return !fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return true;
  }
}

function samePath(a: string, b: string, win: boolean): boolean {
  const na = stripTrailingSep(path.normalize(a));
  const nb = stripTrailingSep(path.normalize(b));
  return win ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

function stripTrailingSep(p: string): string {
  if (p.length > 1 && (p.endsWith("/") || p.endsWith("\\"))) {
    return p.slice(0, -1);
  }
  return p;
}

function pathDelim(host: CliInstallHost): string {
  return host.pathDelimiter ?? (host.platform === "win32" ? ";" : ":");
}

function splitPath(value: string, delim: string): string[] {
  return value.split(delim);
}

function appendPathEntry(
  pathValue: string,
  entry: string,
  delim: string,
  win: boolean,
): { next: string; added: boolean } {
  const parts = splitPath(pathValue, delim);
  if (parts.some((p) => p && samePath(p, entry, win))) {
    return { next: pathValue, added: false };
  }
  if (!pathValue) {
    return { next: entry, added: true };
  }
  const sep = pathValue.endsWith(delim) ? "" : delim;
  return { next: pathValue + sep + entry, added: true };
}

function removePathEntry(pathValue: string, entry: string, delim: string, win: boolean): string {
  return splitPath(pathValue, delim)
    .filter((p) => !p || !samePath(p, entry, win))
    .join(delim);
}

function removeEmptyDir(dir: string): void {
  try {
    const entries = fs.readdirSync(dir);
    if (entries.length === 0) {
      fs.rmdirSync(dir);
    }
  } catch {
    // leave the directory
  }
}

function status(s: CliInstallStatus): CliInstallStatus {
  return s;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const WINDOWS_GET_USER_PATH_COMMAND = [
  "$ErrorActionPreference='Stop'",
  "$key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')",
  "if(-not $key){ [IO.File]::WriteAllText($env:OWLPOST_PATH_FILE,'',[Text.UTF8Encoding]::new($false)); return }",
  "$val=$key.GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)",
  "$key.Close()",
  "[IO.File]::WriteAllText($env:OWLPOST_PATH_FILE,[string]$val,[Text.UTF8Encoding]::new($false))",
].join(";");

const WINDOWS_SET_USER_PATH_COMMAND = [
  "$ErrorActionPreference='Stop'",
  "$key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment',$true)",
  "if(-not $key){ throw 'Cannot open HKCU Environment' }",
  "$kind=[Microsoft.Win32.RegistryValueKind]::ExpandString",
  "try { $existing=$key.GetValueKind('Path'); if($existing -eq [Microsoft.Win32.RegistryValueKind]::String -or $existing -eq [Microsoft.Win32.RegistryValueKind]::ExpandString){ $kind=$existing } } catch {}",
  "$key.SetValue('Path',$env:OWLPOST_PATH_VALUE,$kind)",
  "$key.Close()",
  "Add-Type -Namespace OwlpostWin -Name Native -MemberDefinition '[DllImport(\"user32.dll\",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr hWnd,uint Msg,UIntPtr wParam,string lParam,uint fuFlags,uint uTimeout,out UIntPtr lpdwResult);' -ErrorAction SilentlyContinue",
  "$r=[UIntPtr]::Zero",
  "[void][OwlpostWin.Native]::SendMessageTimeout([IntPtr]0xffff,0x1A,[UIntPtr]::Zero,'Environment',2,5000,[ref]$r)",
].join(";");

function windowsGetUserPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "owlpost-path-"));
  const file = path.join(dir, "path.txt");
  try {
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_GET_USER_PATH_COMMAND], {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, OWLPOST_PATH_FILE: file },
    });
    return fs.readFileSync(file, "utf8").replace(/\r?\n/g, "").trimEnd();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function windowsSetUserPath(value: string): void {
  execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_SET_USER_PATH_COMMAND],
    {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, OWLPOST_PATH_VALUE: value },
    },
  );
}

function macosElevateSymlink(target: string, dest: string): void {
  const destDir = path.dirname(dest);
  const shell = `mkdir -p ${shQuote(destDir)} && ln -sfn ${shQuote(target)} ${shQuote(dest)}`;
  const script = `do shell script ${JSON.stringify(shell)} with administrator privileges`;
  execFileSync("osascript", ["-e", script], { encoding: "utf8" });
}

function macosElevateUnlink(dest: string): void {
  const shell = `rm -f ${shQuote(dest)}`;
  const script = `do shell script ${JSON.stringify(shell)} with administrator privileges`;
  execFileSync("osascript", ["-e", script], { encoding: "utf8" });
}

function removeOwnedDest(host: CliInstallHost, destPath: string): void {
  const destDir = path.dirname(destPath);
  const canWrite = host.canWrite ?? directoryIsWritable;
  if (!canWrite(destDir) && host.elevateUnlink) {
    host.elevateUnlink(destPath);
    return;
  }
  fs.unlinkSync(destPath);
}

function fileSha256(p: string): string | null {
  try {
    return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
  } catch {
    return null;
  }
}

function resolveSymlinkTarget(destPath: string): string | null {
  const target = readLinkTarget(destPath);
  if (!target) {
    return null;
  }
  return path.isAbsolute(target)
    ? path.normalize(target)
    : path.normalize(path.join(path.dirname(destPath), target));
}

function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
