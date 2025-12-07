const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { notarize } = require("@electron/notarize");

const requiredAppleEnv = ["APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID"];
const requiredSigningEnv = ["CSC_LINK", "CSC_KEY_PASSWORD"];

const hasAppleCredentials = () =>
  requiredAppleEnv.every((key) => typeof process.env[key] === "string" && process.env[key].length > 0);

const hasSigningCredentials = () =>
  requiredSigningEnv.every((key) => typeof process.env[key] === "string" && process.env[key].length > 0);

const staple = (targetPath) => {
  const result = spawnSync("xcrun", ["stapler", "staple", targetPath], { stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`Stapling failed for ${targetPath}`);
  }
};

exports.default = async function notarizeArtifacts(context) {
  const { electronPlatformName, artifactPaths, packager } = context;

  if (electronPlatformName !== "darwin") {
    console.log("[notarize-artifacts] Skipping – non-mac build.");
    return;
  }

  if (!Array.isArray(artifactPaths) || artifactPaths.length === 0) {
    console.log("[notarize-artifacts] No artifacts to process.");
    return;
  }

  if (!hasAppleCredentials() || !hasSigningCredentials()) {
    console.log("[notarize-artifacts] Skipping – missing Apple ID or signing credentials.");
    return;
  }

  const notarizable = artifactPaths.filter((artifact) => {
    const ext = path.extname(artifact).toLowerCase();
    return ext === ".dmg" || ext === ".zip";
  });

  for (const artifact of notarizable) {
    console.log(`[notarize-artifacts] Submitting ${artifact} for notarization...`);
    await notarize({
      tool: "notarytool",
      appBundleId: packager.appInfo.bundleId,
      appPath: artifact,
      appleId: process.env.APPLE_ID,
      appleIdPassword: process.env.APPLE_APP_SPECIFIC_PASSWORD,
      teamId: process.env.APPLE_TEAM_ID
    });
    console.log(`[notarize-artifacts] Notarization complete. Stapling ${artifact}...`);
    staple(artifact);
    console.log(`[notarize-artifacts] Staple succeeded for ${artifact}`);
  }
};

