import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { secretsDirPath } from "./local-workspace-core";

function hashOwnerSub(ownerSub: string): string {
  return crypto.createHash("sha256").update(String(ownerSub || "").trim()).digest("hex").slice(0, 16);
}

function sanitizeEnvName(envName: string): string {
  const trimmed = String(envName || "").trim();
  if (!trimmed) throw new Error("environment name is required");
  // Mirror localworkspace: ".local" is reserved for the v2 secret companion
  // filename (`{name}.local.yml`), so reject it as an environment name too.
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..") || trimmed.endsWith(".local")) {
    throw new Error("invalid environment name");
  }
  return trimmed;
}

function environmentSecretsPath(userDataDir: string, ownerSub: string, envName: string): string {
  const hash = hashOwnerSub(ownerSub);
  const safeName = sanitizeEnvName(envName);
  return path.join(secretsDirPath(userDataDir), "environments", hash, `${safeName}.json`);
}

function readJsonFile(filePath: string): Record<string, string> {
  try {
    if (!fs.existsSync(filePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as { variables?: Record<string, string> };
    if (!parsed?.variables || typeof parsed.variables !== "object") return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed.variables)) {
      if (typeof k === "string" && k.trim()) out[k.trim()] = String(v ?? "");
    }
    return out;
  } catch {
    return {};
  }
}

export function getEnvironmentSecrets(
  userDataDir: string,
  ownerSub: string,
  envName: string,
): Record<string, string> {
  if (!String(ownerSub || "").trim()) return {};
  return readJsonFile(environmentSecretsPath(userDataDir, ownerSub, envName));
}

export function saveEnvironmentSecrets(
  userDataDir: string,
  ownerSub: string,
  envName: string,
  variables: Record<string, string>,
): void {
  if (!String(ownerSub || "").trim()) {
    throw new Error("ownerSub is required to save secrets");
  }
  const filePath = environmentSecretsPath(userDataDir, ownerSub, envName);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const payload = { variables: variables || {}, updatedAt: new Date().toISOString() };
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // best-effort on platforms that support it
  }
}

export function listEnvironmentSecretKeys(
  userDataDir: string,
  ownerSub: string,
  envName: string,
): string[] {
  return Object.keys(getEnvironmentSecrets(userDataDir, ownerSub, envName)).sort();
}

export function mergeEnvironmentSecrets(
  userDataDir: string,
  ownerSub: string,
  envName: string,
  incoming: Record<string, string>,
): Record<string, string> {
  const existing = getEnvironmentSecrets(userDataDir, ownerSub, envName);
  const merged = { ...existing, ...incoming };
  saveEnvironmentSecrets(userDataDir, ownerSub, envName, merged);
  return merged;
}
