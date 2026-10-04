import * as grpc from "@grpc/grpc-js";
import log from "electron-log";
import { DEFAULT_REQUEST_TIMEOUT_MS, GRPC_CONNECT_TIMEOUT_MS } from "./constants";

export interface GrpcInvokeRequest {
  /** Target server, e.g. "localhost:50051" */
  target: string;
  /** Full gRPC method path, e.g. "/rpctest.RpcTestService/UnaryEcho" */
  fullMethod: string;
  /** Protobuf-encoded request body as base64 (unary or single message) */
  requestBase64?: string;
  /** For client streaming: array of protobuf-encoded request messages as base64 */
  requestBase64s?: string[];
  /** Timeout in milliseconds (default: DEFAULT_REQUEST_TIMEOUT_MS) */
  timeoutMs?: number;
  /** Optional metadata / headers */
  metadata?: Record<string, string>;
  /** Whether to use TLS (default false = plaintext) */
  useTls?: boolean;
  /** gRPC method type: UNARY | SERVER_STREAMING | CLIENT_STREAMING | BIDI_STREAMING */
  methodType?: string;
}

export interface GrpcInvokeResponse {
  /** gRPC status code (0 = OK) */
  grpcStatus: number;
  /** gRPC status message (empty on success) */
  grpcMessage: string;
  /** Response body as base64 (protobuf bytes). For streaming, each message is a separate base64 entry. */
  responseBase64: string;
  /** For streaming responses: array of base64-encoded response messages */
  streamResponsesBase64?: string[];
  /** Trailing metadata from server */
  trailerMetadata?: Record<string, string>;
  /** Network round-trip time in ms */
  networkDurationMs: number;
}

const activeInvokeClients = new Set<grpc.Client>();

/** Cancel all in-flight unary/batch gRPC invokes by closing their client channels. */
export function cancelActiveGrpcInvoke(): boolean {
  if (activeInvokeClients.size === 0) return false;
  const count = activeInvokeClients.size;
  for (const client of activeInvokeClients) {
    try {
      client.close();
    } catch {
      // ignore
    }
  }
  activeInvokeClients.clear();
  log.info(`[grpc-request] Cancelled ${count} active gRPC invoke(s)`);
  return true;
}

