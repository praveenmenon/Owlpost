import React, { useRef, useEffect } from "react";
import clsx from "clsx";

export interface ServerStreamResponseEntry {
  index: number;
  timestamp: Date;
  decoded: string;
  /** Raw protobuf bytes as base64 (for Raw Proto Output tab) */
  rawBase64?: string;
}

interface ServerStreamResponseTimelineProps {
  entries: ServerStreamResponseEntry[];
  status: "idle" | "streaming" | "ended" | "cancelled" | "error";
  errorMessage?: string | null;
  className?: string;
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export const ServerStreamResponseTimeline: React.FC<ServerStreamResponseTimelineProps> = ({
  entries,
  status,
  errorMessage,
  className,
}) => {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (entries.length > 0) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [entries.length]);

  return (
    <div className={clsx("border border-border rounded-md bg-card overflow-hidden", className)}>
      <div className="px-2 py-1.5 border-b border-border flex items-center justify-between">
        <span className="text-sm font-medium text-fg">Response timeline</span>
        <span className="text-xs text-muted">
          {status === "streaming" && "Receiving…"}
          {status === "ended" && `${entries.length} message(s)`}
          {status === "cancelled" && "Cancelled"}
          {status === "error" && "Error"}
        </span>
      </div>
      <div className="max-h-[240px] overflow-y-auto custom-scrollbar p-2">
        {entries.length === 0 && status === "idle" && (
          <div className="text-sm text-muted py-2">Click &quot;Send Request&quot; to start the stream.</div>
        )}
        {entries.length === 0 && status === "streaming" && (
          <div className="text-sm text-muted py-2">Waiting for first response…</div>
        )}
        {entries.map((entry) => (
          <div
            key={entry.index}
            className="py-2 border-b border-border/50 last:border-0"
          >
            <div className="text-xs text-muted tabular-nums mb-1">
              #{entry.index + 1} · {formatTime(entry.timestamp)}
            </div>
            <pre className="text-xs font-mono bg-muted/30 rounded-sm p-2 overflow-x-auto whitespace-pre-wrap wrap-break-word">
              {entry.decoded}
            </pre>
          </div>
        ))}
        {errorMessage && (
          <div className="text-sm text-destructive py-2" role="alert">
            {errorMessage}
          </div>
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
};
