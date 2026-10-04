import React, { useState, useEffect, useRef } from "react";
import clsx from "clsx";
import { ChevronDown, ChevronRight, MonitorPlay, ArrowUpRight, MonitorX, ArrowDownLeft, AlertCircle } from "lucide-react";
import type { UnifiedTimelineEntry, UnifiedTimelineEntryType } from "../hooks/useBidiStream";

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function iconForType(type: UnifiedTimelineEntryType) {
  switch (type) {
    case "stream_opened":
      return <MonitorPlay className="h-4 w-4 text-muted flex-shrink-0" />;
    case "message_sent":
    case "message_resent":
      return <span title="Message sent"><ArrowUpRight className="h-4 w-4 text-emerald-500 flex-shrink-0" /></span>;
    case "server_received":
      return <span title="Server received"><ArrowDownLeft className="h-4 w-4 text-amber-500 flex-shrink-0" /></span>;
    case "stream_ended":
      return <MonitorX className="h-4 w-4 text-muted flex-shrink-0" />;
    case "error":
      return <AlertCircle className="h-4 w-4 text-destructive flex-shrink-0" />;
    default:
      return null;
  }
}

interface UnifiedStreamTimelineProps {
  entries: UnifiedTimelineEntry[];
  onSelectMessage?: (messageId: string) => void;
  defaultCollapsed?: boolean;
  className?: string;
}

export const UnifiedStreamTimeline: React.FC<UnifiedStreamTimelineProps> = ({
  entries,
  onSelectMessage,
  defaultCollapsed = true,
  className,
}) => {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const topRef = useRef<HTMLDivElement>(null);
  const sorted = [...entries].sort((a, b) => b.timestamp - a.timestamp);

  useEffect(() => {
    if (!collapsed && entries.length > 0) {
      topRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [entries.length, collapsed]);

  const hasActivity = entries.length > 0;

  return (
    <div className={clsx("border border-border rounded-md bg-card overflow-hidden", className)}>
      <button
        type="button"
        onClick={() => setCollapsed((c) => !c)}
        className="w-full flex items-center gap-2 px-2 py-1.5 text-left text-sm font-medium text-fg hover:bg-muted/50 transition-colors"
      >
        {collapsed ? (
          <ChevronRight className="h-4 w-4 text-muted flex-shrink-0" />
        ) : (
          <ChevronDown className="h-4 w-4 text-muted flex-shrink-0" />
        )}
        <span className="truncate">Unified timeline (► sent, ◄ received)</span>
        {hasActivity && (
          <span className="text-xs text-muted ml-1">({entries.length})</span>
        )}
      </button>
      {!collapsed && (
        <div className="max-h-[200px] overflow-y-auto border-t border-border custom-scrollbar">
          {sorted.length === 0 ? (
            <div className="px-2 py-3 text-sm text-muted">No activity yet.</div>
          ) : (
            <ul className="py-1 px-1">
              <div ref={topRef} />
              {sorted.map((entry) => (
                <li key={entry.id} className="flex items-start gap-2 py-1.5 px-1.5 rounded-sm hover:bg-muted/30">
                  {iconForType(entry.type)}
                  <div className="min-w-0 flex-1">
                    <span className="text-xs text-muted tabular-nums mr-2">
                      {formatTime(entry.timestamp)}
                    </span>
                    {entry.messageId && onSelectMessage ? (
                      <button
                        type="button"
                        onClick={() => onSelectMessage(entry.messageId!)}
                        className="text-sm text-fg hover:underline text-left"
                      >
                        {entry.description}
                      </button>
                    ) : (
                      <span className="text-sm text-fg">{entry.description}</span>
                    )}
                    {entry.type === "server_received" && (() => {
                      const decoded = entry.metadata?.decoded;
                      if (decoded == null) return null;
                      const s = String(decoded);
                      return (
                        <pre className="mt-1 text-xs font-mono bg-muted/30 rounded-sm p-1.5 overflow-x-auto whitespace-pre-wrap wrap-break-word max-h-24 overflow-y-auto">
                          {s.slice(0, 500)}
                          {s.length > 500 ? "…" : ""}
                        </pre>
                      );
                    })()}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
