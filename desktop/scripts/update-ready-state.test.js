/**
 * Unit tests for update-ready-state helpers (run after `npm run build` in desktop/).
 * Usage: node scripts/update-ready-state.test.js
 */

const assert = require("node:assert/strict");
const {
  resolveStartupUpdateReadyAction,
  getCachedUpdateVersionFromUpdater,
  pickPreferredCachedUpdateVersion,
  parseReadyToInstallMarker,
  buildRestoredUpdateDownloadedPayload,
  shouldClearReadyToInstallOnStaleDownload,
  shouldClearReadyToInstallMarkerBeforeQuitAndInstall,
  releaseNotesForRestoredUpdate,
} = require("../out/update-ready-state.js");

/** Minimal semver compare matching main.ts policy for these cases. */
function compareVersions(a, b) {
  a = String(a).replace(/^v/, "");
  b = String(b).replace(/^v/, "");
  const [baseA, preA = ""] = a.split("-");
  const [baseB, preB = ""] = b.split("-");
  const partsA = baseA.split(".").map(Number);
  const partsB = baseB.split(".").map(Number);
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const numA = partsA[i] || 0;
    const numB = partsB[i] || 0;
    if (numA > numB) return 1;
    if (numA < numB) return -1;
  }
  if (!preA && preB) return 1;
  if (preA && !preB) return -1;
  if (preA > preB) return 1;
  if (preA < preB) return -1;
  return 0;
}

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

console.log("update-ready-state tests");

test("restores when cached update is newer than current (pending install)", () => {
  assert.equal(
    resolveStartupUpdateReadyAction("1.0.0", "1.0.1", compareVersions),
    "restore",
  );
  assert.equal(
    resolveStartupUpdateReadyAction("0.1.44-dev", "0.1.45-dev", compareVersions),
    "restore",
  );
});

test("clears stale when cached version equals current (already installed)", () => {
  assert.equal(
    resolveStartupUpdateReadyAction("1.0.1", "1.0.1", compareVersions),
    "clear-stale",
  );
});

test("clears stale when cached version is older than current", () => {
  assert.equal(
    resolveStartupUpdateReadyAction("1.0.2", "1.0.1", compareVersions),
    "clear-stale",
  );
});

test("none when no cached version", () => {
  assert.equal(resolveStartupUpdateReadyAction("1.0.0", null, compareVersions), "none");
  assert.equal(resolveStartupUpdateReadyAction("1.0.0", undefined, compareVersions), "none");
  assert.equal(resolveStartupUpdateReadyAction("1.0.0", "  ", compareVersions), "none");
  assert.equal(resolveStartupUpdateReadyAction("1.0.0", "", compareVersions), "none");
});

test("reads version from updateInfo or updateInfoAndProvider", () => {
  assert.equal(
    getCachedUpdateVersionFromUpdater({ updateInfo: { version: "2.0.0" } }),
    "2.0.0",
  );
  assert.equal(
    getCachedUpdateVersionFromUpdater({
      updateInfoAndProvider: { info: { version: "3.0.0" } },
    }),
    "3.0.0",
  );
  assert.equal(
    getCachedUpdateVersionFromUpdater({
      updateInfo: { version: "2.0.0" },
      updateInfoAndProvider: { info: { version: "3.0.0" } },
    }),
    "2.0.0",
  );
  assert.equal(getCachedUpdateVersionFromUpdater({}), null);
  assert.equal(getCachedUpdateVersionFromUpdater({ updateInfo: null }), null);
});

test("picks newer of updater cache vs disk marker (stale updater must not win)", () => {
  // Bug: fromUpdater || fromDisk preferred stale 1.0.1 over disk 1.0.2 → clear-stale.
  assert.equal(
    pickPreferredCachedUpdateVersion("1.0.1", "1.0.2", compareVersions),
    "1.0.2",
  );
  assert.equal(
    pickPreferredCachedUpdateVersion("1.0.2", "1.0.1", compareVersions),
    "1.0.2",
  );
  assert.equal(
    pickPreferredCachedUpdateVersion("1.0.2", "1.0.2", compareVersions),
    "1.0.2",
  );
  assert.equal(
    pickPreferredCachedUpdateVersion("1.0.2", null, compareVersions),
    "1.0.2",
  );
  assert.equal(
    pickPreferredCachedUpdateVersion(null, "1.0.2", compareVersions),
    "1.0.2",
  );
  assert.equal(
    pickPreferredCachedUpdateVersion(null, null, compareVersions),
    null,
  );
  assert.equal(
    pickPreferredCachedUpdateVersion("  ", " 1.0.2 ", compareVersions),
    "1.0.2",
  );
});

