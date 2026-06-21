import * as grpc from "@grpc/grpc-js";
import type { WebContents } from "electron";
import log from "electron-log";
import { DEFAULT_REQUEST_TIMEOUT_MS } from "./constants";
import {
  cancelDemoClientStream,
  finishDemoClientStream,
  isDemoClientStream,
  isDemoGrpcTarget,
  openDemoClientStream,
  recordDemoClientStreamFields,
} from "./demo-grpc-local.js";
const STALE_SESSION_MS = 60_000;

export interface GrpcStreamOpenOptions {
  target: string;
  fullMethod: string;
  timeoutMs?: number;
  metadata?: Record<string, string>;
  useTls?: boolean;
  collectionId?: string;
  demoMockViaSidecar?: boolean;
}

export interface GrpcStreamOpenResult {
  streamId: string;
}

export interface GrpcStreamSendOptions {
  streamId: string;
  requestBase64: string;
  demoFields?: Array<{ path: string; value: unknown }>;
}

export interface GrpcStreamSendResult {
  ok: boolean;
  sentAt: number;
  error?: string;
}

export interface GrpcStreamEndResult {
  grpcStatus: number;
  grpcMessage: string;
  responseBase64: string;
  trailerMetadata?: Record<string, string>;
  networkDurationMs: number;
}

export interface GrpcStreamCancelResult {
  cancelled: boolean;
}

interface StreamSession {
  id: string;
  webContents: WebContents | null;
  client: grpc.Client;
  stream: grpc.ClientWritableStream<Buffer>;
  startedAt: number;
  timeoutMs: number;
  messagesSent: number;
  status: "connecting" | "connected" | "ended" | "error";
  responsePromise: Promise<{
    grpcStatus: number;
    grpcMessage: string;
    responseBase64: string;
    trailerMetadata?: Record<string, string>;
    networkDurationMs: number;
  }>;
  resolveResponse: (r: {
    grpcStatus: number;
    grpcMessage: string;
    responseBase64: string;
    trailerMetadata?: Record<string, string>;
    networkDurationMs: number;
  }) => void;
  rejectResponse: (err: Error) => void;
}

const sessions = new Map<string, StreamSession>();
let streamIdCounter = 0;

function nextStreamId(): string {
  streamIdCounter += 1;
  return `cs-${Date.now()}-${streamIdCounter}`;
}

function cleanupSession(session: StreamSession): void {
  sessions.delete(session.id);
  try {
    session.stream.destroy();
  } catch (_) {}
  try {
    session.client.close();
  } catch (_) {}
}

function cleanupStaleSessions(): void {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.startedAt > Math.max(session.timeoutMs, STALE_SESSION_MS)) {
      log.warn(`[grpc-stream] Auto-cancelling stale session ${id}`);
      cleanupSession(session);
      session.rejectResponse(new Error("Stream session timed out"));
    }
  }
}

