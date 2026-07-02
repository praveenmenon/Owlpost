import fs from "node:fs";
import path from "node:path";

export const MCP_BRIDGE_FILENAME = "mcp-bridge.json";
export const MCP_ENV_SNAPSHOT_FILENAME = "mcp-env-snapshot.json";

export interface MCPBridgePointer {
  version: 1;
  userDataDir: string;
  ownerSub: string;
  activeEnvironment: string;
  updatedAt: string;
}

export interface MCPEnvSnapshot {
  version: 1;
  activeEnvironment: string;
  variables: Record<string, string>;
  updatedAt: string;
}

export interface SyncActiveEnvironmentForMCPInput {
  owlPostDir: string;
  userDataDir: string;
  ownerSub: string;
  activeEnvironment: string;
  variables: Record<string, string>;
}

function sanitizeBridgeEnvName(envName: string): string {
  const trimmed = String(envName || "").trim();
  if (!trimmed) throw new Error("active environment name is required");
  if (trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("..")) {
    throw new Error("invalid environment name");
  }
  return trimmed;
}

function normalizeVariables(variables: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(variables || {})) {
    const k = String(key || "").trim();
    if (!k) continue;
    out[k] = String(value ?? "");
  }
  return out;
}

export function mcpBridgePointerPath(owlPostDir: string): string {
  return path.join(owlPostDir, MCP_BRIDGE_FILENAME);
}

export function mcpEnvSnapshotPath(owlPostDir: string): string {
  return path.join(owlPostDir, MCP_ENV_SNAPSHOT_FILENAME);
}

function writePrivateJson(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // best-effort
  }
}

/** Write MCP bridge pointer + active-environment snapshot for headless sidecar. */
export function syncActiveEnvironmentForMCP(input: SyncActiveEnvironmentForMCPInput): void {
  const owlPostDir = String(input.owlPostDir || "").trim();
  const userDataDir = String(input.userDataDir || "").trim();
  const ownerSub = String(input.ownerSub || "").trim();
  const activeEnvironment = sanitizeBridgeEnvName(input.activeEnvironment);
  if (!owlPostDir) throw new Error("owlPostDir is required");
  if (!userDataDir) throw new Error("userDataDir is required");
  if (!ownerSub) throw new Error("ownerSub is required");

  const variables = normalizeVariables(input.variables);
  const updatedAt = new Date().toISOString();

  const snapshot: MCPEnvSnapshot = {
    version: 1,
    activeEnvironment,
    variables,
    updatedAt,
  };
  writePrivateJson(mcpEnvSnapshotPath(owlPostDir), snapshot);

  const pointer: MCPBridgePointer = {
    version: 1,
    userDataDir,
    ownerSub,
    activeEnvironment,
    updatedAt,
  };
  writePrivateJson(mcpBridgePointerPath(owlPostDir), pointer);
}
