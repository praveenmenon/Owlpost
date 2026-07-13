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
