/**
 * Unit tests for deep-link helpers (run after `npm run build` in desktop/).
 * Usage: node scripts/deep-link.test.js
 */

const assert = require("node:assert/strict");
const {
  extractDeepLinkFromArgv,
  getProtocolRegistrationArgs,
  buildProtocolClientCheckArgs,
  isDesktopLogoutUrl,
  parseDesktopLogoutReturnTo,
  initialDesktopPath,
  DESKTOP_LOGIN_PATH,
  DESKTOP_WORKSPACE_PATH,
  DATAHOPPER_SCHEME,
  DATAHOPPER_DEV_SCHEME,
  getOAuthScheme,
} = require("../out/deep-link-utils.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

console.log("deep-link-utils tests");

test("extractDeepLinkFromArgv finds datahopper URL in argv", () => {
  const url = "datahopper://callback?session=abc";
  assert.equal(
    extractDeepLinkFromArgv(["Owlpost.exe", "--flag", url]),
    url
  );
});

test("extractDeepLinkFromArgv returns null when missing", () => {
  assert.equal(extractDeepLinkFromArgv(["Owlpost.exe", "--help"]), null);
});

test("getProtocolRegistrationArgs includes execPath in dev mode", () => {
  const reg = getProtocolRegistrationArgs(
    ["electron", "desktop/out/main.js"],
    "/path/to/electron",
    true
  );
  assert.equal(reg.execPath, "/path/to/electron");
  assert.deepEqual(reg.args, ["desktop/out/main.js"]);
});

test("getProtocolRegistrationArgs is empty when packaged", () => {
  const reg = getProtocolRegistrationArgs(["Owlpost.exe"], "/apps/Owlpost.exe", false);
  assert.deepEqual(reg, {});
});

test("extractDeepLinkFromArgv finds dev scheme URL in argv", () => {
  const url = "datahopper-dev://callback?session=abc";
  assert.equal(extractDeepLinkFromArgv(["electron", ".", url]), url);
});

test("buildProtocolClientCheckArgs for dev mode uses datahopper-dev", () => {
  const args = buildProtocolClientCheckArgs(
    ["electron", "."],
    "/electron",
    true
  );
  assert.deepEqual(args, [DATAHOPPER_DEV_SCHEME, "/electron", "."]);
});

test("getOAuthScheme selects scheme by mode", () => {
  assert.equal(getOAuthScheme(true), DATAHOPPER_DEV_SCHEME);
  assert.equal(getOAuthScheme(false), DATAHOPPER_SCHEME);
});

test("buildProtocolClientCheckArgs for packaged app", () => {
  const args = buildProtocolClientCheckArgs(["Owlpost.exe"], "/apps/Owlpost.exe", false);
  assert.deepEqual(args, [DATAHOPPER_SCHEME]);
});

test("isDesktopLogoutUrl detects desktop_logout query param", () => {
  assert.equal(
    isDesktopLogoutUrl("https://dev.owlpostapp.com?desktop_logout=1"),
    true
  );
  assert.equal(
    isDesktopLogoutUrl("https://www.owlpostapp.com/desktop-logout?desktop_logout=1"),
    true
  );
  assert.equal(isDesktopLogoutUrl("https://dev.owlpostapp.com"), false);
  assert.equal(isDesktopLogoutUrl("not-a-url"), false);
});

test("parseDesktopLogoutReturnTo defaults to /home", () => {
  assert.equal(
    parseDesktopLogoutReturnTo("https://www.owlpostapp.com/desktop-logout?desktop_logout=1"),
    "/home"
  );
});

test("parseDesktopLogoutReturnTo reads returnTo query param", () => {
  assert.equal(
    parseDesktopLogoutReturnTo(
      "https://www.owlpostapp.com/desktop-logout?desktop_logout=1&returnTo=%2Fsettings"
    ),
    "/settings"
  );
});

test("isDesktopLogoutUrl true for legacy root desktop_logout", () => {
  assert.equal(
    isDesktopLogoutUrl("https://www.owlpostapp.com/?desktop_logout=1&returnTo=%2Fapp"),
    true
  );
});

test("initialDesktopPath sends signed-in users to workspace and others to login", () => {
  assert.equal(initialDesktopPath(true), DESKTOP_WORKSPACE_PATH);
  assert.equal(initialDesktopPath(false), DESKTOP_LOGIN_PATH);
  assert.equal(DESKTOP_WORKSPACE_PATH, "/app");
  assert.equal(DESKTOP_LOGIN_PATH, "/home");
});

console.log("All deep-link-utils tests passed.");
