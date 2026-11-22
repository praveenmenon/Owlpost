import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import log from "electron-log";
import { DEMO_PROTO_CONTENT } from "./demo-proto-content.js";
import { getSidecarBaseUrl } from "./sidecar-spawn.js";
import { DEFAULT_OWLPOST_HOME } from "./owl-post-home.js";
import {
  type LocalCollectionFile,
  type GuestWorkspaceBootstrap,
  type GuestProtoScope,
  type LocalCollectionStats,
  ensureGuestWorkspaceAt,
  ensureWorkspaceLayout,
  owlPostCollectionsDir,
  globalProtosDir,
  v2GlobalProtosDir,
  v2CollectionProtosDir,
  slugifyName,
  writeCollectionV2At,
  deleteCollectionAt,
  writeRequestV2At,
  deleteRequestV2At,
  readEnvironmentsV2At,
  writeEnvironmentV2At,
  deleteEnvironmentV2At,
  protoTreeHashAt,
  protoLoadCacheHit,
  missingProtoDependencies,
  cleanProtoCompileError,
  findV2SlugForCollection,
  collectionProtosDir,
  readCollectionsAt,
  readGlobalProtosAt,
  readCollectionProtosAt,
  writeGlobalProtosAt,
  writeCollectionProtosAt,
  mergeProtosForCollection,
  buildLocalCollectionStats,
  sanitizeCollectionIdForPath,
  sanitizeProtoRelativePath,
  listProtoEntriesInDir,
  dedupeProtoEntries,
  SAMPLE_COLLECTION_FILENAME,
  SAMPLE_COLLECTION_ID,
  getOrCreateInstallIdAt,
  installIdFilePath,
} from "./local-workspace-core.js";

export type {
  LocalCollectionFile,
  GuestWorkspaceBootstrap,
  GuestProtoScope,
  LocalCollectionStats,
  LocalEnvironmentFile,
} from "./local-workspace-core.js";
import type { LocalEnvironmentFile } from "./local-workspace-core.js";

export const OWLPOST_DIR = DEFAULT_OWLPOST_HOME;
export const OWLPOST_COLLECTIONS_DIR = owlPostCollectionsDir(OWLPOST_DIR);

function workspaceLayout() {
  return {
    owlPostDir: OWLPOST_DIR,
    userDataDir: app.getPath("userData"),
  };
}

export function getOrCreateInstallId(): string {
  try {
    return getOrCreateInstallIdAt(app.getPath("userData"));
  } catch (err) {
    log.warn("[workspace] failed reading install-id.json", err);
    return getOrCreateInstallIdAt(app.getPath("userData"));
  }
}

export function ensureGuestWorkspace(): GuestWorkspaceBootstrap {
  return ensureGuestWorkspaceAt(workspaceLayout(), DEMO_PROTO_CONTENT);
}

export function listLocalCollections(): LocalCollectionFile[] {
  ensureWorkspaceLayout(workspaceLayout());
  return readCollectionsAt(OWLPOST_DIR);
}

export function getLocalCollection(id: string): LocalCollectionFile | null {
  for (const col of readCollectionsAt(OWLPOST_DIR)) {
    if (col.id === id) return col;
  }
  return null;
}

export function saveLocalCollection(collection: LocalCollectionFile): LocalCollectionFile {
  ensureWorkspaceLayout(workspaceLayout());
  const withStats: LocalCollectionFile = {
    ...collection,
    updatedAt: new Date().toISOString(),
    stats: buildLocalCollectionStats(
      collection,
      collection.stats?.rpcMethodCount ?? 0,
      collection.stats?.protosReady ?? true,
    ),
  };
  return writeCollectionV2At(OWLPOST_DIR, withStats);
}

export function deleteLocalCollection(collectionId: string): void {
  ensureWorkspaceLayout(workspaceLayout());
  deleteCollectionAt(OWLPOST_DIR, collectionId);
}

/**
 * Per-request writes bypass saveLocalCollection, so refresh the stored
 * metadata afterwards — otherwise the collection keeps a stale updatedAt
 * and pre-change request stats. saveLocalCollection recomputes the HTTP
 * count from the requests now on disk and preserves rpcMethodCount.
 */
