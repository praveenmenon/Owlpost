import { useState, useCallback, useEffect, useRef } from "react";
import type { BodyField } from "../lib/types";
import {
  openBidiStream,
  sendBidiStreamMessage,
  endBidiStream,
  cancelBidiStream,
  decodeProtobufChunk,
} from "../lib/api";
import { getGrpcStatusName } from "../lib/grpc-status";

export type BidiStreamStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "streaming"
  | "write_ended"
  | "ended"
  | "error";

export type BidiMessageStatus = "draft" | "queued" | "sending" | "sent" | "error";

export interface BidiStreamMessage {
  id: string;
  tabIndex: number;
  content: BodyField[];
  status: BidiMessageStatus;
  sentAt: number | null;
  sendCount: number;
  sendDurationMs: number | null;
  error: string | null;
  streamPosition: number | null;
}

export type UnifiedTimelineEntryType =
  | "stream_opened"
  | "message_sent"
  | "message_resent"
  | "server_received"
  | "stream_ended"
  | "error";

export interface UnifiedTimelineEntry {
  id: string;
  timestamp: number;
  type: UnifiedTimelineEntryType;
  messageId: string | null;
  description: string;
  metadata: Record<string, unknown>;
}

export interface BidiStreamState {
  status: BidiStreamStatus;
  streamId: string | null;
  startTime: Date | null;
  endTime: Date | null;
  messagesSent: number;
  error: { code: string; message: string; grpcCode?: number } | null;
}

