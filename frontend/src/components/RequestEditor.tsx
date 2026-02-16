// NOTE: This is the full component with the resize/jump fixes applied.

import React, { useState, useEffect, useRef } from 'react';
import { Play, Save, Code2, List, Check, ChevronDown, ChevronRight, AlertTriangle, X, Lock, Plus } from 'lucide-react';
import clsx from 'clsx';
import { Collection, Environment, MessageType, BodyField, HeaderKV, MessageField, RunRequest, RPCMethod } from '../lib/types';
import { BodyEditor } from './BodyEditor';
import { JsonSkinBodyEditor } from './JsonSkinBodyEditor';
import { VariableAwareInput } from './VariableAwareInput';
import { HeadersEditor } from './HeadersEditor';
import { ResponsePanel } from './ResponsePanel';

import { useRunRequest, useCollectionMessageTypes, useCollectionRPCMethods } from '../lib/useData';
import { protoApi, saveRequest as saveRequestApi } from '../lib/api';
import { MessageSchemaMeta } from '../lib/types';
import { useQueryClient } from 'react-query';
import { Dropdown } from './Dropdown';
import { trackRequestExecution, trackRequestError, trackRequestPerformance, trackEnvironmentVariableResolution, trackProtobufUsage, trackRequestSave, trackActivationMilestone } from '../analytics';
import { TransportPlatform } from '../platform/transport';
import { useScrollLock } from '../lib/useScrollLock';

interface RequestEditorProps {
  collection: Collection | null;
  requestId: string | null;
  environment: Environment | null;
  messageTypes: MessageType[];
  onRequestRun: (response: any) => void;
  onRequestDataChange?: (data: { url: string; headers: HeaderKV[]; body: BodyField[] }) => void;
  onSaved?: (collectionId: string, requestId: string) => void;
}

