import React, { useState, useEffect, useRef } from "react";
import clsx from "clsx";
import { ChevronDown, ChevronRight, MonitorPlay, ArrowUpRight, MonitorX, ArrowDownLeft, AlertCircle } from "lucide-react";
import type { TimelineEntry, TimelineEntryType } from "../hooks/useClientStream";

function formatTime(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function iconForType(type: TimelineEntryType) {
  switch (type) {
    case "stream_opened":
      return <MonitorPlay className="h-4 w-4 text-muted flex-shrink-0" />;
    case "message_sent":
    case "message_resent":
      return <ArrowUpRight className="h-4 w-4 text-emerald-500 flex-shrink-0" />;
    case "stream_ended":
      return <MonitorX className="h-4 w-4 text-muted flex-shrink-0" />;
    case "response_received":
      return <ArrowDownLeft className="h-4 w-4 text-amber-500 flex-shrink-0" />;
    case "error":
      return <AlertCircle className="h-4 w-4 text-destructive flex-shrink-0" />;
    default:
      return null;
  }
}

interface StreamTimelineProps {
  entries: TimelineEntry[];
  onSelectMessage?: (messageId: string) => void;
  defaultCollapsed?: boolean;
  className?: string;
}

export const StreamTimeline: React.FC<StreamTimelineProps> = ({
  entries,
  onSelectMessage,
  defaultCollapsed = true,
  className,
}) => {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!collapsed && entries.length > 0) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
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
        <span className="truncate">Stream timeline</span>
        {hasActivity && (
          <span className="text-xs text-muted ml-1">({entries.length})</span>
        )}
      </button>
      {!collapsed && (
        <div className="max-h-[200px] overflow-y-auto border-t border-border custom-scrollbar">
          {entries.length === 0 ? (
            <div className="px-2 py-3 text-sm text-muted">No activity yet.</div>
          ) : (
            <ul className="py-1 px-1">
              {entries.map((entry) => (
                <li key={entry.id} className="flex items-start gap-2 py-1.5 px-1.5 rounded hover:bg-muted/30">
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
                  </div>
                </li>
              ))}
              <div ref={bottomRef} />
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
