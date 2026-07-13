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
