import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { buildSampleCollection, CURRENT_SAMPLE_SEED_VERSION } from "./sample-collection-seed";

export { buildSampleCollection, CURRENT_SAMPLE_SEED_VERSION };

export const DEMO_PROTO_FILENAME = "demo.proto";
export const SAMPLE_COLLECTION_FILENAME = "sample.json";

export interface LocalCollectionFile {
  version: 1;
  id: string;
  name: string;
  description?: string;
  isSample?: boolean;
  demoEndpointPending?: boolean;
  sampleSeedVersion?: number;
  protoRoots: string[];
  variables?: Record<string, string>;
  requests: Array<Record<string, unknown>>;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceLayout {
  owlPostDir: string;
  userDataDir: string;
}

export interface GuestWorkspaceBootstrap {
  installId: string;
  owlPostDir: string;
  protos: Record<string, string>;
  collections: LocalCollectionFile[];
}

export function owlPostProtosDir(owlPostDir: string): string {
  return path.join(owlPostDir, "protos");
}

export function owlPostCollectionsDir(owlPostDir: string): string {
  return path.join(owlPostDir, "collections");
}

export function installIdFilePath(userDataDir: string): string {
  return path.join(userDataDir, "install-id.json");
}

export function secretsDirPath(userDataDir: string): string {
  return path.join(userDataDir, "secrets");
}

export function getOrCreateInstallIdAt(userDataDir: string): string {
  const filePath = installIdFilePath(userDataDir);
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as { installId?: string };
      if (parsed.installId && typeof parsed.installId === "string") {
        return parsed.installId;
      }
    }
  } catch {
    // fall through to create
  }
  const installId = randomUUID();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify({ installId, createdAt: new Date().toISOString() }, null, 2), "utf8");
  return installId;
}

export function ensureWorkspaceLayout(layout: WorkspaceLayout): void {
  fs.mkdirSync(owlPostProtosDir(layout.owlPostDir), { recursive: true });
  fs.mkdirSync(owlPostCollectionsDir(layout.owlPostDir), { recursive: true });
  fs.mkdirSync(secretsDirPath(layout.userDataDir), { recursive: true });
}

function shouldReseedSample(samplePath: string): boolean {
  if (!fs.existsSync(samplePath)) {
    return true;
  }
  try {
    const existing = JSON.parse(fs.readFileSync(samplePath, "utf8")) as LocalCollectionFile;
    if (!existing.isSample) {
      return false;
    }
    return (existing.sampleSeedVersion ?? 1) < CURRENT_SAMPLE_SEED_VERSION;
  } catch {
    return true;
  }
}

export function seedSampleIfNeeded(layout: WorkspaceLayout, demoProtoContent: string): void {
  ensureDemoProto(layout, demoProtoContent);
  const samplePath = path.join(owlPostCollectionsDir(layout.owlPostDir), SAMPLE_COLLECTION_FILENAME);
  if (shouldReseedSample(samplePath)) {
    fs.writeFileSync(samplePath, JSON.stringify(buildSampleCollection(), null, 2), "utf8");
  }
}

/** Writes demo.proto when missing or when the sample service definition is stale. */
export function ensureDemoProto(layout: WorkspaceLayout, demoProtoContent: string): void {
  const protoPath = path.join(owlPostProtosDir(layout.owlPostDir), DEMO_PROTO_FILENAME);
  if (!fs.existsSync(protoPath)) {
    fs.writeFileSync(protoPath, demoProtoContent, "utf8");
    return;
  }
  try {
    const existing = fs.readFileSync(protoPath, "utf8");
    const needsRefresh =
      !existing.includes("service UserService") ||
      !existing.includes("message GetUserRequest") ||
      !existing.includes("rpc StreamUsers") ||
      existing.includes("GetUser(CreateUserRequest)");
    if (needsRefresh) {
      fs.writeFileSync(protoPath, demoProtoContent, "utf8");
    }
  } catch {
    fs.writeFileSync(protoPath, demoProtoContent, "utf8");
  }
}

export function readProtosAt(owlPostDir: string): Record<string, string> {
  const protos: Record<string, string> = {};
  const dir = owlPostProtosDir(owlPostDir);
  if (!fs.existsSync(dir)) return protos;
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith(".proto")) continue;
    const full = path.join(dir, entry);
    if (!fs.statSync(full).isFile()) continue;
    protos[entry] = fs.readFileSync(full, "utf8");
  }
  return protos;
}

export function readCollectionsAt(owlPostDir: string): LocalCollectionFile[] {
  const collections: LocalCollectionFile[] = [];
  const dir = owlPostCollectionsDir(owlPostDir);
  if (!fs.existsSync(dir)) return collections;
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith(".json")) continue;
    const full = path.join(dir, entry);
    if (!fs.statSync(full).isFile()) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(full, "utf8")) as LocalCollectionFile;
      if (parsed.version === 1) collections.push(parsed);
    } catch {
      // skip invalid
    }
  }
  return collections;
}

export function ensureGuestWorkspaceAt(layout: WorkspaceLayout, demoProtoContent: string): GuestWorkspaceBootstrap {
  ensureWorkspaceLayout(layout);
  const installId = getOrCreateInstallIdAt(layout.userDataDir);
  seedSampleIfNeeded(layout, demoProtoContent);
  return {
    installId,
    owlPostDir: layout.owlPostDir,
    protos: readProtosAt(layout.owlPostDir),
    collections: readCollectionsAt(layout.owlPostDir),
  };
}
