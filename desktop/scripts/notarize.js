const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { notarize } = require("@electron/notarize");

const requiredAppleEnv = ["APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID"];
const requiredSigningEnv = ["CSC_LINK", "CSC_KEY_PASSWORD"];

const hasAppleCredentials = () =>
  requiredAppleEnv.every((key) => typeof process.env[key] === "string" && process.env[key].length > 0);

const hasSigningCredentials = () =>
  requiredSigningEnv.every((key) => typeof process.env[key] === "string" && process.env[key].length > 0);

function staple(targetPath) {
  console.log(`[notarize-app] Stapling ${targetPath}`);
  const result = spawnSync("xcrun", ["stapler", "staple", targetPath], { stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`Stapling failed for ${targetPath}`);
  }
  console.log(`[notarize-app] Staple succeeded for ${targetPath}`);
}

exports.default = async function notarizeIfNeeded(context) {
  const { electronPlatformName, appOutDir, packager } = context;

  if (electronPlatformName !== "darwin") {
    console.log("[notarize-app] Skipping notarization (non-mac build).");
    return;
  }

  if (!hasAppleCredentials() || !hasSigningCredentials()) {
    console.log("[notarize-app] Skipping – missing Apple ID or signing credentials.");
    return;
  }

  const appName = packager.appInfo.productFilename;
  const appPath = path.join(appOutDir, `${appName}.app`);

  console.log(`[notarize-app] Submitting ${appName}.app for notarization...`);

  await notarize({
    tool: "notarytool",
    appBundleId: packager.appInfo.bundleId,
    appPath,
    appleId: process.env.APPLE_ID,
    appleIdPassword: process.env.APPLE_APP_SPECIFIC_PASSWORD,
    teamId: process.env.APPLE_TEAM_ID
  });

  console.log("[notarize-app] Notarization complete, stapling app bundle...");
  staple(appPath);
  console.log("[notarize-app] App bundle stapled.");
};

