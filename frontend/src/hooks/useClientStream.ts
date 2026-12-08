import { useState, useCallback, useEffect, useRef } from "react";
import type { BodyField, RunResponse } from "../lib/types";
import {
  openClientStream,
  sendStreamMessage,
  endClientStream,
  cancelClientStream,
} from "../lib/api";
import { getGrpcStatusName } from "../lib/grpc-status";

export type StreamStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "streaming"
  | "write_ended"
  | "ended"
  | "error";

export type MessageStatus = "draft" | "queued" | "sending" | "sent" | "error";

export interface StreamMessage {
  id: string;
  tabIndex: number;
  content: BodyField[];
  status: MessageStatus;
  sentAt: number | null;
  sendCount: number;
  sendDurationMs: number | null;
  error: string | null;
  streamPosition: number | null;
}

export type TimelineEntryType =
  | "stream_opened"
  | "message_sent"
  | "message_resent"
  | "stream_ended"
  | "response_received"
  | "error";

export interface TimelineEntry {
  id: string;
  timestamp: Date;
  type: TimelineEntryType;
  messageId: string | null;
  description: string;
  metadata: Record<string, unknown>;
}

export interface StreamState {
  status: StreamStatus;
  streamId: string | null;
  startTime: Date | null;
  endTime: Date | null;
  messagesSent: number;
  error: { code: string; message: string; grpcCode?: number } | null;
}

