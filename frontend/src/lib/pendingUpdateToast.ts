/**
 * Process-local Install Now toast lifetime (localStorage `dh:pendingUpdate`).
 * Version “still newer?” stays via IPC (`isUpdateNewer`); this module owns store shape + dismiss.
 */

export const PENDING_UPDATE_TOAST_KEY = "dh:pendingUpdate";

export type PendingUpdateToast = {
  version: string;
  downloadedAt: number;
  dismissedAt: number;
  dismissCount: number;
};

/** Fallback when desktop `isUpdateNewer` IPC is unavailable. */
export function isNewerVersion(currentVersion: string, newVersion: string): boolean {
  const cleanCurrent = currentVersion.replace(/^v/, "");
  const cleanNew = newVersion.replace(/^v/, "");

  const currentSplit = cleanCurrent.split("-");
  const newSplit = cleanNew.split("-");
  const currentBase = currentSplit[0];
  const currentPre = currentSplit.slice(1).join("-");
  const newBase = newSplit[0];
  const newPre = newSplit.slice(1).join("-");

  const currentParts = currentBase.split(".").map(Number);
  const newParts = newBase.split(".").map(Number);

  for (let i = 0; i < Math.max(currentParts.length, newParts.length); i++) {
    const curr = currentParts[i] || 0;
    const newV = newParts[i] || 0;
    if (newV > curr) return true;
    if (newV < curr) return false;
  }

  if (!currentPre && newPre) return false;
  if (currentPre && !newPre) return true;
  if (currentPre && newPre && currentPre !== newPre) {
    const currentPreNum = parseInt(currentPre.match(/\d+/)?.[0] || "0", 10);
    const newPreNum = parseInt(newPre.match(/\d+/)?.[0] || "0", 10);

    if (currentPreNum > 0 || newPreNum > 0) {
      return newPreNum > currentPreNum;
    }

    return newPre > currentPre;
  }

  return false;
}

export function createPendingUpdateToast(version: string, now: number = Date.now()): PendingUpdateToast {
  return {
    version,
    downloadedAt: now,
    dismissedAt: 0,
    dismissCount: 0,
  };
}

export function recordPendingUpdateDismiss(
  pending: PendingUpdateToast,
  now: number = Date.now()
): PendingUpdateToast {
  return {
    ...pending,
    dismissedAt: now,
    dismissCount: (pending.dismissCount || 0) + 1,
  };
}

export function parsePendingUpdateToast(raw: string | null): PendingUpdateToast | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PendingUpdateToast;
    if (!parsed || typeof parsed.version !== "string" || !parsed.version.trim()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function readPendingUpdateToast(
  storage: Pick<Storage, "getItem"> = localStorage
): PendingUpdateToast | null {
  return parsePendingUpdateToast(storage.getItem(PENDING_UPDATE_TOAST_KEY));
}

export function writePendingUpdateToast(
  pending: PendingUpdateToast,
  storage: Pick<Storage, "setItem"> = localStorage
): void {
  storage.setItem(PENDING_UPDATE_TOAST_KEY, JSON.stringify(pending));
}

export function clearPendingUpdateToast(
  storage: Pick<Storage, "removeItem"> = localStorage
): void {
  storage.removeItem(PENDING_UPDATE_TOAST_KEY);
}
