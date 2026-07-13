/**
 * Process-local disk lifetime policy for post-restart release notes marker.
 * Main owns fs I/O; this module owns parse / migrate / show-or-clear rules.
 * See UPDATE_RETRY.md (Pending-Update Lifetime).
 */

export const PENDING_UPDATE_MARKER_FILENAME = "pending-update.json";
export const PENDING_UPDATE_MARKER_MAX_AGE_MS = 30 * 60 * 1000; // 30 minutes

export type PendingUpdateMarkerV2 = {
  schemaVersion: 2;
  /** Version running when user clicked "Install Now" */
  previousVersion: string;
  /** Version expected after relaunch */
  targetVersion: string;
  /** Normalized markdown */
  releaseNotes: string;
  /** When user clicked install */
  createdAt: number;
  /** Proof this came from in-app updater flow */
  source: "auto-update";
};

type PendingUpdateMarkerV1 = {
  version?: unknown;
  releaseNotes?: unknown;
  installedAt?: unknown;
};

export function normalizeReleaseNotes(releaseNotes: unknown): string {
  if (!releaseNotes) {
    return "";
  }
  if (typeof releaseNotes === "string") {
    return releaseNotes;
  }
  if (Array.isArray(releaseNotes)) {
    return releaseNotes
      .map((entry) => {
        if (!entry) return "";
        if (typeof entry === "string") return entry;
        if (typeof entry === "object") {
          const note = (entry as { note?: unknown }).note;
          if (typeof note === "string") return note;
          const text = (entry as { text?: unknown }).text;
          if (typeof text === "string") return text;
        }
        try {
          return JSON.stringify(entry);
        } catch {
          return String(entry);
        }
      })
      .filter((s) => String(s).trim())
      .join("\n");
  }
  try {
    return JSON.stringify(releaseNotes);
  } catch {
    return String(releaseNotes);
  }
}

function isPendingUpdateMarkerV2(x: unknown): x is PendingUpdateMarkerV2 {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  return (
    o.schemaVersion === 2 &&
    typeof o.previousVersion === "string" &&
    typeof o.targetVersion === "string" &&
    typeof o.releaseNotes === "string" &&
    typeof o.createdAt === "number" &&
    o.source === "auto-update"
  );
}

function isPendingUpdateMarkerV1(
  x: unknown
): x is Required<Pick<PendingUpdateMarkerV1, "version">> & PendingUpdateMarkerV1 {
  if (!x || typeof x !== "object") return false;
  const o = x as PendingUpdateMarkerV1;
  return typeof o.version === "string" && String(o.version).trim().length > 0;
}

export type ParsePendingUpdateMarkerResult =
  | { ok: true; marker: PendingUpdateMarkerV2 }
  | { ok: false; corrupt: true };

/**
 * Parse disk JSON into a v2 marker (migrating legacy v1). Does not touch the filesystem.
 */
export function parsePendingUpdateMarker(
  raw: unknown,
  now: number = Date.now()
): ParsePendingUpdateMarkerResult {
  if (isPendingUpdateMarkerV2(raw)) {
    return { ok: true, marker: raw };
  }
  if (isPendingUpdateMarkerV1(raw)) {
    const o = raw as PendingUpdateMarkerV1;
    const legacyInstalledAt =
      typeof o.installedAt === "number" && Number.isFinite(o.installedAt) ? o.installedAt : now;
    return {
      ok: true,
      marker: {
        schemaVersion: 2,
        previousVersion: "legacy",
        targetVersion: String(o.version).trim(),
        releaseNotes: normalizeReleaseNotes(o.releaseNotes),
        createdAt: legacyInstalledAt,
        source: "auto-update",
      },
    };
  }
  return { ok: false, corrupt: true };
}

export type PendingReleaseNotesDecision =
  | { action: "consume"; marker: PendingUpdateMarkerV2 }
  | { action: "clear"; reason: "version-mismatch" | "no-transition" | "too-old" };

/**
 * Decide whether to show (consume) post-restart release notes or clear the marker.
 */
export function decidePendingReleaseNotes(
  marker: PendingUpdateMarkerV2,
  currentVersion: string,
  now: number = Date.now()
): PendingReleaseNotesDecision {
  const targetVersion = String(marker.targetVersion || "").trim();
  if (!targetVersion || currentVersion !== targetVersion) {
    return { action: "clear", reason: "version-mismatch" };
  }
  if (marker.previousVersion === marker.targetVersion) {
    return { action: "clear", reason: "no-transition" };
  }
  const ageMs = now - marker.createdAt;
  if (!(ageMs >= 0 && ageMs <= PENDING_UPDATE_MARKER_MAX_AGE_MS)) {
    return { action: "clear", reason: "too-old" };
  }
  return { action: "consume", marker };
}

export function buildPendingUpdateMarker(opts: {
  previousVersion: string;
  targetVersion: string;
  releaseNotes: unknown;
  createdAt?: number;
}): PendingUpdateMarkerV2 {
  return {
    schemaVersion: 2,
    previousVersion: opts.previousVersion,
    targetVersion: String(opts.targetVersion || "").trim(),
    releaseNotes: normalizeReleaseNotes(opts.releaseNotes),
    createdAt: opts.createdAt ?? Date.now(),
    source: "auto-update",
  };
}
