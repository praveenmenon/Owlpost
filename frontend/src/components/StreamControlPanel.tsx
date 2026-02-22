import React, { useState, useEffect } from "react";
import clsx from "clsx";
import type { StreamState, StreamMessage } from "../hooks/useClientStream";

interface StreamControlPanelProps {
  streamState: StreamState;
  messages: StreamMessage[];
  onStartStream: () => void;
  onEndStream: () => void;
  onCancelStream: () => void;
  onSendAll?: () => void;
  isEnding?: boolean;
  isSendingAll?: boolean;
  /** When true, Start/End are in the header; only show status line + Cancel + Send all link */
  primaryActionsInHeader?: boolean;
  className?: string;
}

function formatElapsed(ms: number): string {
  const sec = Math.floor(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}:${s.toString().padStart(2, "0")}` : `${s}s`;
}

export const StreamControlPanel: React.FC<StreamControlPanelProps> = ({
  streamState,
  messages,
  onStartStream,
  onEndStream,
  onCancelStream,
  onSendAll,
  isEnding = false,
  isSendingAll = false,
  primaryActionsInHeader = false,
  className,
}) => {
  const [elapsedMs, setElapsedMs] = useState(0);
  const isActive =
    streamState.status === "connected" ||
    streamState.status === "streaming" ||
    streamState.status === "write_ended";

  useEffect(() => {
    if (!isActive || !streamState.startTime) {
      setElapsedMs(0);
      return;
    }
    const tick = () =>
      setElapsedMs(Date.now() - streamState.startTime!.getTime());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [isActive, streamState.startTime]);

  const sentCount = messages.filter((m) => m.status === "sent").length;
  const pendingCount = messages.filter(
    (m) => m.status === "draft" || m.status === "queued"
  ).length;
  const displaySent = streamState.messagesSent ?? sentCount;

  const statusDot = () => {
    switch (streamState.status) {
      case "connected":
      case "streaming":
        return "bg-green-500";
      case "connecting":
      case "write_ended":
      case "ended":
        return "bg-amber-500";
      case "error":
        return "bg-red-500";
      default:
        return "bg-muted";
    }
  };

  const statusLabel = () => {
    switch (streamState.status) {
      case "connecting":
        return "Connecting…";
      case "connected":
        return "Connected";
      case "streaming":
        return "Streaming";
      case "write_ended":
        return "Write ended (waiting for server)";
      case "ended":
        return "Ended";
      case "error":
        return streamState.error?.message || "Error";
      default:
        return "Idle";
    }
  };

  const collapsed = streamState.status === "idle" && !streamState.error;
  const showCompact = (collapsed && !streamState.error) || primaryActionsInHeader;
  const isError = streamState.status === "error" && streamState.error;

  return (
    <div
      className={clsx(
        "border border-border rounded-md bg-card overflow-hidden transition-all",
        showCompact && "py-1.5 px-2",
        !showCompact && "p-2",
        className
      )}
    >
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={clsx(
              "h-2 w-2 rounded-full flex-shrink-0",
              statusDot()
            )}
            aria-hidden
          />
          <span className="text-sm font-medium text-fg truncate">
            {statusLabel()}
          </span>
        </div>
        {isActive && (
          <span className="text-xs text-muted tabular-nums">
            {formatElapsed(elapsedMs)}
          </span>
        )}
        {(displaySent > 0 || pendingCount > 0) && (!showCompact || primaryActionsInHeader) && (
          <span className="text-xs text-muted">
            {displaySent} sent, {pendingCount} pending
          </span>
        )}
        {isError && (
          <p className="text-sm text-destructive mt-1 w-full" role="alert">
            {streamState.error?.message}
          </p>
        )}
        <div className="flex items-center gap-2 ml-auto flex-shrink-0">
          {!primaryActionsInHeader && streamState.status === "idle" && (
            <>
              <button
                type="button"
                onClick={onStartStream}
                className="inline-flex items-center justify-center px-3 py-1.5 text-sm font-medium rounded-md bg-accent text-accent-fg hover:opacity-90 transition-opacity"
                aria-label="Start client stream"
              >
                Start Streaming
              </button>
              {onSendAll && (
                <button
                  type="button"
                  onClick={onSendAll}
                  disabled={isSendingAll || messages.length === 0}
                  className="inline-flex items-center justify-center px-3 py-1.5 text-sm font-medium rounded-md border border-border text-fg hover:bg-muted/50 disabled:opacity-50 transition-opacity"
                >
                  {isSendingAll ? "Sending…" : "Send All Messages"}
                </button>
              )}
            </>
          )}
          {!primaryActionsInHeader &&
            (streamState.status === "connected" ||
              streamState.status === "streaming") && (
            <>
              <button
                type="button"
                onClick={onEndStream}
                disabled={isEnding}
                className="inline-flex items-center justify-center px-3 py-1.5 text-sm font-medium rounded-md bg-accent text-accent-fg hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                {isEnding ? "Ending…" : "End Stream & Get Response"}
              </button>
              <button
                type="button"
                onClick={onCancelStream}
                className="inline-flex items-center justify-center px-3 py-1.5 text-sm font-medium rounded-md border border-border text-fg hover:bg-muted/50 transition-colors"
              >
                Cancel
              </button>
            </>
          )}
          {primaryActionsInHeader &&
            (streamState.status === "connected" ||
              streamState.status === "streaming") && (
            <button
              type="button"
              onClick={onCancelStream}
              className="text-xs text-muted hover:text-fg underline transition-colors"
            >
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