export async function handleGrpcStreamOpen(
  event: { sender: WebContents },
  opts: GrpcStreamOpenOptions
): Promise<GrpcStreamOpenResult> {
  cleanupStaleSessions();

  const webContents = event?.sender ?? null;
  const target = opts.target?.trim();
  const fullMethod = opts.fullMethod?.trim();
  if (!target || !fullMethod) {
    throw new Error("grpc-stream-open: target and fullMethod are required");
  }

  if (isDemoGrpcTarget(target)) {
    const streamId = nextStreamId();
    openDemoClientStream(streamId, fullMethod, {
      collectionId: opts.collectionId,
      demoMockViaSidecar: opts.demoMockViaSidecar,
    });
    log.info(`[grpc-stream] Opened demo session ${streamId} for ${fullMethod}`);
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

  let resolveResponse: StreamSession["resolveResponse"];
  let rejectResponse: StreamSession["rejectResponse"];
  const responsePromise = new Promise<{
    grpcStatus: number;
    grpcMessage: string;
    responseBase64: string;
    trailerMetadata?: Record<string, string>;
    networkDurationMs: number;
  }>((resolve, reject) => {
    resolveResponse = resolve;
    rejectResponse = reject;
  });

  const streamId = nextStreamId();
  const networkStart = performance.now();
  const stream = client.makeClientStreamRequest(
    fullMethod,
    (buf: Buffer) => buf,
    (buf: Buffer) => Buffer.from(buf),
    metadata,
    { deadline },
    (err: grpc.ServiceError | null, response?: Buffer) => {
      const networkDurationMs = Math.round(performance.now() - networkStart);
      const session = sessions.get(streamId);
      if (session) {
        session.status = err ? "error" : "ended";
        if (err && session.webContents && !session.webContents.isDestroyed()) {
          session.webContents.send("dh:grpc-client-stream-error", {
            streamId,
            code: err.code ?? grpc.status.UNKNOWN,
            message: err.details || err.message || "Stream error",
          });
        }
        // Do not cleanupSession here: keep session in map so handleGrpcStreamEnd can still find it
        // and return the response. Cleanup happens in handleGrpcStreamEnd or handleGrpcStreamCancel.
      }
      try {
        client.close();
      } catch (_) {}

      if (err) {
        resolveResponse!({
          grpcStatus: err.code ?? grpc.status.UNKNOWN,
          grpcMessage: err.details || err.message || "Unknown gRPC error",
          responseBase64: "",
          networkDurationMs,
        });
        const sessionToClean = sessions.get(streamId);
        if (sessionToClean) cleanupSession(sessionToClean);
        return;
      }

      const responseBase64 = response
        ? Buffer.from(response).toString("base64")
        : "";

      resolveResponse!({
        grpcStatus: grpc.status.OK,
        grpcMessage: "",
        responseBase64,
        networkDurationMs,
      });
      const sessionToClean = sessions.get(streamId);
      if (sessionToClean) cleanupSession(sessionToClean);
    }
  );

  const session: StreamSession = {
    id: streamId,
    webContents,
    client,
    stream,
    startedAt: Date.now(),
    timeoutMs,
    messagesSent: 0,
    status: "connected",
    responsePromise,
    resolveResponse: resolveResponse!,
    rejectResponse: rejectResponse!,
  };
  sessions.set(streamId, session);

  log.info(`[grpc-stream] Opened session ${streamId} for ${fullMethod} on ${target}`);
  return { streamId };
}

export async function handleGrpcStreamSend(
  _event: unknown,
  opts: GrpcStreamSendOptions
): Promise<GrpcStreamSendResult> {
  if (isDemoClientStream(opts.streamId)) {
    if (opts.demoFields && opts.demoFields.length > 0) {
      recordDemoClientStreamFields(opts.streamId, opts.demoFields);
    }
    return { ok: true, sentAt: Date.now() };
  }

  const session = sessions.get(opts.streamId);
  if (!session) {
    throw new Error(`grpc-stream-send: unknown streamId ${opts.streamId}`);
  }
  if (session.status !== "connected" && session.status !== "connecting") {
    throw new Error(`grpc-stream-send: stream is not writable (status: ${session.status})`);
  }

  const buf = Buffer.from(opts.requestBase64 || "", "base64");
  const sentAt = Date.now();

  return new Promise<GrpcStreamSendResult>((resolve, reject) => {
    const ok = session.stream.write(buf, (err?: Error) => {
      if (err) {
        session.status = "error";
        resolve({ ok: false, sentAt, error: err.message });
        return;
      }
      session.messagesSent += 1;
      resolve({ ok: true, sentAt });
    });
    if (!ok) {
      session.stream.once("drain", () => {});
    }
  });
}

export async function handleGrpcStreamEnd(
  _event: unknown,
  opts: { streamId: string }
): Promise<GrpcStreamEndResult> {
  if (isDemoClientStream(opts.streamId)) {
    return finishDemoClientStream(opts.streamId);
  }

  const session = sessions.get(opts.streamId);
  if (!session) {
    throw new Error(`grpc-stream-end: unknown streamId ${opts.streamId}`);
  }

  if (session.status === "connected" || session.status === "connecting") {
    session.stream.end();
  }

  const timeoutMs = Math.max(session.timeoutMs, STALE_SESSION_MS);
  const timeoutError = new Error("grpc-stream-end: timed out waiting for server response");
  try {
    const result = await Promise.race([
      session.responsePromise,
      new Promise<never>((_, reject) => {
        setTimeout(() => {
          session.rejectResponse(timeoutError);
          reject(timeoutError);
        }, timeoutMs);
      }),
    ]);
    return result;
  } catch (err) {
    cleanupSession(session);
    throw err;
  }
}

export async function handleGrpcStreamCancel(
  _event: unknown,
  opts: { streamId: string }
): Promise<GrpcStreamCancelResult> {
  if (isDemoClientStream(opts.streamId)) {
    cancelDemoClientStream(opts.streamId);
    return { cancelled: true };
  }

  const session = sessions.get(opts.streamId);
  if (!session) {
    return { cancelled: false };
  }

  try {
    session.stream.cancel();
  } catch (_) {}
  cleanupSession(session);
  // Stream callback will fire with CANCELLED and resolve the response promise if anyone is awaiting it

  log.info(`[grpc-stream] Cancelled session ${opts.streamId}`);
  return { cancelled: true };
}
