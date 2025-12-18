const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { notarize } = require("@electron/notarize");

const appleEnv = {
  appleId: ["DH_APPLE_ID", "APPLE_ID"],
  appleIdPassword: ["DH_APPLE_APP_SPECIFIC_PASSWORD", "APPLE_APP_SPECIFIC_PASSWORD"],
  teamId: ["DH_APPLE_TEAM_ID", "APPLE_TEAM_ID"]
};
const requiredSigningEnv = ["CSC_LINK", "CSC_KEY_PASSWORD"];

const readEnvFirst = (keys) => {
  for (const key of keys) {
    const v = process.env[key];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return "";
};

const hasAppleCredentials = () =>
  readEnvFirst(appleEnv.appleId).length > 0 &&
  readEnvFirst(appleEnv.appleIdPassword).length > 0 &&
  readEnvFirst(appleEnv.teamId).length > 0;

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
    appleId: readEnvFirst(appleEnv.appleId),
    appleIdPassword: readEnvFirst(appleEnv.appleIdPassword),
    teamId: readEnvFirst(appleEnv.teamId)
  });

  console.log("[notarize-app] Notarization complete, stapling app bundle...");
  staple(appPath);
  console.log("[notarize-app] App bundle stapled.");
};