test("stale updater + newer disk restores instead of clear-stale", () => {
  const cached = pickPreferredCachedUpdateVersion("1.0.1", "1.0.2", compareVersions);
  assert.equal(
    resolveStartupUpdateReadyAction("1.0.1", cached, compareVersions),
    "restore",
  );
});

test("parses ready-to-install marker from disk", () => {
  assert.deepEqual(parseReadyToInstallMarker({ version: "1.2.3", savedAt: 10 }), {
    version: "1.2.3",
    releaseNotes: undefined,
    savedAt: 10,
  });
  assert.deepEqual(
    parseReadyToInstallMarker({
      version: " 1.2.3 ",
      releaseNotes: "notes",
      savedAt: 99,
    }),
    { version: "1.2.3", releaseNotes: "notes", savedAt: 99 },
  );
  assert.equal(parseReadyToInstallMarker(null), null);
  assert.equal(parseReadyToInstallMarker({}), null);
  assert.equal(parseReadyToInstallMarker({ version: "  " }), null);
});

test("restore notify payload matches update-downloaded IPC shape", () => {
  // Restoring the flag alone is not enough — renderer Install Now / Settings
  // only update when main sends update-downloaded with this payload.
  assert.deepEqual(buildRestoredUpdateDownloadedPayload("1.0.2", "Fixed bugs"), {
    version: "1.0.2",
    releaseNotes: "Fixed bugs",
  });
  assert.deepEqual(buildRestoredUpdateDownloadedPayload(" 1.0.2 ", undefined), {
    version: "1.0.2",
    releaseNotes: "",
  });
  assert.deepEqual(buildRestoredUpdateDownloadedPayload("1.0.2", null), {
    version: "1.0.2",
    releaseNotes: "",
  });
});

test("restart-and-install must not clear ready-to-install marker before quitAndInstall", () => {
  // Bug: clearing ready-to-install-update.json immediately before quitAndInstall
  // drops durable restore / Install Now if quit or install aborts while the
  // downloaded package remains on disk. Clear only after the new version runs
  // (startup clear-stale) or when the pending package is known invalid.
  assert.equal(shouldClearReadyToInstallMarkerBeforeQuitAndInstall(), false);
});

test("stale update-downloaded preserves newer ready-to-install marker", () => {
  // Bug: handler always cleared marker when downloaded <= current, wiping a
  // newer pending package so restart no longer restores Install Now.
  assert.equal(
    shouldClearReadyToInstallOnStaleDownload("1.0.1", "1.0.1", "1.0.2", compareVersions),
    false,
  );
  assert.equal(
    shouldClearReadyToInstallOnStaleDownload("1.0.1", "1.0.0", "1.0.2", compareVersions),
    false,
  );
});

test("stale update-downloaded clears when no newer pending marker", () => {
  assert.equal(
    shouldClearReadyToInstallOnStaleDownload("1.0.1", "1.0.1", null, compareVersions),
    true,
  );
  assert.equal(
    shouldClearReadyToInstallOnStaleDownload("1.0.1", "1.0.0", undefined, compareVersions),
    true,
  );
  assert.equal(
    shouldClearReadyToInstallOnStaleDownload("1.0.2", "1.0.1", "1.0.1", compareVersions),
    true,
  );
  assert.equal(
    shouldClearReadyToInstallOnStaleDownload("1.0.2", "1.0.2", "1.0.2", compareVersions),
    true,
  );
  assert.equal(
    shouldClearReadyToInstallOnStaleDownload("1.0.1", "1.0.1", "  ", compareVersions),
    true,
  );
});

test("restore release notes only when disk marker matches preferred version", () => {
  // Bug: preferring newer updater cache still passed fromDisk.releaseNotes from
  // an older marker into writeReadyToInstallMarker / update-downloaded IPC.
  assert.equal(
    releaseNotesForRestoredUpdate("1.0.2", {
      version: "1.0.1",
      releaseNotes: "notes for 1.0.1",
      savedAt: 1,
    }),
    undefined,
  );
  assert.equal(
    releaseNotesForRestoredUpdate(
      "1.0.2",
      { version: "1.0.1", releaseNotes: "notes for 1.0.1", savedAt: 1 },
      "notes for 1.0.2",
    ),
    "notes for 1.0.2",
  );
  assert.equal(
    releaseNotesForRestoredUpdate("1.0.2", {
      version: "1.0.2",
      releaseNotes: "notes for 1.0.2",
      savedAt: 1,
    }),
    "notes for 1.0.2",
  );
  assert.equal(
    releaseNotesForRestoredUpdate("1.0.2", {
      version: " 1.0.2 ",
      releaseNotes: "notes for 1.0.2",
      savedAt: 1,
    }),
    "notes for 1.0.2",
  );
  assert.equal(releaseNotesForRestoredUpdate("1.0.2", null, "from updater"), "from updater");
  assert.equal(releaseNotesForRestoredUpdate("1.0.2", null), undefined);
});
