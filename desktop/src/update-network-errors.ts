/**
 * Classify electron-updater / Chromium network errors for silent retry policy.
 * See UPDATE_RETRY.md for architecture and decision log.
 */

export type UpdateErrorTier = "flap" | "dns" | "permanent";

/** Full silent retry for sleep/wake and connection flaps. */
export const FLAP_MAX_RETRIES = 3;
export const FLAP_RETRY_DELAYS_MS = [2000, 5000, 15000] as const;

/** Short retry for DNS / connection refused (wake lag vs bad feed). */
export const DNS_MAX_RETRIES = 1;
export const DNS_RETRY_DELAYS_MS = [3000] as const;

export const UPDATE_ERROR_NETWORK_MESSAGE =
  "Couldn't check for updates. Check your connection and try again.";

export const UPDATE_ERROR_PERMANENT_MESSAGE =
  "Couldn't install this update. Please try again later or download from owlpostapp.com.";

/**
 * Collapse multi-source reports of the same failure (error event + promise.catch)
 * into one handled episode. Message-agnostic: electron-updater often surfaces
 * slightly different strings for the same underlying failure.
 */
export const UPDATER_ERROR_DEDUPE_MS = 2000;

/**
 * Returns true when `now` falls within `windowMs` of a previously handled failure.
 * `lastHandledAt === 0` means nothing has been handled yet.
 */
export function shouldIgnoreDuplicateUpdaterError(
  now: number,
  lastHandledAt: number,
  windowMs: number = UPDATER_ERROR_DEDUPE_MS,
): boolean {
  return lastHandledAt > 0 && now - lastHandledAt < windowMs;
}

export type UpdateErrorEpisodeState = {
  flapRetryCount: number;
  dnsRetryCount: number;
  updateErrorToastShown: boolean;
  lastHandledUpdaterErrorAt: number;
};

/**
 * Counter/toast/dedupe fields after an error episode ends (successful check or
 * manual retry). Must clear `lastHandledUpdaterErrorAt` so a new failure within
 * UPDATER_ERROR_DEDUPE_MS of the prior episode is not treated as a duplicate.
 */
export function resetUpdateErrorEpisodeState(): UpdateErrorEpisodeState {
  return {
    flapRetryCount: 0,
    dnsRetryCount: 0,
    updateErrorToastShown: false,
    lastHandledUpdaterErrorAt: 0,
  };
}

export type UpdateEpisodeResetReason =
  | "update-not-available"
  | "update-available"
  | "update-downloaded"
  | "manual-check";

/**
 * Whether episode reset should cancel a pending delayed update check.
 *
 * `update-not-available` must not: overlapping `checkForUpdates` calls can emit
 * it while a newer transient failure still has a silent retry scheduled. Clearing
 * that timer drops the retry without toasting the original failure.
 */
export function shouldClearPendingDelayedCheckOnEpisodeReset(
  reason: UpdateEpisodeResetReason,
): boolean {
  return reason !== "update-not-available";
}

/**
 * Whether `update-available` should end the error episode (reset counters / clear
 * pending silent retry).
 *
 * Only a strictly newer feed version is a successful check. Stale/equal reports
 * must not wipe retry state — overlapping `checkForUpdates` can emit
 * update-available for a non-newer version while a newer transient failure still
 * has a silent retry scheduled.
 *
 * `availableVsCurrent` is the result of compareVersions(available, current):
 * positive = newer, 0 = equal, negative = older.
 */
export function shouldEndErrorEpisodeOnUpdateAvailable(
  availableVsCurrent: number,
): boolean {
  return availableVsCurrent > 0;
}

/**
 * When a pending delayed check is cancelled before it runs, refund any
 * transient-retry budget consumed when that check was scheduled.
 *
 * powerMonitor resume/unlock (and any other scheduleDelayedUpdateCheck) clears
 * the shared timer; without a refund, flap/dns counters stay incremented even
 * though the silent retry never executed.
 */
