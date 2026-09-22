import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { buildSampleCollection, CURRENT_SAMPLE_SEED_VERSION } from "./sample-collection-seed";

export { buildSampleCollection, CURRENT_SAMPLE_SEED_VERSION };

export const DEMO_PROTO_FILENAME = "demo.proto";
export const SAMPLE_COLLECTION_FILENAME = "sample.json";
export const SAMPLE_COLLECTION_ID = "sample";

export interface LocalCollectionStats {
  httpRequestCount: number;
  rpcMethodCount: number;
  itemCount: number;
  protosReady: boolean;
}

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
  stats?: LocalCollectionStats;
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

export type GuestProtoScope = "global" | "collection";

export function owlPostProtosDir(owlPostDir: string): string {
  return path.join(owlPostDir, "protos");
}

export function globalProtosDir(owlPostDir: string): string {
  return path.join(owlPostProtosDir(owlPostDir), "global");
}

export function owlPostCollectionsDir(owlPostDir: string): string {
  return path.join(owlPostDir, "collections");
}

export function collectionProtosDir(owlPostDir: string, collectionId: string): string {
  const safeId = sanitizeCollectionIdForPath(collectionId);
  return path.join(owlPostCollectionsDir(owlPostDir), safeId, "protos");
}

export function installIdFilePath(userDataDir: string): string {
  return path.join(userDataDir, "install-id.json");
}

/** True when this device already had an install-id from a previous launch. */
export function hasInstallIdAt(userDataDir: string): boolean {
  try {
    return fs.existsSync(installIdFilePath(userDataDir));
  } catch {
    return false;
  }
}

export function workspaceMigrationsFilePath(userDataDir: string): string {
  return path.join(userDataDir, "workspace-migrations.json");
}

export function secretsDirPath(userDataDir: string): string {
  return path.join(userDataDir, "secrets");
}

export function sanitizeCollectionIdForPath(collectionId: string): string {
  const id = String(collectionId || "").trim();
  if (!id) {
    throw new Error("collection id is required");
  }
  if (id.includes("\0") || id.includes("/") || id.includes("\\") || id === "." || id === "..") {
    throw new Error("invalid collection id for path");
  }
  return id;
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
  fs.mkdirSync(globalProtosDir(layout.owlPostDir), { recursive: true });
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
    const sample = buildSampleCollection() as LocalCollectionFile;
    sample.stats = buildLocalCollectionStats(sample);
    fs.writeFileSync(samplePath, JSON.stringify(sample, null, 2), "utf8");
  }
}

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

/** Writes demo.proto under the sample collection proto dir. */
export function ensureDemoProto(layout: WorkspaceLayout, demoProtoContent: string): void {
  const protoPath = path.join(collectionProtosDir(layout.owlPostDir, SAMPLE_COLLECTION_ID), DEMO_PROTO_FILENAME);
  fs.mkdirSync(path.dirname(protoPath), { recursive: true });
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
  if (!fs.existsSync(dir)) return;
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

export interface GuestProtoListEntry {
  name: string;
  updatedAt?: string;
}

function listProtoEntriesAt(dir: string, prefix: string): GuestProtoListEntry[] {
  const entries: GuestProtoListEntry[] = [];
  if (!fs.existsSync(dir)) return entries;
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      const nextPrefix = prefix ? `${prefix}/${entry}` : entry;
      entries.push(...listProtoEntriesAt(full, nextPrefix));
      continue;
    }
    if (!entry.endsWith(".proto")) continue;
    const rel = (prefix ? `${prefix}/${entry}` : entry).replace(/\\/g, "/");
    entries.push({ name: rel, updatedAt: stat.mtime.toISOString() });
  }
  return entries;
}

export function listProtoEntriesInDir(dir: string): GuestProtoListEntry[] {
  return listProtoEntriesAt(dir, "");
}

function writeProtosToDir(dir: string, files: Record<string, string>): void {
  fs.mkdirSync(dir, { recursive: true });
  for (const [filename, content] of Object.entries(files)) {
    const safeRel = sanitizeProtoRelativePath(filename);
    const dest = path.join(dir, safeRel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content, "utf8");
  }
}

export function readGlobalProtosAt(owlPostDir: string): Record<string, string> {
  const protos: Record<string, string> = {};
  walkProtosAt(globalProtosDir(owlPostDir), "", protos);
  return protos;
}

export function writeGlobalProtosAt(owlPostDir: string, files: Record<string, string>): Record<string, string> {
  writeProtosToDir(globalProtosDir(owlPostDir), files);
  return readGlobalProtosAt(owlPostDir);
}

export function readCollectionProtosAt(owlPostDir: string, collectionId: string): Record<string, string> {
  const protos: Record<string, string> = {};
  walkProtosAt(collectionProtosDir(owlPostDir, collectionId), "", protos);
  return protos;
}

