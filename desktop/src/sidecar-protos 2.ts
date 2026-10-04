import log from "electron-log";
import { ensureGuestWorkspace } from "./local-workspace.js";
import { getSidecarBaseUrl } from "./sidecar-spawn.js";

/** Seed ~/OwlPost protos (including demo.proto) into the loopback sidecar registry. */
export async function loadWorkspaceProtosIntoSidecar(): Promise<boolean> {
  const base = getSidecarBaseUrl();
  if (!base) {
    return false;
  }

  try {
    const boot = ensureGuestWorkspace();
    const files = boot.protos;
    if (!files || Object.keys(files).length === 0) {
      log.warn("[sidecar] no workspace protos to load");
      return false;
    }

    const res = await fetch(`${base.replace(/\/+$/, "")}/v1/protos/load`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ files }),
    });
    if (!res.ok) {
      const text = await res.text();
      log.warn(`[sidecar] protos/load failed: HTTP ${res.status} ${text}`);
      return false;
    }

    log.info(
      `[sidecar] loaded ${Object.keys(files).length} workspace proto(s) for demo gRPC mocks and local encode/decode`,
    );
    return true;
  } catch (err) {
    log.warn("[sidecar] failed to load workspace protos:", err);
    return false;
  }
}
