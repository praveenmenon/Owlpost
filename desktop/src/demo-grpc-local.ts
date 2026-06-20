import type { WebContents } from "electron";
import { getSidecarBaseUrl } from "./sidecar-spawn.js";

const DEMO_GRPC_HOST = "demo.local";

function demoGrpcHostname(target: string): string {
  const trimmed = String(target || "").trim();
  if (!trimmed) return "";
  try {
    const raw = trimmed.includes("://") ? trimmed : `http://${trimmed}`;
    return new URL(raw).hostname.toLowerCase();
  } catch {
    const hostPort = trimmed.split("/")[0] ?? "";
    const host = hostPort.startsWith("[")
      ? hostPort.slice(1, hostPort.indexOf("]"))
      : hostPort.split(":")[0];
    return host.toLowerCase();
  }
}

export function isDemoGrpcTarget(target: string): boolean {
  return demoGrpcHostname(target) === DEMO_GRPC_HOST;
}

async function postSidecarJSON<T>(path: string, body: unknown): Promise<T> {
  const base = getSidecarBaseUrl();
  if (!base) {
    throw new Error("sidecar base URL is not available");
  }
  const res = await fetch(`${base.replace(/\/+$/, "")}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(text || `sidecar ${path} failed: HTTP ${res.status}`);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

export async function simulateDemoServerStream(
  webContents: WebContents,
  streamId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const { chunks } = await postSidecarJSON<{ chunks: string[] }>("/v1/demo/grpc/server-stream", {
    method: "POST",
    ...payload,
  });
  let index = 0;
  for (const chunkBase64 of chunks || []) {
    const i = index;
    index += 1;
    await new Promise((r) => setTimeout(r, 120));
    if (!webContents.isDestroyed()) {
      webContents.send("dh:grpc-server-stream-chunk", { streamId, chunkBase64, index: i });
    }
  }
  await new Promise((r) => setTimeout(r, 40));
  if (!webContents.isDestroyed()) {
    webContents.send("dh:grpc-server-stream-end", { streamId });
  }
}

interface DemoClientStreamSession {
  fullMethod: string;
  messages: Array<Array<{ path: string; value: unknown }>>;
}

const demoClientSessions = new Map<string, DemoClientStreamSession>();

export function isDemoClientStream(streamId: string): boolean {
  return demoClientSessions.has(streamId);
}

export function openDemoClientStream(streamId: string, fullMethod: string): void {
  demoClientSessions.set(streamId, { fullMethod, messages: [] });
}

export function recordDemoClientStreamFields(
  streamId: string,
  fields: Array<{ path: string; value: unknown }>,
): void {
  const session = demoClientSessions.get(streamId);
  if (!session) return;
  session.messages.push(fields);
}

export async function finishDemoClientStream(streamId: string): Promise<{
  grpcStatus: number;
  grpcMessage: string;
  responseBase64: string;
  networkDurationMs: number;
}> {
  const session = demoClientSessions.get(streamId);
  if (!session) {
    throw new Error(`unknown demo client stream ${streamId}`);
  }
  demoClientSessions.delete(streamId);
  const started = performance.now();
  const mock = await postSidecarJSON<{ Raw?: string; raw?: string }>("/v1/demo/grpc/client-stream", {
    fullMethod: session.fullMethod,
    messages: session.messages,
  });
  const raw = String(mock.Raw || mock.raw || "");
  const b64 = raw.startsWith("base64:") ? raw.slice("base64:".length) : raw;
  return {
    grpcStatus: 0,
    grpcMessage: "",
    responseBase64: b64,
    networkDurationMs: Math.round(performance.now() - started),
  };
}

export function cancelDemoClientStream(streamId: string): void {
  demoClientSessions.delete(streamId);
}

interface DemoBidiSession {
  fullMethod: string;
  seq: number;
  webContents: WebContents;
}

const demoBidiSessions = new Map<string, DemoBidiSession>();

export function isDemoBidiStream(streamId: string): boolean {
  return demoBidiSessions.has(streamId);
}

export function openDemoBidiStream(
  streamId: string,
  fullMethod: string,
  webContents: WebContents,
): void {
  demoBidiSessions.set(streamId, { fullMethod, seq: 0, webContents });
}

export async function sendDemoBidiStreamMessage(
  streamId: string,
  fields: Array<{ path: string; value: unknown }>,
): Promise<void> {
  const session = demoBidiSessions.get(streamId);
  if (!session) {
    throw new Error(`unknown demo bidi stream ${streamId}`);
  }
  const seq = session.seq;
  session.seq += 1;
  const { chunkBase64 } = await postSidecarJSON<{ chunkBase64: string }>("/v1/demo/grpc/bidi-chunk", {
    fullMethod: session.fullMethod,
    body: fields,
    sequence: seq,
  });
  if (!session.webContents.isDestroyed()) {
    session.webContents.send("dh:grpc-bidi-stream-chunk", {
      streamId,
      chunkBase64,
      index: seq,
    });
  }
}

export function endDemoBidiStream(streamId: string): void {
  const session = demoBidiSessions.get(streamId);
  if (!session) return;
  demoBidiSessions.delete(streamId);
  if (!session.webContents.isDestroyed()) {
    session.webContents.send("dh:grpc-bidi-stream-end", { streamId });
  }
}

export function cancelDemoBidiStream(streamId: string): void {
  demoBidiSessions.delete(streamId);
}

export function demoGrpcURL(fullMethod: string): string {
  const path = fullMethod.startsWith("/") ? fullMethod : `/${fullMethod}`;
  return `http://${DEMO_GRPC_HOST}${path}`;
}
