import type { WebContents } from "electron";
import { net, session } from "electron";
import { getBackendBase } from "./backendBase.js";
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

async function cookieHeaderForUrl(url: string): Promise<string | undefined> {
  try {
    const cookies = await session.defaultSession.cookies.get({ url });
    if (cookies.length === 0) return undefined;
    return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  } catch {
    return undefined;
  }
}

async function postJSON<T>(
  url: string,
  body: unknown,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(extraHeaders || {}),
  };
  const res = await net.fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(text || `HTTP ${res.status}`);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

/** POST demo mock JSON to sidecar when available, else authenticated cloud API. */
async function postDemoMockJSON<T>(
  sidecarPath: string,
  apiPath: string,
  body: unknown,
  opts?: { preferSidecar?: boolean },
): Promise<T> {
  const preferSidecar = opts?.preferSidecar !== false;
  const sidecarBase = getSidecarBaseUrl();
  if (preferSidecar && sidecarBase) {
    // Sidecar is running — use it exclusively so application errors are not masked
    // by a cloud fallback (guest mode often has no session cookies).
    return postJSON<T>(`${sidecarBase.replace(/\/+$/, "")}${sidecarPath}`, body);
  }

  const cloudUrl = `${getBackendBase()}${apiPath}`;
  const headers: Record<string, string> = {};
  const cookie = await cookieHeaderForUrl(cloudUrl);
  if (cookie) headers.Cookie = cookie;
  return postJSON<T>(cloudUrl, body, headers);
}

const demoServerStreamSessions = new Set<string>();

export function isDemoServerStream(streamId: string): boolean {
  return demoServerStreamSessions.has(streamId);
}

export function openDemoServerStream(streamId: string): void {
  demoServerStreamSessions.add(streamId);
}

export function cancelDemoServerStream(streamId: string): void {
  demoServerStreamSessions.delete(streamId);
}

export async function simulateDemoServerStream(
  webContents: WebContents,
  streamId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    const preferSidecar = payload.demoMockViaSidecar !== false;
    const { chunks } = await postDemoMockJSON<{ chunks: string[] }>(
      "/v1/demo/grpc/server-stream",
      "/api/demo/grpc/server-stream",
      {
        method: "POST",
        ...payload,
      },
      { preferSidecar },
    );
    if (!demoServerStreamSessions.has(streamId)) {
      return;
    }
    let index = 0;
    for (const chunkBase64 of chunks || []) {
      if (!demoServerStreamSessions.has(streamId)) {
        return;
      }
      const i = index;
      index += 1;
      await new Promise((r) => setTimeout(r, 120));
      if (!demoServerStreamSessions.has(streamId)) {
        return;
      }
      if (!webContents.isDestroyed()) {
        webContents.send("dh:grpc-server-stream-chunk", { streamId, chunkBase64, index: i });
      }
    }
    if (!demoServerStreamSessions.has(streamId)) {
      return;
    }
    await new Promise((r) => setTimeout(r, 40));
    if (!demoServerStreamSessions.has(streamId)) {
      return;
    }
    if (!webContents.isDestroyed()) {
      webContents.send("dh:grpc-server-stream-end", { streamId });
    }
  } finally {
    demoServerStreamSessions.delete(streamId);
  }
}

interface DemoClientStreamSession {
  fullMethod: string;
  messages: Array<Array<{ path: string; value: unknown }>>;
  collectionId?: string;
  preferSidecar: boolean;
}

const demoClientSessions = new Map<string, DemoClientStreamSession>();

export function isDemoClientStream(streamId: string): boolean {
  return demoClientSessions.has(streamId);
}

export function openDemoClientStream(
  streamId: string,
  fullMethod: string,
  opts?: { collectionId?: string; demoMockViaSidecar?: boolean },
): void {
  demoClientSessions.set(streamId, {
    fullMethod,
    messages: [],
    collectionId: opts?.collectionId,
    preferSidecar: opts?.demoMockViaSidecar !== false,
  });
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
  const mock = await postDemoMockJSON<{ Raw?: string; raw?: string }>(
    "/v1/demo/grpc/client-stream",
    "/api/demo/grpc/client-stream",
    {
      fullMethod: session.fullMethod,
      messages: session.messages,
      collectionId: session.collectionId,
    },
    { preferSidecar: session.preferSidecar },
  );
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
  collectionId?: string;
  preferSidecar: boolean;
}

const demoBidiSessions = new Map<string, DemoBidiSession>();

export function isDemoBidiStream(streamId: string): boolean {
  return demoBidiSessions.has(streamId);
}

export function openDemoBidiStream(
  streamId: string,
  fullMethod: string,
  webContents: WebContents,
  opts?: { collectionId?: string; demoMockViaSidecar?: boolean },
): void {
  demoBidiSessions.set(streamId, {
    fullMethod,
    seq: 0,
    webContents,
    collectionId: opts?.collectionId,
    preferSidecar: opts?.demoMockViaSidecar !== false,
  });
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
  const { chunkBase64 } = await postDemoMockJSON<{ chunkBase64: string }>(
    "/v1/demo/grpc/bidi-chunk",
    "/api/demo/grpc/bidi-chunk",
    {
      fullMethod: session.fullMethod,
      body: fields,
      sequence: seq,
      collectionId: session.collectionId,
    },
    { preferSidecar: session.preferSidecar },
  );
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
