import React, { useState, useEffect } from 'react';
import {
  Copy,
  Check,
  AlertCircle,
  Clock,
  Globe,
  Code2,
  List,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { JsonViewer } from './JsonViewer';
import { EnhancedJsonViewer } from './EnhancedJsonViewer';
import { RichTooltip } from './Tooltip';
import { protoApi } from '../lib/api';
import type { MessageSchemaMeta } from '../lib/types';
import clsx from 'clsx';
import { trackResponsePanelInteraction } from '../analytics';

interface ResponseData {
  status: number;
  headers: Record<string, string>;
  decoded?: string;
  raw?: string;
  decodeError?: string;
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
        <span className="text-xs font-mono font-semibold text-fg">{durationMs} ms</span>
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
                <span className="text-[11px] font-mono text-fg w-[45px] text-right shrink-0">{phase.ms} ms</span>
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

export const ResponsePanel: React.FC<ResponsePanelProps> = ({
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
}) => {
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'decoded' | 'rawProto' | 'headers'>('decoded');
  const [internalCollapsed, setInternalCollapsed] = useState<boolean>(false);
  const [responseSchema, setResponseSchema] = useState<MessageSchemaMeta | null>(null);

  // Fetch proto schema when responseType changes
  useEffect(() => {
    if (responseType) {
      protoApi.getMessageSchema(responseType)
        .then(setResponseSchema)
        .catch(() => setResponseSchema(null));
    } else {
      setResponseSchema(null);
    }
  }, [responseType]);

  const isCollapsed = typeof collapsed === 'boolean' ? collapsed : internalCollapsed;
  const setCollapsed = (v: boolean) => {
    trackResponsePanelInteraction(v ? 'collapse' : 'expand');
    if (typeof collapsed === 'boolean') {
      onCollapseChange && onCollapseChange(v);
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
  } else if (!response) {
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

  // Outer container with header always visible for loading/error/empty
  if (body) {
    return (
      <div
        className={`bg-bg text-fg flex flex-col min-h-[36px] relative z-10`}
      >
        <div className="border-t border-border px-4 py-2 bg-bg z-10 flex items-center justify-between">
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

  // Render full response with tabs
  const resp = response as ResponseData; // response is non-null here
  
  // Handle case where response exists but doesn't have expected structure
  if (!resp.status && !resp.decoded && !resp.raw) {
    // If response exists but has no useful data, show "No response yet"
    return (
      <div
        className={`bg-bg text-fg flex flex-col min-h-[36px] relative z-10`}
      >
      <div className="border-t border-border px-4 py-2 bg-bg z-10 flex items-center justify-between">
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
      className={`bg-bg text-fg ${isFlexibleHeight ? 'h-full flex flex-col min-h-0' : 'h-full flex flex-col'} min-h-[36px]`}
    >
      {/* Header always visible (except compact saved-response mode) */}
      {!useCompactSavedHeader && (
        <div className="px-4 py-2 bg-bg z-10 flex items-center justify-between">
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
      )}

      {!isCollapsed && (
        <div className={isFlexibleHeight ? 'flex-1 min-h-0 flex flex-col' : 'flex flex-col'}>
          {/* Optional decode error banner */}
          {resp.decodeError && (
            <div className="border-b border-border p-4">
              <div className="text-xs text-warning-fg bg-warning/20 border border-warning/30 rounded p-2">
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
            {/* Tabs */}
            <div className="px-4 pt-2 pb-2 border-b border-border">
              <div className="flex items-center justify-between">
                <nav className="flex space-x-6">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('decoded');
                      trackResponsePanelInteraction('tab_switch', 'decoded');
                    }}
                    className={clsx(
                      'pb-3 inline-flex items-center text-sm font-medium border-b-2',
                      activeTab === 'decoded'
                        ? 'border-accent text-accent'
                        : 'border-transparent text-muted hover:text-fg hover:border-border'
                    )}
                  >
                    <Code2 className="h-4 w-4 mr-2" /> Decoded Response
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('rawProto');
                      trackResponsePanelInteraction('tab_switch', 'rawProto');
                    }}
                    className={clsx(
                      'pb-3 inline-flex items-center text-sm font-medium border-b-2',
                      activeTab === 'rawProto'
                        ? 'border-accent text-accent'
                        : 'border-transparent text-muted hover:text-fg hover:border-border'
                    )}
                  >
                    <Code2 className="h-4 w-4 mr-2" /> Raw Proto Output
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('headers');
                      trackResponsePanelInteraction('tab_switch', 'headers');
                    }}
                    className={clsx(
                      'pb-3 inline-flex items-center text-sm font-medium border-b-2',
                      activeTab === 'headers'
                        ? 'border-accent text-accent'
                        : 'border-transparent text-muted hover:text-fg hover:border-border'
                    )}
                  >
                    <List className="h-4 w-4 mr-1" /> Response Headers
                  </button>
                </nav>
                <div className="flex items-center space-x-3 flex-wrap gap-y-2 justify-end">
                  <div className={`px-3 py-1 rounded-full text-sm font-medium ${getStatusColor(resp.status)}`}>
                    {resp.status} {getStatusText(resp.status)}
                  </div>
                  {typeof durationMs === 'number' && (
                    <RichTooltip
                      position="bottom"
                      content={<TimingTooltipContent durationMs={durationMs} timings={timings} />}
                    >
                      <div className="text-sm text-muted cursor-default hover:text-fg transition-colors">{durationMs} ms</div>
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
              </div>
            </div>

            {/* Tab body */}
            <div className={`p-4 ${isFlexibleHeight ? 'flex-1 min-h-0 flex flex-col' : 'flex-1 flex flex-col'}`}>
              {activeTab === 'decoded' ? (
                <div className={isFlexibleHeight ? 'flex flex-col h-full min-h-0' : 'flex flex-col h-full'}>
                  {resp.decoded ? (
                    <div
                      key={isFlexibleHeight ? 'flexible' : 'fixed'}
                      className="flex-1 min-h-0"
                      style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                    >
                      <EnhancedJsonViewer
                        data={safeParse(resp.decoded)}
                        schema={responseSchema}
                        responseType={responseType}
                        showLineNumbers={true}
                      />
                    </div>
                  ) : (
                    <div className="h-full flex items-center justify-center text-muted">
                      <div className="text-center">
                        <p className="text-sm">No decoded response</p>
                        <p className="text-xs">This response could not be decoded</p>
                      </div>
                    </div>
                  )}
                </div>
              ) : activeTab === 'rawProto' ? (
                <div className={isFlexibleHeight ? 'flex flex-col h-full min-h-0' : 'flex flex-col h-full'}>
                  {resp.raw ? (
                    <>
                      <div className="flex items-center justify-between mb-2">
                        <h3 className="text-sm font-medium text-fg">Raw Proto Output</h3>
                        <button
                          onClick={() => copyToClipboard(resp.raw!, 'raw')}
                          className="inline-flex items-center text-sm text-muted hover:text-fg transition-colors"
                        >
                          {copiedField === 'raw' ? (
                            <Check className="h-4 w-4 mr-1" />
                          ) : (
                            <Copy className="h-4 w-4 mr-1" />
                          )}
                          {copiedField === 'raw' ? 'Copied!' : 'Copy'}
                        </button>
                      </div>
                      <div
                        key={isFlexibleHeight ? 'flexible' : 'fixed'}
                        className="overflow-x-hidden overflow-y-auto custom-scrollbar flex-1 min-h-0"
                        style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                      >
                        <JsonViewer data={resp.raw} showLineNumbers defaultExpanded />
                      </div>
                    </>
                  ) : (
                    <div className="h-full flex items-center justify-center text-muted">
                      <div className="text-center">
                        <p className="text-sm">No raw response</p>
                        <p className="text-xs">This response has no raw content</p>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className={isFlexibleHeight ? 'flex flex-col h-full min-h-0' : 'flex flex-col h-full'}>
                  <div
                    key={isFlexibleHeight ? 'flexible' : 'fixed'}
                    className="overflow-x-hidden overflow-y-auto custom-scrollbar flex-1 min-h-0"
                    style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                  >
                    {Object.keys(resp.headers).length === 0 ? (
                      <div className="h-full flex items-center justify-center text-muted">
                        <div className="text-center">
                          <p className="text-sm">No headers received</p>
                          <p className="text-xs">This response has no headers</p>
                        </div>
                      </div>
                    ) : (
                      <ResponseHeadersView headers={resp.headers} onCopy={copyToClipboard} copiedField={copiedField} />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Helper function to categorize headers
function categorizeHeaders(headers: Record<string, string>): { content: Array<[string, string]>, custom: Array<[string, string]> } {
  const content: Array<[string, string]> = [];
  const custom: Array<[string, string]> = [];
  
  const contentHeaders = ['content-type', 'content-length', 'content-encoding', 'content-disposition', 'content-language', 'content-location', 'content-range'];
  
  for (const [key, value] of Object.entries(headers)) {
    const lowerKey = key.toLowerCase();
    if (contentHeaders.includes(lowerKey)) {
      content.push([key, value]);
    } else {
      custom.push([key, value]);
    }
  }
  
  return { content, custom };
}

// Response Headers View Component
const ResponseHeadersView: React.FC<{
  headers: Record<string, string>;
  onCopy: (text: string, field: string) => void;
  copiedField: string | null;
}> = ({ headers, onCopy, copiedField }) => {
  const { content, custom } = categorizeHeaders(headers);
  const isImportantHeader = (key: string) => {
    const lowerKey = key.toLowerCase();
    return lowerKey.includes('proto') || lowerKey.includes('x-proto') || lowerKey === 'x-demo-type';
  };

  const HeaderRow: React.FC<{ keyName: string; value: string; isImportant?: boolean }> = ({ keyName, value, isImportant = false }) => {
    const fieldId = `header-${keyName}`;
    const isCopied = copiedField === fieldId;
    
    return (
      <div className={clsx(
        'flex items-center gap-3 py-2 px-3 rounded hover:bg-json-row-hover transition-colors group',
        isImportant && 'bg-json-oneof/10'
      )}>
        <div className="flex-1 min-w-0">
          <span className={clsx(
            'text-xs font-medium',
            isImportant ? 'text-json-oneof' : 'text-info'
          )}>
            {keyName}
          </span>
          <span className="text-xs text-muted mx-2">:</span>
          <span className="text-xs text-warning break-all">{value}</span>
        </div>
        <button
          type="button"
          onClick={() => onCopy(value, fieldId)}
          className={clsx(
            'opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded hover:bg-json-row-hover',
            isCopied && 'opacity-100 text-accent'
          )}
          title={isCopied ? 'Copied!' : 'Copy value'}
          aria-label="Copy header value"
        >
          {isCopied ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <Copy className="h-3.5 w-3.5 text-muted" />
          )}
        </button>
      </div>
    );
  };

  return (
    <div className="p-4 space-y-4">
      {content.length > 0 && (
        <div>
          <div className="text-xs uppercase text-muted mb-2 px-3">Content</div>
          <div className="bg-card border border-border rounded-md divide-y divide-border">
            {content.map(([key, value]) => (
              <HeaderRow key={key} keyName={key} value={value} />
            ))}
          </div>
        </div>
      )}
      
      {custom.length > 0 && (
        <div>
          <div className="text-xs uppercase text-muted mb-2 px-3">Custom / Proto</div>
          <div className="bg-card border border-border rounded-md divide-y divide-border">
            {custom.map(([key, value]) => (
              <HeaderRow key={key} keyName={key} value={value} isImportant={isImportantHeader(key)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

// Helper function to get status text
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
    500: 'Internal Server Error',
    502: 'Bad Gateway',
    503: 'Service Unavailable',
  };
  return statusTexts[status] || 'Unknown';
}
