/**
 * Policy for restoring / clearing "update ready to install" across app restarts.
 * See UPDATE_RETRY.md.
 */

export type StartupUpdateReadyAction = "restore" | "clear-stale" | "none";

export type ReadyToInstallMarker = {
  version: string;
  releaseNotes?: string;
  savedAt: number;
};

/**
 * Decide whether a cached / persisted update version means we should restore
 * `updateReadyToInstall`, clear a stale cache, or do nothing.
 */
export function resolveStartupUpdateReadyAction(
  currentVersion: string,
  cachedUpdateVersion: string | null | undefined,
  compareVersions: (a: string, b: string) => number,
): StartupUpdateReadyAction {
  const cached =
    typeof cachedUpdateVersion === "string" ? cachedUpdateVersion.trim() : "";
  if (!cached) return "none";
  if (compareVersions(cached, currentVersion) > 0) return "restore";
  return "clear-stale";
}

/**
 * Prefer in-memory electron-updater fields when present (same process / after check).
 */
export function getCachedUpdateVersionFromUpdater(updater: {
  updateInfo?: { version?: string } | null;
  updateInfoAndProvider?: { info?: { version?: string } } | null;
}): string | null {
  const fromInfo = updater.updateInfo?.version;
  if (typeof fromInfo === "string" && fromInfo.trim()) return fromInfo.trim();
  const fromProvider = updater.updateInfoAndProvider?.info?.version;
  if (typeof fromProvider === "string" && fromProvider.trim()) return fromProvider.trim();
  return null;
}

/**
 * Choose the pending update version from autoUpdater cache and/or disk marker.
 * Always prefer the newer semver — a stale updater cache must not override a
 * newer ready-to-install marker (and vice versa).
 */
export function pickPreferredCachedUpdateVersion(
  fromUpdater: string | null | undefined,
  fromDisk: string | null | undefined,
  compareVersions: (a: string, b: string) => number,
): string | null {
  const updater =
    typeof fromUpdater === "string" ? fromUpdater.trim() : "";
  const disk = typeof fromDisk === "string" ? fromDisk.trim() : "";
  if (!updater && !disk) return null;
  if (!updater) return disk;
  if (!disk) return updater;
  return compareVersions(updater, disk) >= 0 ? updater : disk;
}

/**
 * Whether `restart-and-install` may delete `ready-to-install-update.json`
 * immediately before `quitAndInstall()`.
 *
 * Must be false: if quit or install aborts, clearing drops durable startup
 * restore / Install Now while the downloaded package may still be on disk.
 * Clear only after the new version is running (startup clear-stale) or when
 * the pending package is known invalid.
 */
export function shouldClearReadyToInstallMarkerBeforeQuitAndInstall(): boolean {
  return false;
}

/**
 * When `update-downloaded` reports a version that is not newer than the running
 * app, decide whether to clear ready-to-install state.
 *
 * Must preserve a disk marker for a still-newer pending package — clearing it
 * would drop Install Now across restart even though the download remains valid.
 */
export function shouldClearReadyToInstallOnStaleDownload(
  currentVersion: string,
  downloadedVersion: string,
  pendingMarkerVersion: string | null | undefined,
  compareVersions: (a: string, b: string) => number,
): boolean {
  // Callers should only invoke this for non-newer downloads; if misused with a
  // newer download, do not clear (newer path writes its own marker).
  if (compareVersions(downloadedVersion, currentVersion) > 0) {
    return false;
  }
  const pending =
    typeof pendingMarkerVersion === "string" ? pendingMarkerVersion.trim() : "";
  if (pending && compareVersions(pending, currentVersion) > 0) {
    return false;
  }
  return true;
}

export function parseReadyToInstallMarker(raw: unknown): ReadyToInstallMarker | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const version = typeof obj.version === "string" ? obj.version.trim() : "";
  if (!version) return null;
  const releaseNotes =
    typeof obj.releaseNotes === "string" ? obj.releaseNotes : undefined;
  const savedAt = typeof obj.savedAt === "number" ? obj.savedAt : 0;
  return { version, releaseNotes, savedAt };
}

export type UpdateDownloadedNotifyPayload = {
  version: string;
  releaseNotes: string;
};

/**
 * Release notes for the preferred pending version on startup restore.
 *
 * Disk marker notes belong only to `fromDisk.version`. When the preferred
 * version comes from a newer autoUpdater cache, do not reuse notes from an
 * older marker — prefer updater notes (if provided) or omit them.
 */
export function releaseNotesForRestoredUpdate(
  preferredVersion: string,
  fromDisk: Pick<ReadyToInstallMarker, "version" | "releaseNotes"> | null | undefined,
  updaterReleaseNotes?: string | null,
): string | undefined {
  const preferred =
    typeof preferredVersion === "string" ? preferredVersion.trim() : "";
  if (!preferred) return undefined;

  const diskVersion =
    typeof fromDisk?.version === "string" ? fromDisk.version.trim() : "";
  if (diskVersion === preferred) {
    return typeof fromDisk?.releaseNotes === "string"
      ? fromDisk.releaseNotes
      : undefined;
  }

  return typeof updaterReleaseNotes === "string" ? updaterReleaseNotes : undefined;
}

/**
 * IPC payload for `update-downloaded` when restoring ready-to-install on startup.
 * Callers MUST send this to the renderer — restoring the main-process flag alone
 * leaves Install Now / Settings without a pending update.
 */
export function buildRestoredUpdateDownloadedPayload(
  version: string,
  releaseNotes?: string | null,
): UpdateDownloadedNotifyPayload {
  return {
    version: version.trim(),
    releaseNotes: typeof releaseNotes === "string" ? releaseNotes : "",
  };
}
