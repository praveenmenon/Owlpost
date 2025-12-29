import React, { useState } from 'react';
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
import clsx from 'clsx';

interface ResponseData {
  status: number;
  headers: Record<string, string>;
  decoded?: string;
  raw?: string;
  decodeError?: string;
}

interface ResponsePanelProps {
  response: ResponseData | null;
  isLoading: boolean;
  error?: string;
  durationMs?: number;
  sizeBytes?: number;
  isFlexibleHeight?: boolean; // Whether to use flexible height mode
  collapsed?: boolean;
  onCollapseChange?: (collapsed: boolean) => void;
  isSavedRequest?: boolean;
}

export const ResponsePanel: React.FC<ResponsePanelProps> = ({
  response,
  isLoading,
  error,
  durationMs,
  sizeBytes,
  isFlexibleHeight = false,
  collapsed,
  onCollapseChange,
  isSavedRequest = false,
}) => {
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'decoded' | 'rawProto' | 'headers'>('decoded');
  const [internalCollapsed, setInternalCollapsed] = useState<boolean>(false);

  const isCollapsed = typeof collapsed === 'boolean' ? collapsed : internalCollapsed;
  const setCollapsed = (v: boolean) => {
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
        <div className="px-4 py-3 bg-bg z-10">
          <button
            type="button"
            onClick={() => setCollapsed(!isCollapsed)}
            className="w-full flex items-center justify-between text-left hover:bg-card/50 rounded px-1.5"
            aria-expanded={!isCollapsed}
          >
            <h3 className="text-sm font-medium text-fg">Response</h3>
            <span className="inline-flex items-center text-sm text-muted">
              {isCollapsed ? (
                <>
                  <ChevronRight className="h-4 w-4 mr-1" /> Expand
                </>
              ) : (
                <>
                  <ChevronDown className="h-4 w-4 mr-1" /> Collapse
                </>
              )}
            </span>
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
      <div className="px-4 py-3 bg-bg z-10">
          <button
            type="button"
          onClick={() => setCollapsed(!isCollapsed)}
          className="w-full flex items-center justify-between text-left hover:bg-card/50 rounded px-1.5"
            aria-expanded={!isCollapsed}
          >
            <h3 className="text-sm font-medium text-fg">Response</h3>
            <span className="inline-flex items-center text-sm text-muted">
              {isCollapsed ? (
                <>
                  <ChevronRight className="h-4 w-4 mr-1" /> Expand
                </>
              ) : (
                <>
                  <ChevronDown className="h-4 w-4 mr-1" /> Collapse
                </>
              )}
            </span>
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
        <div className="px-4 py-3 bg-bg z-10">
          <button
            type="button"
            onClick={() => setCollapsed(!isCollapsed)}
            className="w-full flex items-center justify-between text-left hover:bg-card/50 rounded px-1.5"
            aria-expanded={!isCollapsed}
          >
            <h3 className="text-sm font-medium text-fg">Response</h3>
            <span className="inline-flex items-center text-sm text-muted">
              {isCollapsed ? (
                <>
                  <ChevronRight className="h-4 w-4 mr-1" /> Expand
                </>
              ) : (
                <>
                  <ChevronDown className="h-4 w-4 mr-1" /> Collapse
                </>
              )}
            </span>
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
            <div className="px-4 py-3 border-b border-border">
              <div className="flex items-center justify-between">
                <nav className="flex space-x-6">
                  <button
                    type="button"
                    onClick={() => setActiveTab('decoded')}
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
                    onClick={() => setActiveTab('rawProto')}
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
                    onClick={() => setActiveTab('headers')}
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
                    <div className="text-sm text-muted">{durationMs} ms</div>
                  )}
                  {typeof sizeBytes === 'number' && (
                    <div className="text-sm text-muted">{formatBytes(sizeBytes)}</div>
                  )}
                  {useCompactSavedHeader && (
                    <button
                      type="button"
                      onClick={() => setCollapsed(!isCollapsed)}
                      className="inline-flex items-center text-sm text-muted hover:text-fg transition-colors"
                      aria-expanded={!isCollapsed}
                      aria-label={isCollapsed ? 'Expand response' : 'Collapse response'}
                    >
                      <ChevronDown className="h-4 w-4 mr-1" /> Collapse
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
                    <>
                      <div className="flex items-center justify-between mb-2">
                        <h3 className="text-sm font-medium text-fg">Decoded Response (Protobuf → JSON)</h3>
                        <button
                          onClick={() => copyToClipboard(resp.decoded!, 'decoded')}
                          className="inline-flex items-center text-sm text-muted hover:text-fg transition-colors"
                        >
                          {copiedField === 'decoded' ? (
                            <Check className="h-4 w-4 mr-1" />
                          ) : (
                            <Copy className="h-4 w-4 mr-1" />
                          )}
                          {copiedField === 'decoded' ? 'Copied!' : 'Copy'}
                        </button>
                      </div>
                      <div
                        key={isFlexibleHeight ? 'flexible' : 'fixed'}
                        className="overflow-auto custom-scrollbar flex-1 min-h-0"
                        style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { flex: '1 1 0', minHeight: '200px' }}
                      >
                        <JsonViewer data={safeParse(resp.decoded)} showLineNumbers defaultExpanded />
                      </div>
                    </>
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
                        className="overflow-auto custom-scrollbar flex-1 min-h-0"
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
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-medium text-fg">Response Headers</h3>
                  </div>
                  <div
                    key={isFlexibleHeight ? 'flexible' : 'fixed'}
                    className="bg-card border border-border p-3 rounded-md overflow-auto custom-scrollbar flex-1 min-h-0"
                    style={isFlexibleHeight ? { flex: '1 1 0', minHeight: '200px' } : { maxHeight: '24rem', minHeight: '200px' }}
                  >
                    {Object.entries(resp.headers).map(([key, value]) => (
                      <div key={key} className="text-xs mb-2">
                        <div className="font-medium text-fg">{key}</div>
                        <div className="text-muted break-all">{value}</div>
                      </div>
                    ))}
                    {Object.keys(resp.headers).length === 0 && (
                      <div className="h-full flex items-center justify-center text-muted">
                        <div className="text-center">
                          <p className="text-sm">No headers received</p>
                          <p className="text-xs">This response has no headers</p>
                        </div>
                      </div>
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