export const RequestEditor: React.FC<RequestEditorProps> = ({
  collection,
  requestId,
  environment,
  messageTypes,
  onRequestRun,
  onRequestDataChange,
  onSaved
}) => {
  const [requestName, setRequestName] = useState('Untitled Request');
  const [nameIsAuto, setNameIsAuto] = useState(true);
  const lastAutoNameRef = useRef<string>('');
  const [method, setMethod] = useState('GET');
  const [url, setUrl] = useState('');
  const [rpcServer, setRpcServer] = useState('');
  const [protoMessage, setProtoMessage] = useState('');
  const [responseType, setResponseType] = useState('');
  const [errorResponseType, setErrorResponseType] = useState('');
  const [timeoutSeconds, setTimeoutSeconds] = useState(30);
  const [headers, setHeaders] = useState<HeaderKV[]>([]);
  const [body, setBody] = useState<BodyField[]>([]);
  /** For client-streaming RPC: array of request messages (each message = BodyField[]). */
  const [clientStreamMessages, setClientStreamMessages] = useState<BodyField[][]>([[]]);
  const [activeStreamTab, setActiveStreamTab] = useState<number>(0);
  const [response, setResponse] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messageFields, setMessageFields] = useState<MessageField[]>([]);
  const [schema, setSchema] = useState<MessageSchemaMeta | null>(null);
  const [isLoadingMessageFields, setIsLoadingMessageFields] = useState<boolean>(false);
  const [activeLeftTab, setActiveLeftTab] = useState<'proto' | 'headers'>('proto');

  // Request area sizing
  const [requestHeight, setRequestHeight] = useState<number>(400);
  const [isResizingVertical, setIsResizingVertical] = useState<boolean>(false);
  const [hasUserResized, setHasUserResized] = useState<boolean>(false);
  const [showOverwriteModal, setShowOverwriteModal] = useState<boolean>(false);
  const [responseCollapsed, setResponseCollapsed] = useState<boolean>(false);
  const [isSaved, setIsSaved] = useState<boolean>(false);
  const [requestBodyCollapsed, setRequestBodyCollapsed] = useState<boolean>(false);
  const [configSectionCollapsed, setConfigSectionCollapsed] = useState<boolean>(false);
  const [showBodyClearedNotice, setShowBodyClearedNotice] = useState<boolean>(false);

  useScrollLock(showOverwriteModal, 'RequestEditorOverwriteModal');

  const prevMethodRef = useRef<string>('GET');
  const pendingBodylessSwitchRef = useRef<{ from: string; to: string } | null>(null);
  const bodyBackupRef = useRef<{
    methodBeforeClear: string;
    protoMessage: string;
    body: BodyField[];
    messageFields: MessageField[];
    schema: MessageSchemaMeta | null;
  } | null>(null);

  const runRequest = useRunRequest();
  const queryClient = useQueryClient();
  const lastRequestIdRef = useRef<string | null>(null);
  const resizableAreaRef = useRef<HTMLDivElement | null>(null);
  const responseContainerRef = useRef<HTMLDivElement | null>(null);
  const initializedResizeRef = useRef<boolean>(false);
  const requestBodyContentRef = useRef<HTMLDivElement | null>(null);
  const requestBodyHeaderRef = useRef<HTMLDivElement | null>(null);
  const jsonSkinToolbarRef = useRef<HTMLDivElement | null>(null);
  const initialRequestHeightRef = useRef<number | null>(null);
  const lastExpandedHeightRef = useRef<number | null>(null);
  const collapsedByDragRef = useRef<boolean>(false);
  const lastExpandedHeightBeforeBodyCollapseRef = useRef<number | null>(null);

  const { data: collectionMessageTypes } = useCollectionMessageTypes(collection?.id || null);
  const { data: collectionRpcMethods } = useCollectionRPCMethods(collection?.id);

  // Track whether the current selection is an RPC method (vs a saved request)
  const isRpcMethod = !!(requestId && requestId.startsWith('rpc::'));
  const activeRpcMethod: RPCMethod | null = React.useMemo(() => {
    if (!isRpcMethod || !collectionRpcMethods) return null;
    const fullMethod = requestId!.slice(5); // strip 'rpc::'
    return collectionRpcMethods.find(m => m.fullMethod === fullMethod) || null;
  }, [isRpcMethod, requestId, collectionRpcMethods]);

  // Derive the RPC path from the active RPC method (read-only)
  const rpcPath = React.useMemo(() => {
    if (!activeRpcMethod) return '';
    // Use httpUri if the proto defines a custom REST path, otherwise derive from fullMethod
    if (activeRpcMethod.httpUri) return activeRpcMethod.httpUri;
    return '/' + activeRpcMethod.fullMethod;
  }, [activeRpcMethod]);

  // Track the original loaded values to detect real user edits
  const originalRef = useRef<{
    name: string;
    method: string;
    url: string;
    protoMessage: string;
    responseType: string;
    errorResponseType: string;
    headers: HeaderKV[];
    body: BodyField[];
  }>({ name: 'Untitled Request', method: 'GET', url: '', protoMessage: '', responseType: '', errorResponseType: '', headers: [], body: [] });

  const availableMessageTypes = React.useMemo(() => {
    if (collection && Array.isArray(collectionMessageTypes)) {
      const list = collectionMessageTypes.slice();
      list.sort((a, b) => {
        const packageA = a.package || '';
        const packageB = b.package || '';
        if (packageA !== packageB) return packageA.localeCompare(packageB);
        const nameA = a.name || '';
        const nameB = b.name || '';
        return nameA.localeCompare(nameB);
      });
      return list;
    }
    const list = (messageTypes || []).slice();
    list.sort((a, b) => {
      const packageA = a.package || '';
      const packageB = b.package || '';
      if (packageA !== packageB) return packageA.localeCompare(packageB);
      const nameA = a.name || '';
      const nameB = b.name || '';
      return nameA.localeCompare(nameB);
    });
    return list;
  }, [collection, collectionMessageTypes, messageTypes]);

  const noMessageTypes = (availableMessageTypes?.length || 0) === 0;

  useEffect(() => {
    const lastId = lastRequestIdRef.current;

    if (collection && requestId) {
      // Handle RPC method selection (synthetic ID with rpc:: prefix)
      if (requestId.startsWith('rpc::') && activeRpcMethod) {
        const rpc = activeRpcMethod;
        const rpcName = `${rpc.serviceName}.${rpc.methodName}`;
        setRequestName(rpcName);
        setNameIsAuto(false);
        setMethod(rpc.httpMethod || 'POST');
        // For RPC, keep rpcServer as the editable part; rpcPath is derived read-only
        // Try to restore last-used server for this collection or default to empty
        const storedServer = (() => { try { return localStorage.getItem(`rpcServer:${collection.id}`) || ''; } catch { return ''; } })();
        setRpcServer(storedServer);
        const path = rpc.httpUri || ('/' + rpc.fullMethod);
        setUrl(storedServer ? storedServer + path : '');
        setProtoMessage(rpc.inputType || '');
        setResponseType(rpc.outputType || '');
        setErrorResponseType('');
        setTimeoutSeconds(30);
        setHeaders([]);
        setBody([]);
        const isClientStream = (rpc.methodType || '') === 'CLIENT_STREAMING';
        setClientStreamMessages(isClientStream ? [[]] : [[]]);
        setActiveStreamTab(0);
        setIsSaved(false); // RPC methods are not "saved requests"
        setRequestBodyCollapsed(false);
        const currentProtoMessage = originalRef.current?.protoMessage || '';
        const protoMessageChanged = currentProtoMessage !== (rpc.inputType || '');
        setIsLoadingMessageFields(protoMessageChanged && !!rpc.inputType);
        originalRef.current = {
          name: rpcName,
          method: rpc.httpMethod || 'POST',
          url: rpc.httpUri || '',
          protoMessage: rpc.inputType || '',
          responseType: rpc.outputType || '',
          errorResponseType: '',
          headers: [],
          body: [],
        };
        setResponse(null);
        lastRequestIdRef.current = requestId;
        return;
      }

      const request = collection.requests?.find(r => r.id === requestId);
      if (request) {
        setRequestName(request.name || 'Untitled Request');
        setNameIsAuto(!request.name || request.name.trim().toLowerCase() === 'untitled request');
        setMethod(request.method);
        setUrl(request.url);
        setProtoMessage(request.protoMessage || '');
        setResponseType(request.responseType || '');
        setErrorResponseType(request.errorResponseType || '');
        setTimeoutSeconds(request.timeoutSeconds || 30);
        setHeaders(request.headers || []);
        setBody(request.body || []);
        setIsSaved(true); // Existing request is saved
        setRequestBodyCollapsed(false);
        // Only set loading state to true if the protoMessage is DIFFERENT from what's currently loaded.
        // This handles two cases:
        // 1. Reloading the same request after save (same protoMessage) - don't reload fields
        // 2. Saving a new request that gets a new ID (same protoMessage) - don't reload fields
        // The protoMessage useEffect only runs when protoMessage changes, so if we set loading=true
        // but protoMessage doesn't change, we'd be stuck in loading state forever.
        const currentProtoMessage = originalRef.current?.protoMessage || '';
        const newProtoMessage = request.protoMessage || '';
        const protoMessageChanged = currentProtoMessage !== newProtoMessage;
        setIsLoadingMessageFields(protoMessageChanged && !!newProtoMessage);
        originalRef.current = {
          name: request.name || 'Untitled Request',
          method: request.method,
          url: request.url,
          protoMessage: request.protoMessage || '',
          responseType: request.responseType || '',
          errorResponseType: request.errorResponseType || '',
          headers: request.headers || [],
          body: request.body || [],
        };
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
    if (collection && !requestId) {
      if (lastId == null) {
        lastRequestIdRef.current = '';
        return;
      }
      if (lastId !== requestId) {
        setRequestName('Untitled Request');
        setNameIsAuto(true);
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
        setIsSaved(false); // New request is not saved yet
        setRequestBodyCollapsed(false);
        setIsLoadingMessageFields(false);
        originalRef.current = { name: 'Untitled Request', method: 'GET', url: '', protoMessage: '', responseType: '', errorResponseType: '', headers: [], body: [] };
        lastRequestIdRef.current = '';
      }
    }
    if (!collection) {
      setRequestName('Untitled Request');
      setNameIsAuto(true);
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
      setIsSaved(false); // No collection means no saved request
      setRequestBodyCollapsed(false);
      setIsLoadingMessageFields(false);
      originalRef.current = { name: 'Untitled Request', method: 'GET', url: '', protoMessage: '', responseType: '', errorResponseType: '', headers: [], body: [] };
    }
  }, [collection, requestId, activeRpcMethod]);

  const handleMethodChange = (nextMethod: string) => {
    const prev = method;
    prevMethodRef.current = prev;
    const nextIsBodyless = nextMethod === 'GET' || nextMethod === 'HEAD';
    const currentIsBodyless = prev === 'GET' || prev === 'HEAD';

    // Switching away from GET/HEAD hides the "cleared" notice.
    if (!nextIsBodyless) {
      setShowBodyClearedNotice(false);
    }

    // If we're leaving a body-less method and returning to the method that was cleared,
    // restore the previous body/proto to avoid accidental data loss.
    if (
      currentIsBodyless &&
      !nextIsBodyless &&
      bodyBackupRef.current &&
      bodyBackupRef.current.methodBeforeClear === nextMethod &&
      (!protoMessage && (!body || body.length === 0))
    ) {
      const snap = bodyBackupRef.current;
      setProtoMessage(snap.protoMessage);
      setBody(snap.body);
      setMessageFields(snap.messageFields);
      setSchema(snap.schema);
      bodyBackupRef.current = null;
      setMethod(nextMethod);
      return;
    }

    // Body-less switch: backup current body/proto so we can restore if user switches back.
    // We still clear the body (required for GET/HEAD), but we avoid *silent* data loss by offering restore.
    if (nextIsBodyless && !currentIsBodyless && (protoMessage || (body && body.length > 0))) {
      bodyBackupRef.current = {
        methodBeforeClear: prev,
        protoMessage,
        body,
        messageFields,
        schema,
      };
      pendingBodylessSwitchRef.current = { from: prev, to: nextMethod };
      setShowBodyClearedNotice(false);
    }
    setMethod(nextMethod);
  };

  const handleToggleRequestBodyCollapse = () => {
    const area = resizableAreaRef.current;
    if (!area) return;

    const areaTop = area.getBoundingClientRect().top;
    const currentH = Math.round(area.getBoundingClientRect().height);

    if (!requestBodyCollapsed) {
      // Collapse: shrink request pane so response expands
      lastExpandedHeightBeforeBodyCollapseRef.current = currentH;

      const headerEl = requestBodyHeaderRef.current;
      const headerRect = headerEl ? headerEl.getBoundingClientRect() : null;
      // Collapse should keep just the header visible (no extra preview row).
      const minTarget = headerRect ? Math.floor(headerRect.bottom - areaTop + 12) : 180;
      const clamped = Math.max(160, Math.min(900, minTarget));

      setHasUserResized(true);
      setRequestHeight(clamped);
      setRequestBodyCollapsed(true);
      // Automatically expand Response Body to fill available space when Request Body is collapsed
      if (responseCollapsed) {
        setResponseCollapsed(false);
      }
      return;
    }

    // Expand: restore prior split
    const restore = lastExpandedHeightBeforeBodyCollapseRef.current ?? currentH;
    const restoreClamped = Math.max(160, Math.min(900, restore));
    setHasUserResized(true);
    setRequestHeight(restoreClamped);
    setRequestBodyCollapsed(false);
    // Update lastExpandedHeightRef when expanding
    lastExpandedHeightRef.current = restoreClamped;
  };

  const handleProtoMessageChange = (value: string) => {
    setProtoMessage(value);
    // Auto-collapse response to give maximum space to request body
    if (!responseCollapsed) {
      setResponseCollapsed(true);
    }
  };

  const isTimestamp = (f: MessageField) =>
    !!(f.message && f.messageType && f.messageType.includes('google.protobuf.Timestamp'));

  useEffect(() => {
    if (protoMessage) {
      setIsLoadingMessageFields(true);
      (async () => {
        try { setSchema(await protoApi.getMessageSchema(protoMessage)); } catch { setSchema(null); }
        try {
          const r = await protoApi.getMessageFields(protoMessage, collection?.id);
          setMessageFields(r.fields);
        } catch {
          setMessageFields([]);
        } finally {
          setIsLoadingMessageFields(false);
        }
      })();
    } else {
      setMessageFields([]);
      setSchema(null);
      setIsLoadingMessageFields(false);
    }
  }, [protoMessage, collection?.id]);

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

  // Auto-name when URL/verb change and the name hasn't been manually edited
  useEffect(() => {
    if (!nameIsAuto) return;
    const u = (url || '').trim();
    let pathPart = '';
    if (u) {
      try {
        const withoutQuery = u.split('?')[0].trim();
        const base = withoutQuery.startsWith('http://') || withoutQuery.startsWith('https://')
          ? (() => { try { return new URL(withoutQuery).pathname || '/'; } catch { return withoutQuery; } })()
          : withoutQuery;
        pathPart = (base.replace(/\/$/, '') || '/');
      } catch { /* ignore */ }
    }
    if (!pathPart || pathPart === '/') {
      const coll = (collection?.name || '').trim();
      if (!coll) return;
      const collSlug = coll.replace(/\s+/g, '-').toLowerCase();
      pathPart = `/${collSlug}`;
    }
    const suggested = `${method} ${pathPart}`.trim();
    if (suggested !== requestName) {
      setRequestName(suggested);
      lastAutoNameRef.current = suggested;
      setNameIsAuto(true);
    }
  }, [url, method, collection?.name, nameIsAuto]);

  // Clear request body and request message type for body-less methods
  useEffect(() => {
    if (method === 'GET' || method === 'HEAD') {
      if (protoMessage || (body && body.length > 0)) {
        setProtoMessage('');
        setBody([]);
        setMessageFields([]);
        setSchema(null);
        // Show inline notice only when this clear was the result of a user-initiated switch.
        if (pendingBodylessSwitchRef.current && pendingBodylessSwitchRef.current.to === method) {
          setShowBodyClearedNotice(true);
          pendingBodylessSwitchRef.current = null;
        }
      }
    }
  }, [method]);

  // Sync composed URL whenever rpcServer changes for an active RPC method
  useEffect(() => {
    if (isRpcMethod && rpcPath) {
      const server = rpcServer.replace(/\/+$/, ''); // strip trailing slashes
      setUrl(server ? server + rpcPath : '');
      // Persist the server for this collection so it's remembered
      if (collection?.id && server) {
        try { localStorage.setItem(`rpcServer:${collection.id}`, server); } catch {}
      }
    }
  }, [isRpcMethod, rpcServer, rpcPath, collection?.id]);

  useEffect(() => {
    if (onRequestDataChange) {
      onRequestDataChange({ url, headers, body });
    }
  }, [url, headers, body, onRequestDataChange]);

  // Initial auto sizing — do NOT mark as user resize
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
        initializedResizeRef.current = true; // NOTE: no setHasUserResized(true)
      }
    });
  }, [collection?.id]);

  // Adjust request height automatically when the container resizes (before any user drag)
  useEffect(() => {
    const area = resizableAreaRef.current;
    if (!area || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (!hasUserResized) {
        const availableHeight = area.clientHeight;
        if (availableHeight > 0) {
          const half = Math.max(240, Math.floor((availableHeight - 2) / 2));
          setRequestHeight(half);
        }
      }
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [hasUserResized]);

  // Pre-drag auto-balance measurement (run ONLY while auto mode is active)
  useEffect(() => {
    if (hasUserResized) return;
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

  // Hide Request Body for saved GET/DELETE/HEAD/OPTIONS requests without a Request Message Type
  // Always show for unsaved requests (allows full configuration)
  const shouldHideRequestBody = 
    isSaved && 
    (method === 'GET' || method === 'DELETE' || method === 'HEAD' || method === 'OPTIONS') &&
    !protoMessage;
  
  const showRequestBody = !shouldHideRequestBody;
  const prevShowRef = useRef<boolean>(showRequestBody);
  // Keep a memory of body availability, but do not auto-collapse; default is expanded
  useEffect(() => { prevShowRef.current = showRequestBody; }, [showRequestBody]);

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
      case 'TYPE_FIXED32': case 'TYPE_FIXED64': case 'TYPE_SFIXED32': return '0';
      case 'FLOAT': case 'DOUBLE': case 'TYPE_FLOAT': case 'TYPE_DOUBLE': return '0.0';
      case 'BOOL': case 'TYPE_BOOL': return 'false';
      case 'BYTES': case 'TYPE_BYTES': return '';
      default: return field.message ? '{}' : '';
    }
  };

  const requiresRequestType = !(method === 'GET' || method === 'HEAD');
  type RestrictionCategory = 'localhost' | 'private-ip' | 'mixed-content' | 'insecure' | 'none';
  type UrlRestriction = { willFail: boolean; category: RestrictionCategory; reason?: string; suggestion?: string } | null;

  const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const mergedVariables = React.useMemo(() => ({ ...(collection?.variables || {}), ...(environment?.variables || {}) }), [collection?.variables, environment?.variables]);

  const resolvedUrl = React.useMemo(() => {
    let r = (url || '').trim();
    if (!r) return r;
    try {
      for (const [k, v] of Object.entries(mergedVariables)) {
        r = r.replace(new RegExp(`\\{\\{\\s*${escapeRegExp(k)}\\s*\\}}`, 'g'), String(v ?? ''));
      }
    } catch {}
    return r;
  }, [url, mergedVariables]);

  const isPrivateIPv4 = (host: string): boolean => {
    const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return false;
    const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  };

  const isBlockedPort = (portStr: string): boolean => {
    if (!portStr) return false;
    const port = parseInt(portStr, 10);
    const blocked = [
      1,7,9,11,13,15,17,19,20,21,22,23,25,37,42,43,53,77,79,87,95,101,102,103,104,109,110,111,113,115,117,119,123,135,139,143,179,389,465,512,513,514,515,526,530,531,532,540,556,563,587,601,636,993,995,2049,3659,4045,6000,6665,6666,6667,6668,6669
    ];
    return blocked.includes(port);
  };

  const urlRestriction: UrlRestriction = React.useMemo(() => {
    if (TransportPlatform === 'desktop') return null;

    const isLocalDev =
      typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' ||
       window.location.hostname === '127.0.0.1' ||
       window.location.hostname.endsWith('.local'));
    if (isLocalDev) return null;

    const u = (resolvedUrl || '').trim();
    if (!u) return null;
    try {
      const parsed = new URL(u);
      const host = parsed.hostname.toLowerCase();
      const protocol = parsed.protocol;
      const port = parsed.port;

      if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) {
        return { willFail: true, category: 'localhost', reason: 'Localhost URLs cannot be reached from the web app.', suggestion: 'Use the Desktop app or expose via a tunnel (e.g., ngrok).' };
      }
      if (isPrivateIPv4(host)) {
        return { willFail: true, category: 'private-ip', reason: 'Private network addresses cannot be reached from the web app.', suggestion: 'Use the Desktop app or a public URL/tunnel.' };
      }
      if (typeof window !== 'undefined' && window.location.protocol === 'https:' && protocol === 'http:') {
        return { willFail: true, category: 'mixed-content', reason: 'HTTPS pages cannot call HTTP endpoints (mixed content).', suggestion: 'Switch the target to HTTPS or use the Desktop app.' };
      }
      if (isBlockedPort(port)) {
        return { willFail: true, category: 'insecure', reason: `Port ${port} is blocked by browsers.`, suggestion: 'Use a different port or the Desktop app.' };
      }
      if (protocol === 'file:') {
        return { willFail: true, category: 'insecure', reason: 'file:// URLs cannot be requested from the web app.', suggestion: 'Use HTTP(S) or the Desktop app.' };
      }
      return null;
    } catch {
      return null;
    }
  }, [resolvedUrl]);

  const isUrlRestricted = !!(urlRestriction && urlRestriction.willFail);

  const canSend = !!url.trim() && (!requiresRequestType || !!protoMessage) && !isUrlRestricted;

  const headersEqual = (a: HeaderKV[], b: HeaderKV[]) => {
    if (a.length !== b.length) return false;
    const norm = (x: HeaderKV[]) => x
      .filter(h => h && typeof h.key === 'string')
      .map(h => ({ key: h.key.trim(), value: (h.value ?? '') }))
      .sort((x1, x2) => x1.key.localeCompare(x2.key));
    const aa = norm(a); const bb = norm(b);
    for (let i = 0; i < aa.length; i++) {
      if (aa[i].key !== bb[i].key || String(aa[i].value) !== String(bb[i].value)) return false;
    }
    return true;
  };
  const bodyEqual = (a: BodyField[], b: BodyField[]) => {
    if (a.length !== b.length) return false;
    const na = [...a].sort((x, y) => (x.path || '').localeCompare(y.path || ''));
    const nb = [...b].sort((x, y) => (x.path || '').localeCompare(y.path || ''));
    for (let i = 0; i < na.length; i++) {
      if ((na[i].path || '') !== (nb[i].path || '') || JSON.stringify(na[i].value) !== JSON.stringify(nb[i].value)) return false;
    }
    return true;
  };
  const original = originalRef.current;
  const hasManualNameChange = !nameIsAuto && requestName.trim() !== (original.name || '').trim();
  const hasChanges = !isSaved ? (
    // For new unsaved requests, show as having changes if URL is provided
    url.trim() !== ''
  ) : (
    // For existing saved requests, compare against original values
    (method !== original.method) ||
    (url !== original.url) ||
    (requiresRequestType ? (protoMessage !== original.protoMessage) : false) ||
    (responseType !== original.responseType) ||
    (errorResponseType !== original.errorResponseType) ||
    (!headersEqual(headers, original.headers)) ||
    (!bodyEqual(body, original.body)) ||
    hasManualNameChange
  );

  const handleSend = async () => {
    if (!url.trim()) return;
    if (requiresRequestType && !protoMessage) return;
    setResponseCollapsed(false);
    setIsLoading(true);
    setError(null);
    setResponse(null);
    const startedAt = performance.now();

    try {
      const variables: Record<string, string> = { ...(collection?.variables || {}), ...(environment?.variables || {}) };
      const headersMap: Record<string, string> = {};
      headers.forEach(h => { if (h.key.trim()) headersMap[h.key.trim()] = h.value; });

      if (environment) {
        const allText = [url, ...headers.map(h => h.value), ...body.map(b => b.value)].join(' ');
        const variableMatches = allText.match(/\{\{([^}]+)\}\}/g) || [];
        const uniqueVariables = [...new Set(variableMatches.map(match => match.slice(2, -2).trim()))];
        if (uniqueVariables.length > 0) {
          const resolvedCount = uniqueVariables.filter(varName =>
            Object.prototype.hasOwnProperty.call(variables, varName)
          ).length;
          const unresolvedCount = uniqueVariables.length - resolvedCount;
          trackEnvironmentVariableResolution(
            environment.name,
            uniqueVariables.length,
            resolvedCount,
            unresolvedCount,
            'request'
          );
        }
      }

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
        method,
        // Use the client-resolved URL so desktop local-exec can correctly detect localhost/private hosts
        url: resolvedUrl || url,
        protoMessage: protoMessage || undefined,
        responseType: responseType || undefined,
        errorResponseType: errorResponseType || undefined,
        headers: headersMap, body: effectiveBody, timeoutSeconds, variables
      } as any;

      (requestData as any).collectionId = collection?.id || undefined;
      (requestData as any).requestId = requestId || undefined;
      if (isRpcMethod && activeRpcMethod) {
        (requestData as any).methodType = activeRpcMethod.methodType || 'UNARY';
        if (activeRpcMethod.methodType === 'CLIENT_STREAMING' && clientStreamMessages.length > 0) {
          (requestData as any).bodyMessages = clientStreamMessages;
        }
      }

      // #region agent log
      if (isRpcMethod && activeRpcMethod) {
        fetch('http://127.0.0.1:7242/ingest/a236fb0f-37d2-4289-acee-57e067810d07', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ location: 'RequestEditor.tsx:handleSend', message: 'RPC send payload', data: { methodType: (requestData as any).methodType, bodyFieldsCount: effectiveBody.length, hasMessagesArray: !!(requestData as any).bodyMessages }, timestamp: Date.now(), hypothesisId: 'H1,H2' }) }).catch(() => {});
      }
      // #endregion

      const resp = await runRequest.mutateAsync(requestData);
      setResponse(resp);
      try {
        window.dispatchEvent(new CustomEvent('dh:firstRun:request:sent'));
      } catch {}

      if (protoMessage && collection?.id) trackProtobufUsage(protoMessage, 'request_message', collection.id, requestId || undefined);
      if (responseType && collection?.id) trackProtobufUsage(responseType, 'response_message', collection.id, requestId || undefined);
      if (errorResponseType && collection?.id) trackProtobufUsage(errorResponseType, 'error_response', collection.id, requestId || undefined);

      try {
        const wallClockMs = Math.round(performance.now() - startedAt);
        const networkDurationMs = typeof (resp as any)?.networkDurationMs === 'number'
          ? (resp as any).networkDurationMs
          : undefined;
        const encodeDurationMsRaw = typeof (resp as any)?.encodeDurationMs === 'number' ? (resp as any).encodeDurationMs : undefined;
        const decodeDurationMsRaw = typeof (resp as any)?.decodeDurationMs === 'number' ? (resp as any).decodeDurationMs : undefined;

        // When phase timings are available, total = sum of phases so the breakdown adds up.
        // Fall back to wall-clock time when no breakdown is available.
        const totalDurationMs = (networkDurationMs != null)
          ? (encodeDurationMsRaw || 0) + networkDurationMs + (decodeDurationMsRaw || 0)
          : wallClockMs;
        const durationMs = totalDurationMs;

        // Timing breakdown (encode / network / decode) — reuse values extracted above
        const encodeDurationMs = encodeDurationMsRaw;
        const decodeDurationMs = decodeDurationMsRaw;

        // Size breakdown
        const respHeaders: Record<string, string> = (resp as any)?.headers || {};
        const responseHeaderBytes = new TextEncoder().encode(
          Object.entries(respHeaders).map(([k, v]) => `${k}: ${v}`).join('\r\n')
        ).length;
        let responseBodyBytes: number | undefined;
        const rawStr = typeof (resp as any)?.raw === 'string' ? (resp as any).raw as string : '';
        const isBinaryPlaceholder = rawStr.startsWith('#binary(') || rawStr.startsWith('base64:');
        if (rawStr && !isBinaryPlaceholder) {
          responseBodyBytes = new TextEncoder().encode(rawStr).length;
        } else {
          // For binary/protobuf responses, prefer content-length header, then decoded JSON size
          const clKey = Object.keys(respHeaders).find(k => k.toLowerCase() === 'content-length');
          if (clKey) {
            const val = parseInt(respHeaders[clKey], 10);
            if (!Number.isNaN(val)) responseBodyBytes = val;
          } else if (typeof (resp as any)?.decoded === 'string') {
            responseBodyBytes = new TextEncoder().encode((resp as any).decoded).length;
          }
        }
        const sizeBytes = (responseBodyBytes ?? 0) + responseHeaderBytes;

        // Request size breakdown: use actual sent sizes from response when available (desktop path);
        // otherwise fall back to editor-side estimate (web/proxy path).
        const requestHeaderBytes = typeof (resp as any)?.requestHeaderBytes === 'number'
          ? (resp as any).requestHeaderBytes
          : new TextEncoder().encode(
              Object.entries(headersMap).map(([k, v]) => `${k}: ${v}`).join('\r\n')
            ).length;
        const requestBodyBytes = typeof (resp as any)?.requestBodyBytes === 'number'
          ? (resp as any).requestBodyBytes
          : (typeof (requestData as any)?.body === 'string'
              ? new TextEncoder().encode((requestData as any).body).length
              : new TextEncoder().encode(JSON.stringify((requestData as any)?.body || [])).length);

        (resp as any).__meta = {
          durationMs,
          totalDurationMs,
          encodeDurationMs,
          decodeDurationMs,
          networkDurationMs,
          sizeBytes,
          responseHeaderBytes,
          responseBodyBytes,
          requestHeaderBytes,
          requestBodyBytes,
          isProtobuf: !!protoMessage,
        };
        const statusCode = (resp as any)?.status;
        trackRequestExecution(method, url, true, durationMs, sizeBytes, statusCode);
        trackRequestPerformance(method, url, durationMs, sizeBytes, statusCode);
        // Track activation milestones
        trackActivationMilestone('first_request_sent');
        trackActivationMilestone('first_response_received');
      } catch {}

      if (requestId) {
        try { localStorage.setItem(`requestResp:${requestId}`, JSON.stringify(resp)); } catch {}
      }
      onRequestRun(resp);
    } catch (err) {
      console.error('Failed to run request:', err);
      setError(err instanceof Error ? err.message : 'Request failed');
      const durationMs = Math.round(performance.now() - startedAt);
      const errorMessage = err instanceof Error ? err.message : 'Request failed';
      let errorCategory = 'Unknown';
      if (errorMessage.includes('timeout')) errorCategory = 'Timeout';
      else if (errorMessage.includes('network')) errorCategory = 'Network';
      else if (errorMessage.includes('CORS')) errorCategory = 'CORS';
      else if (errorMessage.includes('404')) errorCategory = 'NotFound';
      else if (errorMessage.includes('500')) errorCategory = 'ServerError';
      else if (errorMessage.includes('401') || errorMessage.includes('403')) errorCategory = 'AuthError';

      trackRequestExecution(method, url, false, durationMs, undefined, undefined, errorCategory);
      trackRequestError(method, url, errorCategory, errorMessage, durationMs);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSave = async () => {
    if (!collection) return;
    // Require URL before allowing save
    if (!url.trim()) {
      return;
    }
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
      
      // Mark as saved after successful save
      setIsSaved(true);
      
      originalRef.current = {
        name: requestName || 'Untitled Request',
        method,
        url,
        protoMessage: protoMessage || '',
        responseType: responseType || '',
        errorResponseType: errorResponseType || '',
        headers: headers || [],
        body: body || [],
      };
      try {
        const newReqId = String((saved as any)?.request?.id || requestId || '');
        const colId = String((saved as any)?.collection?.id || collection.id || '');
        
        // Track request save
        trackRequestSave(
          colId,
          newReqId,
          method,
          !requestId, // isNewRequest
          !!protoMessage,
          !!responseType,
          body.length,
          headers.length
        );
        
        if (onSaved && colId && newReqId) onSaved(colId, newReqId);
      } catch {}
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
    <div
      data-tour="request-section"
      className={`flex-1 min-h-0 flex flex-col bg-bg text-fg ${isResizingVertical ? 'select-none' : ''}`}
    >
      {/* Header */}
      <div className="border-b border-border p-4 pb-[9px] relative z-40">
        <div className="space-y-3">
          {/* RPC: breadcrumb and Save on one row to avoid empty gap */}
          {isRpcMethod && activeRpcMethod ? (
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs text-muted min-w-0">
                <span className="inline-flex text-grpc flex-shrink-0" role="img" aria-label="gRPC">
                  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 280 90" className="flex-shrink-0" fill="none" style={{ width: 40, height: 40 }}>
                    <rect x="6" y="6" width="268" height="78" rx="20" stroke="currentColor" strokeWidth="6" />
                    <text x="140" y="60" textAnchor="middle" fontFamily="ui-sans-serif, system-ui, sans-serif" fontSize="46" fontWeight="800" fill="currentColor" letterSpacing="1">gRPC</text>
                  </svg>
                </span>
                <span>{activeRpcMethod.sourceProto}</span>
                <ChevronRight className="h-3 w-3 flex-shrink-0" />
                <span>{activeRpcMethod.serviceName}</span>
                <ChevronRight className="h-3 w-3 flex-shrink-0" />
                <span className="text-fg font-medium">{activeRpcMethod.methodName}</span>
                <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] bg-card border border-border flex-shrink-0">
                  {activeRpcMethod.methodType.replace('_', ' ')}
                </span>
              </div>
              <button
                onClick={handleSave}
                disabled={!collection || !hasChanges || !url.trim()}
                className="inline-flex items-center px-3 py-2 border border-border rounded-md text-sm font-medium text-muted bg-transparent hover:enabled:text-fg hover:enabled:bg-accent/10 focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0"
              >
                {hasChanges ? (
                  <span className="relative inline-flex items-center">
                    <span className="mr-2 inline-block h-2 w-2 rounded-full bg-warning" />
                    <Save className="h-4 w-4 mr-2" /> Save
                  </span>
                ) : isSaved ? (
                  <span className="relative inline-flex items-center text-success-fg">
                    <Check className="h-4 w-4 mr-2" /> Saved
                  </span>
                ) : (
                  <span className="relative inline-flex items-center">
                    <Save className="h-4 w-4 mr-2" /> Save
                  </span>
                )}
              </button>
            </div>
          ) : (
            <>
              {/* Non-RPC: request name + Save row */}
              <div className="flex items-center justify-between">
                <input
                  type="text"
                  value={requestName}
                  onChange={(e) => { setRequestName(e.target.value); setNameIsAuto(false); }}
                  placeholder="Request name"
                  className="w-64 border border-border rounded-md px-3 py-2 text-sm bg-card text-fg placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent"
                />
                <button
                  onClick={handleSave}
                  disabled={!collection || !hasChanges || !url.trim()}
                  className="inline-flex items-center px-3 py-2 border border-border rounded-md text-sm font-medium text-muted bg-transparent hover:enabled:text-fg hover:enabled:bg-accent/10 focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {hasChanges ? (
                    <span className="relative inline-flex items-center">
                      <span className="mr-2 inline-block h-2 w-2 rounded-full bg-warning" />
                      <Save className="h-4 w-4 mr-2" /> Save
                    </span>
                  ) : isSaved ? (
                    <span className="relative inline-flex items-center text-success-fg">
                      <Check className="h-4 w-4 mr-2" /> Saved
                    </span>
                  ) : (
                    <span className="relative inline-flex items-center">
                      <Save className="h-4 w-4 mr-2" /> Save
                    </span>
                  )}
                </button>
              </div>
            </>
          )}

          <div className="flex items-center space-x-4">
            {!isRpcMethod && (
              <div className="w-28">
                <Dropdown
                  options={['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].map(m => ({ label: m, value: m }))}
                  value={method}
                  onChange={handleMethodChange}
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
            )}
            {isRpcMethod ? (
              /* Split URL bar for RPC: editable server | vertical divider + space | locked path */
              <div className="flex-1 flex items-stretch gap-4">
                {/* Editable server input - more area for host:port */}
                <div className="flex items-center flex-shrink-0 border border-border rounded-md bg-input" style={{ minWidth: '280px', maxWidth: '55%' }}>
                  <span className="pl-3 pr-2 text-xs text-muted whitespace-nowrap select-none font-medium">Server:</span>
                  <input
                    type="text"
                    value={rpcServer}
                    onChange={(e) => setRpcServer(e.target.value)}
                    placeholder="host:port"
                    className="w-full min-w-0 bg-transparent text-sm text-fg py-2 pr-3 outline-none border-0 placeholder:text-muted/50 focus:ring-0"
                  />
                </div>
                {/* Read-only RPC path - expands to fill space up to Send button */}
                <div
                  className="flex items-center flex-1 min-w-0 border border-border rounded-md bg-card/50 cursor-not-allowed select-none"
                  title="RPC path is defined by the proto file and cannot be edited"
                >
                  <span className="pl-3 pr-2 text-xs text-muted whitespace-nowrap font-medium">Path:</span>
                  <span className="flex-1 text-sm text-muted truncate py-2">{rpcPath}</span>
                  <Lock className="h-3.5 w-3.5 text-muted/50 mr-3 flex-shrink-0" />
                </div>
              </div>
            ) : (
              <div className="flex-1">
                <VariableAwareInput
                  value={url}
                  onChange={(e) => setUrl((e.target as HTMLInputElement).value)}
                  placeholder="Enter the request URL— variables are allowed with {{name}}"
                  variables={{ ...(collection?.variables || {}), ...(environment?.variables || {}) }}
                  showExplainButton
                />
              </div>
            )}
            <button
              onClick={handleSend}
              data-tour="send-btn"
              disabled={runRequest.isLoading || !canSend}
              className="inline-flex items-center px-4 py-2 border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-accent/50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              <Play className="h-4 w-4 mr-2" />
              {runRequest.isLoading ? 'Sending...' : 'Send'}
            </button>
          </div>
          {showBodyClearedNotice && bodyBackupRef.current && (method === 'GET' || method === 'HEAD') && (
            <div className="mt-2 flex items-center justify-between gap-3 rounded-md border border-warning/15 bg-warning/15 px-3 py-2 text-xs text-warning-fg">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span className="truncate">
                  Body cleared for {method}. You can restore by switching back to {bodyBackupRef.current.methodBeforeClear}.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  className="px-2 py-1 rounded border border-border bg-card text-fg hover:bg-accent/10"
                  onClick={() => {
                    const snap = bodyBackupRef.current;
                    if (!snap) return;
                    setMethod(snap.methodBeforeClear);
                    setProtoMessage(snap.protoMessage);
                    setBody(snap.body);
                    setMessageFields(snap.messageFields);
                    setSchema(snap.schema);
                    bodyBackupRef.current = null;
                    setShowBodyClearedNotice(false);
                  }}
                >
                  Restore
                </button>
                <button
                  type="button"
                  className="p-1 rounded hover:bg-warning/15"
                  onClick={() => setShowBodyClearedNotice(false)}
                  aria-label="Dismiss"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
          {!canSend && (
            <div className="mt-1 text-xs text-muted">
              {isUrlRestricted
                ? (
                  <div className="text-danger-fg bg-danger/15 border border-danger/30 rounded px-2 py-1">
                    <div className="flex items-center flex-wrap gap-x-2">
                      <span>{urlRestriction?.reason}</span>
                      <button
                        type="button"
                        onClick={() => { try { window.open('/download', '_blank'); } catch {} }}
                        className="underline"
                        title="Switch to Desktop app"
                      >
                        Switch to Desktop app
                      </button>
                      <span className="text-muted">or expose your service via a tunnel.</span>
                    </div>
                  </div>
                )
                : ((!url || !url.trim()) ? (isRpcMethod ? 'Add server address to enable Send.' : 'Add URL to enable Send.') : (requiresRequestType ? 'Add request type to enable Send.' : (isRpcMethod ? 'Add server address to enable Send.' : 'Add URL to enable Send.')))}
            </div>
          )}
        </div>
      </div>

      {/* Main - Request Section (expands when response is collapsed) */}
      <div
        ref={resizableAreaRef}
        className={clsx(
          // IMPORTANT: in split mode the request section must be allowed to shrink,
          // otherwise tall request bodies will push the response panel off-screen.
          responseCollapsed ? 'flex-1 flex min-h-0 overflow-hidden' : 'flex min-h-0 overflow-hidden',
          // Default split before first drag: make both panes flex-1 for a true 50/50 split.
          // When both sections are collapsed, don't use flex-1 to allow shrinking
          // Also don't use flex-1 when body is hidden (showRequestBody is false) to allow Response section to move up
          !responseCollapsed && !hasUserResized && !(configSectionCollapsed && (!showRequestBody || requestBodyCollapsed)) && showRequestBody && 'flex-1',
          // When both sections are collapsed, allow the container to shrink
          // Also allow shrinking when body is hidden
          !responseCollapsed && ((configSectionCollapsed && (!showRequestBody || requestBodyCollapsed)) || !showRequestBody) && 'flex-shrink'
        )}
        style={
          responseCollapsed
            ? undefined
            : hasUserResized && !(configSectionCollapsed && (!showRequestBody || requestBodyCollapsed)) && showRequestBody
              ? { height: `${requestHeight}px` } // respect user drag, but allow shrinking when both collapsed or body is hidden
              : undefined
        }
      >
        <div className={clsx(
          'flex flex-col min-w-0 min-h-0 w-full',
          // Only use flex-1 when there's content to show (not both collapsed)
          // If config is collapsed and (body is hidden or body is collapsed), don't use flex-1
          // Also don't use flex-1 when body is hidden (showRequestBody is false) to allow Response section to move up
          !(configSectionCollapsed && (!showRequestBody || requestBodyCollapsed)) && showRequestBody && 'flex-1'
        )}>
          <div className={clsx(
            'flex flex-col min-h-0 w-full',
            // Only use flex-1 when there's content to show (not both collapsed)
            // Also don't use flex-1 when body is hidden (showRequestBody is false) to allow Response section to move up
            !(configSectionCollapsed && (!showRequestBody || requestBodyCollapsed)) && showRequestBody && 'flex-1'
          )}>
            {/* Tabs */}
            <div className="px-4 pt-2 mt-3 border-b border-border">
              <div className="flex items-center justify-between w-full">
              <nav className="flex space-x-6">
                <button
                  type="button"
                    onClick={() => {
                      setActiveLeftTab('proto');
                      if (configSectionCollapsed) setConfigSectionCollapsed(false);
                    }}
                  className={clsx(
                    'pb-3 inline-flex items-center text-sm font-medium border-b-2',
                      activeLeftTab === 'proto' && !configSectionCollapsed
                      ? 'border-accent text-accent'
                      : 'border-transparent text-muted hover:text-fg hover:border-border'
                  )}
                >
                  <Code2 className="h-4 w-4 mr-2" /> Protobuf Configuration
                </button>
                <button
                  type="button"
                    onClick={() => {
                      setActiveLeftTab('headers');
                      if (configSectionCollapsed) setConfigSectionCollapsed(false);
                    }}
                  className={clsx(
                    'pb-3 inline-flex items-center text-sm font-medium border-b-2',
                      activeLeftTab === 'headers' && !configSectionCollapsed
                      ? 'border-accent text-accent'
                      : 'border-transparent text-muted hover:text-fg hover:border-border'
                  )}
                >
                  <List className="h-4 w-4 mr-2" /> Headers
                </button>
              </nav>
                <button
                  type="button"
                  onClick={() => setConfigSectionCollapsed((v) => !v)}
                  className="pb-3 inline-flex items-center text-sm text-muted hover:text-fg transition-colors"
                  aria-expanded={!configSectionCollapsed}
                  aria-label={configSectionCollapsed ? 'Expand configuration' : 'Collapse configuration'}
                >
                  {configSectionCollapsed ? (
                    <ChevronRight className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Tab content */}
            {!configSectionCollapsed && (
            <div className="px-4 py-3">
              {activeLeftTab === 'proto' && isRpcMethod && activeRpcMethod ? (
                /* RPC: compact read-only message type info */
                <div className="flex items-center gap-6 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="text-muted font-medium">Request:</span>
                    <span className="text-accent underline decoration-accent/30 underline-offset-2">{protoMessage || '—'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-muted font-medium">Response:</span>
                    <span className="text-accent underline decoration-accent/30 underline-offset-2">{responseType || '—'}</span>
                  </div>
                </div>
              ) : activeLeftTab === 'proto' ? (
                <div className="space-y-3">
                  {/* Request */}
                  <div className="space-y-1">
                    {noMessageTypes && (
                      <div className="grid grid-cols-4">
                        <div />
                        <div className="col-span-3 text-xs text-muted">
                          {collection ? `No protos registered for "${collection.name}". Use Register protos to add .proto files.` : 'No message types available.'}
                        </div>
                      </div>
                    )}
                    <div className="grid grid-cols-4 items-center gap-4">
                      <label className="text-sm font-medium text-fg">
                        Request Message Type
                      </label>
                      <div className="col-span-3">
                        <Dropdown
                          options={availableMessageTypes.map((m) => ({ label: m.fqName, value: m.fqName }))}
                          value={protoMessage}
                          onChange={handleProtoMessageChange}
                          placeholder="Select message type"
                          className="w-full"
                          disabled={noMessageTypes}
                          searchable
                          searchPlaceholder="Search message types..."
                          emptyMessage={collection ? `No protos registered for "${collection.name}"` : 'No message types available'}
                          clearable
                        />
                      </div>
                    </div>
                  </div>

                  {/* Success Response */}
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
                        disabled={noMessageTypes}
                        searchable
                        searchPlaceholder="Search message types..."
                        emptyMessage={collection ? `No protos registered for "${collection.name}"` : 'No message types available'}
                        clearable
                      />
                    </div>
                  </div>

                  {/* Error Response */}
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
                        disabled={noMessageTypes}
                        searchable
                        searchPlaceholder="Search message types..."
                        emptyMessage={collection ? `No protos registered for "${collection.name}"` : 'No message types available'}
                        clearable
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
            )}

            {/* Body */}
            {showRequestBody ? (
              <div className="border-t border-border px-4 py-2 flex-1 min-h-0 flex flex-col overflow-hidden">
                {/* Header row with Request Body title + toolbar portal */}
                <div 
                  ref={requestBodyHeaderRef}
                  className="w-full flex items-center gap-4 mb-2 flex-shrink-0 relative"
                >
                  <div className="relative z-10 flex-shrink-0 flex items-center min-h-[34px]">
                    <h3 className="text-sm font-medium text-fg leading-tight">Request Body</h3>
                    {requestBodyCollapsed && (
                      <span className="text-sm text-muted truncate ml-2">Request body collapsed</span>
                    )}
                  </div>
                  {!requestBodyCollapsed && (
                    /* Toolbar portal target — absolute overlay so search centers in the full row */
                    <div ref={jsonSkinToolbarRef} className="absolute inset-0 flex items-center pointer-events-none" style={{ zIndex: 0 }} />
                    )}
                  <div className="flex-1" />
                  <button
                    type="button"
                    onClick={handleToggleRequestBodyCollapse}
                    className="relative z-10 inline-flex items-center text-sm text-muted hover:text-fg transition-colors shrink-0"
                    aria-expanded={!requestBodyCollapsed}
                    aria-label={requestBodyCollapsed ? 'Expand request body' : 'Collapse request body'}
                  >
                    {requestBodyCollapsed ? (
                      <ChevronRight className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {!requestBodyCollapsed ? (
                  <div
                    ref={requestBodyContentRef}
                    className="bg-card rounded-md border border-border overflow-hidden flex-1 min-h-0 flex flex-col"
                  >
                    {isRpcMethod && activeRpcMethod?.methodType === 'CLIENT_STREAMING' ? (
                      <div className="flex-1 min-h-0 flex flex-col">
                        {/* Sublime-style tab bar */}
                        <div className="flex items-center border-b border-border px-1 flex-shrink-0 overflow-x-auto">
                          {clientStreamMessages.map((_, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => setActiveStreamTab(idx)}
                              className={clsx(
                                'group relative inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-b-2 whitespace-nowrap transition-colors',
                                activeStreamTab === idx
                                  ? 'border-accent text-accent'
                                  : 'border-transparent text-muted hover:text-fg hover:border-border'
                              )}
                            >
                              message {idx + 1}
                              <span
                                role="button"
                                tabIndex={0}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setClientStreamMessages(prev => {
                                    const next = prev.filter((_, i) => i !== idx);
                                    if (next.length === 0) {
                                      setActiveStreamTab(0);
                                      return [[]];
                                    }
                                    setActiveStreamTab(prev => Math.min(prev, next.length - 1));
                                    return next;
                                  });
                                }}
                                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); (e.target as HTMLElement).click(); } }}
                                className="inline-flex items-center justify-center h-4 w-4 rounded-sm opacity-0 group-hover:opacity-100 hover:bg-border/60 transition-opacity"
                                aria-label={`Close message ${idx + 1}`}
                              >
                                <X className="h-3 w-3" />
                              </span>
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => {
                              setClientStreamMessages(prev => [...prev, []]);
                              setActiveStreamTab(clientStreamMessages.length);
                            }}
                            className="inline-flex items-center justify-center h-8 w-8 text-muted hover:text-fg transition-colors flex-shrink-0"
                            aria-label="Add message"
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        </div>
                        {/* Active message editor */}
                        <div className="flex-1 min-h-0 flex flex-col">
                          {protoMessage && isLoadingMessageFields ? (
                            <div className="text-center py-4 text-muted text-sm">Loading message fields...</div>
                          ) : messageFields?.length ? (
                            <JsonSkinBodyEditor
                              key={activeStreamTab}
                              protoMessage={protoMessage}
                              fields={messageFields}
                              values={clientStreamMessages[activeStreamTab] || []}
                              onChange={(newVal) => setClientStreamMessages(prev => {
                                const next = [...prev];
                                next[activeStreamTab] = newVal;
                                return next;
                              })}
                              schema={schema || undefined}
                              toolbarPortalRef={jsonSkinToolbarRef}
                            />
                          ) : (
                            <div className="text-center py-4 text-muted text-sm">No message type selected or fields not loaded.</div>
                          )}
                        </div>
                      </div>
                    ) : protoMessage && isLoadingMessageFields ? (
                      <div className="text-center py-4 text-muted text-sm">
                        Loading message fields...
                      </div>
                    ) : messageFields?.length ? (
                      <JsonSkinBodyEditor
                        protoMessage={protoMessage}
                        fields={messageFields}
                        values={body}
                        onChange={setBody}
                        schema={schema || undefined}
                        onSend={handleSend}
                        toolbarPortalRef={jsonSkinToolbarRef}
                      />
                    ) : (
                      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-3">
                      <BodyEditor
                        body={body}
                        onChange={setBody}
                        protoMessage={protoMessage}
                        messageFields={messageFields}
                        onGenerateFromProto={handleGenerateFromProtoClick}
                        showHeader={false}
                      />
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Vertical Resize Handle (hidden when response is collapsed or when Request Body is hidden) */}
      {!responseCollapsed && showRequestBody && (
        <div
          className="relative z-40 w-full h-[1px] cursor-row-resize group bg-border hover:bg-accent transition-colors"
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
              setHasUserResized(true); // mark ONLY here
            } else {
              // Sync state with actual DOM height to prevent state/DOM mismatch
              // This ensures startHeight calculations are based on real DOM measurements
              if (Math.abs(requestHeight - currentHeight) > 1) {
                setRequestHeight(currentHeight);
              }
            }

            // Always use actual DOM height as startHeight to avoid state/DOM mismatch
            // This prevents false collapse triggers when state doesn't match DOM
            const startHeight = currentHeight;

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
              let maxRequest = 800;
              let areaRect = null;
              let containerRect = null;
              let computedMax = null;
              if (area && containerEl) {
                areaRect = area.getBoundingClientRect();
                containerRect = containerEl.getBoundingClientRect();
                const handleHeight = handleEl?.offsetHeight || 1;
                const responseHeaderMin = 40;
                const availableFromAreaTop = containerRect.bottom - areaRect.top;
                computedMax = Math.floor(availableFromAreaTop - (responseHeaderMin + handleHeight));
                if (Number.isFinite(computedMax)) {
                  maxRequest = Math.max(minSnap, computedMax);
                }
              }
              const targetHeight = startHeight + deltaY;
              const snapThreshold = 4;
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
          <div className="absolute inset-x-0 top-[-3px] h-2 cursor-row-resize" />
        </div>
      )}

      {/* Response Panel */}
      <div
        ref={responseContainerRef}
        className={
          responseCollapsed
            ? 'mt-auto border-t border-border h-[36px] flex-none bg-bg'
            : 'border-t border-border flex-1 min-h-0 flex flex-col overflow-hidden'
        }
        style={responseCollapsed ? { marginTop: 'auto' } : { minHeight: 'var(--response-min-height)' }}
      >
        <ResponsePanel
          response={response}
          isLoading={isLoading}
          error={error || undefined}
          durationMs={(response as any)?.__meta?.durationMs}
          sizeBytes={(response as any)?.__meta?.sizeBytes}
          timings={(response as any)?.__meta ? {
            encodeDurationMs: (response as any).__meta.encodeDurationMs,
            networkDurationMs: (response as any).__meta.networkDurationMs,
            decodeDurationMs: (response as any).__meta.decodeDurationMs,
          } : undefined}
          sizes={(response as any)?.__meta ? {
            responseHeaderBytes: (response as any).__meta.responseHeaderBytes,
            responseBodyBytes: (response as any).__meta.responseBodyBytes,
            requestHeaderBytes: (response as any).__meta.requestHeaderBytes,
            requestBodyBytes: (response as any).__meta.requestBodyBytes,
            isProtobuf: (response as any).__meta.isProtobuf,
          } : undefined}
          isFlexibleHeight={true}
          collapsed={responseCollapsed}
          isSavedRequest={isSaved}
          responseType={responseType}
          onCollapseChange={(collapsed) => {
            setResponseCollapsed(collapsed);
            if (collapsed) {
              // If response is collapsed while request body is collapsed, expand request body
              // so the full request details are visible in the expanded request area.
              if (requestBodyCollapsed) {
                setRequestBodyCollapsed(false);
                const restore = lastExpandedHeightBeforeBodyCollapseRef.current;
                if (restore && Number.isFinite(restore)) {
                  const clamped = Math.max(160, Math.min(900, restore));
                  setRequestHeight(clamped);
                  lastExpandedHeightRef.current = clamped;
                }
              }
              return;
            }
            if (!collapsed) {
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