export function refundSupersededTransientRetry(
  pendingSource: string | null | undefined,
  pendingTier: "flap" | "dns" | null | undefined,
  flapRetryCount: number,
  dnsRetryCount: number,
): { flapRetryCount: number; dnsRetryCount: number } {
  if (pendingSource !== "transient-retry" || (pendingTier !== "flap" && pendingTier !== "dns")) {
    return { flapRetryCount, dnsRetryCount };
  }
  if (pendingTier === "flap") {
    return { flapRetryCount: Math.max(0, flapRetryCount - 1), dnsRetryCount };
  }
  return { flapRetryCount, dnsRetryCount: Math.max(0, dnsRetryCount - 1) };
}

const FLAP_PATTERNS = [
  "ERR_NETWORK_CHANGED",
  "ERR_NETWORK_IO_SUSPENDED",
  "ERR_INTERNET_DISCONNECTED",
  "ERR_CONNECTION_RESET",
  "ERR_CONNECTION_CLOSED",
  "ERR_CONNECTION_ABORTED",
  "ERR_TIMED_OUT",
  "ETIMEDOUT",
  "ECONNRESET",
  "ENETUNREACH",
  "EAI_AGAIN",
] as const;

const DNS_PATTERNS = [
  "ERR_NAME_NOT_RESOLVED",
  "ENOTFOUND",
  "ECONNREFUSED",
] as const;

function messageIncludesAny(message: string, patterns: readonly string[]): boolean {
  const upper = message.toUpperCase();
  return patterns.some((p) => upper.includes(p.toUpperCase()));
}

/**
 * Classify an updater error message into retry tier.
 * Flap is checked before DNS so overlapping codes (if any) prefer flap.
 */
export function classifyUpdateNetworkError(message: unknown): UpdateErrorTier {
  const text = String(message || "");
  if (!text.trim()) return "permanent";
  if (messageIncludesAny(text, FLAP_PATTERNS)) return "flap";
  if (messageIncludesAny(text, DNS_PATTERNS)) return "dns";
  return "permanent";
}

export function getMaxRetries(tier: UpdateErrorTier): number {
  if (tier === "flap") return FLAP_MAX_RETRIES;
  if (tier === "dns") return DNS_MAX_RETRIES;
  return 0;
}

/**
 * Delay before the next retry for this tier.
 * `attemptIndex` is 0-based (0 = first retry after initial failure).
 */
export function getRetryDelayMs(tier: UpdateErrorTier, attemptIndex: number): number {
  if (tier === "flap") {
    const i = Math.min(Math.max(0, attemptIndex), FLAP_RETRY_DELAYS_MS.length - 1);
    return FLAP_RETRY_DELAYS_MS[i];
  }
  if (tier === "dns") {
    const i = Math.min(Math.max(0, attemptIndex), DNS_RETRY_DELAYS_MS.length - 1);
    return DNS_RETRY_DELAYS_MS[i];
  }
  return 0;
}

export function cannedMessageForTier(tier: UpdateErrorTier): string {
  return tier === "permanent" ? UPDATE_ERROR_PERMANENT_MESSAGE : UPDATE_ERROR_NETWORK_MESSAGE;
}

/** Sources that represent an explicit user-triggered update check. */
export function isManualUpdateCheckSource(source: string): boolean {
  return source === "renderer-check-for-updates" || source === "menu-check-for-updates";
}

/**
 * Choose which source to keep when another check is queued before autoUpdater is ready.
 * Manual sources win so the eventual flush still resets the error-episode toast latch.
 */
export function mergePendingUpdateCheckSource(
  existing: string | null | undefined,
  incoming: string,
): string {
  if (isManualUpdateCheckSource(incoming)) return incoming;
  if (existing) return existing;
  return incoming;
}

/**
 * Source used when flushing a check queued before autoUpdater was ready.
 * Must preserve manual sources so `resetUpdateErrorEpisode("manual-check")` runs.
 */
export function resolveFlushedUpdateCheckSource(
  queuedSource: string | null | undefined,
): string {
  return queuedSource || "queued-before-ready";
}
