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
  SAMPLE_COLLECTION_FILENAME,
  SAMPLE_COLLECTION_ID,
  getOrCreateInstallIdAt,
  installIdFilePath,
  hasInstallIdAt,
} from "./local-workspace-core.js";

export type {
  LocalCollectionFile,
  GuestWorkspaceBootstrap,
  GuestProtoScope,
  LocalCollectionStats,
} from "./local-workspace-core.js";

export const OWLPOST_DIR = DEFAULT_OWLPOST_HOME;
export const OWLPOST_COLLECTIONS_DIR = owlPostCollectionsDir(OWLPOST_DIR);

function workspaceLayout() {
  return {
    owlPostDir: OWLPOST_DIR,
    userDataDir: app.getPath("userData"),
  };
}

export function hasExistingInstallId(): boolean {
  try {
    return hasInstallIdAt(app.getPath("userData"));
  } catch {
    return false;
  }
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
  const fileName = collection.isSample ? SAMPLE_COLLECTION_FILENAME : `${collection.id}.json`;
  const updated: LocalCollectionFile = {
    ...collection,
    version: 1,
    updatedAt: new Date().toISOString(),
    stats: buildLocalCollectionStats(
      collection,
      collection.stats?.rpcMethodCount ?? 0,
      collection.stats?.protosReady ?? true,
    ),
  };
  fs.writeFileSync(path.join(OWLPOST_COLLECTIONS_DIR, fileName), JSON.stringify(updated, null, 2), "utf8");
  return updated;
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
    return listProtoEntriesInDir(globalProtosDir(OWLPOST_DIR));
  }
  if (!input.collectionId?.trim()) {
    throw new Error("collectionId is required for collection-scoped protos");
  }
  return listProtoEntriesInDir(collectionProtosDir(OWLPOST_DIR, input.collectionId));
}

export function deleteGuestProtoScoped(input: {
  scope: GuestProtoScope;
  collectionId?: string;
  name: string;
}): void {
  ensureWorkspaceLayout(workspaceLayout());
  const safeName = sanitizeProtoRelativePath(input.name);
  let baseDir: string;
  if (input.scope === "global") {
    baseDir = globalProtosDir(OWLPOST_DIR);
  } else {
    if (!input.collectionId?.trim()) {
      throw new Error("collectionId is required for collection-scoped protos");
    }
    baseDir = collectionProtosDir(OWLPOST_DIR, input.collectionId);
  }
  const target = path.join(baseDir, safeName);
  if (fs.existsSync(target)) {
    fs.unlinkSync(target);
  }
}

export async function loadSidecarProtosForCollection(collectionId: string): Promise<Record<string, string>> {
  const safeId = sanitizeCollectionIdForPath(collectionId);
  const merged = mergeProtosForCollection(OWLPOST_DIR, safeId);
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
  return merged;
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
  const dest = path.join(collectionProtosDir(OWLPOST_DIR, collectionId), safeName);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(sourcePath, dest);
  return safeName;
}

// Re-export for tests
export { installIdFilePath, SAMPLE_COLLECTION_ID };
