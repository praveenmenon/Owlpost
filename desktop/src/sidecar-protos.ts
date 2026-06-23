import log from "electron-log";
import { ensureGuestWorkspace, loadSidecarProtosForCollection, SAMPLE_COLLECTION_ID } from "./local-workspace.js";
import { getSidecarBaseUrl } from "./sidecar-spawn.js";

/** Seed sample collection protos into the loopback sidecar registry. */
export async function loadWorkspaceProtosIntoSidecar(collectionId: string = SAMPLE_COLLECTION_ID): Promise<boolean> {
  const base = getSidecarBaseUrl();
  if (!base) {
    return false;
  }

  try {
    await loadSidecarProtosForCollection(collectionId);
    log.info(`[sidecar] loaded scoped protos for collection ${collectionId}`);
    return true;
  } catch (err) {
    log.warn("[sidecar] failed to load scoped protos:", err);
    return false;
  }
}

/** @deprecated Use loadWorkspaceProtosIntoSidecar(collectionId) */
export async function loadAllWorkspaceProtosIntoSidecar(): Promise<boolean> {
  try {
    ensureGuestWorkspace();
    return loadWorkspaceProtosIntoSidecar(SAMPLE_COLLECTION_ID);
  } catch (err) {
    log.warn("[sidecar] failed to bootstrap workspace protos:", err);
    return false;
  }
}
