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

console.log("all update-network-errors tests passed");
