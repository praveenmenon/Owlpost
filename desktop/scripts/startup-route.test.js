/**
 * Unit tests for desktop startup routing (run after `npm run build` in desktop/).
 * Usage: node scripts/startup-route.test.js
 */

const assert = require("node:assert/strict");
const {
  resolveStartupPath,
  nextAuthMode,
  migrateUnsetAuthMode,
  DESKTOP_WORKSPACE_PATH,
  DESKTOP_WELCOME_PATH,
} = require("../out/startup-route.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

console.log("startup-route tests");

test("fresh install with no choice opens the welcome screen", () => {
  assert.equal(
    resolveStartupPath({ hasSessionCookie: false, authMode: undefined }),
    DESKTOP_WELCOME_PATH
  );
});

test("user who skipped goes straight to the local workspace", () => {
  assert.equal(
    resolveStartupPath({ hasSessionCookie: false, authMode: "local" }),
    DESKTOP_WORKSPACE_PATH
  );
});

test("signed-in user goes straight to the workspace", () => {
  assert.equal(
    resolveStartupPath({ hasSessionCookie: true, authMode: "cloud" }),
    DESKTOP_WORKSPACE_PATH
  );
});

test("expired cloud session returns to the welcome screen", () => {
  assert.equal(
    resolveStartupPath({ hasSessionCookie: false, authMode: "cloud" }),
    DESKTOP_WELCOME_PATH
  );
});

test("a live session wins over a stale local-only choice", () => {
  assert.equal(
    resolveStartupPath({ hasSessionCookie: true, authMode: "local" }),
    DESKTOP_WORKSPACE_PATH
  );
});

test("signing in records cloud mode from any prior state", () => {
  assert.equal(nextAuthMode(true, undefined), "cloud");
  assert.equal(nextAuthMode(true, "local"), "cloud");
  assert.equal(nextAuthMode(true, "cloud"), "cloud");
});

test("signing out forgets a cloud choice", () => {
  assert.equal(nextAuthMode(false, "cloud"), undefined);
});

test("a dropped session never demotes a local-only user", () => {
  assert.equal(nextAuthMode(false, "local"), "local");
  assert.equal(nextAuthMode(false, undefined), undefined);
});

test("upgrade with an existing install-id becomes a local-only user", () => {
  assert.deepEqual(
    migrateUnsetAuthMode({
      authMode: undefined,
      alreadyInitialized: false,
      hadPriorInstallId: true,
    }),
    { authMode: "local", markInitialized: true }
  );
});

test("fresh install is not treated as a local-only user", () => {
  assert.deepEqual(
    migrateUnsetAuthMode({
      authMode: undefined,
      alreadyInitialized: false,
      hadPriorInstallId: false,
    }),
    { authMode: undefined, markInitialized: true }
  );
});

test("a later launch after the welcome screen is not mistaken for an upgrade", () => {
  assert.deepEqual(
    migrateUnsetAuthMode({
      authMode: undefined,
      alreadyInitialized: true,
      hadPriorInstallId: true,
    }),
    { authMode: undefined, markInitialized: false }
  );
});

test("migration never overwrites an existing choice", () => {
  assert.deepEqual(
    migrateUnsetAuthMode({
      authMode: "cloud",
      alreadyInitialized: false,
      hadPriorInstallId: true,
    }),
    { authMode: "cloud", markInitialized: true }
  );
});

console.log("All startup-route tests passed.");
