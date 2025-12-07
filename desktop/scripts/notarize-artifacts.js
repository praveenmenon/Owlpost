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
    return;
  }

  if (!Array.isArray(artifactPaths) || artifactPaths.length === 0) {
    return;
  }

  if (!hasAppleCredentials() || !hasSigningCredentials()) {
    console.log("Skipping artifact notarization – missing Apple ID or signing credentials in env.");
    return;
  }

  const notarizable = artifactPaths.filter((artifact) => {
    const ext = path.extname(artifact).toLowerCase();
    return ext === ".dmg" || ext === ".zip";
  });

  for (const artifact of notarizable) {
    console.log(`Submitting artifact for notarization: ${artifact}`);
    await notarize({
      tool: "notarytool",
      appBundleId: packager.appInfo.bundleId,
      appPath: artifact,
      appleId: process.env.APPLE_ID,
      appleIdPassword: process.env.APPLE_APP_SPECIFIC_PASSWORD,
      teamId: process.env.APPLE_TEAM_ID
    });
    console.log(`Stapling notarized artifact: ${artifact}`);
    staple(artifact);
  }
};

