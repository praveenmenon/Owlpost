/**
 * Unit tests for auth-handoff orchestrator (run after `npm run build` in desktop/).
 * Usage: node scripts/auth-handoff.test.js
 */

const assert = require("node:assert/strict");
const { createAuthHandoff, isAuthCallbackUrl } = require("../out/auth-handoff.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

function makeFakeDeps(overrides = {}) {
  const calls = {
    setSessionCookie: [],
    clearBackendSessionCookie: [],
    emitSessionChanged: [],
    navigateMainWindow: [],
    completeAuthCallback: [],
    loadCallbackFallback: [],
    openAuthWindow: [],
  };

  const deps = {
    defaultApp: false,
    openAuthWindow: async (loginUrl) => {
      calls.openAuthWindow.push(loginUrl);
      return { ok: true };
    },
    setSessionCookie: async (sessionValue) => {
      calls.setSessionCookie.push(sessionValue);
    },
    completeAuthCallback: async (callbackUrl) => {
      calls.completeAuthCallback.push(callbackUrl);
      return { nextLocation: undefined };
    },
    getBackendBase: () => "http://localhost:8080",
    clearBackendSessionCookie: async (reason) => {
      calls.clearBackendSessionCookie.push(reason);
    },
    emitSessionChanged: (authenticated) => {
      calls.emitSessionChanged.push(authenticated);
    },
    emitRendererLog: () => {},
    navigateMainWindow: async (pathSuffix) => {
      calls.navigateMainWindow.push(pathSuffix);
    },
    loadCallbackFallback: async (callbackUrl) => {
      calls.loadCallbackFallback.push(callbackUrl);
    },
    log: {
      info: () => {},
      error: () => {},
      warn: () => {},
    },
    ...overrides,
  };

  return { deps, calls };
}

console.log("auth-handoff tests");

test("isAuthCallbackUrl recognizes packaged callback URLs", () => {
  assert.equal(isAuthCallbackUrl("datahopper://callback?session=abc", false), true);
  assert.equal(isAuthCallbackUrl("datahopper-dev://callback?session=abc", true), true);
  assert.equal(isAuthCallbackUrl("datahopper://other", false), false);
  assert.equal(isAuthCallbackUrl("https://example.com/callback", false), false);
});

(async () => {
  await testAsync("onProtocolUrl with session param sets cookie, emits authenticated, navigates", async () => {
    const { deps, calls } = makeFakeDeps();
    const handoff = createAuthHandoff(deps);

    const handled = await handoff.onProtocolUrl("datahopper://callback?session=abc123");

    assert.equal(handled, true);
    assert.deepEqual(calls.setSessionCookie, ["abc123"]);
    assert.deepEqual(calls.emitSessionChanged, [true]);
    assert.deepEqual(calls.navigateMainWindow, ["/app"]);
    assert.equal(calls.completeAuthCallback.length, 0);
  });

  await testAsync("onProtocolUrl non-auth URL returns false without side effects", async () => {
    const { deps, calls } = makeFakeDeps();
    const handoff = createAuthHandoff(deps);

    const handled = await handoff.onProtocolUrl("datahopper://other");

    assert.equal(handled, false);
    assert.equal(calls.setSessionCookie.length, 0);
    assert.equal(calls.emitSessionChanged.length, 0);
    assert.equal(calls.navigateMainWindow.length, 0);
  });

  await testAsync("completeLogout clears cookie, emits false, then navigates", async () => {
    const { deps, calls } = makeFakeDeps();
    const handoff = createAuthHandoff(deps);

    await handoff.completeLogout("/settings");

    assert.deepEqual(calls.clearBackendSessionCookie, ["desktop-logout"]);
    assert.deepEqual(calls.emitSessionChanged, [false]);
    assert.deepEqual(calls.navigateMainWindow, ["/settings"]);
  });

  await testAsync("completeLogout defaults returnTo to the welcome screen", async () => {
    const { deps, calls } = makeFakeDeps();
    const handoff = createAuthHandoff(deps);

    await handoff.completeLogout();

    assert.deepEqual(calls.navigateMainWindow, ["/home"]);
  });

  await testAsync("beginLogin delegates to openAuthWindow dep", async () => {
    const { deps, calls } = makeFakeDeps();
    const handoff = createAuthHandoff(deps);

    const result = await handoff.beginLogin("http://localhost:8080/login?source=desktop");

    assert.deepEqual(result, { ok: true });
    assert.deepEqual(calls.openAuthWindow, ["http://localhost:8080/login?source=desktop"]);
  });

  await testAsync("onProtocolUrl with code param completes callback then navigates", async () => {
    const { deps, calls } = makeFakeDeps();
    const handoff = createAuthHandoff(deps);

    const handled = await handoff.onProtocolUrl("datahopper://callback?code=xyz&session=s1");

    assert.equal(handled, true);
    assert.deepEqual(calls.setSessionCookie, ["s1"]);
    assert.deepEqual(calls.emitSessionChanged, [true]);
    assert.deepEqual(calls.completeAuthCallback, ["http://localhost:8080/callback?code=xyz&session=s1"]);
    assert.deepEqual(calls.navigateMainWindow, ["/app"]);
  });

  console.log("All auth-handoff tests passed.");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
