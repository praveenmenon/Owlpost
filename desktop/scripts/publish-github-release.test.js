/**
 * Unit tests for desktop/scripts/publish-github-release.js upload filter.
 * Usage: node scripts/publish-github-release.test.js
 */

const assert = require("node:assert/strict");
const { isUploadableReleaseFile } = require("./publish-github-release.js");

function test(name, fn) {
  try {
    fn();
    console.log(`  ok: ${name}`);
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    throw err;
  }
}

console.log("publish-github-release tests");

test("uploads desktop installers, manifests, blockmaps, and zips", () => {
  assert.equal(isUploadableReleaseFile("Owlpost-0.1.0-arm64.dmg"), true);
  assert.equal(isUploadableReleaseFile("Owlpost-0.1.0-x64.exe"), true);
  assert.equal(isUploadableReleaseFile("Owlpost-0.1.0-x64.AppImage"), true);
  assert.equal(isUploadableReleaseFile("Owlpost-0.1.0-arm64.zip"), true);
  assert.equal(isUploadableReleaseFile("Owlpost-0.1.0-arm64.dmg.blockmap"), true);
  assert.equal(isUploadableReleaseFile("latest-mac.yml"), true);
  assert.equal(isUploadableReleaseFile("latest.yml"), true);
  assert.equal(isUploadableReleaseFile("latest-linux.yml"), true);
});

test("uploads owlpost-cli tar.gz, windows zip, and checksums", () => {
  assert.equal(isUploadableReleaseFile("owlpost-cli_0.1.0_linux_amd64.tar.gz"), true);
  assert.equal(isUploadableReleaseFile("owlpost-cli_0.1.0_darwin_arm64.tar.gz"), true);
  assert.equal(isUploadableReleaseFile("owlpost-cli_0.1.0_windows_amd64.zip"), true);
  assert.equal(isUploadableReleaseFile("owlpost-cli_0.1.0_checksums.txt"), true);
});

test("drops builder metadata and non-cli tarballs", () => {
  assert.equal(isUploadableReleaseFile("builder-debug.yml"), false);
  assert.equal(isUploadableReleaseFile("latest-mac.yaml"), false);
  assert.equal(isUploadableReleaseFile("owlpost-linux-amd64.tar.gz"), false);
  assert.equal(isUploadableReleaseFile("SHA256SUMS"), false);
  assert.equal(isUploadableReleaseFile("notes.md"), false);
});

console.log("publish-github-release tests passed");