function nextId(): string {
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export interface UseClientStreamOptions {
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

export interface UseClientStreamReturn {
  streamState: StreamState;
  messages: StreamMessage[];
  timeline: TimelineEntry[];
  startStream: () => Promise<void>;
  sendMessage: (tabIndex: number) => Promise<void>;
  endStream: () => Promise<RunResponse | undefined>;
  cancelStream: () => Promise<void>;
  sendAllBatch: () => Promise<RunResponse | undefined>;
  updateMessageContent: (idx: number, fields: BodyField[]) => void;
  setMessagesFromBodies: (bodies: BodyField[][]) => void;
  getBodiesForRequest: () => BodyField[][];
}

export function useClientStream(
  opts: UseClientStreamOptions
): UseClientStreamReturn {
  const [streamState, setStreamState] = useState<StreamState>({
    status: "idle",
    streamId: null,
    startTime: null,
    endTime: null,
    messagesSent: 0,
    error: null,
  });
  const [messages, setMessages] = useState<StreamMessage[]>(() => [
    { id: nextId(), tabIndex: 0, content: [], status: "draft", sentAt: null, sendCount: 0, sendDurationMs: null, error: null, streamPosition: null },
  ]);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const messagesSentRef = useRef(0);
  const streamIdRef = useRef<string | null>(null);
  const startGuardRef = useRef(false);
  const streamOwnerRequestIdRef = useRef<string | null>(null);

  // Cancel stream when requestId changes (user switched request) so we don't leave a hanging connection
  const requestIdRef = useRef(opts.requestId);
  useEffect(() => {
    if (requestIdRef.current !== opts.requestId) {
      requestIdRef.current = opts.requestId;
      setTimeline([]);
      if (streamIdRef.current) {
        streamOwnerRequestIdRef.current = null;
        cancelClientStream(streamIdRef.current).catch(() => {});
        streamIdRef.current = null;
        setStreamState((s) => ({ ...s, status: "idle", streamId: null, startTime: null, endTime: null, messagesSent: 0, error: null }));
      }
    }
  }, [opts.requestId]);

  const addTimelineEntry = useCallback(
    (type: TimelineEntryType, messageId: string | null, description: string, metadata: Record<string, unknown> = {}) => {
      if (streamOwnerRequestIdRef.current !== requestIdRef.current) return;
      setTimeline((prev) => [
        { id: nextId(), timestamp: new Date(), type, messageId, description, metadata },
        ...prev,
      ]);
    },
    []
  );

  // Desktop: when the stream fails (e.g. connection refused), main process sends dh:grpc-client-stream-error
  useEffect(() => {
    const unsubscribe = window.dh?.onClientStreamError?.((data: { streamId: string; code: number; message: string }) => {
      if (data.streamId !== streamIdRef.current) return;
      const codeStr = getGrpcStatusName(data.code);
      setStreamState((s) => ({
        ...s,
        status: "error",
        error: { code: codeStr, message: data.message, grpcCode: data.code },
      }));
      addTimelineEntry("error", null, data.message, { grpcCode: data.code });
    });
    return () => unsubscribe?.();
  }, [addTimelineEntry]);

  const updateMessageContent = useCallback((idx: number, fields: BodyField[]) => {
    setMessages((prev) => {
      const next = [...prev];
      if (idx >= 0 && idx < next.length) {
        next[idx] = { ...next[idx], content: fields };
      }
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
    // Reset message statuses so new stream shows "Send this message" / "Send all" and no tick on tabs
    setMessages((prev) =>
      prev.map((m) => ({
        ...m,
        status: "draft" as MessageStatus,
        sentAt: null,
        sendCount: 0,
        sendDurationMs: null,
        error: null,
        streamPosition: null,
      }))
    );
    try {
      const { streamId } = await openClientStream({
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
      setStreamState({
        status: "connected",
        streamId,
        startTime: new Date(),
        endTime: null,
        messagesSent: 0,
        error: null,
      });
      addTimelineEntry("stream_opened", null, "Stream opened", { streamId });
    } catch (err: any) {
      startGuardRef.current = false;
      setStreamState((s) => ({
        ...s,
        status: "error",
        error: { code: "CONNECT", message: err?.message || "Failed to open stream" },
      }));
      addTimelineEntry("error", null, err?.message || "Failed to open stream", {});
    }
  }, [streamState.status, opts.resolvedUrl, opts.resolvedHeaders, opts.requestId, opts.timeoutSeconds, opts.beforeConnect, addTimelineEntry]);

  const sendMessage = useCallback(
    async (tabIndex: number) => {
      const streamId = streamIdRef.current ?? streamState.streamId;
      const canSend = streamId && (streamState.status === "connected" || streamState.status === "streaming" || streamIdRef.current);
      if (!canSend) return;
      const msg = messages[tabIndex];
      if (!msg || msg.status === "sending") return;

      setMessages((prev) => {
        const next = [...prev];
        if (next[tabIndex]) next[tabIndex] = { ...next[tabIndex], status: "sending" };
        return next;
      });
      const start = performance.now();
      try {
        const result = await sendStreamMessage(
          streamId,
          opts.protoMessage,
          msg.content,
          opts.errorResponseType,
          opts.collectionId
        );
        const sendDurationMs = Math.round(performance.now() - start);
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
            next[tabIndex] = {
              ...m,
              status: "sent",
              sentAt: result.sentAt,
              sendCount: m.sendCount + 1,
              sendDurationMs,
              error: null,
              streamPosition: position,
            };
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
        addTimelineEntry("message_sent", msg.id, "Message sent", { tabIndex, sendDurationMs, sentContent });
      } catch (err: any) {
        const errMsg = err?.message || "Send failed";
        setMessages((prev) => {
          const next = [...prev];
          if (next[tabIndex]) next[tabIndex] = { ...next[tabIndex], status: "error", error: errMsg };
          return next;
        });
        addTimelineEntry("error", msg.id, errMsg, { tabIndex });
        // If send failed because stream is not writable (e.g. connection refused), show status in response header
        if (typeof errMsg === "string" && (errMsg.includes("not writable") || errMsg.includes("grpc-stream-send"))) {
          setStreamState((s) => ({ ...s, status: "error", error: { code: "STREAM", message: errMsg } }));
        }
      }
    },
    [streamState.streamId, streamState.status, streamState.messagesSent, messages, opts.protoMessage, opts.errorResponseType, opts.collectionId, addTimelineEntry]
  );

  const endStream = useCallback(async () => {
    const streamId = streamIdRef.current ?? streamState.streamId;
    if (!streamId || streamState.status === "idle" || streamState.status === "ended") return;

    try {
      const runRes = await endClientStream(streamId, opts.responseType, opts.errorResponseType || "", opts.collectionId);
      setStreamState((s) => ({ ...s, status: "ended", endTime: new Date() }));
      addTimelineEntry("stream_ended", null, "Stream ended", { messagesSent: streamState.messagesSent });
      addTimelineEntry("response_received", null, "Response received", { status: runRes.status });
      streamIdRef.current = null;
      setStreamState((s) => ({ ...s, streamId: null, status: "idle", startTime: null, endTime: null, messagesSent: 0, error: null }));
      return runRes as any;
    } catch (err: any) {
      setStreamState((s) => ({
        ...s,
        streamId: null,
        status: "error",
        error: { code: "END", message: err?.message || "Failed to end stream" },
      }));
      addTimelineEntry("error", null, err?.message || "Failed to end stream", {});
      throw err;
    }
  }, [streamState.streamId, streamState.status, streamState.messagesSent, opts.responseType, opts.errorResponseType, opts.collectionId, addTimelineEntry]);

  const cancelStream = useCallback(async () => {
    const streamId = streamIdRef.current ?? streamState.streamId;
    if (!streamId) return;
    streamIdRef.current = null;
    try {
      await cancelClientStream(streamId);
      addTimelineEntry("stream_ended", null, "Stream cancelled", {});
    } catch (_) {}
    setStreamState({ status: "idle", streamId: null, startTime: null, endTime: null, messagesSent: 0, error: null });
  }, [streamState.streamId, addTimelineEntry]);

  const sendAllBatch = useCallback(async (): Promise<RunResponse | undefined> => {
    if (streamState.status !== "idle") return undefined;
    await startStream();
    if (!streamIdRef.current) return undefined;
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (m.status === "draft" || m.status === "queued" || m.status === "error") {
        await sendMessage(i);
      }
    }
    return endStream();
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
        status: "draft" as MessageStatus,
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
