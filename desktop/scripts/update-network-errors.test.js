/**
 * Unit tests for update-network-errors helpers (run after `npm run build` in desktop/).
 * Usage: node scripts/update-network-errors.test.js
 */

const assert = require("node:assert/strict");
const {
  classifyUpdateNetworkError,
  getRetryDelayMs,
  getMaxRetries,
  cannedMessageForTier,
  shouldIgnoreDuplicateUpdaterError,
  resetUpdateErrorEpisodeState,
  refundSupersededTransientRetry,
  shouldClearPendingDelayedCheckOnEpisodeReset,
  shouldEndErrorEpisodeOnUpdateAvailable,
  isManualUpdateCheckSource,
  mergePendingUpdateCheckSource,
  resolveFlushedUpdateCheckSource,
  UPDATER_ERROR_DEDUPE_MS,
  FLAP_MAX_RETRIES,
  DNS_MAX_RETRIES,
  UPDATE_ERROR_NETWORK_MESSAGE,
  UPDATE_ERROR_PERMANENT_MESSAGE,
} = require("../out/update-network-errors.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

console.log("update-network-errors tests");

test("classifies flap codes", () => {
  assert.equal(classifyUpdateNetworkError("net::ERR_NETWORK_CHANGED"), "flap");
  assert.equal(classifyUpdateNetworkError("Error: net::ERR_NETWORK_IO_SUSPENDED"), "flap");
  assert.equal(classifyUpdateNetworkError("ERR_CONNECTION_RESET"), "flap");
  assert.equal(classifyUpdateNetworkError("ETIMEDOUT"), "flap");
  assert.equal(classifyUpdateNetworkError("econnreset"), "flap");
});

test("classifies dns / refused codes", () => {
  assert.equal(classifyUpdateNetworkError("net::ERR_NAME_NOT_RESOLVED"), "dns");
  assert.equal(classifyUpdateNetworkError("getaddrinfo ENOTFOUND"), "dns");
  assert.equal(classifyUpdateNetworkError("connect ECONNREFUSED"), "dns");
});

test("classifies permanent / unknown as permanent", () => {
  assert.equal(classifyUpdateNetworkError("Code signature mismatch"), "permanent");
  assert.equal(classifyUpdateNetworkError("404 Not Found"), "permanent");
  assert.equal(classifyUpdateNetworkError("not signed"), "permanent");
  assert.equal(classifyUpdateNetworkError(""), "permanent");
  assert.equal(classifyUpdateNetworkError(null), "permanent");
});

test("flap retry delays and max", () => {
  assert.equal(getMaxRetries("flap"), FLAP_MAX_RETRIES);
  assert.equal(getRetryDelayMs("flap", 0), 2000);
  assert.equal(getRetryDelayMs("flap", 1), 5000);
  assert.equal(getRetryDelayMs("flap", 2), 15000);
  assert.equal(getRetryDelayMs("flap", 99), 15000);
});

test("dns retry delays and max", () => {
  assert.equal(getMaxRetries("dns"), DNS_MAX_RETRIES);
  assert.equal(getRetryDelayMs("dns", 0), 3000);
  assert.equal(getMaxRetries("permanent"), 0);
  assert.equal(getRetryDelayMs("permanent", 0), 0);
});

test("canned messages by tier", () => {
  assert.equal(cannedMessageForTier("flap"), UPDATE_ERROR_NETWORK_MESSAGE);
  assert.equal(cannedMessageForTier("dns"), UPDATE_ERROR_NETWORK_MESSAGE);
  assert.equal(cannedMessageForTier("permanent"), UPDATE_ERROR_PERMANENT_MESSAGE);
});

test("dedupes any updater failure within the time window (message-agnostic)", () => {
  // Same failure often arrives via error event + promise.catch with slightly different strings.
  assert.equal(UPDATER_ERROR_DEDUPE_MS, 2000);
  assert.equal(shouldIgnoreDuplicateUpdaterError(1000, 0, UPDATER_ERROR_DEDUPE_MS), false);
  assert.equal(shouldIgnoreDuplicateUpdaterError(1500, 1000, UPDATER_ERROR_DEDUPE_MS), true);
  assert.equal(shouldIgnoreDuplicateUpdaterError(2999, 1000, UPDATER_ERROR_DEDUPE_MS), true);
  assert.equal(shouldIgnoreDuplicateUpdaterError(3000, 1000, UPDATER_ERROR_DEDUPE_MS), false);
  assert.equal(shouldIgnoreDuplicateUpdaterError(5000, 1000, UPDATER_ERROR_DEDUPE_MS), false);
});

test("episode reset clears dedupe timestamp so a new failure within the prior window is handled", () => {
  // Bug: resetUpdateErrorEpisode cleared retries/toast but left lastHandledUpdaterErrorAt set,
  // so a genuine new failure within 2s of the prior episode was ignored.
  const previousHandledAt = 10_000;
  const newFailureAt = previousHandledAt + 500;
  assert.equal(
    shouldIgnoreDuplicateUpdaterError(newFailureAt, previousHandledAt, UPDATER_ERROR_DEDUPE_MS),
    true,
  );
  const afterReset = resetUpdateErrorEpisodeState();
  assert.equal(afterReset.lastHandledUpdaterErrorAt, 0);
  assert.equal(afterReset.flapRetryCount, 0);
  assert.equal(afterReset.dnsRetryCount, 0);
  assert.equal(afterReset.updateErrorToastShown, false);
  assert.equal(
    shouldIgnoreDuplicateUpdaterError(
      newFailureAt,
      afterReset.lastHandledUpdaterErrorAt,
      UPDATER_ERROR_DEDUPE_MS,
    ),
    false,
  );
});

test("superseding an unfired transient-retry refunds flap retry budget", () => {
  // Bug: powerMonitor resume/unlock clears a pending transient-retry timer via
  // scheduleDelayedUpdateCheck without decrementing flapRetryCount/dnsRetryCount,
  // so budget is consumed even though the scheduled retry never ran.
  assert.deepEqual(
    refundSupersededTransientRetry("transient-retry", "flap", 1, 0),
    { flapRetryCount: 0, dnsRetryCount: 0 },
  );
  assert.deepEqual(
    refundSupersededTransientRetry("transient-retry", "flap", 3, 1),
    { flapRetryCount: 2, dnsRetryCount: 1 },
  );
});

test("superseding an unfired transient-retry refunds dns retry budget", () => {
  assert.deepEqual(
    refundSupersededTransientRetry("transient-retry", "dns", 0, 1),
    { flapRetryCount: 0, dnsRetryCount: 0 },
  );
});

test("non-transient pending checks do not refund retry budget", () => {
  assert.deepEqual(
    refundSupersededTransientRetry("os-resume", "flap", 2, 1),
    { flapRetryCount: 2, dnsRetryCount: 1 },
  );
  assert.deepEqual(
    refundSupersededTransientRetry(null, null, 2, 1),
    { flapRetryCount: 2, dnsRetryCount: 1 },
  );
  assert.deepEqual(
    refundSupersededTransientRetry("transient-retry", null, 2, 1),
    { flapRetryCount: 2, dnsRetryCount: 1 },
  );
});

test("after episode reset that keeps the timer, null tier prevents refund of wiped budget", () => {
  // update-not-available zeroes counters but keeps the pending silent retry.
  // Ownership of the consumed budget is dropped (tier → null) so resume/unlock
  // superseding that timer must not decrement a counter already reset to 0 —
  // and must not steal a later failure's fresh increment via clearPending.
  assert.deepEqual(
    refundSupersededTransientRetry("transient-retry", null, 1, 0),
    { flapRetryCount: 1, dnsRetryCount: 0 },
  );
});

test("update-not-available episode reset must not cancel a pending silent retry", () => {
  // Bug: overlapping checkForUpdates can emit update-not-available while a newer
  // transient failure still has a scheduled silent retry; clearing that timer drops
  // the retry without toasting the original failure.
  assert.equal(shouldClearPendingDelayedCheckOnEpisodeReset("update-not-available"), false);
  assert.equal(shouldClearPendingDelayedCheckOnEpisodeReset("update-available"), true);
  assert.equal(shouldClearPendingDelayedCheckOnEpisodeReset("update-downloaded"), true);
  assert.equal(shouldClearPendingDelayedCheckOnEpisodeReset("manual-check"), true);
});

test("stale update-available must not end the error episode", () => {
  // Bug: update-available handler reset episode state before confirming the feed
  // version was newer. That wiped retry counters and (via update-available reset
  // reason) cancelled a pending silent retry even when the report was stale/equal.
  assert.equal(shouldEndErrorEpisodeOnUpdateAvailable(0), false);
  assert.equal(shouldEndErrorEpisodeOnUpdateAvailable(-1), false);
  assert.equal(shouldEndErrorEpisodeOnUpdateAvailable(1), true);
});

test("flushed queued check preserves manual source so episode reset still runs", () => {
  // Bug: manual check-for-updates while autoUpdaterReady=false returned early before
  // resetUpdateErrorEpisode, then flush used source "queued-before-ready" (not manual),
  // leaving updateErrorToastShown latched and suppressing Try Again toasts.
  assert.equal(isManualUpdateCheckSource("queued-before-ready"), false);
  assert.equal(isManualUpdateCheckSource("renderer-check-for-updates"), true);
  assert.equal(isManualUpdateCheckSource("menu-check-for-updates"), true);

  const queued = mergePendingUpdateCheckSource(null, "renderer-check-for-updates");
  const flushed = resolveFlushedUpdateCheckSource(queued);
  assert.equal(flushed, "renderer-check-for-updates");
  assert.equal(isManualUpdateCheckSource(flushed), true);

  assert.equal(resolveFlushedUpdateCheckSource(null), "queued-before-ready");
  assert.equal(isManualUpdateCheckSource(resolveFlushedUpdateCheckSource(null)), false);

  assert.equal(
    mergePendingUpdateCheckSource("something-else", "menu-check-for-updates"),
    "menu-check-for-updates",
  );
  assert.equal(
    mergePendingUpdateCheckSource("renderer-check-for-updates", "startup"),
    "renderer-check-for-updates",
  );
});

console.log("all update-network-errors tests passed");
