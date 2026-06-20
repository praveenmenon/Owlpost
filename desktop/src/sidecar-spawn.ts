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
  const name = sidecarBinaryName(kind);
  const candidates: string[] = [];

  if (app.isPackaged) {
    candidates.push(path.join(process.resourcesPath, "sidecar", name));
  } else {
    candidates.push(path.join(__dirname, "..", "dist", "sidecar", name));
  }

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return p;
    }
  }
  return null;
}

function resolvePreferredSidecarKind(): SidecarKind {
  if (resolveSidecarBinaryPath("owlpost-sidecar")) {
    return "owlpost-sidecar";
  }
  return "hello-sidecar";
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

export function getSidecarBaseUrl(): string | null {
  return sidecarBaseUrl;
}

export async function startSidecar(): Promise<string | null> {
  if (sidecarBaseUrl) {
    return sidecarBaseUrl;
  }

  const kind = resolvePreferredSidecarKind();
  const binaryPath = resolveSidecarBinaryPath(kind);
  if (!binaryPath) {
    log.warn("[sidecar] binary not found; guest-local mode unavailable");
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
  sidecarProcess.on("exit", (code, signal) => {
    log.info(`[sidecar] exited code=${code} signal=${signal}`);
    sidecarProcess = null;
    sidecarBaseUrl = null;
  });

  const info = await readPortFile(portFile, 15_000);
  sidecarBaseUrl = `http://127.0.0.1:${info.port}`;
  log.info(`[sidecar] ${kind} ready at ${sidecarBaseUrl}`);
  return sidecarBaseUrl;
}

export function stopSidecar(): void {
  if (sidecarProcess && !sidecarProcess.killed) {
    sidecarProcess.kill();
  }
  sidecarProcess = null;
  sidecarBaseUrl = null;
}
