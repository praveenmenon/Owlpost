import { app } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import log from "electron-log";

export type SidecarKind = "owlpost-sidecar" | "hello-sidecar";

export interface SidecarPortInfo {
  port: number;
  pid?: number;
}

let sidecarProcess: ChildProcess | null = null;
let sidecarBaseUrl: string | null = null;

function sidecarBinaryName(kind: SidecarKind): string {
  if (process.platform === "win32") {
    return kind === "owlpost-sidecar" ? "owlpost-sidecar.exe" : "hello-sidecar.exe";
  }
  return kind;
}

function resolveSidecarBinaryPath(kind: SidecarKind): string | null {
  const names =
    process.platform === "win32"
      ? [sidecarBinaryName(kind), kind]
      : [kind];
  const baseDirs: string[] = [];

  if (app.isPackaged) {
    baseDirs.push(path.join(process.resourcesPath, "sidecar"));
  } else {
    baseDirs.push(path.join(__dirname, "..", "dist", "sidecar"));
  }

  for (const name of names) {
    for (const dir of baseDirs) {
      const p = path.join(dir, name);
      if (fs.existsSync(p)) {
        return p;
      }
    }
  }
  return null;
}

/** Absolute path to the bundled owlpost-sidecar binary, or null if not found. */
export function getSidecarBinaryPath(): string | null {
  return resolveSidecarBinaryPath("owlpost-sidecar");
}

function sidecarPortFilePath(): string {
  return path.join(app.getPath("userData"), "sidecar-port.json");
}

function readPortFile(filePath: string, timeoutMs: number): Promise<SidecarPortInfo> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      try {
        if (fs.existsSync(filePath)) {
          const raw = fs.readFileSync(filePath, "utf8");
          const parsed = JSON.parse(raw) as SidecarPortInfo;
          if (parsed?.port && Number.isFinite(parsed.port)) {
            resolve(parsed);
            return;
          }
        }
      } catch {
        // retry
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`sidecar port file not ready: ${filePath}`));
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}

/** Wait for the sidecar port file, failing fast if the child exits or errors first. */
function waitForSidecarReady(
  portFile: string,
  proc: ChildProcess,
  timeoutMs: number,
): Promise<SidecarPortInfo> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      proc.off("error", onError);
      proc.off("exit", onExit);
      fn();
    };
    const onError = (err: Error) => {
      finish(() => reject(new Error(`sidecar spawn failed: ${err.message}`)));
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      finish(() =>
        reject(new Error(`sidecar exited before ready: code=${code ?? "?"} signal=${signal ?? ""}`)),
      );
    };

    proc.on("error", onError);
    proc.on("exit", onExit);
    readPortFile(portFile, timeoutMs)
      .then((info) => finish(() => resolve(info)))
      .catch((err: unknown) =>
        finish(() => reject(err instanceof Error ? err : new Error(String(err)))),
      );
  });
}

export function getSidecarBaseUrl(): string | null {
  return sidecarBaseUrl;
}

export async function startSidecar(): Promise<string | null> {
  if (sidecarBaseUrl) {
    return sidecarBaseUrl;
  }

  const binaryPath = resolveSidecarBinaryPath("owlpost-sidecar");
  if (!binaryPath) {
    log.warn("[sidecar] owlpost-sidecar binary not found; guest-local mode unavailable");
    return null;
  }

  const portFile = sidecarPortFilePath();
  try {
    if (fs.existsSync(portFile)) {
      fs.unlinkSync(portFile);
    }
  } catch {
    // ignore
  }

  const env = {
    ...process.env,
    OWLPOST_BIND: "127.0.0.1:0",
    OWLPOST_PORT_FILE: portFile,
    GIN_MODE: "release",
  };

  sidecarProcess = spawn(binaryPath, [], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  sidecarProcess.stdout?.on("data", (chunk: Buffer) => {
    log.info(`[sidecar] ${chunk.toString().trim()}`);
  });
  sidecarProcess.stderr?.on("data", (chunk: Buffer) => {
    log.warn(`[sidecar] ${chunk.toString().trim()}`);
  });
  try {
    const info = await waitForSidecarReady(portFile, sidecarProcess, 15_000);
    sidecarBaseUrl = `http://127.0.0.1:${info.port}`;
    log.info(`[sidecar] owlpost-sidecar ready at ${sidecarBaseUrl}`);

    sidecarProcess.on("exit", (code, signal) => {
      log.info(`[sidecar] exited code=${code} signal=${signal}`);
      sidecarProcess = null;
      sidecarBaseUrl = null;
    });
    return sidecarBaseUrl;
  } catch (err) {
    log.warn("[sidecar] failed to start; continuing without guest-local API:", err);
    stopSidecar();
    return null;
  }
}

export function stopSidecar(): void {
  if (sidecarProcess && !sidecarProcess.killed) {
    sidecarProcess.kill();
  }
  sidecarProcess = null;
  sidecarBaseUrl = null;
}
