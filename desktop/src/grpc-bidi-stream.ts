import * as grpc from "@grpc/grpc-js";
import type { WebContents } from "electron";
import log from "electron-log";
import { DEFAULT_REQUEST_TIMEOUT_MS } from "./constants";
import {
  cancelDemoBidiStream,
  endDemoBidiStream,
  isDemoBidiStream,
  isDemoGrpcTarget,
  openDemoBidiStream,
  sendDemoBidiStreamMessage,
} from "./demo-grpc-local.js";
const STALE_SESSION_MS = 60_000;

export interface BidiStreamOpenOptions {
  target: string;
  fullMethod: string;
  timeoutMs?: number;
  metadata?: Record<string, string>;
  useTls?: boolean;
  collectionId?: string;
  demoMockViaSidecar?: boolean;
}

interface BidiStreamSession {
  id: string;
  client: grpc.Client;
  stream: grpc.ClientDuplexStream<Buffer, Buffer>;
  startedAt: number;
  index: number;
  timeoutMs: number;
}

const sessions = new Map<string, BidiStreamSession>();
let streamIdCounter = 0;

function nextStreamId(): string {
  streamIdCounter += 1;
  return `bidi-${Date.now()}-${streamIdCounter}`;
}

function cleanupSession(session: BidiStreamSession): void {
  try {
    session.stream.destroy();
  } catch (_) {}
  try {
    session.client.close();
  } catch (_) {}
  sessions.delete(session.id);
}

function cleanupStaleSessions(): void {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    const maxAge = Math.max(session.timeoutMs, STALE_SESSION_MS);
    if (now - session.startedAt > maxAge) {
      log.warn(`[grpc-bidi-stream] Auto-cancelling stale session ${id}`);
      cleanupSession(session);
    }
  }
}

export async function handleGrpcBidiStreamOpen(
  event: { sender: WebContents },
  opts: BidiStreamOpenOptions
): Promise<{ streamId: string }> {
  cleanupStaleSessions();

  const target = opts.target?.trim();
  const fullMethod = opts.fullMethod?.trim();
  if (!target || !fullMethod) {
    throw new Error("grpc-bidi-stream-open: target and fullMethod are required");
  }

  const streamId = nextStreamId();
  const webContents = event.sender;

  if (isDemoGrpcTarget(target)) {
    openDemoBidiStream(streamId, fullMethod, webContents, {
      collectionId: opts.collectionId,
      demoMockViaSidecar: opts.demoMockViaSidecar,
    });
    log.info(`[grpc-bidi-stream] Opened demo ${streamId} for ${fullMethod}`);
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

  let index = 0;

  const stream = client.makeBidiStreamRequest(
    fullMethod,
    (buf: Buffer) => buf,
    (buf: Buffer) => Buffer.from(buf),
    metadata,
    { deadline }
  );

  stream.on("data", (chunk: Buffer) => {
    const chunkBase64 = Buffer.from(chunk).toString("base64");
    const i = index;
    index += 1;
    if (!webContents.isDestroyed()) {
      webContents.send("dh:grpc-bidi-stream-chunk", { streamId, chunkBase64, index: i });
    }
  });

  stream.on("error", (err: grpc.ServiceError) => {
    log.warn(`[grpc-bidi-stream] Stream error: ${streamId}`, err?.message);
    if (!webContents.isDestroyed()) {
      webContents.send("dh:grpc-bidi-stream-error", {
        streamId,
        code: err?.code ?? grpc.status.UNKNOWN,
        message: err?.details || err?.message || "Stream error",
      });
    }
    const s = sessions.get(streamId);
    if (s) cleanupSession(s);
  });

  stream.on("end", () => {
    if (!webContents.isDestroyed()) {
      webContents.send("dh:grpc-bidi-stream-end", { streamId });
    }
    const s = sessions.get(streamId);
    if (s) cleanupSession(s);
  });

  const session: BidiStreamSession = {
    id: streamId,
    client,
    stream,
    startedAt: Date.now(),
    index: 0,
    timeoutMs,
  };
  sessions.set(streamId, session);

  log.info(`[grpc-bidi-stream] Opened ${streamId} for ${fullMethod} on ${target}`);
  return { streamId };
}

export async function handleGrpcBidiStreamSend(
  _event: unknown,
  opts: { streamId: string; requestBase64: string; demoFields?: Array<{ path: string; value: unknown }> }
): Promise<{ ok: boolean; sentAt: number; error?: string }> {
  if (isDemoBidiStream(opts.streamId)) {
    try {
      await sendDemoBidiStreamMessage(opts.streamId, opts.demoFields || []);
      return { ok: true, sentAt: Date.now() };
    } catch (err) {
      return { ok: false, sentAt: Date.now(), error: err instanceof Error ? err.message : "Demo bidi send failed" };
    }
  }

  const session = sessions.get(opts.streamId);
  if (!session) {
    throw new Error(`grpc-bidi-stream-send: unknown streamId ${opts.streamId}`);
  }

  const buf = Buffer.from(opts.requestBase64 || "", "base64");
  const sentAt = Date.now();

  return new Promise((resolve) => {
    const ok = session.stream.write(buf, (err?: Error) => {
      if (err) {
        resolve({ ok: false, sentAt, error: err.message });
        return;
      }
      resolve({ ok: true, sentAt });
    });
    if (!ok) {
      session.stream.once("drain", () => {});
    }
  });
}

export async function handleGrpcBidiStreamEnd(
  _event: unknown,
  opts: { streamId: string }
): Promise<{ ok: boolean }> {
  if (isDemoBidiStream(opts.streamId)) {
    endDemoBidiStream(opts.streamId);
    return { ok: true };
  }

  const session = sessions.get(opts.streamId);
  if (!session) {
    throw new Error(`grpc-bidi-stream-end: unknown streamId ${opts.streamId}`);
  }
  session.stream.end();
  return { ok: true };
}

export async function handleGrpcBidiStreamCancel(
  _event: unknown,
  opts: { streamId: string }
): Promise<{ cancelled: boolean }> {
  if (isDemoBidiStream(opts.streamId)) {
    cancelDemoBidiStream(opts.streamId);
    return { cancelled: true };
  }

  const session = sessions.get(opts.streamId);
  if (!session) return { cancelled: false };
  try {
    session.stream.cancel();
  } catch (_) {}
  cleanupSession(session);
  log.info(`[grpc-bidi-stream] Cancelled ${opts.streamId}`);
  return { cancelled: true };
}
