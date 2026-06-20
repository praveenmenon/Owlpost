import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { app } from "electron";
import log from "electron-log";
import { DEMO_PROTO_CONTENT } from "./demo-proto-content.js";
import {
  type LocalCollectionFile,
  type GuestWorkspaceBootstrap,
  ensureGuestWorkspaceAt,
  ensureWorkspaceLayout,
  owlPostCollectionsDir,
  owlPostProtosDir,
  readCollectionsAt,
  readProtosAt,
  secretsDirPath,
  getOrCreateInstallIdAt,
  installIdFilePath,
} from "./local-workspace-core.js";

export type { LocalCollectionFile, GuestWorkspaceBootstrap } from "./local-workspace-core.js";

export const OWLPOST_DIR = path.join(os.homedir(), "OwlPost");
export const OWLPOST_PROTOS_DIR = owlPostProtosDir(OWLPOST_DIR);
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
  const fileName = collection.isSample ? "sample.json" : `${collection.id}.json`;
  const updated = { ...collection, version: 1 as const, updatedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(OWLPOST_COLLECTIONS_DIR, fileName), JSON.stringify(updated, null, 2), "utf8");
  return updated;
}

export function listLocalProtos(): Record<string, string> {
  ensureWorkspaceLayout(workspaceLayout());
  return readProtosAt(OWLPOST_DIR);
}

export function writeLocalProto(filename: string, content: string): void {
  writeLocalProtos({ [filename]: content });
}

export function writeLocalProtos(files: Record<string, string>): Record<string, string> {
  ensureWorkspaceLayout(workspaceLayout());
  for (const [filename, content] of Object.entries(files)) {
    const safeName = path.basename(filename.replace(/\\/g, "/"));
    if (!safeName.endsWith(".proto")) {
      throw new Error("proto files must end with .proto");
    }
    fs.writeFileSync(path.join(OWLPOST_PROTOS_DIR, safeName), content, "utf8");
  }
  return listLocalProtos();
}

export function copyProtoIntoWorkspace(sourcePath: string): string {
  ensureWorkspaceLayout(workspaceLayout());
  const safeName = path.basename(sourcePath);
  if (!safeName.endsWith(".proto")) {
    throw new Error("only .proto files are supported");
  }
  const dest = path.join(OWLPOST_PROTOS_DIR, safeName);
  fs.copyFileSync(sourcePath, dest);
  return safeName;
}

// Re-export for tests that need path helpers without Electron.
export { installIdFilePath, secretsDirPath };
