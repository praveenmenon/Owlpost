/**
 * Decision-only Update Retry Controller.
 * Classifies updater failures and returns actions; main owns timers / autoUpdater / IPC.
 * See UPDATE_RETRY.md.
 */

import {
  cannedMessageForTier,
  classifyUpdateNetworkError,
  getMaxRetries,
  getRetryDelayMs,
  type UpdateErrorTier,
} from "./update-network-errors.js";

export {
  cannedMessageForTier,
  classifyUpdateNetworkError,
  getMaxRetries,
  getRetryDelayMs,
  FLAP_MAX_RETRIES,
  FLAP_RETRY_DELAYS_MS,
  DNS_MAX_RETRIES,
  DNS_RETRY_DELAYS_MS,
  UPDATE_ERROR_NETWORK_MESSAGE,
  UPDATE_ERROR_PERMANENT_MESSAGE,
  type UpdateErrorTier,
} from "./update-network-errors.js";

export const UPDATER_ERROR_DEDUPE_MS = 2000;

export type UpdateRetryAction =
  | {
      type: "retry";
      delayMs: number;
      tier: UpdateErrorTier;
      attempt: number;
    }
  | {
      type: "toast";
      message: string;
      tier: UpdateErrorTier;
      rawMessage: string;
    }
  | {
      type: "suppress";
      reason: "ready-to-install" | "toast-already-shown" | "duplicate";
      tier?: UpdateErrorTier;
      rawMessage?: string;
    };

export class UpdateRetryController {
  private flapRetryCount = 0;
  private dnsRetryCount = 0;
  private updateErrorToastShown = false;
  private readyToInstall = false;
  private lastHandledErrorKey = "";
  private lastHandledErrorAt = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Update package downloaded — Install Now must not be replaced by error toasts. */
  markReadyToInstall(): void {
    this.readyToInstall = true;
  }

  /**
   * Clear episode counters / toast-once. Does not clear ready-to-install.
   */
  resetEpisode(): void {
    this.flapRetryCount = 0;
    this.dnsRetryCount = 0;
    this.updateErrorToastShown = false;
  }

  onFailure(rawMessage: unknown): UpdateRetryAction {
    const message = String(rawMessage || "Unknown update error");
    const at = this.now();

    if (
      message &&
      message === this.lastHandledErrorKey &&
      at - this.lastHandledErrorAt < UPDATER_ERROR_DEDUPE_MS
    ) {
      return { type: "suppress", reason: "duplicate", rawMessage: message };
    }
    this.lastHandledErrorKey = message;
    this.lastHandledErrorAt = at;

    const tier = classifyUpdateNetworkError(message);

    if (this.readyToInstall) {
      return {
        type: "suppress",
        reason: "ready-to-install",
        tier,
        rawMessage: message,
      };
    }

    if (tier === "flap" || tier === "dns") {
      const max = getMaxRetries(tier);
      const current = tier === "flap" ? this.flapRetryCount : this.dnsRetryCount;
      if (current < max) {
        const delayMs = getRetryDelayMs(tier, current);
        if (tier === "flap") this.flapRetryCount += 1;
        else this.dnsRetryCount += 1;
        return {
          type: "retry",
          delayMs,
          tier,
          attempt: current + 1,
        };
      }
    }

    if (this.updateErrorToastShown) {
      return {
        type: "suppress",
        reason: "toast-already-shown",
        tier,
        rawMessage: message,
      };
    }

    this.updateErrorToastShown = true;
    return {
      type: "toast",
      message: cannedMessageForTier(tier),
      tier,
      rawMessage: message,
    };
  }
}
