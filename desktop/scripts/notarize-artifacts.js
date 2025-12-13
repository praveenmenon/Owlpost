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
      appleId: readEnvFirst(appleEnv.appleId),
      appleIdPassword: readEnvFirst(appleEnv.appleIdPassword),
      teamId: readEnvFirst(appleEnv.teamId)
    });
    console.log(`[notarize-artifacts] Notarization complete. Stapling ${artifact}...`);
    staple(artifact);
    console.log(`[notarize-artifacts] Staple succeeded for ${artifact}`);
  }
};