function refreshCollectionMetadata(collectionId: string): void {
  const col = getLocalCollection(collectionId);
  if (col) saveLocalCollection(col);
}

export function writeLocalRequest(collectionId: string, request: Record<string, unknown>): void {
  ensureWorkspaceLayout(workspaceLayout());
  writeRequestV2At(OWLPOST_DIR, collectionId, request);
  refreshCollectionMetadata(collectionId);
}

export function deleteLocalRequest(collectionId: string, requestId: string): void {
  ensureWorkspaceLayout(workspaceLayout());
  deleteRequestV2At(OWLPOST_DIR, collectionId, requestId);
  refreshCollectionMetadata(collectionId);
}

export function listLocalEnvironments(): LocalEnvironmentFile[] {
  ensureWorkspaceLayout(workspaceLayout());
  return readEnvironmentsV2At(OWLPOST_DIR);
}

export function saveLocalEnvironment(env: LocalEnvironmentFile): LocalEnvironmentFile {
  ensureWorkspaceLayout(workspaceLayout());
  return writeEnvironmentV2At(OWLPOST_DIR, env);
}

export function deleteLocalEnvironment(name: string): void {
  ensureWorkspaceLayout(workspaceLayout());
  deleteEnvironmentV2At(OWLPOST_DIR, name);
}

export function writeGuestProtosScoped(input: {
  scope: GuestProtoScope;
  collectionId?: string;
  files: Record<string, string>;
}): Record<string, string> {
  ensureWorkspaceLayout(workspaceLayout());
  if (input.scope === "global") {
    return writeGlobalProtosAt(OWLPOST_DIR, input.files);
  }
  if (!input.collectionId?.trim()) {
    throw new Error("collectionId is required for collection-scoped protos");
  }
  return writeCollectionProtosAt(OWLPOST_DIR, input.collectionId, input.files);
}

export function listGuestProtosScoped(input: {
  scope: GuestProtoScope;
  collectionId?: string;
}): Array<{ name: string; updatedAt?: string }> {
  ensureWorkspaceLayout(workspaceLayout());
  if (input.scope === "global") {
    // v2 entries first so a file present in both layouts is listed once,
    // with the v2 copy (the one merging/compilation prefers) winning.
    return dedupeProtoEntries([
      ...listProtoEntriesInDir(v2GlobalProtosDir(OWLPOST_DIR)),
      ...listProtoEntriesInDir(globalProtosDir(OWLPOST_DIR)),
    ]);
  }
  if (!input.collectionId?.trim()) {
    throw new Error("collectionId is required for collection-scoped protos");
  }
  const slug = findV2SlugForCollection(OWLPOST_DIR, input.collectionId);
  const entries = slug ? listProtoEntriesInDir(v2CollectionProtosDir(OWLPOST_DIR, slug)) : [];
  entries.push(...listProtoEntriesInDir(collectionProtosDir(OWLPOST_DIR, input.collectionId)));
  return dedupeProtoEntries(entries);
}

export function deleteGuestProtoScoped(input: {
  scope: GuestProtoScope;
  collectionId?: string;
  name: string;
}): void {
  ensureWorkspaceLayout(workspaceLayout());
  const safeName = sanitizeProtoRelativePath(input.name);
  let baseDirs: string[];
  if (input.scope === "global") {
    baseDirs = [globalProtosDir(OWLPOST_DIR), v2GlobalProtosDir(OWLPOST_DIR)];
  } else {
    if (!input.collectionId?.trim()) {
      throw new Error("collectionId is required for collection-scoped protos");
    }
    baseDirs = [collectionProtosDir(OWLPOST_DIR, input.collectionId)];
    const slug = findV2SlugForCollection(OWLPOST_DIR, input.collectionId);
    if (slug) baseDirs.push(v2CollectionProtosDir(OWLPOST_DIR, slug));
  }
  for (const baseDir of baseDirs) {
    const target = path.join(baseDir, safeName);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
}

let lastLoadedProto: { collectionId: string; hash: string } | null = null;

export async function loadSidecarProtosForCollection(collectionId: string): Promise<Record<string, string>> {
  const safeId = sanitizeCollectionIdForPath(collectionId);
  const merged = mergeProtosForCollection(OWLPOST_DIR, safeId);
  // Hash-on-send: skip the reload only when this collection is the one
  // currently loaded in the sidecar and its compile set is unchanged.
  // The sidecar registry is a singleton, so another collection's load
  // invalidates this cache entry.
  const hash = protoTreeHashAt(OWLPOST_DIR, safeId);
  const cacheHit = protoLoadCacheHit(lastLoadedProto, safeId, hash);
  if (cacheHit) {
    return merged;
  }
  const base = getSidecarBaseUrl();
  if (!base) {
    throw new Error("Local sidecar is not running");
  }
  const res = await fetch(`${base.replace(/\/+$/, "")}/v1/protos/load`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ files: merged }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`sidecar protos/load failed: HTTP ${res.status} ${text}`);
  }
  lastLoadedProto = { collectionId: safeId, hash };
  return merged;
}

