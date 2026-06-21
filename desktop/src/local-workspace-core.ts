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

/**
 * Reports whether content matches a defective or outdated built-in sample template
 * that should be replaced once. Returns false for the current template and for
 * user-customized protos so legitimate edits are not overwritten on bootstrap.
 */
export function demoProtoIsKnownStaleStock(content: string, currentTemplate: string): boolean {
  if (content.trim() === currentTemplate.trim()) {
    return false;
  }
  if (content.includes("GetUser(CreateUserRequest)")) {
    return true;
  }
  if (
    content.includes("package demo.v1") &&
    content.includes("service UserService") &&
    content.includes("message CreateUserRequest") &&
    !content.includes("message ErrorResponse")
  ) {
    return true;
  }
  return false;
}

/** Writes demo.proto when missing or when the sample service definition is known stale stock. */
export function ensureDemoProto(layout: WorkspaceLayout, demoProtoContent: string): void {
  const protoPath = path.join(owlPostProtosDir(layout.owlPostDir), DEMO_PROTO_FILENAME);
  if (!fs.existsSync(protoPath)) {
    fs.writeFileSync(protoPath, demoProtoContent, "utf8");
    return;
  }
  try {
    const existing = fs.readFileSync(protoPath, "utf8");
    if (demoProtoIsKnownStaleStock(existing, demoProtoContent)) {
      fs.writeFileSync(protoPath, demoProtoContent, "utf8");
    }
  } catch {
    fs.writeFileSync(protoPath, demoProtoContent, "utf8");
  }
}

export function sanitizeProtoRelativePath(filename: string): string {
  const normalized = filename.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.includes("\0")) {
    throw new Error("invalid proto path");
  }
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0) {
    throw new Error("proto path is required");
  }
  for (const part of parts) {
    if (part === ".." || part === ".") {
      throw new Error("proto path must not contain .. or . segments");
    }
  }
  const safe = parts.join("/");
  if (!safe.endsWith(".proto")) {
    throw new Error("proto files must end with .proto");
  }
  return safe;
}

function walkProtosAt(dir: string, prefix: string, protos: Record<string, string>): void {
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      const nextPrefix = prefix ? `${prefix}/${entry}` : entry;
      walkProtosAt(full, nextPrefix, protos);
      continue;
    }
    if (!entry.endsWith(".proto")) continue;
    const rel = prefix ? `${prefix}/${entry}` : entry;
    protos[rel.replace(/\\/g, "/")] = fs.readFileSync(full, "utf8");
  }
}

export function readProtosAt(owlPostDir: string): Record<string, string> {
  const protos: Record<string, string> = {};
  const dir = owlPostProtosDir(owlPostDir);
  if (!fs.existsSync(dir)) return protos;
  walkProtosAt(dir, "", protos);
  return protos;
}

export function writeProtosAt(owlPostDir: string, files: Record<string, string>): void {
  const dir = owlPostProtosDir(owlPostDir);
  fs.mkdirSync(dir, { recursive: true });
  for (const [filename, content] of Object.entries(files)) {
    const safeRel = sanitizeProtoRelativePath(filename);
    const dest = path.join(dir, safeRel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, "utf8");
  }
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