export function writeCollectionProtosAt(
  owlPostDir: string,
  collectionId: string,
  files: Record<string, string>,
): Record<string, string> {
  writeProtosToDir(collectionProtosDir(owlPostDir, collectionId), files);
  return readCollectionProtosAt(owlPostDir, collectionId);
}

/** @deprecated Legacy flat protos root; use mergeProtosForCollection instead. */
export function readProtosAt(owlPostDir: string): Record<string, string> {
  const protos: Record<string, string> = {};
  const legacyDir = owlPostProtosDir(owlPostDir);
  if (!fs.existsSync(legacyDir)) return protos;
  for (const entry of fs.readdirSync(legacyDir)) {
    const full = path.join(legacyDir, entry);
    if (!fs.statSync(full).isFile() || !entry.endsWith(".proto")) continue;
    protos[entry] = fs.readFileSync(full, "utf8");
  }
  return protos;
}

/** @deprecated Legacy flat write; use scoped write helpers. */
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

export function mergeProtosForCollection(owlPostDir: string, collectionId: string): Record<string, string> {
  const merged: Record<string, string> = { ...readGlobalProtosAt(owlPostDir) };
  const collectionProtos = readCollectionProtosAt(owlPostDir, collectionId);
  for (const [name, content] of Object.entries(collectionProtos)) {
    merged[name] = content;
  }
  return merged;
}

export function countPlainHttpRequests(requests: Array<Record<string, unknown>>): number {
  let n = 0;
  for (const req of requests) {
    const grpc = req.grpcFullMethod ?? req.grpc_full_method;
    if (typeof grpc === "string" && grpc.trim()) continue;
    n += 1;
  }
  return n;
}

export function buildLocalCollectionStats(
  collection: Pick<LocalCollectionFile, "requests">,
  rpcMethodCount = 0,
  protosReady = true,
): LocalCollectionStats {
  const httpRequestCount = countPlainHttpRequests(collection.requests || []);
  return {
    httpRequestCount,
    rpcMethodCount,
    itemCount: httpRequestCount + rpcMethodCount,
    protosReady,
  };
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

function readWorkspaceMigrations(userDataDir: string): Record<string, boolean> {
  const filePath = workspaceMigrationsFilePath(userDataDir);
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, boolean>;
      return parsed && typeof parsed === "object" ? parsed : {};
    }
  } catch {
    // ignore
  }
  return {};
}

function markWorkspaceMigration(userDataDir: string, key: string): void {
  const filePath = workspaceMigrationsFilePath(userDataDir);
  const current = readWorkspaceMigrations(userDataDir);
  current[key] = true;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(current, null, 2), "utf8");
}

/** One-time migration from flat ~/OwlPost/protos/*.proto to scoped layout. */
export function migrateLegacyFlatProtosIfNeeded(layout: WorkspaceLayout): void {
  const migrations = readWorkspaceMigrations(layout.userDataDir);
  if (migrations.protoScopeV1) {
    return;
  }

  const legacyDir = owlPostProtosDir(layout.owlPostDir);
  if (fs.existsSync(legacyDir)) {
    for (const entry of fs.readdirSync(legacyDir)) {
      const full = path.join(legacyDir, entry);
      if (!fs.statSync(full).isFile() || !entry.endsWith(".proto")) continue;

      if (entry === DEMO_PROTO_FILENAME) {
        const dest = path.join(collectionProtosDir(layout.owlPostDir, SAMPLE_COLLECTION_ID), DEMO_PROTO_FILENAME);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (!fs.existsSync(dest)) {
          fs.renameSync(full, dest);
        } else {
          fs.unlinkSync(full);
        }
        continue;
      }

      const globalDest = path.join(globalProtosDir(layout.owlPostDir), entry);
      fs.mkdirSync(path.dirname(globalDest), { recursive: true });
      if (!fs.existsSync(globalDest)) {
        fs.renameSync(full, globalDest);
      } else {
        fs.unlinkSync(full);
      }
    }
  }

  markWorkspaceMigration(layout.userDataDir, "protoScopeV1");
}

export function ensureGuestWorkspaceAt(layout: WorkspaceLayout, demoProtoContent: string): GuestWorkspaceBootstrap {
  ensureWorkspaceLayout(layout);
  migrateLegacyFlatProtosIfNeeded(layout);
  const installId = getOrCreateInstallIdAt(layout.userDataDir);
  seedSampleIfNeeded(layout, demoProtoContent);
  const collections = readCollectionsAt(layout.owlPostDir);
  return {
    installId,
    owlPostDir: layout.owlPostDir,
    protos: mergeProtosForCollection(layout.owlPostDir, SAMPLE_COLLECTION_ID),
    collections,
  };
}