/**
 * Ephemeral compile check of an arbitrary file set (global uploads);
 * throws with the sidecar error text on failure so callers can extract
 * the missing dependency instead of collapsing to a generic stats flag.
 */
export async function validateGuestProtoFiles(files: Record<string, string>): Promise<void> {
  const base = getSidecarBaseUrl();
  if (!base || Object.keys(files).length === 0) return;
  const res = await fetch(`${base.replace(/\/+$/, "")}/v1/protos/validate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ files }),
  });
  if (!res.ok) {
    throw new Error(`sidecar protos/validate failed: HTTP ${res.status} ${await res.text()}`);
  }
}

/** Count RPC methods via ephemeral compile — does not replace the live sidecar registry. */
export async function countRpcMethodsFromProtoFiles(
  files: Record<string, string>,
): Promise<{ count: number; protosReady: boolean }> {
  const base = getSidecarBaseUrl();
  if (!base || Object.keys(files).length === 0) {
    return { count: 0, protosReady: false };
  }
  try {
    const res = await fetch(`${base.replace(/\/+$/, "")}/v1/protos/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files }),
    });
    if (!res.ok) {
      return { count: 0, protosReady: false };
    }
    const data = (await res.json()) as { rpcMethodCount?: number };
    return { count: Number(data.rpcMethodCount ?? 0), protosReady: true };
  } catch {
    return { count: 0, protosReady: false };
  }
}

export async function recomputeGuestCollectionStats(collectionId: string): Promise<LocalCollectionStats | null> {
  const col = getLocalCollection(collectionId);
  if (!col) return null;
  try {
    const merged = mergeProtosForCollection(OWLPOST_DIR, collectionId);
    const { count, protosReady } = await countRpcMethodsFromProtoFiles(merged);
    const stats = buildLocalCollectionStats(col, count, protosReady);
    saveLocalCollection({ ...col, stats });
    return stats;
  } catch (err) {
    log.warn("[workspace] failed to recompute guest collection stats", { collectionId, err });
    const stats = buildLocalCollectionStats(col, 0, false);
    saveLocalCollection({ ...col, stats });
    return stats;
  }
}

export async function recomputeAllGuestCollectionStats(): Promise<void> {
  for (const col of listLocalCollections()) {
    await recomputeGuestCollectionStats(col.id);
  }
}

export function copyProtoIntoCollectionWorkspace(sourcePath: string, collectionId: string): string {
  ensureWorkspaceLayout(workspaceLayout());
  const safeName = path.basename(sourcePath);
  if (!safeName.endsWith(".proto")) {
    throw new Error("only .proto files are supported");
  }
  const slug = findV2SlugForCollection(OWLPOST_DIR, collectionId);
  const dir = slug ? v2CollectionProtosDir(OWLPOST_DIR, slug) : collectionProtosDir(OWLPOST_DIR, collectionId);
  const dest = path.join(dir, safeName);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(sourcePath, dest);
  return safeName;
}

// Re-export for tests
export { installIdFilePath, SAMPLE_COLLECTION_ID, missingProtoDependencies, cleanProtoCompileError, readGlobalProtosAt, readCollectionProtosAt };
