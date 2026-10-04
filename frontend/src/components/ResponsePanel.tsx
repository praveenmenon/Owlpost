import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Copy,
  Check,
  AlertCircle,
  Clock,
  Globe,
  Braces,
  Code2,
  FileText,
  ChevronDown,
  ChevronRight,
  Minimize2,
  Maximize2,
  Type,
  Calendar,
  Search,
  ChevronUp,
  MonitorPlay,
  ArrowUpRight,
  MonitorX,
  ArrowDownLeft,
} from 'lucide-react';
import type { TimelineEntry, TimelineEntryType } from '../hooks/useClientStream';
import type { UnifiedTimelineEntry, UnifiedTimelineEntryType } from '../hooks/useBidiStream';
import { JsonViewer } from './JsonViewer';
import { EnhancedJsonViewer, type DecodedToolbarActions } from './EnhancedJsonViewer';
import { Tooltip, RichTooltip } from './Tooltip';
import { protoApi } from '../lib/api';
import { getGrpcStatusLabel, getGrpcStatusDescription, grpcCodeToHttpLike } from '../lib/grpc-status';
import type { MessageSchemaMeta, ResponseFormatTag } from '../lib/types';
import { deriveResponseViewMode } from '../lib/responseViewMode';
import clsx from 'clsx';
import { trackResponsePanelInteraction } from '../analytics';
import { loadPerRequestUiState, patchPerRequestUiState, type ResponsePanelTab } from '../lib/requestEditorUiState';

const noopToolbarReady = () => {};

function _formatClientTimelineTime(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
void _formatClientTimelineTime;

function formatBidiTimelineTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function _bidiTimelineIcon(type: UnifiedTimelineEntryType): React.ReactNode {
  switch (type) {
    case 'stream_opened':
      return <MonitorPlay className="h-4 w-4 text-muted flex-shrink-0" />;
    case 'message_sent':
    case 'message_resent':
      return <ArrowUpRight className="h-4 w-4 text-emerald-500 flex-shrink-0" />;
    case 'server_received':
      return <span title="Server received"><ArrowDownLeft className="h-4 w-4 text-amber-500 flex-shrink-0" /></span>;
    case 'stream_ended':
      return <MonitorX className="h-4 w-4 text-muted flex-shrink-0" />;
    case 'error':
      return <AlertCircle className="h-4 w-4 text-destructive flex-shrink-0" />;
    default:
      return null;
  }
}
void _bidiTimelineIcon;

function clientTimelineIcon(type: TimelineEntryType): React.ReactNode {
  switch (type) {
    case 'stream_opened':
      return <MonitorPlay className="h-4 w-4 text-muted flex-shrink-0" />;
    case 'message_sent':
    case 'message_resent':
      return <ArrowUpRight className="h-4 w-4 text-emerald-500 flex-shrink-0" />;
    case 'stream_ended':
      return <MonitorX className="h-4 w-4 text-muted flex-shrink-0" />;
    case 'response_received':
      return <ArrowDownLeft className="h-4 w-4 text-amber-500 flex-shrink-0" />;
    case 'error':
      return <AlertCircle className="h-4 w-4 text-destructive flex-shrink-0" />;
    default:
      return null;
  }
}

interface ResponseData {
  status: number;
  headers: Record<string, string>;
  decoded?: string;
  raw?: string;
  decodeError?: string;
  /** gRPC status code (0–16); when set, status badge shows gRPC code and name */
  grpcStatus?: number;
  /** gRPC status message (e.g. error details) */
  grpcMessage?: string;
}

interface TimingBreakdown {
  encodeDurationMs?: number;
  networkDurationMs?: number;
  decodeDurationMs?: number;
}

interface SizeBreakdown {
  responseHeaderBytes?: number;
  responseBodyBytes?: number;
  requestHeaderBytes?: number;
  requestBodyBytes?: number;
  isProtobuf?: boolean;
}

export interface ServerStreamEntry {
  index: number;
  timestamp: string;
  decoded: string;
  /** Raw protobuf bytes as base64 (for Raw Proto Output tab) */
  rawBase64?: string;
}

interface ResponsePanelProps {
  response: ResponseData | null;
  isLoading: boolean;
  error?: string;
  durationMs?: number;
  sizeBytes?: number;
  timings?: TimingBreakdown;
  sizes?: SizeBreakdown;
  isFlexibleHeight?: boolean; // Whether to use flexible height mode
  collapsed?: boolean;
  onCollapseChange?: (collapsed: boolean) => void;
  isSavedRequest?: boolean;
  responseType?: string; // FQN of response message type
  /** Request message type (e.g. for bidi/client stream sent entries); when set, sent messages show this type label and schema */
  requestType?: string;
  /** When set, decoded tab shows collapsible rows per message; expanded row shows only the decoded proto JSON */
  serverStreamEntries?: { entries: ServerStreamEntry[]; status: string; errorMessage?: string | null; errorCode?: number };
  /** When provided and server stream is active, called when user clicks Cancel Stream */
  onCancelServerStream?: () => void | Promise<void>;
  /** Client streaming: status + optional error for header */
  clientStreamStatus?: { status: string; errorMessage?: string | null; errorCode?: number; errorCodeName?: string };
  /** Client streaming: timeline entries + get message body JSON for copy (by messageId) */
  clientStreamTimeline?: { entries: TimelineEntry[]; getMessageBody: (messageId: string) => string };
  /** Bidi streaming: unified timeline (sent + received) for Stream timeline tab */
  bidiStreamTimeline?: { entries: UnifiedTimelineEntry[]; getMessageBody: (messageId: string) => string };
  /** When this changes (e.g. switching request), decoded response search is reset so search is scoped per request */
  requestKey?: string | null;
  /** When set, schema fetches (response/request and nested) use this collection so backend loads collection protos */
  collectionId?: string | null;
  isGrpcRequest?: boolean;
}

/** Convert flat path-key object (e.g. {"paymentMethod.paymentMethodID": "x"}) to nested (e.g. { paymentMethod: { paymentMethodID: "x" } }) */
function flatPathObjectToNested(flat: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(flat)) {
    if (path.indexOf('.') === -1) {
      result[path] = value;
      continue;
    }
    const parts = path.split('.');
    let current: Record<string, unknown> = result;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i]!;
      const next = current[key];
      if (next === undefined || next === null || typeof next !== 'object' || Array.isArray(next)) {
        const nextObj: Record<string, unknown> = {};
        current[key] = nextObj;
        current = nextObj;
      } else {
        current = next as Record<string, unknown>;
      }
    }
    current[parts[parts.length - 1]!] = value;
  }
  return result;
}

/** Ensure all top-level fields from request schema exist in the object (for "Message sent" full-structure display) */
function mergeWithRequestSchema(
  data: Record<string, unknown>,
  schema: MessageSchemaMeta | null | undefined
): Record<string, unknown> {
  if (!schema?.fields?.length) return data;
  const out = { ...data };
  for (const f of schema.fields) {
    const name = f.jsonName ?? f.name;
    if (!name || name in out) continue;
    // Don't add jsonName key if data already has proto name (same logical field) — avoids duplicate messageId/message_id in "Message sent"
    const otherKey = f.jsonName && f.jsonName !== f.name ? f.name : null;
    if (otherKey && otherKey in out) continue;
    if (f.cardinality === 'repeated') out[name] = [];
    else if (f.kind === 'message' || f.messageFqmn) out[name] = {};
    else if (f.kind === 'enum' || f.enum) out[name] = '';
    else out[name] = '';
  }
  return out;
}

/** Show ms under 1s; seconds (with decimals) at 1s and above. */
function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms)) return '—';
  if (ms >= 1000) {
    const seconds = ms / 1000;
    const digits = seconds >= 10 ? 1 : 2;
    return `${seconds.toFixed(digits).replace(/\.?0+$/, '')} s`;
  }
  return `${Math.round(ms)} ms`;
}

