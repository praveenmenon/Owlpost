import * as grpc from "@grpc/grpc-js";
import type { WebContents } from "electron";
import log from "electron-log";
import { DEFAULT_REQUEST_TIMEOUT_MS } from "./constants";
import {
  cancelDemoServerStream,
  isDemoGrpcTarget,
  isDemoServerStream,
  openDemoServerStream,
  simulateDemoServerStream,
} from "./demo-grpc-local.js";

export interface ServerStreamStartOptions {
  target: string;
  fullMethod: string;
  requestBase64: string;
  timeoutMs?: number;
  metadata?: Record<string, string>;
  useTls?: boolean;
  demoRun?: {
    url: string;
    protoMessage?: string;
    body?: Array<{ path: string; value: unknown }>;
    collectionId?: string;
    demoMockViaSidecar?: boolean;
  };
}

interface ServerStreamSession {
  stream: grpc.ClientReadableStream<Buffer>;
  client: grpc.Client;
  index: number;
}

const serverStreamSessions = new Map<string, ServerStreamSession>();
let serverStreamIdCounter = 0;

function nextServerStreamId(): string {
  serverStreamIdCounter += 1;
  return `ss-${Date.now()}-${serverStreamIdCounter}`;
}

function cleanupServerStream(session: ServerStreamSession): void {
  try {
    session.stream.destroy();
  } catch (_) {}
  try {
    session.client.close();
  } catch (_) {}
}

export async function handleGrpcServerStreamStart(
  event: { sender: WebContents },
  opts: ServerStreamStartOptions
): Promise<{ streamId: string }> {
  const target = opts.target?.trim();
  const fullMethod = opts.fullMethod?.trim();
  if (!target || !fullMethod) {
    throw new Error("grpc-server-stream-start: target and fullMethod are required");
  }

  const webContents = event.sender;
  const streamId = nextServerStreamId();

  if (isDemoGrpcTarget(target) && opts.demoRun) {
    log.info(`[grpc-server-stream] Demo stream ${streamId} for ${fullMethod}`);
    openDemoServerStream(streamId);
    void simulateDemoServerStream(webContents, streamId, {
      url: opts.demoRun.url,
      protoMessage: opts.demoRun.protoMessage || "",
      body: opts.demoRun.body || [],
      collectionId: opts.demoRun.collectionId,
      demoMockViaSidecar: opts.demoRun.demoMockViaSidecar,
    }).catch((err) => {
      log.warn(`[grpc-server-stream] Demo stream error: ${streamId}`, err);
      if (!webContents.isDestroyed()) {
        webContents.send("dh:grpc-server-stream-error", {
          streamId,
          code: grpc.status.UNAVAILABLE,
          message: err instanceof Error ? err.message : "Demo stream failed",
        });
      }
    });
    return { streamId };
  }

  const timeoutMs = opts.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_REQUEST_TIMEOUT_MS;
  const deadline = new Date(Date.now() + timeoutMs);
  const creds = opts.useTls
    ? grpc.credentials.createSsl()
    : grpc.credentials.createInsecure();
  const client = new grpc.Client(target, creds);
  const metadata = new grpc.Metadata();
  if (opts.metadata) {
    for (const [k, v] of Object.entries(opts.metadata)) {
      metadata.set(k, v);
    }
  }
  const requestBytes = Buffer.from(opts.requestBase64 || "", "base64");
  let index = 0;

  const stream = client.makeServerStreamRequest(
    fullMethod,
    (buf: Buffer) => buf,
    (buf: Buffer) => Buffer.from(buf),
    requestBytes,
    metadata,
    { deadline }
  );

  const session: ServerStreamSession = { stream, client, index: 0 };
  serverStreamSessions.set(streamId, session);

  stream.on("data", (chunk: Buffer) => {
    const chunkBase64 = Buffer.from(chunk).toString("base64");
    session.index = index;
    if (!webContents.isDestroyed()) {
      webContents.send("dh:grpc-server-stream-chunk", { streamId, chunkBase64, index });
    }
    index += 1;
  });

  stream.on("error", (err: grpc.ServiceError) => {
    log.warn(`[grpc-server-stream] Stream error: ${streamId}`, err?.message);
    if (!webContents.isDestroyed()) {
      webContents.send("dh:grpc-server-stream-error", {
        streamId,
        code: err?.code ?? grpc.status.UNKNOWN,
        message: err?.details || err?.message || "Stream error",
      });
    }
    const s = serverStreamSessions.get(streamId);
    if (s) {
      serverStreamSessions.delete(streamId);
      cleanupServerStream(s);
    }
  });

  stream.on("end", () => {
    if (!webContents.isDestroyed()) {
      webContents.send("dh:grpc-server-stream-end", { streamId });
    }
    const s = serverStreamSessions.get(streamId);
    if (s) {
      serverStreamSessions.delete(streamId);
      cleanupServerStream(s);
    }
  });

  log.info(`[grpc-server-stream] Started ${streamId} for ${fullMethod} on ${target}`);
  return { streamId };
}

export async function handleGrpcServerStreamCancel(
  _event: unknown,
  opts: { streamId: string }
): Promise<{ cancelled: boolean }> {
  if (isDemoServerStream(opts.streamId)) {
    cancelDemoServerStream(opts.streamId);
    log.info(`[grpc-server-stream] Cancelled demo ${opts.streamId}`);
    return { cancelled: true };
  }

  const session = serverStreamSessions.get(opts.streamId);
  if (!session) return { cancelled: false };
  try {
    session.stream.cancel();
  } catch (_) {}
  serverStreamSessions.delete(opts.streamId);
  cleanupServerStream(session);
  log.info(`[grpc-server-stream] Cancelled ${opts.streamId}`);
  return { cancelled: true };
}
