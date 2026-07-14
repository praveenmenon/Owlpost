/**
 * Unit tests for pending-update disk lifetime policy (run after `npm run build` in desktop/).
 * Usage: node scripts/pending-update-disk.test.js
 */

const assert = require("node:assert/strict");
const {
  normalizeReleaseNotes,
  parsePendingUpdateMarker,
  decidePendingReleaseNotes,
  buildPendingUpdateMarker,
  PENDING_UPDATE_MARKER_MAX_AGE_MS,
} = require("../out/pending-update-disk.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

console.log("pending-update-disk tests");

test("normalizeReleaseNotes flattens string and array notes", () => {
  assert.equal(normalizeReleaseNotes("hello"), "hello");
  assert.equal(normalizeReleaseNotes([{ note: "a" }, { note: "b" }]), "a\nb");
  assert.equal(normalizeReleaseNotes(null), "");
});

test("parsePendingUpdateMarker accepts v2", () => {
  const raw = {
    schemaVersion: 2,
    previousVersion: "0.1.0",
    targetVersion: "0.1.1",
    releaseNotes: "notes",
    createdAt: 1000,
    source: "auto-update",
  };
  const parsed = parsePendingUpdateMarker(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.marker.targetVersion, "0.1.1");
});

test("parsePendingUpdateMarker migrates v1", () => {
  const parsed = parsePendingUpdateMarker(
    { version: "0.2.0", releaseNotes: "legacy", installedAt: 42 },
    99
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.marker.previousVersion, "legacy");
  assert.equal(parsed.marker.targetVersion, "0.2.0");
  assert.equal(parsed.marker.createdAt, 42);
  assert.equal(parsed.marker.source, "auto-update");
});

test("parsePendingUpdateMarker marks corrupt unknown shapes", () => {
  const parsed = parsePendingUpdateMarker({ foo: 1 });
  assert.equal(parsed.ok, false);
  assert.equal(parsed.corrupt, true);
});

test("decidePendingReleaseNotes consume when version matches and fresh", () => {
  const now = 10_000;
  const marker = buildPendingUpdateMarker({
    previousVersion: "0.1.0",
    targetVersion: "0.1.1",
    releaseNotes: "hi",
    createdAt: now - 60_000,
  });
  const d = decidePendingReleaseNotes(marker, "0.1.1", now);
  assert.equal(d.action, "consume");
});

test("decidePendingReleaseNotes clears on version mismatch", () => {
  const marker = buildPendingUpdateMarker({
    previousVersion: "0.1.0",
    targetVersion: "0.1.1",
    releaseNotes: "",
    createdAt: Date.now(),
  });
  const d = decidePendingReleaseNotes(marker, "0.1.0", Date.now());
  assert.equal(d.action, "clear");
  assert.equal(d.reason, "version-mismatch");
});

test("decidePendingReleaseNotes clears when previous equals target", () => {
  const marker = buildPendingUpdateMarker({
    previousVersion: "0.1.1",
    targetVersion: "0.1.1",
    releaseNotes: "",
    createdAt: Date.now(),
  });
  const d = decidePendingReleaseNotes(marker, "0.1.1", Date.now());
  assert.equal(d.action, "clear");
  assert.equal(d.reason, "no-transition");
});

test("decidePendingReleaseNotes clears when too old", () => {
  const now = PENDING_UPDATE_MARKER_MAX_AGE_MS + 5_000;
  const marker = buildPendingUpdateMarker({
    previousVersion: "0.1.0",
    targetVersion: "0.1.1",
    releaseNotes: "",
    createdAt: 0,
  });
  const d = decidePendingReleaseNotes(marker, "0.1.1", now);
  assert.equal(d.action, "clear");
  assert.equal(d.reason, "too-old");
});

console.log("all pending-update-disk tests passed");