/** Timing breakdown tooltip content with proportional bars */
const TimingTooltipContent: React.FC<{
  durationMs: number;
  timings?: TimingBreakdown;
}> = ({ durationMs, timings }) => {
  const phases: { label: string; ms: number; color: string }[] = [];
  if (timings?.encodeDurationMs && timings.encodeDurationMs > 0) {
    phases.push({ label: 'Encode body', ms: timings.encodeDurationMs, color: 'bg-muted/40' });
  }
  if (timings?.networkDurationMs != null) {
    phases.push({ label: 'Network (HTTP)', ms: timings.networkDurationMs, color: 'bg-accent' });
  }
  if (timings?.decodeDurationMs && timings.decodeDurationMs > 0) {
    phases.push({ label: 'Decode response', ms: timings.decodeDurationMs, color: 'bg-muted/40' });
  }

  const maxMs = Math.max(...phases.map(p => p.ms), 1);
  const hasBreakdown = phases.length > 0;

  return (
    <div className="min-w-[200px]">
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs font-medium text-fg">Response Time</span>
        <span className="text-xs font-mono font-semibold text-fg">{formatDurationMs(durationMs)}</span>
      </div>
      {hasBreakdown && (
        <>
          <div className="border-t border-border my-1.5" />
          <div className="space-y-1.5">
            {phases.map((phase) => (
              <div key={phase.label} className="flex items-center gap-2">
                <span className="text-[11px] text-muted w-[100px] shrink-0">{phase.label}</span>
                <div className="flex-1 h-[6px] rounded-full bg-border/30 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${phase.color}`}
                    style={{ width: `${Math.max(8, (phase.ms / maxMs) * 100)}%` }}
                  />
                </div>
                <span className="text-[11px] font-mono text-fg w-[52px] text-right shrink-0">{formatDurationMs(phase.ms)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};

/** Size breakdown tooltip content */
const SizeTooltipContent: React.FC<{
  sizeBytes: number;
  sizes?: SizeBreakdown;
  formatBytes: (bytes?: number) => string;
}> = ({ sizeBytes, sizes, formatBytes }) => {
  const hasResponseBreakdown = sizes && (sizes.responseHeaderBytes != null || sizes.responseBodyBytes != null);
  const hasRequestBreakdown = sizes && (sizes.requestHeaderBytes != null || sizes.requestBodyBytes != null);
  const bodyTypeLabel = sizes?.isProtobuf ? '(protobuf)' : '(JSON)';

  return (
    <div className="min-w-[200px]">
      {/* Response size section */}
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-fg">Response Size</span>
        <span className="text-xs font-mono font-semibold text-fg">{formatBytes(sizeBytes)}</span>
      </div>
      {hasResponseBreakdown && (
        <div className="mt-1 space-y-0.5">
          {sizes.responseHeaderBytes != null && (
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-muted pl-3">Headers</span>
              <span className="text-[11px] font-mono text-fg">{formatBytes(sizes.responseHeaderBytes)}</span>
            </div>
          )}
          {sizes.responseBodyBytes != null && (
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-muted pl-3">Body {bodyTypeLabel}</span>
              <span className="text-[11px] font-mono text-fg">{formatBytes(sizes.responseBodyBytes)}</span>
            </div>
          )}
        </div>
      )}

      {/* Request size section */}
      {hasRequestBreakdown && (
        <>
          <div className="border-t border-border my-2" />
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-fg">Request Size</span>
            <span className="text-xs font-mono font-semibold text-fg">
              {formatBytes((sizes.requestHeaderBytes || 0) + (sizes.requestBodyBytes || 0))}
            </span>
          </div>
          <div className="mt-1 space-y-0.5">
            {sizes.requestHeaderBytes != null && (
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted pl-3">Headers</span>
                <span className="text-[11px] font-mono text-fg">{formatBytes(sizes.requestHeaderBytes)}</span>
              </div>
            )}
            {sizes.requestBodyBytes != null && (
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-muted pl-3">Body {bodyTypeLabel}</span>
                <span className="text-[11px] font-mono text-fg">{formatBytes(sizes.requestBodyBytes)}</span>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

const shortcutMod = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl';

export const ResponsePanel = React.forwardRef<HTMLDivElement, ResponsePanelProps>(({
  response,
  isLoading,
  error,
  durationMs,
  sizeBytes,
  timings,
  sizes,
  isFlexibleHeight = false,
  collapsed,
  onCollapseChange,
  isSavedRequest = false,
  responseType,
  serverStreamEntries,
  onCancelServerStream,
  clientStreamStatus,
  clientStreamTimeline,
  bidiStreamTimeline,
  requestKey,
  requestType,
  collectionId,
  isGrpcRequest,
}, ref) => {
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'decoded' | 'rawProto'>('decoded');
  const [internalCollapsed, setInternalCollapsed] = useState<boolean>(false);
  const [responseSchema, setResponseSchema] = useState<MessageSchemaMeta | null>(null);
  const [requestSchema, setRequestSchema] = useState<MessageSchemaMeta | null>(null);
  const [decodedToolbarActions, setDecodedToolbarActions] = useState<DecodedToolbarActions | null>(null);
  const [serverStreamExpanded, setServerStreamExpanded] = useState<Set<number>>(new Set());
  const [serverStreamShowTypes, setServerStreamShowTypes] = useState(true);
  const [serverStreamFormatDates, setServerStreamFormatDates] = useState(true);
  const [serverStreamSearchQuery, setServerStreamSearchQuery] = useState('');
  const [responseSearchExpanded, setResponseSearchExpanded] = useState(false);
  const responseSearchInputRef = useRef<HTMLInputElement>(null);
  const [clientStreamDecodedExpanded, setClientStreamDecodedExpanded] = useState<Set<string>>(new Set());
  const [bidiDecodedExpanded, setBidiDecodedExpanded] = useState<Set<string>>(new Set());
  const hasStreamTimeline = Boolean(serverStreamEntries || clientStreamTimeline || bidiStreamTimeline);
  const responseFormatTag = useMemo((): ResponseFormatTag | null | undefined => {
    const r = response as { responseFormat?: ResponseFormatTag; __meta?: { responseFormat?: ResponseFormatTag } } | null;
    return r?.responseFormat ?? r?.__meta?.responseFormat ?? null;
  }, [response]);
  const responseViewMode = useMemo(
    () => deriveResponseViewMode({
      response,
      isGrpcRequest,
      hasStreamTimeline,
      responseFormat: responseFormatTag,
    }),
    [response, isGrpcRequest, hasStreamTimeline, responseFormatTag],
  );
  const useHttpJsonTabs = responseViewMode === 'httpJson';
  const showRawTab = !useHttpJsonTabs || Boolean(response?.raw);
  const decodedTabLabel = useHttpJsonTabs ? 'JSON Response' : 'Decoded Response';
  const rawTabLabel = useHttpJsonTabs ? 'Raw Output' : 'Raw Proto Output';
  const DecodedTabIcon = useHttpJsonTabs ? Braces : Code2;
  const RawTabIcon = useHttpJsonTabs ? FileText : Code2;

  // Reset decoded response search when switching to a different request so search is scoped per request
  useEffect(() => {
    setServerStreamSearchQuery('');
    setResponseSearchExpanded(false);
    setDecodedToolbarActions(null); // clear until new EnhancedJsonViewer registers
    if (collectionId && requestKey) {
      const storedUiState = loadPerRequestUiState(collectionId, requestKey);
      const restoredTab = storedUiState.activeResponseTab ?? 'decoded';
      const nextTab: ResponsePanelTab = restoredTab === 'rawProto' && !showRawTab ? 'decoded' : restoredTab;
      setActiveTab(nextTab);
      return;
    }
    setActiveTab('decoded');
  }, [collectionId ?? '', requestKey ?? '']);

  useEffect(() => {
    if (useHttpJsonTabs && !response?.raw && activeTab === 'rawProto') {
      setActiveTab('decoded');
      if (collectionId && requestKey) {
        patchPerRequestUiState(collectionId, requestKey, { activeResponseTab: 'decoded' });
      }
    }
  }, [useHttpJsonTabs, response?.raw, activeTab, collectionId, requestKey]);

  const _bidiDecodedEntries = useMemo((): ServerStreamEntry[] => {
    if (!bidiStreamTimeline?.entries.length) return [];
    const received = bidiStreamTimeline.entries
      .filter((e): e is typeof e & { type: 'server_received' } => e.type === 'server_received')
      .map((e) => ({
        index: (e.metadata?.index as number) ?? 0,
        timestamp: formatBidiTimelineTime(e.timestamp),
        decoded: String(e.metadata?.decoded ?? ''),
      }))
      .sort((a, b) => a.index - b.index);
    return received.map((e, i) => ({ ...e, index: i + 1 }));
  }, [bidiStreamTimeline?.entries]);
  void _bidiDecodedEntries;

  /** Bidi Decoded: unified list of stream_opened, sent, received, stream_ended in chronological order */
  interface BidiUnifiedEntry {
    kind: 'stream_opened' | 'stream_ended' | 'sent' | 'received';
    index: number;
    timestamp: string;
    content: string;
    id: string;
    description?: string;
    streamId?: string;
    messagesSent?: number;
    /** Raw proto request (base64) for sent messages; used in Raw Proto tab */
    rawRequestBase64?: string;
    /** Raw proto response (base64) for received messages; used in Raw Proto tab */
    rawResponseBase64?: string;
  }
  const bidiDecodedUnified = useMemo((): BidiUnifiedEntry[] => {
    if (!bidiStreamTimeline?.entries?.length || !bidiStreamTimeline.getMessageBody) return [];
    const relevant = bidiStreamTimeline.entries.filter(
      (e): e is UnifiedTimelineEntry =>
        e.type === 'stream_opened' ||
        e.type === 'message_sent' ||
        e.type === 'message_resent' ||
        e.type === 'server_received' ||
        e.type === 'stream_ended'
    );
    const sorted = [...relevant].sort((a, b) => a.timestamp - b.timestamp);
    return sorted.map((e, i) => {
      if (e.type === 'stream_opened') {
        return {
          kind: 'stream_opened' as const,
          index: i + 1,
          timestamp: formatBidiTimelineTime(e.timestamp),
          content: '',
          id: e.id,
          description: 'Stream opened',
          streamId: e.metadata?.streamId != null ? String(e.metadata.streamId) : undefined,
        };
      }
      if (e.type === 'stream_ended') {
        return {
          kind: 'stream_ended' as const,
          index: i + 1,
          timestamp: formatBidiTimelineTime(e.timestamp),
          content: '',
          id: e.id,
          description: 'Stream ended',
          messagesSent: e.metadata?.messagesSent != null ? Number(e.metadata.messagesSent) : undefined,
        };
      }
      if (e.type === 'server_received') {
        return {
          kind: 'received' as const,
          index: i + 1,
          timestamp: formatBidiTimelineTime(e.timestamp),
          content: String(e.metadata?.decoded ?? ''),
          id: e.id,
          rawResponseBase64: e.metadata?.rawBase64 != null ? String(e.metadata.rawBase64) : undefined,
        };
      }
      let content =
        e.metadata?.sentContent != null
          ? String(e.metadata.sentContent)
          : (e.messageId ? bidiStreamTimeline.getMessageBody(e.messageId) : '');
      if (e.metadata?.sentContent == null) {
        try {
          const parsed = JSON.parse(content);
          if (Array.isArray(parsed) && parsed.every((f) => f && typeof f === 'object' && 'path' in f)) {
            const obj: Record<string, unknown> = {};
            for (const f of parsed as { path: string; value: unknown }[]) {
              obj[f.path] = f.value;
            }
            content = JSON.stringify(obj);
          }
        } catch {
          // keep original content
        }
      }
      return {
        kind: 'sent' as const,
        index: i + 1,
        timestamp: formatBidiTimelineTime(e.timestamp),
        content,
        id: e.id,
        rawRequestBase64: e.metadata?.requestBase64 != null ? String(e.metadata.requestBase64) : undefined,
      };
    });
  }, [bidiStreamTimeline?.entries, bidiStreamTimeline?.getMessageBody]);

  useEffect(() => {
    if (responseSearchExpanded) {
      const t = setTimeout(() => responseSearchInputRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
  }, [responseSearchExpanded]);
  useEffect(() => {
    if (activeTab !== 'decoded') setResponseSearchExpanded(false);
  }, [activeTab]);

  // Cmd+F / Ctrl+F when focus is in this panel: open and focus response search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMac = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac');
      const cmd = isMac ? e.metaKey : e.ctrlKey;
      if (cmd && e.key === 'f') {
        const root = (ref as React.RefObject<HTMLDivElement | null>)?.current;
        if (root?.contains(document.activeElement)) {
          e.preventDefault();
          setResponseSearchExpanded(true);
          setTimeout(() => responseSearchInputRef.current?.focus(), 0);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [ref]);

  // Fetch proto schema when responseType changes
  useEffect(() => {
    if (responseType) {
      protoApi.getMessageSchema(responseType, collectionId ?? undefined)
        .then(setResponseSchema)
        .catch(() => setResponseSchema(null));
    } else {
      setResponseSchema(null);
    }
  }, [responseType, collectionId]);

  // Fetch request message schema when requestType changes (for bidi/client stream sent entry label + schema)
  useEffect(() => {
    if (requestType) {
      protoApi.getMessageSchema(requestType, collectionId ?? undefined)
        .then(setRequestSchema)
        .catch(() => setRequestSchema(null));
    } else {
      setRequestSchema(null);
    }
  }, [requestType, collectionId]);

  // Clear decoded toolbar actions when switching away from decoded tab
  useEffect(() => {
    if (activeTab !== 'decoded') {
      setDecodedToolbarActions(null);
    }
  }, [activeTab]);

  const prevClientStreamStatusRef = useRef<string | undefined>(undefined);
  // When client/bidi stream ends, switch to Decoded Response
  useEffect(() => {
    if (!(clientStreamTimeline || bidiStreamTimeline) || !clientStreamStatus) return;
    const status = clientStreamStatus.status;
    const prev = prevClientStreamStatusRef.current;
    prevClientStreamStatusRef.current = status;
    if (status === 'ended' || status === 'error') {
      if (prev === 'connected' || prev === 'streaming') setActiveTab('decoded');
    }
  }, [clientStreamTimeline, bidiStreamTimeline, clientStreamStatus?.status]);

  const isCollapsed = typeof collapsed === 'boolean' ? collapsed : internalCollapsed;
  const setCollapsed = (v: boolean) => {
    trackResponsePanelInteraction(v ? 'collapse' : 'expand');
    if (typeof collapsed === 'boolean') {
      onCollapseChange?.(v);
    } else {
      setInternalCollapsed(v);
    }
  };

  const useCompactSavedHeader = isSavedRequest && !isCollapsed;

  const copyToClipboard = async (text: string, field: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      trackResponsePanelInteraction('copy', activeTab, field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch (err) {
      console.error('Failed to copy to clipboard:', err);
    }
  };

  const getStatusColor = (status: number) => {
    if (status >= 200 && status < 300) return 'text-success-fg bg-success/20 border border-success/30';
    if (status >= 300 && status < 400) return 'text-accent-fg bg-accent/20 border border-accent/30';
    if (status >= 400 && status < 500) return 'text-warning-fg bg-warning/20 border border-warning/30';
    if (status >= 500) return 'text-danger-fg bg-danger/20 border border-danger/30';
    return 'text-muted bg-card/50 border border-border';
  };

  /** Status label, color, and tooltip for the response badge (gRPC or HTTP). */
  const getResponseStatusDisplay = (r: ResponseData): { label: string; colorClass: string; tooltip: string } => {
    if (r.grpcStatus !== undefined) {
      return {
        label: getGrpcStatusLabel(r.grpcStatus),
        colorClass: getStatusColor(grpcCodeToHttpLike(r.grpcStatus)),
        tooltip: getGrpcStatusDescription(r.grpcStatus),
      };
    }
    return {
      label: `${r.status} ${getStatusText(r.status)}`,
      colorClass: getStatusColor(r.status),
      tooltip: getHttpStatusDescription(r.status),
    };
  };

  /** When client/bidi stream is in error state, return badge label + color + tooltip (status meaning + optional message). */
  const getStreamErrorBadgeDisplay = (): { label: string; colorClass: string; tooltip: string } | null => {
    if (clientStreamStatus?.status !== 'error') return null;
    const err = clientStreamStatus;
    const label =
      err.errorCode !== undefined
        ? getGrpcStatusLabel(err.errorCode)
        : err.errorCodeName
          ? err.errorCodeName
          : 'Stream error';
    const colorClass =
      err.errorCode !== undefined
        ? getStatusColor(grpcCodeToHttpLike(err.errorCode))
        : getStatusColor(500);
    const tooltip = err.errorCode !== undefined ? getGrpcStatusDescription(err.errorCode) : 'Stream error.';
    return { label, colorClass, tooltip };
  };

  /** One-line summary from a long gRPC/stream error message for developer-friendly display. */
  const getShortErrorSummary = (message: string): string => {
    if (!message || typeof message !== 'string') return 'Error';
    const m = message.trim();
    if (/ERR_CONNECTION_REFUSED|ECONNREFUSED|connection refused/i.test(m)) return 'Connection refused';
    if (/No connection established/i.test(m)) return 'No connection established';
    if (/deadline|timeout|DEADLINE_EXCEEDED/i.test(m)) return 'Deadline exceeded';
    if (/permission|PERMISSION_DENIED/i.test(m)) return 'Permission denied';
    if (/unavailable|UNAVAILABLE/i.test(m)) return 'Service unavailable';
    if (/not writable|stream is not writable/i.test(m)) return 'Stream not writable';
    if (/not found|NOT_FOUND/i.test(m)) return 'Not found';
    if (/unauthenticated|UNAUTHENTICATED/i.test(m)) return 'Unauthenticated';
    if (/invalid argument|INVALID_ARGUMENT/i.test(m)) return 'Invalid argument';
    const firstSentence = m.split(/[.!?]/)[0]?.trim();
    if (firstSentence && firstSentence.length <= 80) return firstSentence;
    return m.length <= 80 ? m : `${m.slice(0, 77)}…`;
  };

  const formatBytes = (bytes?: number) => {
    if (bytes === undefined || bytes === null || isNaN(bytes)) return '';
    const units = ['B', 'KB', 'MB', 'GB'];
    let b = Math.max(0, bytes);
    let i = 0;
    while (b >= 1024 && i < units.length - 1) {
      b /= 1024;
      i++;
    }
    return `${b % 1 === 0 ? b : b.toFixed(1)} ${units[i]}`;
  };

  const safeParse = (jsonString?: string) => {
    if (!jsonString) return null;
    try {
      return JSON.parse(jsonString);
    } catch {
      return jsonString;
    }
  };

  // Memoize parsed decoded so EnhancedJsonViewer gets a stable reference (avoids infinite re-renders on search).
  const parsedDecoded = useMemo(() => safeParse(response?.decoded), [response?.decoded]);

  // If loading / error / empty, show simple body with persistent header
  let body: React.ReactNode;
  if (isLoading) {
    body = (
      <div className="flex-1 min-h-0 flex items-center justify-center">
        <div className="text-center text-muted">
          <Clock className="h-8 w-8 mx-auto mb-2 animate-spin" />
          <p>Sending request...</p>
        </div>
      </div>
    );
  } else if (error) {
    body = (
      <div className="flex-1 min-h-0 flex items-center justify-center">
        <div className="text-center text-danger">
          <AlertCircle className="h-8 w-8 mx-auto mb-2" />
          <p className="text-sm font-medium">Request Failed</p>
          <p className="text-xs text-muted mt-1">{error}</p>
        </div>
      </div>
    );
  } else if (!response && !clientStreamStatus && !clientStreamTimeline && !bidiStreamTimeline) {
    body = (
      <div className="flex-1 min-h-0 flex items-center justify-center">
        <div className="text-center text-muted">
          <Globe className="h-8 w-8 mx-auto mb-2" />
          <p className="text-sm">No response yet</p>
          <p className="text-xs">Send a request to see the response here</p>
        </div>
      </div>
    );
  }

  const rootRef = ref as React.RefObject<HTMLDivElement | null>;
  const handlePanelMouseDown = (e: React.MouseEvent) => {
    const t = e.target as Node;
    if (rootRef.current?.contains(t)) {
      const el = t as HTMLElement;
      if (!el?.closest?.('button, input, textarea, a[href], [tabindex]:not([tabindex="-1"])')) {
        rootRef.current.focus();
      }
    }
  };

  // Outer container with header always visible for loading/error/empty
  if (body) {
    return (
      <div
        ref={ref}
        tabIndex={-1}
        className="bg-bg text-fg flex flex-col min-h-[36px] relative z-10 outline-hidden focus:outline-hidden"
        onMouseDown={handlePanelMouseDown}
      >
        <div className="border-t border-border px-panel py-row bg-bg z-10 flex items-center justify-between">
          <h3 className="text-sm font-medium text-fg leading-tight m-0">Response</h3>
          <button
            type="button"
            onClick={() => {
              const newCollapsed = !isCollapsed;
              setCollapsed(newCollapsed);
            }}
            className="inline-flex items-center text-sm text-muted hover:text-fg transition-colors"
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? 'Expand response' : 'Collapse response'}
          >
              {isCollapsed ? (
                <ChevronRight className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
          </button>
        </div>
        {!isCollapsed && (
          <div className="flex items-center justify-center py-8 min-h-[200px] max-h-[300px] bg-bg border-t border-border">
            {body}
          </div>
        )}
      </div>
    );
  }

  // Render full response with tabs (when response exists, or when client stream so we show status + timeline)
  const resp = (response || { status: 0, headers: {} }) as ResponseData;

  // Handle case where response exists but doesn't have expected structure (and not client stream with timeline)
  if (!(clientStreamStatus || clientStreamTimeline || bidiStreamTimeline) && !resp.status && !resp.decoded && !resp.raw) {
    // If response exists but has no useful data, show "No response yet"
    return (
      <div
        ref={ref}
        tabIndex={-1}
        className="bg-bg text-fg flex flex-col min-h-[36px] relative z-10 outline-hidden focus:outline-hidden"
        onMouseDown={handlePanelMouseDown}
      >
      <div className="border-t border-border px-panel py-row bg-bg z-10 flex items-center justify-between">
          <h3 className="text-sm font-medium text-fg leading-tight m-0">Response</h3>
          <button
            type="button"
          onClick={() => setCollapsed(!isCollapsed)}
            className="inline-flex items-center text-sm text-muted hover:text-fg transition-colors"
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? 'Expand response' : 'Collapse response'}
          >
              {isCollapsed ? (
                <ChevronRight className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
          </button>
        </div>
        {!isCollapsed && (
          <div className="flex items-center justify-center py-8 min-h-[200px] max-h-[300px] bg-bg border-t border-border">
            <div className="text-center text-muted">
              <Globe className="h-8 w-8 mx-auto mb-2" />
              <p className="text-sm">No response yet</p>
              <p className="text-xs">Send a request to see the response here</p>
            </div>
          </div>
        )}
      </div>
    );
  }
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={`bg-bg text-fg outline-hidden focus:outline-hidden ${isFlexibleHeight ? 'h-full flex flex-col min-h-0' : 'h-full flex flex-col'} min-h-[36px]`}
      onMouseDown={handlePanelMouseDown}
    >
      {/* Header always visible (except compact saved-response mode) */}
      {!useCompactSavedHeader && (
        <div className="px-panel py-row bg-bg z-10 flex items-center justify-between gap-row">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-sm font-medium text-fg leading-tight m-0 flex-shrink-0">Response</h3>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {serverStreamEntries?.status === 'streaming' && onCancelServerStream && (
              <button
                type="button"
                onClick={() => void onCancelServerStream()}
                className="px-2 py-1 rounded-sm border border-border bg-card text-sm text-fg hover:bg-accent/10"
              >
                Cancel Stream
              </button>
            )}
            <button
            type="button"
            onClick={() => {
              const newCollapsed = !isCollapsed;
              setCollapsed(newCollapsed);
            }}
            className="inline-flex items-center text-sm text-muted hover:text-fg transition-colors"
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? 'Expand response' : 'Collapse response'}
          >
              {isCollapsed ? (
                <ChevronRight className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      )}

      {!isCollapsed && (
        <div className={isFlexibleHeight ? 'flex-1 min-h-0 flex flex-col' : 'flex flex-col'}>
          {/* Optional decode error banner */}
          {resp.decodeError && (
            <div className="border-b border-border dh-panel-padding">
              <div className="text-xs text-warning-fg bg-warning/20 border border-warning/30 rounded-sm p-2">
                Could not decode using the selected message type. Showing raw body.
                <div className="mt-1 font-mono break-all">{resp.decodeError}</div>
              </div>
            </div>
          )}

          {/* Response Content with Tabs */}
          <div
            className={`flex flex-col ${isFlexibleHeight ? 'flex-1 min-h-0' : 'flex-1'}`}
            style={isFlexibleHeight ? undefined : { minHeight: '300px' }}
          >
            {/* Tabs + full header row (actions, search, status) */}
            <div className="dh-tab-bar pb-0">
              <div className="flex items-center gap-grid relative">
                {/* Left: tabs */}
                <nav className="flex space-x-tab-gap flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const nextTab: ResponsePanelTab = 'decoded';
                      setActiveTab(nextTab);
                      if (collectionId && requestKey) {
                        patchPerRequestUiState(collectionId, requestKey, { activeResponseTab: nextTab });
                      }
                      trackResponsePanelInteraction('tab_switch', 'decoded');
                    }}
                    className={clsx(
                      'dh-tab-item',
                      activeTab === 'decoded'
                        ? 'border-accent text-accent'
                        : 'border-transparent text-muted hover:text-fg hover:border-border'
                    )}
                  >
                    <DecodedTabIcon className="h-4 w-4 mr-2" /> {decodedTabLabel}
                  </button>
                  {showRawTab && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextTab: ResponsePanelTab = 'rawProto';
                        setActiveTab(nextTab);
                        if (collectionId && requestKey) {
                          patchPerRequestUiState(collectionId, requestKey, { activeResponseTab: nextTab });
                        }
                        trackResponsePanelInteraction('tab_switch', 'rawProto');
                      }}
                      className={clsx(
                        'dh-tab-item',
                        activeTab === 'rawProto'
                          ? 'border-accent text-accent'
                          : 'border-transparent text-muted hover:text-fg hover:border-border'
                      )}
                    >
                      <RawTabIcon className="h-4 w-4 mr-2" /> {rawTabLabel}
                    </button>
                  )}
                </nav>
                {/* Middle area: right-aligned search (expandable) + action buttons + status */}
                <div className="flex-1 min-w-0 min-h-[34px] flex items-center justify-end">
                  {activeTab === 'decoded' && ((serverStreamEntries?.entries.length ?? 0) + bidiDecodedUnified.length > 0 || bidiStreamTimeline || (clientStreamTimeline?.entries.length ?? 0) > 0) && (
                    <div className="relative z-10 flex items-center justify-end gap-1.5">
                      {/* Search: icon only by default; expands to the left when clicked */}
                      <div className="flex items-center gap-1.5 flex-shrink-0 max-w-[240px]">
                        {responseSearchExpanded && (
                          <input
                            ref={responseSearchInputRef}
                            type="text"
                            value={serverStreamSearchQuery}
                            onChange={(e) => setServerStreamSearchQuery(e.target.value)}
                            placeholder="Search response..."
                            className="w-52 min-w-[120px] max-w-[220px] pl-2 pr-2 py-1.5 text-xs bg-card border border-border rounded-sm focus:outline-hidden focus:ring-2 focus:ring-accent/50 focus:border-accent"
                          />
                        )}
                        <Tooltip content={responseSearchExpanded ? 'Close search' : `Search response (${shortcutMod}F)`}>
                          <button
                            type="button"
                            onClick={() => {
                              if (responseSearchExpanded) {
                                setServerStreamSearchQuery('');
                                setResponseSearchExpanded(false);
                              } else {
                                setResponseSearchExpanded(true);
                              }
                            }}
                            className={clsx(
                              'p-1.5 border rounded-sm transition-colors flex-shrink-0',
                              responseSearchExpanded ? 'bg-accent/15 border-accent/30 text-accent' : 'border-border text-muted hover:text-fg hover:bg-json-row-hover'
                            )}
                            aria-label={responseSearchExpanded ? 'Close search' : 'Search response'}
                          >
                            <Search className="h-3.5 w-3.5" />
                          </button>
                        </Tooltip>
                      </div>
                      {responseType && (
                        <Tooltip content="Toggle types (all rows)">
                          <button
                            type="button"
                            onClick={() => setServerStreamShowTypes((v) => !v)}
                            className={clsx(
                              'p-1.5 border rounded-sm transition-colors',
                              serverStreamShowTypes ? 'bg-accent/15 border-accent/30 text-accent' : 'border-border text-muted hover:text-fg hover:bg-json-row-hover'
                            )}
                            aria-label="Toggle types"
                          >
                            <Type className="h-3.5 w-3.5" />
                          </button>
                        </Tooltip>
                      )}
                      <Tooltip content="Format timestamps (all rows)">
                        <button
                          type="button"
                          onClick={() => setServerStreamFormatDates((v) => !v)}
                          className={clsx(
                            'p-1.5 border rounded-sm transition-colors',
                            serverStreamFormatDates ? 'bg-accent/15 border-accent/30 text-accent' : 'border-border text-muted hover:text-fg hover:bg-json-row-hover'
                          )}
                          aria-label="Format timestamps"
                        >
                          <Calendar className="h-3.5 w-3.5" />
                        </button>
                      </Tooltip>
                      {!getStreamErrorBadgeDisplay() ? (
                        <div className={`ml-2 px-3 py-1 rounded-full text-sm font-medium ${getResponseStatusDisplay(resp).colorClass}`}>
                          <Tooltip content={getResponseStatusDisplay(resp).tooltip}>
                            <span>{getResponseStatusDisplay(resp).label}</span>
                          </Tooltip>
                        </div>
                      ) : (() => {
                        const badge = getStreamErrorBadgeDisplay()!;
                        return (
                          <div className={clsx('ml-2 px-3 py-1 rounded-full text-sm font-medium', badge.colorClass)}>
                            <Tooltip content={badge.tooltip}>
                              <span>{badge.label}</span>
                            </Tooltip>
                          </div>
                        );
                      })()}
                      {useCompactSavedHeader && (
                        <button
                          type="button"
                          onClick={() => setCollapsed(!isCollapsed)}
                          className="inline-flex items-center text-sm text-muted hover:text-fg transition-colors ml-1"
                          aria-expanded={!isCollapsed}
                          aria-label={isCollapsed ? 'Expand response' : 'Collapse response'}
                        >
                          <ChevronDown className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  )}
                  {activeTab === 'decoded' && decodedToolbarActions && (serverStreamEntries?.entries.length ?? 0) === 0 && bidiDecodedUnified.length === 0 && !bidiStreamTimeline && (
                    <>
                      {/* Right: search (expandable left) + icon buttons + status/duration/size (single response only) */}
                      <div className="relative z-10 flex items-center justify-end gap-1.5">
                        {/* Search: icon only by default; expands to the left when clicked */}
                        <div className="flex items-center gap-1.5 flex-shrink-0 max-w-[240px]">
                          {responseSearchExpanded && (
                            <>
                              <input
                                ref={responseSearchInputRef}
                                type="text"
                                value={decodedToolbarActions.searchQuery}
                                onChange={(e) => decodedToolbarActions.onSearchChange(e.target.value)}
                                placeholder="Search response..."
                                className="w-52 min-w-[120px] max-w-[220px] pl-2 pr-2 py-1.5 text-xs bg-card border border-border rounded-sm focus:outline-hidden focus:ring-2 focus:ring-accent/50 focus:border-accent"
                              />
                              {decodedToolbarActions.matchCount > 0 && (
                                <>
                                  <span className="text-xs text-muted flex-shrink-0">
                                    {decodedToolbarActions.currentMatchIndex + 1}/{decodedToolbarActions.matchCount}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={decodedToolbarActions.onPrevMatch}
                                    className="p-1 text-muted hover:text-fg hover:bg-json-row-hover rounded-sm flex-shrink-0"
                                    aria-label="Previous match"
                                  >
                                    <ChevronUp className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={decodedToolbarActions.onNextMatch}
                                    className="p-1 text-muted hover:text-fg hover:bg-json-row-hover rounded-sm flex-shrink-0"
                                    aria-label="Next match"
                                  >
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </>
                          )}
                          <Tooltip content={responseSearchExpanded ? 'Close search' : `Search response (${shortcutMod}F)`}>
                            <button
                              type="button"
                              onClick={() => {
                                if (responseSearchExpanded) {
                                  decodedToolbarActions?.onSearchChange?.('');
                                  setResponseSearchExpanded(false);
                                } else {
                                  setResponseSearchExpanded(true);
                                }
                              }}
                              className={clsx(
                                'p-1.5 border rounded-sm transition-colors flex-shrink-0',
                                responseSearchExpanded ? 'bg-accent/15 border-accent/30 text-accent' : 'border-border text-muted hover:text-fg hover:bg-json-row-hover'
                              )}
                              aria-label={responseSearchExpanded ? 'Close search' : 'Search response'}
                            >
                              <Search className="h-3.5 w-3.5" />
                            </button>
                          </Tooltip>
                        </div>
                        <Tooltip content={decodedToolbarActions.isAllExpanded ? 'Collapse all' : 'Expand all'}>
                          <button
                            type="button"
                            onClick={decodedToolbarActions.onToggleExpandCollapse}
                            className="p-1.5 text-muted hover:text-fg hover:bg-json-row-hover border border-border rounded-sm transition-colors"
                            aria-label={decodedToolbarActions.isAllExpanded ? 'Collapse all' : 'Expand all'}
                          >
                            {decodedToolbarActions.isAllExpanded ? (
                              <Minimize2 className="h-3.5 w-3.5" />
                            ) : (
                              <Maximize2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </Tooltip>
                        {decodedToolbarActions.canToggleTypes && (
                          <Tooltip content="Toggle types">
                            <button
                              type="button"
                              onClick={decodedToolbarActions.onToggleTypes}
                              className={clsx(
                                'p-1.5 border rounded-sm transition-colors',
                                decodedToolbarActions.showTypes ? 'bg-accent/15 border-accent/30 text-accent' : 'border-border text-muted hover:text-fg hover:bg-json-row-hover'
                              )}
                              aria-label="Toggle types"
                            >
                              <Type className="h-3.5 w-3.5" />
                            </button>
                          </Tooltip>
                        )}
                        <Tooltip content="Format timestamps">
                          <button
                            type="button"
                            onClick={decodedToolbarActions.onToggleFormatDates}
                            className={clsx(
                              'p-1.5 border rounded-sm transition-colors',
                              decodedToolbarActions.formatDates ? 'bg-accent/15 border-accent/30 text-accent' : 'border-border text-muted hover:text-fg hover:bg-json-row-hover'
                            )}
                            aria-label="Format timestamps"
                          >
                            <Calendar className="h-3.5 w-3.5" />
                          </button>
                        </Tooltip>
                        <Tooltip content={decodedToolbarActions.copied ? 'Copied!' : 'Copy response'}>
                          <button
                            type="button"
                            onClick={decodedToolbarActions.onCopy}
                            className={clsx(
                              'p-1.5 border rounded-sm transition-colors',
                              decodedToolbarActions.copied ? 'bg-accent/15 border-accent/30 text-accent' : 'border-border text-muted hover:text-fg hover:bg-json-row-hover'
                            )}
                            aria-label={decodedToolbarActions.copied ? 'Copied!' : 'Copy'}
                          >
                            {decodedToolbarActions.copied ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </Tooltip>
                        {/* Status badge: prefer stream error (e.g. 12 UNIMPLEMENTED) when client/bidi stream is in error; otherwise show response status */}
                        {!getStreamErrorBadgeDisplay() && (
                          <div className={clsx('ml-2 px-3 py-1 rounded-full text-sm font-medium', getResponseStatusDisplay(resp).colorClass)}>
                            <Tooltip content={getResponseStatusDisplay(resp).tooltip}>
                              <span>{getResponseStatusDisplay(resp).label}</span>
                            </Tooltip>
                          </div>
                        )}
                        {getStreamErrorBadgeDisplay() && (() => {
                          const badge = getStreamErrorBadgeDisplay()!;
                          return (
                            <div className={clsx('ml-2 px-3 py-1 rounded-full text-sm font-medium', badge.colorClass)}>
                              <Tooltip content={badge.tooltip}>
                                <span>{badge.label}</span>
                              </Tooltip>
                            </div>
                          );
                        })()}
                        {typeof durationMs === 'number' && (
                          <RichTooltip
                            position="bottom"
                            content={<TimingTooltipContent durationMs={durationMs} timings={timings} />}
                          >
                            <div className="text-sm text-muted cursor-default hover:text-fg transition-colors">{formatDurationMs(durationMs)}</div>
                          </RichTooltip>
                        )}
                        {typeof sizeBytes === 'number' && (
                          <RichTooltip
                            position="bottom"
                            content={<SizeTooltipContent sizeBytes={sizeBytes} sizes={sizes} formatBytes={formatBytes} />}
                          >
                            <div className="text-sm text-muted cursor-default hover:text-fg transition-colors">{formatBytes(sizeBytes)}</div>
                          </RichTooltip>
                        )}
                        {useCompactSavedHeader && (
                          <button
                            type="button"
                            onClick={() => setCollapsed(!isCollapsed)}
                            className="inline-flex items-center text-sm text-muted hover:text-fg transition-colors"
                            aria-expanded={!isCollapsed}
                            aria-label={isCollapsed ? 'Expand response' : 'Collapse response'}
                          >
                            <ChevronDown className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </>
                  )}
                  {/* Fallback: when not on decoded tab (or decoded without any toolbar), show raw copy + status/duration/size. Exclude decoded when server-stream toolbar or EnhancedJsonViewer toolbar is shown to avoid duplicate status. */}
                  {!(activeTab === 'decoded' && (decodedToolbarActions || (serverStreamEntries?.entries.length ?? 0) > 0 || bidiDecodedUnified.length > 0 || bidiStreamTimeline)) && (
                    <div className="relative z-10 flex items-center justify-end gap-1.5">
                      {activeTab === 'rawProto' && resp.raw && (
                        <>
                          {/* Spacers so copy aligns with 4th button position (same as Decoded Response) */}
                          <span className="w-[34px] shrink-0" aria-hidden />
                          <span className="w-[34px] shrink-0" aria-hidden />
                          <span className="w-[34px] shrink-0" aria-hidden />
                          <Tooltip content={copiedField === 'raw' ? 'Copied!' : 'Copy raw output'}>
                            <button
                            type="button"
                            onClick={() => copyToClipboard(resp.raw!.startsWith('base64:') ? resp.raw!.slice(7) : resp.raw!, 'raw')}
                            className={clsx(
                              'p-1.5 border rounded-sm transition-colors',
                              copiedField === 'raw' ? 'bg-accent/15 border-accent/30 text-accent' : 'border-border text-muted hover:text-fg hover:bg-json-row-hover'
                            )}
                            aria-label={copiedField === 'raw' ? 'Copied!' : 'Copy'}
                          >
                            {copiedField === 'raw' ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </Tooltip>
                        </>
                      )}
                      {!getStreamErrorBadgeDisplay() && (
                        <div className={clsx(activeTab === 'rawProto' && 'ml-2', 'px-3 py-1 rounded-full text-sm font-medium', getResponseStatusDisplay(resp).colorClass)}>
                          <Tooltip content={getResponseStatusDisplay(resp).tooltip}>
                            <span>{getResponseStatusDisplay(resp).label}</span>
                          </Tooltip>
                        </div>
                      )}
                      {getStreamErrorBadgeDisplay() && (() => {
                        const badge = getStreamErrorBadgeDisplay()!;
                        return (
                          <div className={clsx(activeTab === 'rawProto' && 'ml-2', 'px-3 py-1 rounded-full text-sm font-medium', badge.colorClass)}>
                            <Tooltip content={badge.tooltip}>
                              <span>{badge.label}</span>
                            </Tooltip>
                          </div>
                        );
                      })()}
                      {typeof durationMs === 'number' && (
                        <RichTooltip
                          position="bottom"
                          content={<TimingTooltipContent durationMs={durationMs} timings={timings} />}
                        >
                          <div className="text-sm text-muted cursor-default hover:text-fg transition-colors">{formatDurationMs(durationMs)}</div>
                        </RichTooltip>
                      )}
                      {typeof sizeBytes === 'number' && (
                        <RichTooltip
                          position="bottom"
                          content={<SizeTooltipContent sizeBytes={sizeBytes} sizes={sizes} formatBytes={formatBytes} />}
                        >
                          <div className="text-sm text-muted cursor-default hover:text-fg transition-colors">{formatBytes(sizeBytes)}</div>
                        </RichTooltip>
                      )}
                      {useCompactSavedHeader && (
                        <button
                          type="button"
                          onClick={() => setCollapsed(!isCollapsed)}
                          className="inline-flex items-center text-sm text-muted hover:text-fg transition-colors"
                          aria-expanded={!isCollapsed}
                          aria-label={isCollapsed ? 'Expand response' : 'Collapse response'}
                        >
                          <ChevronDown className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Tab body */}
            <div className={`px-panel pt-row pb-panel ${isFlexibleHeight ? 'flex-1 min-h-0 flex flex-col' : 'flex-1 flex flex-col'}`}>
              {activeTab === 'decoded' ? (
                <div className={isFlexibleHeight ? 'flex flex-col h-full min-h-0' : 'flex flex-col h-full'}>
                  {serverStreamEntries ? (
                    <div
                      className="flex-1 min-h-0 overflow-y-auto custom-scrollbar rounded-md border border-border"
                      style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                    >
                      {serverStreamEntries.entries.length === 0 ? (
                        <div className="p-panel text-center text-muted text-sm">
                          {serverStreamEntries.status === 'streaming' && 'Waiting for first response…'}
                          {serverStreamEntries.status === 'ended' && 'Server stream ended. No messages received.'}
                          {serverStreamEntries.status === 'cancelled' && 'Stream cancelled.'}
                          {serverStreamEntries.status === 'error' && (serverStreamEntries.errorCode !== undefined
                            ? (() => {
                                const code = serverStreamEntries.errorCode!;
                                const tooltip = getGrpcStatusDescription(code);
                                return serverStreamEntries.errorMessage ? (
                                  <Tooltip content={tooltip}>
                                    <span className="text-destructive">{getGrpcStatusLabel(code)}: {serverStreamEntries.errorMessage}</span>
                                  </Tooltip>
                                ) : (
                                  <Tooltip content={tooltip}>
                                    <span className="text-destructive">{getGrpcStatusLabel(code)}</span>
                                  </Tooltip>
                                );
                              })()
                            : serverStreamEntries.errorMessage && (
                                <span className="text-destructive">Stream error: {serverStreamEntries.errorMessage}</span>
                              ))}
                          {serverStreamEntries.status === 'error' && !serverStreamEntries.errorMessage && serverStreamEntries.errorCode === undefined && 'Stream error.'}
                        </div>
                      ) : (
                        <ul className="divide-y divide-border">
                          {(() => {
                            const q = serverStreamSearchQuery.trim().toLowerCase();
                            const matched = q
                              ? serverStreamEntries.entries.filter((entry) =>
                                  entry.decoded.toLowerCase().includes(q)
                                )
                              : serverStreamEntries.entries;
                            const toShow = matched.length > 0 ? matched : serverStreamEntries.entries;
                            return toShow.map((entry) => {
                            const isExpanded = serverStreamExpanded.has(entry.index);
                            const isDecodeError = entry.decoded.startsWith('[') && entry.decoded.includes('decode error');
                            const toggle = () => {
                              setServerStreamExpanded((prev) => {
                                const next = new Set(prev);
                                if (next.has(entry.index)) next.delete(entry.index);
                                else next.add(entry.index);
                                return next;
                              });
                            };
                            let bodyData: unknown;
                            try {
                              bodyData = JSON.parse(entry.decoded);
                            } catch {
                              bodyData = entry.decoded;
                            }
                            return (
                              <li key={`${entry.index}-${entry.timestamp}`} className="bg-card">
                                <div className="flex items-center gap-1 w-full">
                                  <button
                                    type="button"
                                    onClick={toggle}
                                    className="flex-1 flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/30 transition-colors min-w-0"
                                    aria-expanded={isExpanded}
                                  >
                                    {isExpanded ? (
                                      <ChevronDown className="h-4 w-4 text-muted flex-shrink-0" />
                                    ) : (
                                      <ChevronRight className="h-4 w-4 text-muted flex-shrink-0" />
                                    )}
                                    <Tooltip content="Received">
                                      <span className="flex items-center justify-center flex-shrink-0" aria-hidden>
                                        <ArrowDownLeft className="h-4 w-4 text-amber-500" />
                                      </span>
                                    </Tooltip>
                                    <span className="text-muted flex-shrink-0">Message received</span>
                                    {isDecodeError && (
                                      <span className="text-destructive text-xs ml-1 flex-shrink-0">decode error</span>
                                    )}
                                    {!isExpanded && (
                                      <span
                                        className="text-fg text-xs truncate min-w-0 ml-2"
                                        title={entry.decoded.replace(/\s+/g, ' ').trim()}
                                      >
                                        {(() => {
                                          const oneLine = entry.decoded.replace(/\s+/g, ' ').trim();
                                          const maxLen = 70;
                                          return oneLine.length > maxLen ? `${oneLine.slice(0, maxLen)}…` : oneLine;
                                        })()}
                                      </span>
                                    )}
                                  </button>
                                  <div className="flex items-center flex-shrink-0 ml-auto">
                                    <span className="text-muted text-xs tabular-nums w-18 text-right px-2 py-2">{entry.timestamp}</span>
                                    <Tooltip content={copiedField === `stream-${entry.index}` ? 'Copied!' : 'Copy body'}>
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          copyToClipboard(entry.decoded, `stream-${entry.index}`);
                                        }}
                                        className="p-1.5 text-muted hover:text-fg hover:bg-muted/30 rounded-sm transition-colors flex-shrink-0"
                                        aria-label="Copy body"
                                      >
                                        {copiedField === `stream-${entry.index}` ? (
                                          <Check className="h-3.5 w-3.5 text-success-fg" />
                                        ) : (
                                          <Copy className="h-3.5 w-3.5" />
                                        )}
                                      </button>
                                    </Tooltip>
                                  </div>
                                </div>
                                {isExpanded && (
                                  <div className="border-t border-border bg-muted/10">
                                    <div className="p-2 min-h-[80px]">
                                      {typeof bodyData === 'object' && bodyData !== null && !Array.isArray(bodyData) ? (
                                        <EnhancedJsonViewer
                                          data={bodyData}
                                          schema={responseSchema}
                                          responseType={responseType}
                                          showLineNumbers={true}
                                          onToolbarActionsReady={noopToolbarReady}
                                          controlledShowTypes={serverStreamShowTypes}
                                          controlledFormatDates={serverStreamFormatDates}
                                          onShowTypesChange={setServerStreamShowTypes}
                                          onFormatDatesChange={setServerStreamFormatDates}
                                          collectionId={collectionId}
                                        />
                                      ) : (
                                        <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 bg-card rounded-sm border border-border">
                                          {entry.decoded}
                                        </pre>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </li>
                            );
                          });
                          })()}
                        </ul>
                      )}
                    </div>
                  ) : bidiStreamTimeline ? (
                    <div
                      className="flex-1 min-h-0 flex flex-col overflow-hidden rounded-md border border-border"
                      style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                    >
                      {bidiDecodedUnified.length === 0 ? (
                        <div className="p-panel text-center text-muted text-sm flex-1 min-h-0 overflow-y-auto">
                          No messages yet. Send messages to see sent and server responses here.
                        </div>
                      ) : (
                      <ul className="divide-y divide-border flex-1 min-h-0 overflow-y-auto custom-scrollbar">
                        {(() => {
                          const q = serverStreamSearchQuery.trim().toLowerCase();
                          const matched = q
                            ? bidiDecodedUnified.filter((entry) =>
                                (entry.description ?? '').toLowerCase().includes(q) ||
                                (entry.content ?? '').toLowerCase().includes(q)
                              )
                            : bidiDecodedUnified;
                          const toShow = matched.length > 0 ? matched : bidiDecodedUnified;
                          return toShow.map((entry) => {
                            const isLifecycle = entry.kind === 'stream_opened' || entry.kind === 'stream_ended';
                            const isExpanded = bidiDecodedExpanded.has(entry.id);
                            const isDecodeError = !isLifecycle && entry.content.startsWith('[') && entry.content.includes('decode error');
                            const toggle = () => {
                              setBidiDecodedExpanded((prev) => {
                                const next = new Set(prev);
                                if (next.has(entry.id)) next.delete(entry.id);
                                else next.add(entry.id);
                                return next;
                              });
                            };
                            let bodyData: unknown;
                            try {
                              bodyData = entry.content ? JSON.parse(entry.content) : entry.content;
                              if (entry.kind === 'sent' && Array.isArray(bodyData) && bodyData.every((f) => f && typeof f === 'object' && 'path' in f)) {
                                const obj: Record<string, unknown> = {};
                                for (const f of bodyData as { path: string; value: unknown }[]) {
                                  obj[f.path] = f.value;
                                }
                                bodyData = obj;
                              }
                              // For sent entries: convert flat path keys to nested and merge with request schema so full message type is shown
                              if (entry.kind === 'sent' && typeof bodyData === 'object' && bodyData !== null && !Array.isArray(bodyData)) {
                                const flat = bodyData as Record<string, unknown>;
                                const hasFlatPaths = Object.keys(flat).some((k) => k.includes('.'));
                                const nested = hasFlatPaths ? flatPathObjectToNested(flat) : flat;
                                bodyData = mergeWithRequestSchema(nested as Record<string, unknown>, requestSchema);
                              }
                            } catch {
                              bodyData = entry.content;
                            }
                            return (
                              <li key={`bidi-${entry.id}`} className="bg-card">
                                <div className="flex items-center gap-1 w-full">
                                  <button
                                    type="button"
                                    onClick={toggle}
                                    className="flex-1 flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/30 transition-colors min-w-0"
                                    aria-expanded={isExpanded}
                                  >
                                    {isExpanded ? (
                                      <ChevronDown className="h-4 w-4 text-muted flex-shrink-0" />
                                    ) : (
                                      <ChevronRight className="h-4 w-4 text-muted flex-shrink-0" />
                                    )}
                                    {entry.kind === 'stream_opened' && (
                                      <span className="flex items-center justify-center flex-shrink-0 text-muted" aria-hidden>
                                        <MonitorPlay className="h-4 w-4" />
                                      </span>
                                    )}
                                    {entry.kind === 'stream_ended' && (
                                      <span className="flex items-center justify-center flex-shrink-0 text-muted" aria-hidden>
                                        <MonitorX className="h-4 w-4" />
                                      </span>
                                    )}
                                    {entry.kind === 'sent' && (
                                      <Tooltip content="Sent">
                                        <span className="flex items-center justify-center flex-shrink-0" aria-hidden>
                                          <ArrowUpRight className="h-4 w-4 text-emerald-500" />
                                        </span>
                                      </Tooltip>
                                    )}
                                    {entry.kind === 'received' && (
                                      <Tooltip content="Received from server">
                                        <span className="flex items-center justify-center flex-shrink-0" aria-hidden>
                                          <ArrowDownLeft className="h-4 w-4 text-amber-500" />
                                        </span>
                                      </Tooltip>
                                    )}
                                    <span className="text-muted flex-shrink-0">
                                      {entry.kind === 'stream_opened' && 'Stream opened'}
                                      {entry.kind === 'stream_ended' && 'Stream ended'}
                                      {entry.kind === 'sent' && 'Message sent'}
                                      {entry.kind === 'received' && 'Message received'}
                                    </span>
                                    {!isLifecycle && (
                                      <>
                                        {isDecodeError && (
                                          <span className="text-destructive text-xs ml-1 flex-shrink-0">decode error</span>
                                        )}
{!isExpanded && (
                                      <span
                                        className="text-fg text-xs truncate min-w-0 ml-2"
                                        title={entry.content.replace(/\s+/g, ' ').trim()}
                                      >
                                        {(() => {
                                          const oneLine = entry.content.replace(/\s+/g, ' ').trim();
                                          const maxLen = 70;
                                          return oneLine.length > maxLen ? `${oneLine.slice(0, maxLen)}…` : oneLine;
                                        })()}
                                      </span>
                                        )}
                                      </>
                                    )}
                                  </button>
                                  <div className="flex items-center flex-shrink-0 ml-auto">
                                    <span className="text-muted text-xs tabular-nums w-18 text-right px-2 py-2">{entry.timestamp}</span>
                                    <span className="w-8 flex items-center justify-center flex-shrink-0">
                                      {!isLifecycle && (
                                        <Tooltip content={copiedField === `bidi-${entry.id}` ? 'Copied!' : 'Copy body'}>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              copyToClipboard(entry.content, `bidi-${entry.id}`);
                                            }}
                                            className="p-1.5 text-muted hover:text-fg hover:bg-muted/30 rounded-sm transition-colors"
                                            aria-label="Copy body"
                                          >
                                            {copiedField === `bidi-${entry.id}` ? (
                                              <Check className="h-3.5 w-3.5 text-success-fg" />
                                            ) : (
                                              <Copy className="h-3.5 w-3.5" />
                                            )}
                                          </button>
                                        </Tooltip>
                                      )}
                                    </span>
                                  </div>
                                </div>
                                {isExpanded && (
                                  <div className="border-t border-border bg-muted/10">
                                    <div className="p-2 min-h-[60px]">
                                      {entry.kind === 'stream_opened' && (
                                        <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 bg-card rounded-sm border border-border min-h-[60px]">
                                          {entry.streamId != null ? `1  Stream ID: ${entry.streamId}` : '1  Stream opened'}
                                        </pre>
                                      )}
                                      {entry.kind === 'stream_ended' && (
                                        <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 bg-card rounded-sm border border-border min-h-[60px]">
                                          {entry.messagesSent != null ? `1  Messages sent: ${entry.messagesSent}` : '1  Stream ended'}
                                        </pre>
                                      )}
                                      {!isLifecycle && (typeof bodyData === 'object' && bodyData !== null && !Array.isArray(bodyData) ? (
                                        <EnhancedJsonViewer
                                          data={bodyData}
                                          schema={entry.kind === 'sent' ? requestSchema ?? undefined : responseSchema ?? undefined}
                                          responseType={entry.kind === 'sent' ? (requestType ?? responseType) : responseType}
                                          showLineNumbers={true}
                                          onToolbarActionsReady={noopToolbarReady}
                                          controlledShowTypes={serverStreamShowTypes}
                                          controlledFormatDates={serverStreamFormatDates}
                                          onShowTypesChange={setServerStreamShowTypes}
                                          onFormatDatesChange={setServerStreamFormatDates}
                                          collectionId={collectionId}
                                        />
                                      ) : (
                                        <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 bg-card rounded-sm border border-border">
                                          {entry.content}
                                        </pre>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </li>
                            );
                          });
                        })()}
                      </ul>
                      )}
                    </div>
                  ) : clientStreamTimeline ? (
                    <div
                      className="flex-1 min-h-0 overflow-y-auto custom-scrollbar rounded-md border border-border"
                      style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                    >
                      {clientStreamTimeline.entries.length === 0 ? (
                        <div className="p-panel text-center text-muted text-sm">
                          Start the stream to see timeline. Send messages and end the stream to see the response.
                        </div>
                      ) : (
                        <ul className="divide-y divide-border">
                          {(() => {
                            const q = serverStreamSearchQuery.trim().toLowerCase();
                            const entriesReversed = [...clientStreamTimeline.entries].reverse();
                            const filtered = q
                              ? entriesReversed.filter((entry) => {
                                  const isMessage = entry.type === 'message_sent' || entry.type === 'message_resent';
                                  const bodyStr = isMessage
                                    ? (entry.metadata?.sentContent != null ? String(entry.metadata.sentContent) : (entry.messageId ? clientStreamTimeline.getMessageBody(entry.messageId) : ''))
                                    : '';
                                  const searchable = `${entry.description ?? ''} ${bodyStr}`.toLowerCase();
                                  return searchable.includes(q);
                                })
                              : entriesReversed;
                            const toShow = filtered.length > 0 ? filtered : entriesReversed;
                            return toShow.map((entry) => {
                            const isExpanded = clientStreamDecodedExpanded.has(entry.id);
                            const toggle = () => {
                              setClientStreamDecodedExpanded((prev) => {
                                const next = new Set(prev);
                                if (next.has(entry.id)) next.delete(entry.id);
                                else next.add(entry.id);
                                return next;
                              });
                            };
                            const timeStr = entry.timestamp instanceof Date
                              ? entry.timestamp.toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
                              : String(entry.timestamp);
                            const isMessage = entry.type === 'message_sent' || entry.type === 'message_resent';
                            const messageBodyStr = isMessage
                              ? (entry.metadata?.sentContent != null ? String(entry.metadata.sentContent) : (entry.messageId ? clientStreamTimeline.getMessageBody(entry.messageId) : ''))
                              : '';
                            const messagePreview = messageBodyStr;
                            const oneLinePreview = messagePreview.replace(/\s+/g, ' ').trim();
                            const previewTruncated = oneLinePreview.length > 70 ? `${oneLinePreview.slice(0, 70)}…` : oneLinePreview;
                            return (
                              <li key={entry.id} className="bg-card">
                                <div className="flex items-center gap-1 w-full">
                                  <button
                                    type="button"
                                    onClick={toggle}
                                    className="flex-1 flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/30 transition-colors min-w-0"
                                    aria-expanded={isExpanded}
                                  >
                                    {isExpanded ? (
                                      <ChevronDown className="h-4 w-4 text-muted flex-shrink-0" />
                                    ) : (
                                      <ChevronRight className="h-4 w-4 text-muted flex-shrink-0" />
                                    )}
                                    <span className="flex items-center justify-center flex-shrink-0 text-muted" aria-hidden>
                                      {clientTimelineIcon(entry.type)}
                                    </span>
                                    <span
                                      className="text-muted flex-shrink-0"
                                      title={entry.type === 'error' && typeof entry.metadata?.grpcCode === 'number'
                                        ? getGrpcStatusDescription(entry.metadata.grpcCode as number)
                                        : undefined}
                                    >
                                      {entry.type === 'error'
                                        ? (typeof entry.metadata?.grpcCode === 'number'
                                            ? `Error: ${getGrpcStatusLabel(entry.metadata.grpcCode as number)}`
                                            : `Error: ${getShortErrorSummary(entry.description)}`)
                                        : entry.description}
                                    </span>
                                    {!isExpanded && isMessage && previewTruncated && (
                                      <span className="text-fg text-xs truncate min-w-0 ml-2" title={oneLinePreview}>
                                        {previewTruncated}
                                      </span>
                                    )}
                                  </button>
                                  <div className="flex items-center flex-shrink-0 ml-auto">
                                    <span className="text-muted text-xs tabular-nums w-18 text-right px-2 py-2">{timeStr}</span>
                                    <span className="w-8 flex items-center justify-center flex-shrink-0">
                                      {isMessage && messageBodyStr && (
                                        <Tooltip content={copiedField === `client-decoded-${entry.id}` ? 'Copied!' : 'Copy body'}>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              copyToClipboard(messageBodyStr, `client-decoded-${entry.id}`);
                                            }}
                                            className="p-1.5 text-muted hover:text-fg hover:bg-muted/30 rounded-sm transition-colors"
                                            aria-label="Copy body"
                                          >
                                            {copiedField === `client-decoded-${entry.id}` ? (
                                              <Check className="h-3.5 w-3.5 text-success-fg" />
                                            ) : (
                                              <Copy className="h-3.5 w-3.5" />
                                            )}
                                          </button>
                                        </Tooltip>
                                      )}
                                    </span>
                                  </div>
                                </div>
                                {isExpanded && (
                                  <div className="border-t border-border bg-muted/10">
                                    <div className="p-2 min-h-[60px]">
                                      {isMessage && messageBodyStr ? (
                                        (() => {
                                          try {
                                            const bodyStr = messageBodyStr;
                                            const bodyData = JSON.parse(bodyStr);
                                            // Convert BodyField[] (path/value array) to a single object so EnhancedJsonViewer shows same format as SERVER STREAMING
                                            let dataToShow: unknown = bodyData;
                                            if (Array.isArray(bodyData) && bodyData.every((f) => f && typeof f === 'object' && 'path' in f)) {
                                              const obj: Record<string, unknown> = {};
                                              for (const f of bodyData as { path: string; value: unknown }[]) {
                                                obj[f.path] = f.value;
                                              }
                                              dataToShow = obj;
                                            } else if (Array.isArray(bodyData) || (typeof bodyData !== 'object' || bodyData === null)) {
                                              dataToShow = bodyData;
                                            }
                                            // For client stream "Message sent": convert flat path keys to nested and merge with request schema (same as bidi)
                                            if (typeof dataToShow === 'object' && dataToShow !== null && !Array.isArray(dataToShow)) {
                                              const flat = dataToShow as Record<string, unknown>;
                                              const hasFlatPaths = Object.keys(flat).some((k) => k.includes('.'));
                                              const nested = hasFlatPaths ? flatPathObjectToNested(flat) : flat;
                                              dataToShow = mergeWithRequestSchema(nested as Record<string, unknown>, requestSchema);
                                            }
                                            return typeof dataToShow === 'object' && dataToShow !== null && !Array.isArray(dataToShow) ? (
                                              <EnhancedJsonViewer
                                                data={dataToShow}
                                                schema={requestSchema ?? responseSchema ?? undefined}
                                                responseType={requestType ?? responseType}
                                                showLineNumbers={true}
                                                onToolbarActionsReady={noopToolbarReady}
                                                controlledShowTypes={serverStreamShowTypes}
                                                controlledFormatDates={serverStreamFormatDates}
                                                onShowTypesChange={setServerStreamShowTypes}
                                                onFormatDatesChange={setServerStreamFormatDates}
                                                collectionId={collectionId}
                                              />
                                            ) : (
                                              <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 bg-card rounded-sm border border-border">
                                                {bodyStr}
                                              </pre>
                                            );
                                          } catch {
                                            return (
                                              <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 bg-card rounded-sm border border-border">
                                                {messageBodyStr}
                                              </pre>
                                            );
                                          }
                                        })()
                                      ) : entry.type === 'response_received' && resp.decoded ? (
                                        (() => {
                                          try {
                                            const bodyData = JSON.parse(resp.decoded);
                                            return typeof bodyData === 'object' && bodyData !== null ? (
                                              <EnhancedJsonViewer
                                                data={bodyData}
                                                schema={responseSchema}
                                                responseType={responseType}
                                                showLineNumbers={true}
                                                onToolbarActionsReady={noopToolbarReady}
                                                controlledShowTypes={serverStreamShowTypes}
                                                controlledFormatDates={serverStreamFormatDates}
                                                onShowTypesChange={setServerStreamShowTypes}
                                                onFormatDatesChange={setServerStreamFormatDates}
                                                collectionId={collectionId}
                                              />
                                            ) : (
                                              <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 bg-card rounded-sm border border-border">
                                                {resp.decoded}
                                              </pre>
                                            );
                                          } catch {
                                            return (
                                              <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 bg-card rounded-sm border border-border">
                                                {resp.decoded}
                                              </pre>
                                            );
                                          }
                                        })()
                                      ) : (
                                        entry.type === 'error' ? (
                                          <div className="p-2 space-y-2 min-h-[60px]">
                                            <div className="text-sm font-medium text-fg">
                                              {typeof entry.metadata?.grpcCode === 'number' ? (
                                                <Tooltip content={getGrpcStatusDescription(entry.metadata.grpcCode as number)}>
                                                  <span>{getGrpcStatusLabel(entry.metadata.grpcCode as number)}</span>
                                                </Tooltip>
                                              ) : (
                                                'Stream error'
                                              )}
                                            </div>
                                            <div className="text-sm text-muted">
                                              {getShortErrorSummary(entry.description)}
                                            </div>
                                            <div className="mt-2">
                                              <span className="text-xs text-muted">Full error</span>
                                              <pre className="mt-1 text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 bg-card rounded-sm border border-border text-muted">
                                                {entry.description}
                                              </pre>
                                            </div>
                                          </div>
                                        ) : (
                                        <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 bg-card rounded-sm border border-border min-h-[60px]">
                                          {entry.type === 'stream_opened' && (
                                            <>1  {entry.metadata?.streamId != null ? `Stream ID: ${String(entry.metadata.streamId)}` : 'Stream opened'}</>
                                          )}
                                          {entry.type === 'stream_ended' && (
                                            <>1  {entry.metadata?.messagesSent != null ? `Messages sent: ${entry.metadata.messagesSent}` : 'Stream ended'}</>
                                          )}
                                          {!['stream_opened', 'stream_ended', 'error'].includes(entry.type) && entry.type !== 'response_received' && (
                                            <>1  {entry.description}</>
                                          )}
                                        </pre>
                                        )
                                      )}
                                    </div>
                                  </div>
                                )}
                              </li>
                            );
                          });
                          })()}
                        </ul>
                      )}
                    </div>
                  ) : (clientStreamTimeline || bidiStreamTimeline) && resp.decoded ? (
                    <div
                      key={isFlexibleHeight ? 'flexible' : 'fixed'}
                      className="flex-1 min-h-0 rounded-md border border-border overflow-hidden"
                      style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                    >
                      <EnhancedJsonViewer
                        key={requestKey ?? 'decoded'}
                        data={parsedDecoded}
                        schema={responseSchema}
                        responseType={responseType}
                        showLineNumbers={true}
                        onToolbarActionsReady={setDecodedToolbarActions}
                        collectionId={collectionId}
                      />
                    </div>
                  ) : (clientStreamTimeline || bidiStreamTimeline) ? (
                    <div className="h-full flex items-center justify-center text-muted">
                      <div className="text-center">
                        <p className="text-sm">End stream to see the response</p>
                        <p className="text-xs">Decoded Response shows sent and received messages</p>
                      </div>
                    </div>
                  ) : resp.decoded ? (
                    <div
                      key={isFlexibleHeight ? 'flexible' : 'fixed'}
                      className="flex-1 min-h-0 rounded-md border border-border overflow-hidden"
                      style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                    >
                      <EnhancedJsonViewer
                        key={requestKey ?? 'decoded'}
                        data={parsedDecoded}
                        schema={responseSchema}
                        responseType={responseType}
                        showLineNumbers={true}
                        onToolbarActionsReady={setDecodedToolbarActions}
                        collectionId={collectionId}
                      />
                    </div>
                  ) : (
                    <div className="h-full flex items-center justify-center text-muted">
                      <div className="text-center">
                        <p className="text-sm">{useHttpJsonTabs ? 'No response body' : 'No decoded response'}</p>
                        <p className="text-xs">{useHttpJsonTabs ? 'This response has no JSON body' : 'This response could not be decoded'}</p>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className={isFlexibleHeight ? 'flex flex-col h-full min-h-0' : 'flex flex-col h-full'}>
                  {bidiStreamTimeline ? (
                    <div
                      className="flex-1 min-h-0 flex flex-col overflow-hidden rounded-md border border-border"
                      style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                    >
                      <div className="px-3 py-1.5 border-b border-border bg-muted/20 text-xs font-medium text-muted shrink-0">
                        Sent and received (raw proto)
                      </div>
                      {bidiDecodedUnified.length === 0 ? (
                        <div className="p-panel text-center text-muted text-sm flex-1 min-h-0 overflow-y-auto">
                          No messages yet. Send messages to see proto request/response bytes here.
                        </div>
                      ) : (
                        <ul className="divide-y divide-border flex-1 min-h-0 overflow-y-auto custom-scrollbar">
                          {bidiDecodedUnified.map((entry) => {
                            const isLifecycle = entry.kind === 'stream_opened' || entry.kind === 'stream_ended';
                            const hasRaw = !isLifecycle && (entry.kind === 'sent' ? !!entry.rawRequestBase64 : !!entry.rawResponseBase64);
                            const isExpanded = bidiDecodedExpanded.has(entry.id);
                            const toggle = () => {
                              setBidiDecodedExpanded((prev) => {
                                const next = new Set(prev);
                                if (next.has(entry.id)) next.delete(entry.id);
                                else next.add(entry.id);
                                return next;
                              });
                            };
                            const rawBase64 = entry.kind === 'sent' ? entry.rawRequestBase64 : entry.rawResponseBase64;
                            return (
                              <li key={`bidi-raw-${entry.id}`} className="bg-card">
                                <div className="flex items-center gap-1 w-full">
                                  <button
                                    type="button"
                                    onClick={toggle}
                                    className="flex-1 flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/30 transition-colors min-w-0"
                                    aria-expanded={isExpanded}
                                  >
                                    {isExpanded ? (
                                      <ChevronDown className="h-4 w-4 text-muted flex-shrink-0" />
                                    ) : (
                                      <ChevronRight className="h-4 w-4 text-muted flex-shrink-0" />
                                    )}
                                    {entry.kind === 'stream_opened' && (
                                      <span className="flex items-center justify-center flex-shrink-0 text-muted" aria-hidden>
                                        <MonitorPlay className="h-4 w-4" />
                                      </span>
                                    )}
                                    {entry.kind === 'stream_ended' && (
                                      <span className="flex items-center justify-center flex-shrink-0 text-muted" aria-hidden>
                                        <MonitorX className="h-4 w-4" />
                                      </span>
                                    )}
                                    {entry.kind === 'sent' && (
                                      <Tooltip content="Sent">
                                        <span className="flex items-center justify-center flex-shrink-0" aria-hidden>
                                          <ArrowUpRight className="h-4 w-4 text-emerald-500" />
                                        </span>
                                      </Tooltip>
                                    )}
                                    {entry.kind === 'received' && (
                                      <Tooltip content="Received from server">
                                        <span className="flex items-center justify-center flex-shrink-0" aria-hidden>
                                          <ArrowDownLeft className="h-4 w-4 text-amber-500" />
                                        </span>
                                      </Tooltip>
                                    )}
                                    <span className="text-muted flex-shrink-0">
                                      {entry.kind === 'stream_opened' && 'Stream opened'}
                                      {entry.kind === 'stream_ended' && 'Stream ended'}
                                      {entry.kind === 'sent' && 'Message sent'}
                                      {entry.kind === 'received' && 'Message received'}
                                    </span>
                                    {!isLifecycle && (!hasRaw ? (
                                      <span className="text-muted italic flex-shrink-0 ml-2">no raw</span>
                                    ) : !isExpanded && rawBase64 ? (
                                      <span
                                        className="text-fg text-xs font-mono truncate min-w-0 ml-2"
                                        title={rawBase64}
                                      >
                                        {rawBase64.length > 50 ? `${rawBase64.slice(0, 50)}…` : rawBase64}
                                      </span>
                                    ) : null)}
                                  </button>
                                  <div className="flex items-center flex-shrink-0 ml-auto">
                                    <span className="text-muted text-xs tabular-nums w-18 text-right px-2 py-2">{entry.timestamp}</span>
                                    <span className="w-8 flex items-center justify-center flex-shrink-0">
                                      {!isLifecycle && hasRaw && rawBase64 && (
                                        <Tooltip content={copiedField === `bidi-raw-${entry.id}` ? 'Copied!' : 'Copy raw proto'}>
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              copyToClipboard(rawBase64, `bidi-raw-${entry.id}`);
                                            }}
                                            className="p-1.5 text-muted hover:text-fg hover:bg-muted/30 rounded-sm transition-colors"
                                            aria-label="Copy raw proto"
                                          >
                                            {copiedField === `bidi-raw-${entry.id}` ? (
                                              <Check className="h-3.5 w-3.5 text-success-fg" />
                                            ) : (
                                              <Copy className="h-3.5 w-3.5" />
                                            )}
                                          </button>
                                        </Tooltip>
                                      )}
                                    </span>
                                  </div>
                                </div>
                                {isExpanded && isLifecycle && (
                                  <div className="px-3 pb-3 pt-0 border-t border-border/50">
                                    <pre className="text-xs font-mono whitespace-pre-wrap wrap-break-word p-2 bg-muted/30 rounded-sm border border-border">
                                      {entry.kind === 'stream_opened' && (entry.streamId != null ? `Stream ID: ${entry.streamId}` : 'Stream opened')}
                                      {entry.kind === 'stream_ended' && (entry.messagesSent != null ? `Messages sent: ${entry.messagesSent}` : 'Stream ended')}
                                    </pre>
                                  </div>
                                )}
                                {isExpanded && hasRaw && rawBase64 && (
                                  <div className="px-3 pb-3 pt-0 border-t border-border/50">
                                    <p className="text-xs text-muted mb-2">
                                      {entry.kind === 'sent' ? 'Proto request (base64)' : 'Proto response (base64)'},{' '}
                                      {Math.floor((rawBase64.length * 3) / 4)} bytes
                                    </p>
                                    <pre className="text-xs font-mono bg-muted/30 border border-border rounded-sm p-3 overflow-x-auto whitespace-pre-wrap break-all">
                                      {rawBase64}
                                    </pre>
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  ) : serverStreamEntries && serverStreamEntries.entries.length > 0 ? (
                    <div
                      className="flex-1 min-h-0 overflow-y-auto custom-scrollbar rounded-md border border-border"
                      style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                    >
                      <ul className="divide-y divide-border">
                        {serverStreamEntries.entries.map((entry) => {
                          const isExpanded = serverStreamExpanded.has(entry.index);
                          const toggle = () => {
                            setServerStreamExpanded((prev) => {
                              const next = new Set(prev);
                              if (next.has(entry.index)) next.delete(entry.index);
                              else next.add(entry.index);
                              return next;
                            });
                          };
                          const hasRaw = !!entry.rawBase64;
                          return (
                            <li key={`raw-${entry.index}-${entry.timestamp}`} className="bg-card">
                              <div className="flex items-center gap-1 w-full">
                                <button
                                  type="button"
                                  onClick={toggle}
                                  className="flex-1 flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/30 transition-colors min-w-0"
                                  aria-expanded={isExpanded}
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="h-4 w-4 text-muted flex-shrink-0" />
                                  ) : (
                                    <ChevronRight className="h-4 w-4 text-muted flex-shrink-0" />
                                  )}
                                  <Tooltip content="Received">
                                    <span className="flex items-center justify-center flex-shrink-0" aria-hidden>
                                      <ArrowDownLeft className="h-4 w-4 text-amber-500" />
                                    </span>
                                  </Tooltip>
                                  <span className="text-muted flex-shrink-0">Message received</span>
                                  {!hasRaw && (
                                    <span className="text-muted italic flex-shrink-0 ml-2">no raw</span>
                                  )}
                                </button>
                                <div className="flex items-center flex-shrink-0 ml-auto">
                                  <span className="text-muted text-xs tabular-nums w-18 text-right px-2 py-2">{entry.timestamp}</span>
                                  <span className="w-8 flex items-center justify-center flex-shrink-0">
                                    {hasRaw && entry.rawBase64 && (
                                      <Tooltip content={copiedField === `server-raw-${entry.index}` ? 'Copied!' : 'Copy raw proto'}>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            copyToClipboard(entry.rawBase64!, `server-raw-${entry.index}`);
                                          }}
                                          className="p-1.5 text-muted hover:text-fg hover:bg-muted/30 rounded-sm transition-colors"
                                          aria-label="Copy raw proto"
                                        >
                                          {copiedField === `server-raw-${entry.index}` ? (
                                            <Check className="h-3.5 w-3.5 text-success-fg" />
                                            ) : (
                                              <Copy className="h-3.5 w-3.5" />
                                            )}
                                          </button>
                                        </Tooltip>
                                    )}
                                  </span>
                                </div>
                              </div>
                              {isExpanded && hasRaw && (
                                <div className="px-3 pb-3 pt-0 border-t border-border/50">
                                  <p className="text-xs text-muted mb-2">
                                    Raw protobuf (base64, {Math.floor((entry.rawBase64!.length * 3) / 4)} bytes)
                                  </p>
                                  <pre className="text-xs font-mono bg-muted/30 border border-border rounded-sm p-3 overflow-x-auto whitespace-pre-wrap break-all">
                                    {entry.rawBase64}
                                  </pre>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : resp.raw ? (
                    <>
                      <div
                        key={isFlexibleHeight ? 'flexible' : 'fixed'}
                        className="overflow-x-hidden overflow-y-auto custom-scrollbar flex-1 min-h-0 p-3"
                        style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                      >
                        {resp.raw.startsWith('base64:') ? (
                          <>
                            <p className="text-xs text-muted mb-2">
                              Raw protobuf (base64, {Math.floor((resp.raw.length - 7) * 3 / 4)} bytes)
                            </p>
                            <pre className="text-xs font-mono bg-muted/30 border border-border rounded-sm p-3 overflow-x-auto whitespace-pre-wrap break-all">
                              {resp.raw.slice(7)}
                            </pre>
                          </>
                        ) : (
                          <>
                            {useHttpJsonTabs && (
                              <p className="text-xs text-muted mb-2">Raw body</p>
                            )}
                            <JsonViewer data={resp.raw} showLineNumbers defaultExpanded />
                          </>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="h-full flex items-center justify-center text-muted">
                      <div className="text-center">
                        <p className="text-sm">{useHttpJsonTabs ? 'No raw body' : 'No raw response'}</p>
                        <p className="text-xs">{useHttpJsonTabs ? 'This response has no raw body' : 'This response has no raw content'}</p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
ResponsePanel.displayName = 'ResponsePanel';

// Helper function to get status text (HTTP and HTTP-like codes used by grpcCodeToHttpLike)
function getStatusText(status: number): string {
  const statusTexts: Record<number, string> = {
    200: 'OK',
    201: 'Created',
    204: 'No Content',
    301: 'Moved Permanently',
    302: 'Found',
    304: 'Not Modified',
    400: 'Bad Request',
    401: 'Unauthorized',
    403: 'Forbidden',
    404: 'Not Found',
    429: 'Too Many Requests',
    499: 'Client Closed Request',
    500: 'Internal Server Error',
    501: 'Not Implemented',
    502: 'Bad Gateway',
    503: 'Service Unavailable',
    504: 'Gateway Timeout',
  };
  return statusTexts[status] || 'Unknown';
}

/** HTTP status code descriptions for hover tooltips. */
const HTTP_STATUS_DESCRIPTION: Record<number, string> = {
  200: 'In HTTP, 200 OK means the request succeeded.',
  201: 'In HTTP, 201 Created means the request succeeded and a new resource was created.',
  204: 'In HTTP, 204 No Content means the request succeeded and there is no response body.',
  301: 'In HTTP, 301 Moved Permanently means the resource has permanently moved to a new URL.',
  302: 'In HTTP, 302 Found means the resource temporarily moved to a different URL.',
  304: 'In HTTP, 304 Not Modified means the resource has not changed (used for caching).',
  400: 'In HTTP, 400 Bad Request means the server could not understand the request.',
  401: 'In HTTP, 401 Unauthorized means authentication is required and failed or was not provided.',
  403: 'In HTTP, 403 Forbidden means the server understood the request but refuses to authorize it.',
  404: 'In HTTP, 404 Not Found means the requested resource does not exist.',
  429: 'In HTTP, 429 Too Many Requests means the client has sent too many requests (rate limited).',
  499: 'In HTTP, 499 Client Closed Request means the client closed the connection before the server responded.',
  500: 'In HTTP, 500 Internal Server Error means the server encountered an unexpected error.',
  501: 'In HTTP, 501 Not Implemented means the server does not support the requested functionality.',
  502: 'In HTTP, 502 Bad Gateway means the server got an invalid response from an upstream server.',
  503: 'In HTTP, 503 Service Unavailable means the server is temporarily unable to handle the request.',
  504: 'In HTTP, 504 Gateway Timeout means the server did not get a timely response from an upstream server.',
};

function getHttpStatusDescription(status: number): string {
  return HTTP_STATUS_DESCRIPTION[status] ?? `HTTP status ${status}.`;
}
