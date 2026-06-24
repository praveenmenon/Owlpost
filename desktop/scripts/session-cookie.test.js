/**
 * Unit tests for session cookie removal helpers (run after `npm run build` in desktop/).
 * Usage: node scripts/session-cookie.test.js
 */

const assert = require("node:assert/strict");
const { sessionCookieRemovalTargets } = require("../out/session.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

console.log("session-cookie tests");

test("sessionCookieRemovalTargets includes origin and parent domain", () => {
  const targets = sessionCookieRemovalTargets("https://www.owlpostapp.com");
  assert.ok(targets.includes("https://www.owlpostapp.com"));
  assert.ok(targets.some((t) => t.includes("owlpostapp.com")));
});

test("sessionCookieRemovalTargets handles localhost", () => {
  const targets = sessionCookieRemovalTargets("http://localhost:8080");
  assert.ok(targets.includes("http://localhost:8080"));
});

console.log("All session-cookie tests passed.");