function nextId(): string {
  return `bidi-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export interface UseBidiStreamOptions {
  protoMessage: string;
  responseType: string;
  errorResponseType: string;
  resolvedUrl: string;
  resolvedHeaders: Record<string, string>;
  requestId: string;
  timeoutSeconds?: number;
  collectionId?: string;
  /** Return false to abort connecting (e.g. imported-host trust prompt cancelled). */
  beforeConnect?: () => Promise<boolean>;
}

export interface UseBidiStreamReturn {
  streamState: BidiStreamState;
  messages: BidiStreamMessage[];
  /** Unified timeline (client sent + server received), newest first when sorted by timestamp desc */
  timeline: UnifiedTimelineEntry[];
  startStream: () => Promise<void>;
  sendMessage: (tabIndex: number) => Promise<void>;
  endStream: () => Promise<void>;
  cancelStream: () => Promise<void>;
  sendAllBatch: () => Promise<void>;
  updateMessageContent: (idx: number, fields: BodyField[]) => void;
  setMessagesFromBodies: (bodies: BodyField[][]) => void;
  getBodiesForRequest: () => BodyField[][];
}

export function useBidiStream(opts: UseBidiStreamOptions): UseBidiStreamReturn {
  const [streamState, setStreamState] = useState<BidiStreamState>({
    status: "idle",
    streamId: null,
    startTime: null,
    endTime: null,
    messagesSent: 0,
    error: null,
  });
  const [messages, setMessages] = useState<BidiStreamMessage[]>(() => [
    { id: nextId(), tabIndex: 0, content: [], status: "draft", sentAt: null, sendCount: 0, sendDurationMs: null, error: null, streamPosition: null },
  ]);
  const [timeline, setTimeline] = useState<UnifiedTimelineEntry[]>([]);
  const messagesSentRef = useRef(0);
  const streamIdRef = useRef<string | null>(null);
  const startGuardRef = useRef(false);
  const unsubscribeRef = useRef<(() => void)[]>([]);
  const streamOwnerRequestIdRef = useRef<string | null>(null);

  const requestIdRef = useRef(opts.requestId);
  useEffect(() => {
    if (requestIdRef.current !== opts.requestId) {
      requestIdRef.current = opts.requestId;
      setTimeline([]);
      if (streamIdRef.current) {
        streamOwnerRequestIdRef.current = null;
        unsubscribeRef.current.forEach((un) => un());
        unsubscribeRef.current = [];
        cancelBidiStream(streamIdRef.current).catch(() => {});
        streamIdRef.current = null;
        setStreamState((s) => ({ ...s, status: "idle", streamId: null, startTime: null, endTime: null, messagesSent: 0, error: null }));
      }
    }
  }, [opts.requestId]);

  const addTimelineEntry = useCallback(
    (type: UnifiedTimelineEntryType, messageId: string | null, description: string, metadata: Record<string, unknown> = {}) => {
      if (streamOwnerRequestIdRef.current !== requestIdRef.current) return;
      setTimeline((prev) => [
        { id: nextId(), timestamp: Date.now(), type, messageId, description, metadata },
        ...prev,
      ]);
    },
    []
  );

  const updateMessageContent = useCallback((idx: number, fields: BodyField[]) => {
    setMessages((prev) => {
      const next = [...prev];
      if (idx >= 0 && idx < next.length) next[idx] = { ...next[idx], content: fields };
      return next;
    });
  }, []);

  const startStream = useCallback(async () => {
    const canStart = streamState.status === "idle" || streamState.status === "error" || streamState.status === "ended";
    if (!canStart || startGuardRef.current) return;
    startGuardRef.current = true;
    setStreamState((s) => ({ ...s, status: "connecting", error: null }));
    if (opts.beforeConnect) {
      const ok = await opts.beforeConnect();
      if (!ok) {
        startGuardRef.current = false;
        setStreamState((s) => ({ ...s, status: "idle", error: null }));
        return;
      }
    }
    setTimeline([]);
    setMessages((prev) =>
      prev.map((m) => ({
        ...m,
        status: "draft" as BidiMessageStatus,
        sentAt: null,
        sendCount: 0,
        sendDurationMs: null,
        error: null,
        streamPosition: null,
      }))
    );
    try {
      const { streamId } = await openBidiStream({
        resolvedUrl: opts.resolvedUrl,
        resolvedHeaders: opts.resolvedHeaders,
        requestId: opts.requestId,
        timeoutSeconds: opts.timeoutSeconds,
        collectionId: opts.collectionId,
      });
      messagesSentRef.current = 0;
      streamIdRef.current = streamId;
      streamOwnerRequestIdRef.current = opts.requestId;
      startGuardRef.current = false;
      setStreamState({ status: "connected", streamId, startTime: new Date(), endTime: null, messagesSent: 0, error: null });
      addTimelineEntry("stream_opened", null, "Stream opened", { streamId });

      const responseTypeForDecode = opts.responseType;
      const errResponseType = opts.errorResponseType || "";

      const unChunk = window.dh!.onBidiStreamChunk(async (data: { streamId: string; chunkBase64: string; index: number }) => {
        if (data.streamId !== streamId) return;
        try {
          const dec = await decodeProtobufChunk({
            responseType: responseTypeForDecode,
            errorResponseType: errResponseType,
            bodyBase64: data.chunkBase64,
            status: 200,
            collectionId: opts.collectionId,
          });
          addTimelineEntry("server_received", null, "Response received", { index: data.index, decoded: dec.decoded || "", rawBase64: data.chunkBase64 });
        } catch (e) {
          addTimelineEntry("server_received", null, `Decode error: ${String(e)}`, { index: data.index, decoded: String(e), rawBase64: data.chunkBase64 });
        }
      });
      const unEnd = window.dh!.onBidiStreamEnd((data: { streamId: string }) => {
        if (data.streamId !== streamId) return;
        unsubscribeRef.current.forEach((un) => un());
        unsubscribeRef.current = [];
        streamIdRef.current = null;
        setStreamState((s) => ({ ...s, status: "ended", endTime: new Date(), streamId: null }));
        addTimelineEntry("stream_ended", null, "Stream ended", { messagesSent: messagesSentRef.current });
      });
      const unError = window.dh!.onBidiStreamError((data: { streamId: string; code: number; message: string }) => {
        if (data.streamId !== streamId) return;
        unsubscribeRef.current.forEach((un) => un());
        unsubscribeRef.current = [];
        streamIdRef.current = null;
        const codeStr = getGrpcStatusName(data.code);
        setStreamState((s) => ({ ...s, status: "error", error: { code: codeStr, message: data.message, grpcCode: data.code }, streamId: null }));
        addTimelineEntry("error", null, data.message, { grpcCode: data.code });
      });
      unsubscribeRef.current = [unChunk, unEnd, unError];
    } catch (err: unknown) {
      startGuardRef.current = false;
      const message = err instanceof Error ? err.message : "Failed to open stream";
      setStreamState((s) => ({ ...s, status: "error", error: { code: "CONNECT", message } }));
      addTimelineEntry("error", null, message, {});
    }
  }, [streamState.status, opts.resolvedUrl, opts.resolvedHeaders, opts.requestId, opts.timeoutSeconds, opts.responseType, opts.errorResponseType, opts.collectionId, opts.beforeConnect, addTimelineEntry]);

  const sendMessage = useCallback(
    async (tabIndex: number) => {
      const streamId = streamIdRef.current ?? streamState.streamId;
      if (!streamId || (streamState.status !== "connected" && streamState.status !== "streaming" && streamState.status !== "write_ended")) return;
      const msg = messages[tabIndex];
      if (!msg || msg.status === "sending") return;

      setMessages((prev) => {
        const next = [...prev];
        if (next[tabIndex]) next[tabIndex] = { ...next[tabIndex], status: "sending" };
        return next;
      });
      const start = performance.now();
      try {
        const result = await sendBidiStreamMessage(streamId, opts.protoMessage, msg.content, opts.errorResponseType, opts.collectionId);
        const sendDurationMs = Math.round(performance.now() - start);
        const requestBase64 = result.requestBase64 ?? "";
        if (!result.ok) {
          setMessages((prev) => {
            const next = [...prev];
            if (next[tabIndex]) next[tabIndex] = { ...next[tabIndex], status: "error", error: result.error || "Send failed" };
            return next;
          });
          addTimelineEntry("error", msg.id, result.error || "Send failed", { tabIndex });
          return;
        }
        messagesSentRef.current += 1;
        const position = messagesSentRef.current;
        setStreamState((s) => ({ ...s, status: "streaming", messagesSent: s.messagesSent + 1 }));
        setMessages((prev) => {
          const next = [...prev];
          if (next[tabIndex]) {
            const m = next[tabIndex];
            next[tabIndex] = { ...m, status: "sent", sentAt: result.sentAt, sendCount: m.sendCount + 1, sendDurationMs, error: null, streamPosition: position };
          }
          return next;
        });
        const sentContent = (() => {
          try {
            const arr = msg.content;
            if (Array.isArray(arr) && arr.every((f) => f && typeof f === "object" && "path" in f)) {
              const obj: Record<string, unknown> = {};
              for (const f of arr as { path: string; value: unknown }[]) {
                obj[f.path] = f.value;
              }
              return JSON.stringify(obj);
            }
            return JSON.stringify(msg.content);
          } catch {
            return JSON.stringify(msg.content);
          }
        })();
        addTimelineEntry("message_sent", msg.id, "Message sent", { tabIndex, sendDurationMs, sentContent, requestBase64 });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Send failed";
        setMessages((prev) => {
          const next = [...prev];
          if (next[tabIndex]) next[tabIndex] = { ...next[tabIndex], status: "error", error: message };
          return next;
        });
        addTimelineEntry("error", msg.id, message, { tabIndex });
      }
    },
    [streamState.streamId, streamState.status, messages, opts.protoMessage, opts.errorResponseType, opts.collectionId, addTimelineEntry]
  );

  const endStream = useCallback(async () => {
    const streamId = streamIdRef.current ?? streamState.streamId;
    if (!streamId || streamState.status === "idle" || streamState.status === "ended") return;
    setStreamState((s) => ({ ...s, status: "write_ended", endTime: new Date() }));
    try {
      await endBidiStream(streamId);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to end stream";
      setStreamState((s) => ({ ...s, status: "error", error: { code: "END", message } }));
      addTimelineEntry("error", null, message, {});
    }
  }, [streamState.streamId, streamState.status, streamState.messagesSent, addTimelineEntry]);

  const cancelStream = useCallback(async () => {
    const streamId = streamIdRef.current ?? streamState.streamId;
    if (!streamId) return;
    unsubscribeRef.current.forEach((un) => un());
    unsubscribeRef.current = [];
    streamIdRef.current = null;
    try {
      await cancelBidiStream(streamId);
      addTimelineEntry("stream_ended", null, "Stream cancelled", {});
    } catch (_) {}
    setStreamState({ status: "idle", streamId: null, startTime: null, endTime: null, messagesSent: 0, error: null });
  }, [streamState.streamId, addTimelineEntry]);

  const sendAllBatch = useCallback(async () => {
    if (streamState.status !== "idle") return;
    await startStream();
    if (!streamIdRef.current) return;
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m.status === "draft" || m.status === "queued" || m.status === "error") await sendMessage(i);
    }
    await endStream();
  }, [streamState.status, messages, startStream, sendMessage, endStream]);

  const setMessagesFromBodies = useCallback((bodies: BodyField[][]) => {
    if (bodies.length === 0) {
      setMessages([{ id: nextId(), tabIndex: 0, content: [], status: "draft", sentAt: null, sendCount: 0, sendDurationMs: null, error: null, streamPosition: null }]);
      return;
    }
    setMessages(
      bodies.map((content, i) => ({
        id: nextId(),
        tabIndex: i,
        content,
        status: "draft" as BidiMessageStatus,
        sentAt: null,
        sendCount: 0,
        sendDurationMs: null,
        error: null,
        streamPosition: null,
      }))
    );
  }, []);

  const getBodiesForRequest = useCallback(() => messages.map((m) => m.content), [messages]);

  return {
    streamState,
    messages,
    timeline,
    startStream,
    sendMessage,
    endStream,
    cancelStream,
    sendAllBatch,
    updateMessageContent,
    setMessagesFromBodies,
    getBodiesForRequest,
  };
}
