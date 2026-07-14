/**
 * Unit tests for UpdateRetryController (run after `npm run build` in desktop/).
 * Usage: node scripts/update-retry-controller.test.js
 */

const assert = require("node:assert/strict");
const {
  UpdateRetryController,
  UPDATE_ERROR_NETWORK_MESSAGE,
  UPDATE_ERROR_PERMANENT_MESSAGE,
} = require("../out/update-retry-controller.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

/** Clock that advances past the dedupe window between failures (real retries are delayed). */
function makeClock(start = 1_000) {
  let now = start;
  return {
    now: () => now,
    afterDedupe() {
      now += 2_001;
    },
  };
}

console.log("update-retry-controller tests");

test("flap failure returns silent retry with delays", () => {
  const clock = makeClock();
  const c = new UpdateRetryController(clock.now);

  const a1 = c.onFailure("net::ERR_NETWORK_CHANGED");
  assert.equal(a1.type, "retry");
  assert.equal(a1.tier, "flap");
  assert.equal(a1.delayMs, 2000);
  assert.equal(a1.attempt, 1);

  clock.afterDedupe();
  const a2 = c.onFailure("net::ERR_NETWORK_CHANGED");
  assert.equal(a2.type, "retry");
  assert.equal(a2.delayMs, 5000);
  assert.equal(a2.attempt, 2);

  clock.afterDedupe();
  const a3 = c.onFailure("net::ERR_NETWORK_CHANGED");
  assert.equal(a3.type, "retry");
  assert.equal(a3.delayMs, 15000);
  assert.equal(a3.attempt, 3);
});

test("flap exhaust then toast once, then suppress", () => {
  const clock = makeClock();
  const c = new UpdateRetryController(clock.now);
  for (let i = 0; i < 3; i++) {
    clock.afterDedupe();
    c.onFailure("ERR_CONNECTION_RESET");
  }

  clock.afterDedupe();
  const toast = c.onFailure("ERR_CONNECTION_RESET");
  assert.equal(toast.type, "toast");
  assert.equal(toast.tier, "flap");
  assert.equal(toast.message, UPDATE_ERROR_NETWORK_MESSAGE);
  assert.match(toast.rawMessage, /ERR_CONNECTION_RESET/);

  clock.afterDedupe();
  const again = c.onFailure("ERR_CONNECTION_RESET");
  assert.equal(again.type, "suppress");
  assert.equal(again.reason, "toast-already-shown");
});

test("dns gets one retry then toast", () => {
  const clock = makeClock();
  const c = new UpdateRetryController(clock.now);
  const retry = c.onFailure("net::ERR_NAME_NOT_RESOLVED");
  assert.equal(retry.type, "retry");
  assert.equal(retry.tier, "dns");
  assert.equal(retry.delayMs, 3000);
  assert.equal(retry.attempt, 1);

  clock.afterDedupe();
  const toast = c.onFailure("net::ERR_NAME_NOT_RESOLVED");
  assert.equal(toast.type, "toast");
  assert.equal(toast.tier, "dns");
  assert.equal(toast.message, UPDATE_ERROR_NETWORK_MESSAGE);
});

test("permanent toasts immediately with permanent copy", () => {
  const c = new UpdateRetryController(() => 1_000);
  const toast = c.onFailure("Code signature mismatch");
  assert.equal(toast.type, "toast");
  assert.equal(toast.tier, "permanent");
  assert.equal(toast.message, UPDATE_ERROR_PERMANENT_MESSAGE);
});

test("ready-to-install suppresses retry and toast; episode reset keeps ready", () => {
  const clock = makeClock();
  const c = new UpdateRetryController(clock.now);
  c.markReadyToInstall();
  const suppressed = c.onFailure("net::ERR_NETWORK_CHANGED");
  assert.equal(suppressed.type, "suppress");
  assert.equal(suppressed.reason, "ready-to-install");

  c.resetEpisode();
  clock.afterDedupe();
  const still = c.onFailure("net::ERR_NETWORK_CHANGED");
  assert.equal(still.type, "suppress");
  assert.equal(still.reason, "ready-to-install");
});

test("resetEpisode restores retries after toast", () => {
  const clock = makeClock();
  const c = new UpdateRetryController(clock.now);
  for (let i = 0; i < 3; i++) {
    clock.afterDedupe();
    c.onFailure("ETIMEDOUT");
  }
  clock.afterDedupe();
  assert.equal(c.onFailure("ETIMEDOUT").type, "toast");

  c.resetEpisode();
  clock.afterDedupe();
  const retry = c.onFailure("ETIMEDOUT");
  assert.equal(retry.type, "retry");
  assert.equal(retry.attempt, 1);
});

test("duplicate identical failure within dedupe window is suppressed", () => {
  let now = 5_000;
  const c = new UpdateRetryController(() => now);
  assert.equal(c.onFailure("net::ERR_NETWORK_CHANGED").type, "retry");

  now = 5_500; // within 2000ms
  const dup = c.onFailure("net::ERR_NETWORK_CHANGED");
  assert.equal(dup.type, "suppress");
  assert.equal(dup.reason, "duplicate");

  now = 7_500; // outside window — counts as next flap retry
  assert.equal(c.onFailure("net::ERR_NETWORK_CHANGED").type, "retry");
});

console.log("all update-retry-controller tests passed");
