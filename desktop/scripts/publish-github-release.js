#!/usr/bin/env node

/**
 * Create a GitHub Release only after all platform artifacts are present.
 * Used by CI after merging per-OS build artifacts (all-or-none publish).
 *
 * Env:
 *   RELEASE_TAG          - e.g. v0.1.102 or v0.1.102-dev
 *   RELEASE_VERSION      - semver (optional, for logging)
 *   RELEASE_TITLE        - release title
 *   RELEASE_NOTES        - release body (optional)
 *   RELEASE_PRERELEASE   - "true" | "false"
 *   ARTIFACTS_DIR        - directory with merged desktop/release outputs
 *                          (also CLI archives from make build-cli / stage-cli-archives)
 */

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const REQUIRED_MANIFESTS = ["latest-mac.yml", "latest.yml", "latest-linux.yml"];

function requireEnv(name) {
  const value = process.env[name];
  if (!value || value.trim() === "") {
    console.error(`::error::Missing required env var: ${name}`);
    process.exit(1);
  }
  return value.trim();
}

function runGh(args, { allowFailure = false } = {}) {
  const result = spawnSync("gh", args, {
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) {
    console.error(`::error::Failed to run gh: ${result.error.message}`);
    process.exit(1);
  }
  const code = result.status ?? 1;
  if (code !== 0 && !allowFailure) {
    process.exit(code);
  }
  return code;
}

function ghJson(args) {
  const result = spawnSync("gh", [...args, "--json", "isDraft,tagName"], {
    encoding: "utf8",
    env: process.env,
  });
  if (result.status !== 0 || result.error) {
    return null;
  }
  try {
    return JSON.parse(result.stdout || "{}");
  } catch {
    return null;
  }
}

function walkFiles(dir, files = []) {
  if (!fs.existsSync(dir)) {
    return files;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Skip unpacked .app bundles and intermediate mac folders
      if (entry.name.endsWith(".app") || entry.name === "mac" || entry.name === "mac-arm64" || entry.name === "mac-x64") {
        continue;
      }
      walkFiles(full, files);
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

function basenameMatches(files, pattern) {
  const re = typeof pattern === "string" ? new RegExp(pattern) : pattern;
  return files.some((f) => re.test(path.basename(f)));
}

function verifyArtifacts(artifactsDir) {
  const allFiles = walkFiles(artifactsDir);
  const basenames = allFiles.map((f) => path.basename(f));

  console.log(`[publish] Found ${allFiles.length} file(s) under ${artifactsDir}`);
  for (const name of REQUIRED_MANIFESTS) {
    if (!basenames.includes(name)) {
      console.error(`::error::Missing required manifest: ${name}`);
      process.exit(1);
    }
  }

  const checks = [
    { label: "Mac arm64 DMG", ok: basenameMatches(allFiles, /Owlpost-.*-arm64\.dmg$/i) },
    { label: "Mac x64 DMG", ok: basenameMatches(allFiles, /Owlpost-.*-x64\.dmg$/i) },
    { label: "Windows EXE", ok: basenameMatches(allFiles, /Owlpost-.*\.exe$/i) },
    { label: "Linux AppImage", ok: basenameMatches(allFiles, /Owlpost-.*\.AppImage$/i) },
  ];

  for (const { label, ok } of checks) {
    if (!ok) {
      console.error(`::error::Missing required artifact: ${label}`);
      process.exit(1);
    }
    console.log(`[publish] ✓ ${label}`);
  }

  // Upload installers, manifests, blockmaps, zips, and standalone CLI archives.
  const uploadFiles = allFiles.filter((f) => isUploadableReleaseFile(path.basename(f)));

  if (uploadFiles.length === 0) {
    console.error("::error::No uploadable release files found after verification");
    process.exit(1);
  }

  console.log(`[publish] Will upload ${uploadFiles.length} file(s)`);
  return uploadFiles;
}

function cleanupLegacyDraft(tag) {
  const view = spawnSync("gh", ["release", "view", tag], {
    encoding: "utf8",
    env: process.env,
  });
  if (view.status !== 0) {
    console.log(`[publish] No existing release for ${tag}`);
    return;
  }

  const info = ghJson(["release", "view", tag]);
  if (!info) {
    console.log(`[publish] Release ${tag} exists; could not read metadata`);
    return;
  }

  if (info.isDraft) {
    console.log(`[publish] Deleting legacy draft release ${tag} (--cleanup-tag)`);
    runGh(["release", "delete", tag, "--yes", "--cleanup-tag"]);
    return;
  }

  console.error(`::error::Release ${tag} already exists and is published; refusing to overwrite`);
  process.exit(1);
}

function main() {
  const tag = requireEnv("RELEASE_TAG");
  const title = requireEnv("RELEASE_TITLE");
  const notes = process.env.RELEASE_NOTES || `Desktop release for ${tag}`;
  const prerelease = (process.env.RELEASE_PRERELEASE || "false").toLowerCase() === "true";
  const artifactsDir = path.resolve(requireEnv("ARTIFACTS_DIR"));

  if (!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) {
    console.error("::error::GH_TOKEN or GITHUB_TOKEN is required");
    process.exit(1);
  }

  console.log("[publish] ========================================");
  console.log("[publish] Tag:", tag);
  console.log("[publish] Title:", title);
  console.log("[publish] Prerelease:", prerelease);
  console.log("[publish] Artifacts:", artifactsDir);
  console.log("[publish] ========================================");

  cleanupLegacyDraft(tag);

  const uploadFiles = verifyArtifacts(artifactsDir);

  const createArgs = [
    "release",
    "create",
    tag,
    ...uploadFiles,
    "--title",
    title,
    "--notes",
    notes,
  ];
  if (prerelease) {
    createArgs.push("--prerelease");
  }

  console.log("[publish] Creating published GitHub release...");
  runGh(createArgs);

  runGh(["release", "view", tag, "--json", "url", "--jq", ".url"]);
  console.log("[publish] ✓ Release published successfully");
}

function isUploadableReleaseFile(base) {
  if (base.endsWith(".blockmap")) return true;
  if (REQUIRED_MANIFESTS.includes(base)) return true;
  if (/\.(dmg|exe|AppImage|zip)$/i.test(base)) return true;
  // Standalone CLI archives (make build-cli). Previously dropped with other .tar.gz files.
  if (/^owlpost-cli_.*\.tar\.gz$/i.test(base)) return true;
  if (/^owlpost-cli_.*_checksums\.txt$/i.test(base)) return true;
  return false;
}

if (require.main === module) {
  main();
}

module.exports = {
  REQUIRED_MANIFESTS,
  isUploadableReleaseFile,
};