function waitForClientReady(client: grpc.Client, timeoutMs: number): Promise<void> {
  const connectMs = Math.min(GRPC_CONNECT_TIMEOUT_MS, timeoutMs);
  return new Promise((resolve, reject) => {
    client.waitForReady(new Date(Date.now() + connectMs), (err?: Error) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function unavailableResponse(message: string, networkDurationMs: number): GrpcInvokeResponse {
  return {
    grpcStatus: grpc.status.UNAVAILABLE,
    grpcMessage: message,
    responseBase64: "",
    networkDurationMs,
  };
}

/**
 * Perform a gRPC call from the Electron main process.
 * Supports unary and server-streaming methods.
 * Uses @grpc/grpc-js directly — no backend involved.
 */
export async function handleGrpcInvoke(
  _event: unknown,
  req: GrpcInvokeRequest
): Promise<GrpcInvokeResponse> {
  const target = req.target;
  const fullMethod = req.fullMethod;
  const timeoutMs = req.timeoutMs && req.timeoutMs > 0 ? req.timeoutMs : DEFAULT_REQUEST_TIMEOUT_MS;
  const methodType = (req.methodType || "UNARY").toUpperCase();
  const invokeStart = performance.now();
  const connectMs = Math.min(GRPC_CONNECT_TIMEOUT_MS, timeoutMs);

  log.info(`[grpc-request] Invoking ${fullMethod} on ${target} (${methodType})`);

  const creds = req.useTls
    ? grpc.credentials.createSsl()
    : grpc.credentials.createInsecure();

  const client = new grpc.Client(target, creds);
  activeInvokeClients.add(client);

  const clearActive = () => {
    activeInvokeClients.delete(client);
  };

  const metadata = new grpc.Metadata();
  if (req.metadata) {
    for (const [k, v] of Object.entries(req.metadata)) {
      metadata.set(k, v);
    }
  }

  const deadline = new Date(Date.now() + timeoutMs);

  try {
    await waitForClientReady(client, timeoutMs);
  } catch (err) {
    const networkDurationMs = Math.round(performance.now() - invokeStart);
    try {
      client.close();
    } catch {
      // ignore
    }
    clearActive();
    const msg = err instanceof Error ? err.message : String(err);
    return unavailableResponse(`Connection failed: ${msg}`, networkDurationMs);
  }

  try {
    const clientStreamB64s = req.requestBase64s && req.requestBase64s.length > 0 ? req.requestBase64s : null;
    if (methodType === "CLIENT_STREAMING" && clientStreamB64s) {
      const requestBuffers = clientStreamB64s.map((b64) => Buffer.from(b64 || "", "base64"));
      return await handleClientStreaming(client, fullMethod, requestBuffers, metadata, deadline);
    }

    if (methodType === "SERVER_STREAMING") {
      const requestBytes = Buffer.from(req.requestBase64 || "", "base64");
      return await handleServerStreaming(client, fullMethod, requestBytes, metadata, deadline);
    }

    if (methodType === "BIDI_STREAMING") {
      log.warn("[grpc-request] BIDI_STREAMING not implemented, using unary");
    }

    const requestBytes = Buffer.from(req.requestBase64 || "", "base64");
    return await handleUnary(client, fullMethod, requestBytes, metadata, deadline);
  } finally {
    clearActive();
  }
}

/** Client-streaming gRPC call: multiple request messages, single response */
function handleClientStreaming(
  client: grpc.Client,
  fullMethod: string,
  requestBuffers: Buffer[],
  metadata: grpc.Metadata,
  deadline: Date
): Promise<GrpcInvokeResponse> {
  return new Promise<GrpcInvokeResponse>((resolve) => {
    const networkStart = performance.now();

    const stream = client.makeClientStreamRequest(
      fullMethod,
      (buf: Buffer) => buf,
      (buf: Buffer) => Buffer.from(buf),
      metadata,
      { deadline },
      (err: grpc.ServiceError | null, response?: Buffer) => {
        const networkDurationMs = Math.round(performance.now() - networkStart);
        client.close();

        if (err) {
          log.warn(
            `[grpc-request] Client stream error: code=${err.code} message=${err.message}`
          );
          resolve({
            grpcStatus: err.code ?? grpc.status.UNKNOWN,
            grpcMessage: err.details || err.message || "Unknown gRPC error",
            responseBase64: "",
            networkDurationMs,
          });
          return;
        }

        const responseBase64 = response
          ? Buffer.from(response).toString("base64")
          : "";

        resolve({
          grpcStatus: grpc.status.OK,
          grpcMessage: "",
          responseBase64,
          networkDurationMs,
        });
      }
    );

    for (const buf of requestBuffers) {
      stream.write(buf);
    }
    stream.end();
  });
}

/** Unary gRPC call */
function handleUnary(
  client: grpc.Client,
  fullMethod: string,
  requestBytes: Buffer,
  metadata: grpc.Metadata,
  deadline: Date
): Promise<GrpcInvokeResponse> {
  return new Promise<GrpcInvokeResponse>((resolve) => {
    const networkStart = performance.now();

    client.makeUnaryRequest(
      fullMethod,
      (buf: Buffer) => buf,
      (buf: Buffer) => Buffer.from(buf),
      requestBytes,
      metadata,
      { deadline },
      (err: grpc.ServiceError | null, response?: Buffer) => {
        const networkDurationMs = Math.round(performance.now() - networkStart);
        client.close();

        if (err) {
          log.warn(
            `[grpc-request] gRPC error: code=${err.code} message=${err.message}`
          );
          resolve({
            grpcStatus: err.code ?? grpc.status.UNKNOWN,
            grpcMessage: err.details || err.message || "Unknown gRPC error",
            responseBase64: "",
            networkDurationMs,
          });
          return;
        }

        const responseBase64 = response
          ? Buffer.from(response).toString("base64")
          : "";

        resolve({
          grpcStatus: grpc.status.OK,
          grpcMessage: "",
          responseBase64,
          networkDurationMs,
        });
      }
    );
  });
}

/** Server-streaming gRPC call: collects all streamed messages */
function handleServerStreaming(
  client: grpc.Client,
  fullMethod: string,
  requestBytes: Buffer,
  metadata: grpc.Metadata,
  deadline: Date
): Promise<GrpcInvokeResponse> {
  return new Promise<GrpcInvokeResponse>((resolve) => {
    const networkStart = performance.now();
    const streamMessages: string[] = [];

    const stream = client.makeServerStreamRequest(
      fullMethod,
      (buf: Buffer) => buf,
      (buf: Buffer) => Buffer.from(buf),
      requestBytes,
      metadata,
      { deadline }
    );

    stream.on("data", (chunk: Buffer) => {
      streamMessages.push(Buffer.from(chunk).toString("base64"));
    });

    stream.on("error", (err: grpc.ServiceError) => {
      const networkDurationMs = Math.round(performance.now() - networkStart);
      client.close();

      if (streamMessages.length > 0) {
        log.warn(
          `[grpc-request] Server stream error after ${streamMessages.length} messages: code=${err.code} message=${err.message}`
        );
        resolve({
          grpcStatus: err.code ?? grpc.status.UNKNOWN,
          grpcMessage: err.details || err.message || "Stream error",
          responseBase64: streamMessages[streamMessages.length - 1],
          streamResponsesBase64: streamMessages,
          networkDurationMs,
        });
      } else {
        log.warn(
          `[grpc-request] Server stream error: code=${err.code} message=${err.message}`
        );
        resolve({
          grpcStatus: err.code ?? grpc.status.UNKNOWN,
          grpcMessage: err.details || err.message || "Unknown gRPC error",
          responseBase64: "",
          networkDurationMs,
        });
      }
    });

    stream.on("end", () => {
      const networkDurationMs = Math.round(performance.now() - networkStart);
      client.close();

      log.info(
        `[grpc-request] Server stream completed: ${streamMessages.length} messages`
      );

      resolve({
        grpcStatus: grpc.status.OK,
        grpcMessage: "",
        responseBase64:
          streamMessages.length > 0
            ? streamMessages[streamMessages.length - 1]
            : "",
        streamResponsesBase64: streamMessages,
        networkDurationMs,
      });
    });
  });
}
