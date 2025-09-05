// NOTE: This is the full component with just the Protobuf Configuration section
// changed to a side-by-side label/field layout.

import React, { useState, useEffect, useRef } from 'react';
import { Play, Save, Code2, List } from 'lucide-react';
import clsx from 'clsx';
import { Collection, Environment, MessageType, BodyField, HeaderKV, MessageField, RunRequest } from '../lib/types';
import { BodyEditor } from './BodyEditor';
import { VariableAwareInput } from './VariableAwareInput';
import { NestedBodyEditor } from './NestedBodyEditor';
import { HeadersEditor } from './HeadersEditor';
import { ResponsePanel } from './ResponsePanel';

import { useRunRequest, useCollectionMessageTypes } from '../lib/useData';
import { protoApi, saveRequest as saveRequestApi } from '../lib/api';
import { MessageSchemaMeta } from '../lib/types';
import { useQueryClient } from 'react-query';
import { Dropdown } from './Dropdown';

interface RequestEditorProps {
  collection: Collection | null;
  requestId: string | null;
  environment: Environment | null;
  messageTypes: MessageType[];
  onRequestRun: (response: any) => void;
  onRequestDataChange?: (data: { url: string; headers: HeaderKV[]; body: BodyField[] }) => void;
}

export const RequestEditor: React.FC<RequestEditorProps> = ({
  collection,
  requestId,
  environment,
  messageTypes,
  onRequestRun,
  onRequestDataChange
}) => {
  const [requestName, setRequestName] = useState('Untitled Request');
  const [method, setMethod] = useState('GET');
  const [url, setUrl] = useState('');
  const [protoMessage, setProtoMessage] = useState('');
  const [responseType, setResponseType] = useState('');
  const [errorResponseType, setErrorResponseType] = useState('');
  const [timeoutSeconds, setTimeoutSeconds] = useState(30);
  const [headers, setHeaders] = useState<HeaderKV[]>([]);
  const [body, setBody] = useState<BodyField[]>([]);
  const [response, setResponse] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messageFields, setMessageFields] = useState<MessageField[]>([]);
  const [schema, setSchema] = useState<MessageSchemaMeta | null>(null);
  const [activeLeftTab, setActiveLeftTab] = useState<'proto' | 'headers'>('proto');

  // Request area sizing
  const [requestHeight, setRequestHeight] = useState<number>(400);
  const [isResizingVertical, setIsResizingVertical] = useState<boolean>(false);
  const [hasUserResized, setHasUserResized] = useState<boolean>(false);
  const [showOverwriteModal, setShowOverwriteModal] = useState<boolean>(false);
  const [responseCollapsed, setResponseCollapsed] = useState<boolean>(false);

  const runRequest = useRunRequest();
  const queryClient = useQueryClient();
  const lastRequestIdRef = useRef<string | null>(null);
  const resizableAreaRef = useRef<HTMLDivElement | null>(null);
  const initializedResizeRef = useRef<boolean>(false);
  const requestBodyContentRef = useRef<HTMLDivElement | null>(null);
  const initialRequestHeightRef = useRef<number | null>(null);
  const lastExpandedHeightRef = useRef<number | null>(null);
  const collapsedByDragRef = useRef<boolean>(false);

  const { data: collectionMessageTypes } = useCollectionMessageTypes(collection?.id || null);
  
  const availableMessageTypes = React.useMemo(() => {
    if (!collectionMessageTypes) return messageTypes;
    const collectionTypes = collectionMessageTypes || [];
    const globalTypes = messageTypes || [];
    const mergedTypes = [...collectionTypes];
    globalTypes.forEach(globalType => {
      const exists = collectionTypes.some((t: MessageType) => t.fqName === globalType.fqName);
      if (!exists) mergedTypes.push(globalType);
    });
    mergedTypes.sort((a, b) => {
      const packageA = a.package || '';
      const packageB = b.package || '';
      if (packageA !== packageB) return packageA.localeCompare(packageB);
      const nameA = a.name || '';
      const nameB = b.name || '';
      return nameA.localeCompare(nameB);
    });
    return mergedTypes;
  }, [collectionMessageTypes, messageTypes]);

  useEffect(() => {
    const lastId = lastRequestIdRef.current;

    if (collection && requestId) {
      const request = collection.requests.find(r => r.id === requestId);
      if (request) {
        setRequestName(request.name || 'Untitled Request');
        setMethod(request.method);
        setUrl(request.url);
        setProtoMessage(request.protoMessage || '');
        setResponseType(request.responseType || '');
        setErrorResponseType(request.errorResponseType || '');
        setTimeoutSeconds(request.timeoutSeconds || 30);
        setHeaders(request.headers || []);
        setBody(request.body || []);
        if ((request as any).lastResponse) {
          setResponse((request as any).lastResponse);
        } else {
          try {
            const cached = localStorage.getItem(`requestResp:${requestId}`);
            setResponse(cached ? JSON.parse(cached) : null);
          } catch {
            setResponse(null);
          }
        }
        lastRequestIdRef.current = requestId;
        return;
      }
    }
    if (collection && !requestId && lastId !== requestId) {
      setRequestName('Untitled Request');
      setMethod('GET');
      setUrl('');
      setProtoMessage('');
      setResponseType('');
      setErrorResponseType('');
      setTimeoutSeconds(30);
      setHeaders([]);
      setBody([]);
      setMessageFields([]);
      setSchema(null);
      setResponse(null);
      lastRequestIdRef.current = requestId || null;
    }
    if (!collection) {
      setRequestName('Untitled Request');
      setMethod('GET');
      setUrl('');
      setProtoMessage('');
      setResponseType('');
      setErrorResponseType('');
      setTimeoutSeconds(30);
      setHeaders([]);
      setBody([]);
      setMessageFields([]);
      setSchema(null);
      setResponse(null);
    }
  }, [collection, requestId]);

  const isTimestamp = (f: MessageField) =>
    !!(f.message && f.messageType && f.messageType.includes('google.protobuf.Timestamp'));

  useEffect(() => {
    if (protoMessage) {
      (async () => {
        try { setSchema(await protoApi.getMessageSchema(protoMessage)); } catch { setSchema(null); }
        try {
          const r = await protoApi.getMessageFields(protoMessage);
          setMessageFields(r.fields);
        } catch {
          setMessageFields([]);
        }
      })();
    } else {
      setMessageFields([]);
      setSchema(null);
    }
  }, [protoMessage]);

  useEffect(() => {
    if (!protoMessage || (body && body.length > 0) || !messageFields.length) return;

    const oneofPrefixes = new Set<string>();
    messageFields.forEach((f) => {
      if ((f as any).oneof && f.message && (f.path || f.name)) {
        oneofPrefixes.add((f.path || f.name)!);
      }
    });

    const generatedFields: BodyField[] = messageFields
      .filter(f => !isTimestamp(f))
      .filter(f => {
        if ((f as any).oneof) return false;
        const p = (f.path || f.name) || '';
        for (const pref of oneofPrefixes) if (p.startsWith(pref + '.')) return false;
        return true;
      })
      .map(field => ({ path: field.path || field.name, value: getDefaultValueForField(field) }));
    setBody(generatedFields);
  }, [protoMessage, messageFields]);

  useEffect(() => {
    if (onRequestDataChange) {
      onRequestDataChange({ url, headers, body });
    }
  }, [url, headers, body, onRequestDataChange]);

  useEffect(() => {
    initializedResizeRef.current = false;
  }, [requestId]);

  useEffect(() => {
    if (initializedResizeRef.current) return;
    const area = resizableAreaRef.current;
    if (!area) return;
    requestAnimationFrame(() => {
      const availableHeight = area.clientHeight;
      if (availableHeight > 0) {
        const half = Math.max(240, Math.floor((availableHeight - 2) / 2));
        setRequestHeight(half);
        initialRequestHeightRef.current = half;
        lastExpandedHeightRef.current = half;
        setHasUserResized(true);
        initializedResizeRef.current = true;
      }
    });
  }, [collection, requestId]);

  useEffect(() => {
    if (!hasUserResized) return;
    const area = resizableAreaRef.current;
    if (!area) return;
    const measure = () => {
      const natural = area.scrollHeight;
      const parent = area.parentElement as HTMLElement | null;
      const available = parent ? parent.clientHeight : window.innerHeight;
      if (natural && Number.isFinite(natural)) {
        const minTarget = Math.max(240, Math.floor(available * 0.5));
        const target = Math.max(minTarget, natural);
        const clamped = Math.max(160, Math.min(900, target));
        setRequestHeight(clamped);
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(measure));
  }, [hasUserResized]);

  const showRequestBody = (method !== 'GET' || !!protoMessage);
  const prevShowRef = useRef<boolean>(showRequestBody);
  useEffect(() => {
    if (showRequestBody && !prevShowRef.current) {
      setResponseCollapsed(true);
    }
    prevShowRef.current = showRequestBody;
  }, [showRequestBody]);

  const handleGenerateFromProtoClick = (fields: MessageField[]) => {
    if (!fields?.length) return;
    if (body.length > 0) {
      setPendingGeneratedFields(fields as any);
      setShowOverwriteModal(true);
      return;
    }
    applyGeneratedFields(fields);
  };

  const [pendingGeneratedFields, setPendingGeneratedFields] = useState<MessageField[] | null>(null);
  const applyGeneratedFields = (fields: MessageField[]) => {
    const oneofPrefixes = new Set<string>();
    fields.forEach((f) => {
      if ((f as any).oneof && f.message && (f.path || f.name)) {
        oneofPrefixes.add((f.path || f.name)!);
      }
    });

    const generated: BodyField[] = fields
      .filter(f => !isTimestamp(f))
      .filter(f => {
        if ((f as any).oneof) return false;
        const p = (f.path || f.name) || '';
        for (const pref of oneofPrefixes) if (p.startsWith(pref + '.')) return false;
        return true;
      })
      .map(f => ({ path: f.path || f.name, value: getDefaultValueForField(f) }));
    setBody(generated);
  };

  const getDefaultValueForField = (field: MessageField): string => {
    if (field.repeated) return '[]';
    if ((field as any).enum && Array.isArray((field as any).enumValues)) {
      const opts = (field as any).enumValues as string[];
      return opts[0] || '';
    }
    const t = (field.type || '').toUpperCase();
    switch (t) {
      case 'STRING': case 'TYPE_STRING': return '';
      case 'INT32': case 'INT64': case 'UINT32': case 'UINT64':
      case 'SINT32': case 'SINT64': case 'FIXED32': case 'FIXED64':
      case 'SFIXED32': case 'SFIXED64': case 'TYPE_INT32': case 'TYPE_INT64':
      case 'TYPE_UINT32': case 'TYPE_UINT64': case 'TYPE_SINT32': case 'TYPE_SINT64':
      case 'TYPE_FIXED32': case 'TYPE_FIXED64': case 'TYPE_SFIXED32': case 'TYPE_SFIXED64': return '0';
      case 'FLOAT': case 'DOUBLE': case 'TYPE_FLOAT': case 'TYPE_DOUBLE': return '0.0';
      case 'BOOL': case 'TYPE_BOOL': return 'false';
      case 'BYTES': case 'TYPE_BYTES': return '';
      default: return field.message ? '{}' : '';
    }
  };

  const handleSend = async () => {
    if (!url.trim()) return;
    // Ensure response section is visible for the user when sending
    setResponseCollapsed(false);
    setIsLoading(true);
    setError(null);
    setResponse(null);
    const startedAt = performance.now();

    try {
      const variables: Record<string, string> = { ...(collection?.variables || {}), ...(environment?.variables || {}) };
      const headersMap: Record<string, string> = {};
      headers.forEach(h => { if (h.key.trim()) headersMap[h.key.trim()] = h.value; });

      let effectiveBody = body;
      if (collection?.requests && requestId) {
        const saved = collection.requests.find(r => r.id === requestId);
        if (saved?.body?.length) {
          const merged: Record<string, any> = {};
          saved.body.forEach((b) => { if (b.path) merged[b.path] = b.value; });
          body.forEach((b) => { if (b.path) merged[b.path] = b.value; });
          effectiveBody = Object.entries(merged).map(([path, value]) => ({ path, value }));
        }
      }

      const requestData: RunRequest = {
        method, url, protoMessage: protoMessage || undefined,
        responseType: responseType || undefined,
        errorResponseType: errorResponseType || undefined,
        headers: headersMap, body: effectiveBody, timeoutSeconds, variables
      } as any;

      (requestData as any).collectionId = collection?.id || undefined;
      (requestData as any).requestId = requestId || undefined;

      const resp = await runRequest.mutateAsync(requestData);
      setResponse(resp);

      try {
        const durationMs = Math.round(performance.now() - startedAt);
        let sizeBytes: number | undefined;
        if (typeof (resp as any)?.raw === 'string') sizeBytes = new TextEncoder().encode((resp as any).raw).length;
        else if (typeof (resp as any)?.decoded === 'string') sizeBytes = new TextEncoder().encode((resp as any).decoded).length;
        else if ((resp as any)?.headers) {
          const headers: Record<string, string> = (resp as any).headers || {};
          const key = Object.keys(headers).find(k => k.toLowerCase() === 'content-length');
          if (key) {
            const val = parseInt(headers[key], 10);
            if (!Number.isNaN(val)) sizeBytes = val;
          }
        }
        (resp as any).__meta = { durationMs, sizeBytes };
      } catch {}

      if (requestId) {
        try { localStorage.setItem(`requestResp:${requestId}`, JSON.stringify(resp)); } catch {}
      }
      onRequestRun(resp);
    } catch (err) {
      console.error('Failed to run request:', err);
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSave = async () => {
    if (!collection) return;
    try {
      const headersMap: Record<string, any> = {};
      headers.forEach(h => { if (h.key.trim()) headersMap[h.key.trim()] = h.value; });
      const bodyModel: Record<string, any> = {};
      body.forEach(b => { if (b.path) bodyModel[b.path] = b.value; });

      const payload = {
        collection: collection.id ? { id: collection.id } : { name: collection.name, description: (collection as any).description },
        request: {
          id: requestId || undefined,
          name: requestName || 'Untitled Request',
          verb: method,
          url,
          headers: headersMap,
          bodyModel,
          protoMessageFqmn: protoMessage || undefined,
          responseMessageFqmn: responseType || undefined,
          errorResponseMessageFqmn: errorResponseType || undefined,
          timeoutMs: timeoutSeconds * 1000,
        }
      };

      const saved = await saveRequestApi(payload as any);
      if (!requestId && (saved as any)?.request?.id && response) {
        try { localStorage.setItem(`requestResp:${(saved as any).request.id}`, JSON.stringify(response)); } catch {}
      }
      queryClient.invalidateQueries('collections');
      if (collection.id) queryClient.invalidateQueries(['collection', collection.id]);
    } catch (e) {
      console.error('Failed to save request:', e);
    }
  };

  if (!collection) {
    return (
      <div className="flex-1 flex items-center justify-center bg-card">
        <div className="text-center text-muted">
          <p className="text-lg">Select a collection to get started</p>
          <p className="text-sm">Or create a new collection to begin</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`flex-1 flex flex-col min-h-0 bg-bg text-fg ${isResizingVertical ? 'select-none' : ''}`}>
      {/* Header */}
      <div className="border-b border-border p-4 pb-[9px] relative z-40">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <input
              type="text"
              value={requestName}
              onChange={(e) => setRequestName(e.target.value)}
              placeholder="Request name"
              className="w-64 border border-border rounded-md px-3 py-2 text-sm bg-card text-fg placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent"
            />
            <button
              onClick={handleSave}
              disabled={!collection}
              className="inline-flex items-center px-4 py-2 border border-border rounded-md text-sm font-medium text-fg bg-card hover:bg-card/70 focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent transition-colors disabled:opacity-50"
            >
              <Save className="h-4 w-4 mr-2" /> Save
            </button>
          </div>

          <div className="flex items-center space-x-4">
            <div className="w-28">
              <Dropdown
                options={['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].map(m => ({ label: m, value: m }))}
                value={method}
                onChange={setMethod}
                labelClassName={
                  method === 'GET' ? 'text-success' :
                  method === 'POST' ? 'text-info' :
                  method === 'PUT' ? 'text-warning' :
                  method === 'PATCH' ? 'text-warning' :
                  method === 'DELETE' ? 'text-danger' :
                  method === 'HEAD' ? 'text-info' :
                  method === 'OPTIONS' ? 'text-info' :
                  undefined
                }
                itemClassNameFn={(opt) => (
                  opt.value === 'GET' ? 'text-success' :
                  opt.value === 'POST' ? 'text-info' :
                  opt.value === 'PUT' ? 'text-warning' :
                  opt.value === 'PATCH' ? 'text-warning' :
                  opt.value === 'DELETE' ? 'text-danger' :
                  opt.value === 'HEAD' ? 'text-info' :
                  opt.value === 'OPTIONS' ? 'text-info' :
                  'text-fg'
                )}
              />
            </div>
            <div className="flex-1">
              <VariableAwareInput
                value={url}
                onChange={(e) => setUrl((e.target as HTMLInputElement).value)}
                placeholder="Enter the request URL— variables are allowed with {{name}}"
                variables={{ ...(collection?.variables || {}), ...(environment?.variables || {}) }}
                showExplainButton
              />
            </div>
            <button
              onClick={handleSend}
              disabled={runRequest.isLoading || !url.trim()}
              className="inline-flex items-center px-4 py-2 border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-accent/50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              <Play className="h-4 w-4 mr-2" />
              {runRequest.isLoading ? 'Sending...' : 'Send'}
            </button>
          </div>
        </div>
      </div>

      {/* Main - Request Section (expands when response is collapsed) */}
      <div 
        ref={resizableAreaRef}
        className={responseCollapsed ? "flex-1 flex min-h-0" : "flex flex-shrink-0 overflow-hidden"}
        style={responseCollapsed ? undefined : { height: `${requestHeight}px` }}
      >
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <div className="flex flex-col flex-1 min-h-0">
            {/* Tabs */}
            <div className="px-4 pt-2 mt-3 border-b border-border">
              <nav className="flex space-x-6">
                <button
                  type="button"
                  onClick={() => setActiveLeftTab('proto')}
                  className={clsx(
                    'pb-3 inline-flex items-center text-sm font-medium border-b-2',
                    activeLeftTab === 'proto'
                      ? 'border-accent text-accent'
                      : 'border-transparent text-muted hover:text-fg hover:border-border'
                  )}
                >
                  <Code2 className="h-4 w-4 mr-2" /> Protobuf Configuration
                </button>
                <button
                  type="button"
                  onClick={() => setActiveLeftTab('headers')}
                  className={clsx(
                    'pb-3 inline-flex items-center text-sm font-medium border-b-2',
                    activeLeftTab === 'headers'
                      ? 'border-accent text-accent'
                      : 'border-transparent text-muted hover:text-fg hover:border-border'
                  )}
                >
                  <List className="h-4 w-4 mr-2" /> Headers
                </button>
              </nav>
            </div>

            {/* Tab content */}
            <div className="px-4 py-3">
              {activeLeftTab === 'proto' ? (
                <div className="space-y-3">
                  {/* Request */}
                  <div className="grid grid-cols-4 items-center gap-4">
                    <label className="text-sm font-medium text-fg">
                      Request Message Type
                    </label>
                    <div className="col-span-3">
                      <Dropdown
                        options={availableMessageTypes.map((m) => ({ label: m.fqName, value: m.fqName }))}
                        value={protoMessage}
                        onChange={setProtoMessage}
                        placeholder="Select message type"
                        className="w-full"
                        searchable
                        searchPlaceholder="Search message types..."
                      />
                    </div>
                  </div>

                  {/* Success */}
                  <div className="grid grid-cols-4 items-center gap-4">
                    <label className="text-sm font-medium text-fg">
                      Success Response Message Type
                    </label>
                    <div className="col-span-3">
                      <Dropdown
                        options={availableMessageTypes.map((m) => ({ label: m.fqName, value: m.fqName }))}
                        value={responseType}
                        onChange={setResponseType}
                        placeholder="Select message type"
                        className="w-full"
                        searchable
                        searchPlaceholder="Search message types..."
                      />
                    </div>
                  </div>

                  {/* Error */}
                  <div className="grid grid-cols-4 items-center gap-4">
                    <label className="text-sm font-medium text-fg">
                      Error Response Message Type
                    </label>
                    <div className="col-span-3">
                      <Dropdown
                        options={availableMessageTypes.map((m) => ({ label: m.fqName, value: m.fqName }))}
                        value={errorResponseType}
                        onChange={setErrorResponseType}
                        placeholder="Select message type"
                        className="w-full"
                        searchable
                        searchPlaceholder="Search message types..."
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <HeadersEditor
                  headers={headers}
                  onChange={setHeaders}
                  variables={{ ...(collection?.variables || {}), ...(environment?.variables || {}) }}
                />
              )}
            </div>

            {/* Body */}
            {showRequestBody && (
              <div className="border-t border-border p-4 flex flex-col flex-1 min-h-0">
                <div className="w-full flex items-center justify-between mb-2">
                  <h3 className="text-sm font-medium text-fg">Request Body</h3>
                </div>
                <div
                  ref={requestBodyContentRef}
                  className="bg-card p-3 rounded-md custom-scrollbar flex-1 min-h-0 overflow-auto"
                >
                  {messageFields?.length ? (
                    <NestedBodyEditor
                      fields={messageFields}
                      values={body}
                      onChange={setBody}
                      // @ts-ignore
                      schema={schema || undefined}
                    />
                  ) : (
                    <BodyEditor
                      body={body}
                      onChange={setBody}
                      protoMessage={protoMessage}
                      messageFields={messageFields}
                      onGenerateFromProto={handleGenerateFromProtoClick}
                      showHeader={false}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Vertical Resize Handle (hidden when response is collapsed) */}
      {!responseCollapsed && (
      <div
        className="relative z-40 w-full h-3 cursor-row-resize group"
        onMouseDown={(e) => {
          e.preventDefault();
          setIsResizingVertical(true);
          
          const startY = e.clientY;
          const requestSection = e.currentTarget.previousElementSibling as HTMLElement;
          const currentHeight = requestSection ? requestSection.offsetHeight : requestHeight;
          const containerEl = e.currentTarget.parentElement as HTMLElement | null;
          const handleEl = e.currentTarget as HTMLElement;
          
          if (!hasUserResized) {
            setRequestHeight(currentHeight);
            setHasUserResized(true);
          }
          
          const startHeight = hasUserResized ? requestHeight : currentHeight;
          
          const onMove = (ev: MouseEvent) => {
            const deltaY = ev.clientY - startY;
            const area = resizableAreaRef.current;
            let minSnap = 160;
            if (area) {
              const areaTop = area.getBoundingClientRect().top;
              const contentEl = requestBodyContentRef.current;
              if (contentEl) {
                const contentTop = contentEl.getBoundingClientRect().top;
                const computed = Math.floor(contentTop - areaTop + 32);
                if (Number.isFinite(computed) && computed > 120) minSnap = computed;
              }
            }
            // Prevent dragging past the response header: keep a minimum response height
            let maxRequest = 800;
            if (area && containerEl) {
              const areaRect = area.getBoundingClientRect();
              const containerRect = containerEl.getBoundingClientRect();
              const handleHeight = handleEl?.offsetHeight || 1;
              const responseHeaderMin = 40; // keep at least header visible
              const availableFromAreaTop = containerRect.bottom - areaRect.top;
              const computedMax = Math.floor(availableFromAreaTop - (responseHeaderMin + handleHeight));
              if (Number.isFinite(computedMax)) {
                maxRequest = Math.max(minSnap, computedMax);
              }
            }
            const targetHeight = startHeight + deltaY;
            // If user drags to the bottom limit, snap to collapsed
            const snapThreshold = 4; // px tolerance before snapping
            if (targetHeight >= maxRequest - snapThreshold) {
              setRequestHeight(maxRequest);
              setResponseCollapsed(true);
              collapsedByDragRef.current = true;
              setIsResizingVertical(false);
              document.removeEventListener('mousemove', onMove);
              document.removeEventListener('mouseup', onUp);
              return;
            }
            const newHeight = Math.max(minSnap, Math.min(maxRequest, targetHeight));
            setRequestHeight(newHeight);
            lastExpandedHeightRef.current = newHeight;
          };
          
          const onUp = () => {
            setIsResizingVertical(false);
            // Final clamp to avoid overshoot
            const area = resizableAreaRef.current;
            if (area && containerEl) {
              const areaRect = area.getBoundingClientRect();
              const containerRect = containerEl.getBoundingClientRect();
              const handleHeight = handleEl?.offsetHeight || 1;
              const responseHeaderMin = 40;
              const availableFromAreaTop = containerRect.bottom - areaRect.top;
              const computedMax = Math.floor(availableFromAreaTop - (responseHeaderMin + handleHeight));
              if (Number.isFinite(computedMax)) {
                setRequestHeight(h => {
                  const clamped = Math.max(160, Math.min(computedMax, h));
                  lastExpandedHeightRef.current = clamped;
                  return clamped;
                });
              }
            }
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
          };
          
          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        }}
        role="separator"
        aria-orientation="horizontal"
        title="Drag to resize request/response sections"
      >
        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1px] bg-border group-hover:bg-accent transition-colors" />
      </div>)}

      {/* Response Panel */}
      <div
        className={
          responseCollapsed
            ? 'border-t border-border h-[36px] flex-none overflow-hidden sticky bottom-0 z-20'
            : 'flex-1 min-h-0'
        }
        style={responseCollapsed ? { bottom: 0 } : { minHeight: '200px' }}
      >
        <ResponsePanel
          response={response}
          isLoading={isLoading}
          error={error || undefined}
          durationMs={(response as any)?.__meta?.durationMs}
          sizeBytes={(response as any)?.__meta?.sizeBytes}
          isFlexibleHeight={true}
          collapsed={responseCollapsed}
          onCollapseChange={(collapsed) => {
            setResponseCollapsed(collapsed);
            if (!collapsed) {
              // If it collapsed due to drag-to-bottom, restore to initial loaded height.
              // Otherwise restore to last expanded height.
              const restore = collapsedByDragRef.current
                ? (initialRequestHeightRef.current ?? lastExpandedHeightRef.current)
                : (lastExpandedHeightRef.current ?? initialRequestHeightRef.current);
              if (restore && Number.isFinite(restore)) {
                setRequestHeight(restore);
              }
              collapsedByDragRef.current = false;
            }
          }}
        />
      </div>

      {/* Overwrite body confirm modal */}
      {showOverwriteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-backdrop-blur backdrop-blur-sm">
          <div className="bg-card rounded-lg shadow-lg w-[560px] p-5" role="dialog" aria-modal="true">
            <h3 className="text-base font-semibold text-fg mb-2">Replace current body?</h3>
            <p className="text-sm text-muted mb-4">This will overwrite the existing body with fields from the selected proto.</p>
            <div className="flex justify-end gap-2">
              <button className="px-3 py-1.5 rounded border text-sm" onClick={() => { setShowOverwriteModal(false); setPendingGeneratedFields(null); }}>Cancel</button>
              <button className="px-3 py-1.5 rounded bg-warning text-warning-fg text-sm"
                onClick={() => { if (pendingGeneratedFields) applyGeneratedFields(pendingGeneratedFields); setShowOverwriteModal(false); setPendingGeneratedFields(null); }}>
                Replace
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
