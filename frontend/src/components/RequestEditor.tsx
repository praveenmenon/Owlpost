// NOTE: This is the full component with the resize/jump fixes applied.

import React, { useState, useEffect, useRef } from 'react';
import { Play, Square, Save, Code2, List, Check, ChevronDown, ChevronRight, AlertTriangle, X, Lock, Loader2, CornerDownLeft } from 'lucide-react';
import clsx from 'clsx';
import { Collection, Environment, MessageType, BodyField, HeaderKV, MessageField, RunRequest, RPCMethod, Request, HttpBodyMode } from '../lib/types';
import { BodyEditor } from './BodyEditor';
import { JsonSkinBodyEditor, type JsonSkinBodyEditorHandle } from './JsonSkinBodyEditor';
import { RawJsonBodyEditor } from './RawJsonBodyEditor';
import { VariableAwareInput } from './VariableAwareInput';
import { GrpcCatalogUrlInput } from './GrpcCatalogUrlInput';
import { HeadersEditor } from './HeadersEditor';
import { ResponsePanel } from './ResponsePanel';
import type { ServerStreamResponseEntry } from './ServerStreamResponseTimeline';
import { useClientStream } from '../hooks/useClientStream';
import { useBidiStream } from '../hooks/useBidiStream';

import { useRunRequest, useCollectionMessageTypes, useCollectionRPCMethods } from '../lib/useData';
import { protoApi, saveRequest as saveRequestApi, startServerStream, cancelServerStream, decodeProtobufChunk } from '../lib/api';
import { DEFAULT_REQUEST_TIMEOUT_SECONDS } from '../lib/constants';
import { MessageSchemaMeta } from '../lib/types';
import { useQueryClient } from 'react-query';
import { Dropdown } from './Dropdown';
import { trackRequestExecution, trackRequestError, trackRequestPerformance, trackEnvironmentVariableResolution, trackProtobufUsage, trackRequestSave, trackActivationMilestone } from '../analytics';
import { TransportPlatform } from '../platform/transport';
import { useScrollLock } from '../lib/useScrollLock';
import { Tooltip, RichTooltip } from './Tooltip';
import { buildRealisticSampleBody, clearBodyValues, generateMinimalBody } from '../lib/bodySampleFill';
import { bodyFieldsToJson, hasSavedProtobufConfiguration, resolveHttpBodyMode, validateJsonString, type JsonValidationResult } from '../lib/jsonBody';
import { parseGrpcEndpoint } from '../lib/grpcEndpoint';
import { loadHttpBodyMode, loadRawJsonBody, saveHttpBodyMode, saveRawJsonBody } from '../lib/jsonBodyModeStorage';
import { isJsonBodyModeEnabled } from '../lib/features';

interface RequestEditorProps {
  collection: Collection | null;
  requestId: string | null;
  environment: Environment | null;
  messageTypes: MessageType[];
  onRequestRun: (response: any) => void;
  onRequestDataChange?: (data: { url: string; headers: HeaderKV[]; body: BodyField[] }) => void;
  onSaved?: (collectionId: string, requestId: string) => void;
  onRequestSelect?: (collectionId: string, requestId: string) => void;
}

/** Badge class for gRPC method type (UNARY, SERVER_STREAMING, etc.) using dedicated type colors. */
function getGrpcMethodTypeBadgeClass(methodType: string): string {
  switch (methodType) {
    case 'UNARY': return 'bg-grpc-unary/25 text-grpc-unary-fg border border-grpc-unary/40';
    case 'SERVER_STREAMING': return 'bg-grpc-server-stream/25 text-grpc-server-stream-fg border border-grpc-server-stream/40';
    case 'CLIENT_STREAMING': return 'bg-grpc-client-stream/25 text-grpc-client-stream-fg border border-grpc-client-stream/40';
    case 'BIDI_STREAMING': return 'bg-grpc-bidi/25 text-grpc-bidi-fg border border-grpc-bidi/40';
    default: return 'bg-card border border-border';
  }
}

const COLLAPSE_STORAGE_KEY_PREFIX = 'requestEditorCollapse:';

export interface StoredCollapseState {
  requestBodyCollapsed: boolean;
  responseCollapsed: boolean;
  configSectionCollapsed: boolean;
}

function getStoredCollapseState(collectionId: string, requestId: string): StoredCollapseState | null {
  if (!collectionId || !requestId) return null;
  try {
    const raw = localStorage.getItem(`${COLLAPSE_STORAGE_KEY_PREFIX}${collectionId}:${requestId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredCollapseState;
    if (typeof parsed?.requestBodyCollapsed !== 'boolean' || typeof parsed?.responseCollapsed !== 'boolean' || typeof parsed?.configSectionCollapsed !== 'boolean') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function setStoredCollapseState(collectionId: string, requestId: string, state: StoredCollapseState): void {
  if (!collectionId || !requestId) return;
  try {
    localStorage.setItem(`${COLLAPSE_STORAGE_KEY_PREFIX}${collectionId}:${requestId}`, JSON.stringify(state));
  } catch {}
}

export const RequestEditor: React.FC<RequestEditorProps> = ({
  collection,
  requestId,
  environment,
  messageTypes,
  onRequestRun,
  onRequestDataChange,
  onSaved,
  onRequestSelect
}) => {
  const [requestName, setRequestName] = useState('Untitled Request');
  const [nameIsAuto, setNameIsAuto] = useState(true);
  const [isEditingRequestName, setIsEditingRequestName] = useState(false);
  const requestNameInputRef = useRef<HTMLInputElement | null>(null);
  const lastAutoNameRef = useRef<string>('');
  const [method, setMethod] = useState('GET');
  const [url, setUrl] = useState('');
  const [rpcServer, setRpcServer] = useState('');
  const [protoMessage, setProtoMessage] = useState('');
  const [responseType, setResponseType] = useState('');
  const [errorResponseType, setErrorResponseType] = useState('');
  const [httpBodyMode, setHttpBodyMode] = useState<HttpBodyMode>('protobuf');
  const [rawJsonBody, setRawJsonBody] = useState('');
  const [jsonValidation, setJsonValidation] = useState<JsonValidationResult>({ ok: true, parsed: null });
  const [timeoutSeconds, setTimeoutSeconds] = useState(DEFAULT_REQUEST_TIMEOUT_SECONDS);
  const [headers, setHeaders] = useState<HeaderKV[]>([]);
  const [body, setBody] = useState<BodyField[]>([]);
  /** For client-streaming RPC: array of request messages (each message = BodyField[]). Used to init hook when switching to CLIENT_STREAMING. */
  const [clientStreamMessages, setClientStreamMessages] = useState<BodyField[][]>([[]]);
  const [response, setResponse] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messageFields, setMessageFields] = useState<MessageField[]>([]);
  const [schema, setSchema] = useState<MessageSchemaMeta | null>(null);
  const [isLoadingMessageFields, setIsLoadingMessageFields] = useState<boolean>(false);
  const [activeLeftTab, setActiveLeftTab] = useState<'proto' | 'headers'>('headers');

  // Request area sizing
  const [requestHeight, setRequestHeight] = useState<number>(400);
  const [isResizingVertical, setIsResizingVertical] = useState<boolean>(false);
  const [hasUserResized, setHasUserResized] = useState<boolean>(false);
  const [showOverwriteModal, setShowOverwriteModal] = useState<boolean>(false);
  const [responseCollapsed, setResponseCollapsed] = useState<boolean>(false);
  const [isSaved, setIsSaved] = useState<boolean>(false);
  const [showSavedFeedback, setShowSavedFeedback] = useState<boolean>(false);
  const [requestBodyCollapsed, setRequestBodyCollapsed] = useState<boolean>(false);
  const [configSectionCollapsed, setConfigSectionCollapsed] = useState<boolean>(false);
  const [showBodyClearedNotice, setShowBodyClearedNotice] = useState<boolean>(false);

  // Server streaming (desktop): live response timeline
  type ServerStreamStatus = 'idle' | 'streaming' | 'ended' | 'cancelled' | 'error';
  const [serverStreamResponses, setServerStreamResponses] = useState<ServerStreamResponseEntry[]>([]);
  const [serverStreamStatus, setServerStreamStatus] = useState<ServerStreamStatus>('idle');
  const [serverStreamError, setServerStreamError] = useState<string | null>(null);
  const [serverStreamErrorCode, setServerStreamErrorCode] = useState<number | null>(null);
  const serverStreamUnsubscribeRef = useRef<(() => void)[]>([]);
  const serverStreamIdRef = useRef<string | null>(null);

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
  const lastCollectionIdRef = useRef<string>('');
  const lastLoadedRequestKeyRef = useRef<string>('');
  /** When the load effect seeds the bidi/client stream, we set this so the stream effect does not overwrite with stale clientStreamMessages. */
  const lastSeededBidiKeyRef = useRef<string | null>(null);
  const lastSeededClientKeyRef = useRef<string | null>(null);
  const resizableAreaRef = useRef<HTMLDivElement | null>(null);
  const responseContainerRef = useRef<HTMLDivElement | null>(null);
  const initializedResizeRef = useRef<boolean>(false);
  const requestBodyContentRef = useRef<HTMLDivElement | null>(null);
  const requestBodyHeaderRef = useRef<HTMLDivElement | null>(null);
  const jsonSkinToolbarRef = useRef<HTMLDivElement | null>(null);
  const initialRequestHeightRef = useRef<number | null>(null);
  const responsePanelRef = useRef<HTMLDivElement | null>(null);
  const bodyEditorRef = useRef<JsonSkinBodyEditorHandle | null>(null);
  const lastExpandedHeightRef = useRef<number | null>(null);
  const collapsedByDragRef = useRef<boolean>(false);
  const lastExpandedHeightBeforeBodyCollapseRef = useRef<number | null>(null);

  const { data: collectionMessageTypes } = useCollectionMessageTypes(collection?.id || null);
  const { data: collectionRpcMethods } = useCollectionRPCMethods(collection?.id);

  // Track whether the current selection is an RPC method (vs a saved request)
  const isRpcMethod = !!(requestId && requestId.startsWith('rpc::'));
  const isGrpcUi = isRpcMethod;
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
  const lastBodyModeHydrationKeyRef = useRef<string>('');

  useEffect(() => {
    if (!collection) return;
    const savedReq = requestId ? collection.requests?.find((r) => r.id === requestId) : null;
    const key = `${collection.id}:${requestId || 'new'}:${savedReq?.updatedAt || ''}:${savedReq?.protoMessage || ''}`;
    if (key === lastBodyModeHydrationKeyRef.current) return;
    lastBodyModeHydrationKeyRef.current = key;

    if (isGrpcUi) {
      setHttpBodyMode('protobuf');
      setRawJsonBody('');
      return;
    }

    if (!requestId) {
      setHttpBodyMode('json');
      setRawJsonBody('');
      return;
    }

    const savedHasProtobufConfig = hasSavedProtobufConfiguration(savedReq);
    const resolvedMode = resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: savedReq?.httpBodyMode,
      storedMode: savedHasProtobufConfig ? 'protobuf' : loadHttpBodyMode(requestId),
      protoMessage: savedReq?.protoMessage,
      responseType: savedReq?.responseType,
      errorResponseType: savedReq?.errorResponseType,
      rawJsonBody: savedReq?.rawJsonBody,
      defaultMode: 'json',
    });
    setHttpBodyMode(resolvedMode);

    if (resolvedMode === 'json') {
      if (typeof savedReq?.rawJsonBody === 'string') {
        setRawJsonBody(savedReq.rawJsonBody);
      } else {
        const storedRaw = loadRawJsonBody(requestId);
        if (storedRaw != null) {
          setRawJsonBody(storedRaw);
        } else {
          setRawJsonBody(bodyFieldsToJson(savedReq?.body || []));
        }
      }
    } else {
      setRawJsonBody('');
    }
  }, [collection, requestId, isGrpcUi, availableMessageTypes]);

  useEffect(() => {
    if (isGrpcUi || !requestId) return;
    saveHttpBodyMode(requestId, httpBodyMode);
  }, [isGrpcUi, requestId, httpBodyMode]);

  useEffect(() => {
    if (isGrpcUi || !requestId || httpBodyMode !== 'json') return;
    const t = window.setTimeout(() => {
      saveRawJsonBody(requestId, rawJsonBody);
    }, 180);
    return () => window.clearTimeout(t);
  }, [isGrpcUi, requestId, httpBodyMode, rawJsonBody]);

  useEffect(() => {
    const lastId = lastRequestIdRef.current;

    // Save collapse state for the request we're leaving (so returning to it restores position).
    // Use previous collection id so we don't save under the wrong collection when switching collections.
    const prevCollectionId = lastCollectionIdRef.current;
    if (prevCollectionId && lastId) {
      setStoredCollapseState(prevCollectionId, lastId, {
        requestBodyCollapsed,
        responseCollapsed,
        configSectionCollapsed,
      });
    }

    if (collection && requestId) {
      // When selection is a gRPC method, restore saved body/response as soon as we have collection
      // (so after refresh they appear even before activeRpcMethod has loaded).
      // Only apply when we're first loading this request (key changed) so refetches don't overwrite user edits.
      // Do not set lastLoadedRequestKeyRef here; the main RPC block sets it after applying full state including originalRef.
      if (requestId.startsWith('rpc::')) {
        const requestKey = `${collection.id}:${requestId}`;
        if (requestKey !== lastLoadedRequestKeyRef.current) {
          const fullMethod = requestId.slice(5);
          const savedReq = collection.requests?.find((r) => (r as Request).grpcFullMethod === fullMethod);
          if (savedReq) {
            const bodyCopy = (savedReq.body ?? []).map((b) => ({ path: b.path, value: b.value }));
            setBody(bodyCopy);
            setResponse(savedReq.lastResponse ?? null);
          }
        }
      }

      // Handle RPC method selection (synthetic ID with rpc:: prefix)
      if (requestId.startsWith('rpc::') && activeRpcMethod) {
        const rpc = activeRpcMethod;
        const fullMethod = requestId.slice(5);
        const savedReq = collection.requests?.find((r) => (r as Request).grpcFullMethod === fullMethod);
        const requestKey = `${collection.id}:${requestId}`;
        const isFirstLoadForRequest = requestKey !== lastLoadedRequestKeyRef.current;
        if (isFirstLoadForRequest) {
          lastLoadedRequestKeyRef.current = requestKey;
        }
        const rpcName = `${rpc.serviceName}.${rpc.methodName}`;
        setRequestName(savedReq?.name || rpcName);
        setNameIsAuto(!savedReq?.name);
        setMethod(savedReq?.method || rpc.httpMethod || 'POST');
        let server = '';
        let urlVal = '';
        if (savedReq?.url) {
          urlVal = savedReq.url;
          try {
            // Parse URL; if saved value has no scheme (e.g. "localhost:50051/path"), prepend one so origin/host can be read
            const urlToParse =
              savedReq.url.startsWith('http://') || savedReq.url.startsWith('https://')
                ? savedReq.url
                : `http://${savedReq.url}`;
            const u = new URL(urlToParse);
            server = u.origin;
          } catch {
            server = '';
          }
          if (server === 'null' || server === 'undefined') server = '';
        }
        if (!server) {
          const perRequestKey = `rpcServer:${collection.id}:${requestId}`;
          const legacyKey = `rpcServer:${collection.id}`;
          try {
            server = localStorage.getItem(perRequestKey) || localStorage.getItem(legacyKey) || '';
          } catch {}
          if (server === 'null' || server === 'undefined') server = '';
          const path = rpc.httpUri || ('/' + rpc.fullMethod);
          urlVal = server ? server + path : '';
        }
        setRpcServer(server === 'null' || server === 'undefined' ? '' : server);
        setUrl(urlVal);
        setProtoMessage(savedReq?.protoMessage || rpc.inputType || '');
        setResponseType(savedReq?.responseType || rpc.outputType || '');
        setErrorResponseType(savedReq?.errorResponseType || '');
        setTimeoutSeconds(savedReq?.timeoutSeconds ?? DEFAULT_REQUEST_TIMEOUT_SECONDS);
        setHeaders(savedReq?.headers ?? []);
        const cloneBody = (arr: BodyField[]) => arr.map((b) => ({ path: b.path, value: b.value }));
        if (isFirstLoadForRequest) {
          const bodyFromSaved = savedReq?.body ?? [];
          setBody(cloneBody(bodyFromSaved));
        }
        const isClientStream = (rpc.methodType || '') === 'CLIENT_STREAMING';
        const isBidi = (rpc.methodType || '') === 'BIDI_STREAMING';
        if (isFirstLoadForRequest && (isClientStream || isBidi)) {
          const bodyFromSaved = savedReq?.body ?? [];
          const cloned = cloneBody(bodyFromSaved);
          setClientStreamMessages([cloned]);
          // Seed stream hooks immediately so they show saved body. Mark so the stream effect does not overwrite with stale clientStreamMessages.
          if (isBidi) {
            bidiStream.setMessagesFromBodies([cloned]);
            lastSeededBidiKeyRef.current = fullMethod;
          }
          if (isClientStream) {
            clientStream.setMessagesFromBodies([cloned]);
            lastSeededClientKeyRef.current = fullMethod;
          }
        } else if (!isClientStream && !isBidi) {
          setClientStreamMessages([[]]);
        }
        setIsSaved(!!savedReq);
        const storedCollapse = getStoredCollapseState(collection.id, requestId);
        setRequestBodyCollapsed(storedCollapse?.requestBodyCollapsed ?? false);
        setResponseCollapsed(storedCollapse?.responseCollapsed ?? false);
        setConfigSectionCollapsed(storedCollapse?.configSectionCollapsed ?? false);
        const currentProtoMessage = originalRef.current?.protoMessage || '';
        const newProtoMessage = savedReq?.protoMessage || rpc.inputType || '';
        const protoMessageChanged = currentProtoMessage !== newProtoMessage;
        setIsLoadingMessageFields(protoMessageChanged && !!newProtoMessage);
        if (isFirstLoadForRequest) {
          const bodyFromSaved = savedReq?.body ?? [];
          originalRef.current = {
            name: savedReq?.name || rpcName,
            method: savedReq?.method || rpc.httpMethod || 'POST',
            url: urlVal,
            protoMessage: newProtoMessage,
            responseType: savedReq?.responseType || rpc.outputType || '',
            errorResponseType: savedReq?.errorResponseType || '',
            headers: savedReq?.headers ?? [],
            body: cloneBody(bodyFromSaved),
          };
          if (savedReq?.lastResponse) {
            setResponse(savedReq.lastResponse);
          } else {
            setResponse(null);
          }
        }
        lastRequestIdRef.current = requestId;
        lastCollectionIdRef.current = collection.id;
        return;
      }

      const request = collection.requests?.find(r => r.id === requestId);
      if (request) {
        lastLoadedRequestKeyRef.current = '';
        setRequestName(request.name || 'Untitled Request');
        setNameIsAuto(!request.name || request.name.trim().toLowerCase() === 'untitled request');
        setMethod(request.method);
        setUrl(request.url);
        setProtoMessage(request.protoMessage || '');
        setResponseType(request.responseType || '');
        setErrorResponseType(request.errorResponseType || '');
        setTimeoutSeconds(request.timeoutSeconds || DEFAULT_REQUEST_TIMEOUT_SECONDS);
        setHeaders(request.headers || []);
        setBody(request.body || []);
        setIsSaved(true); // Existing request is saved
        const storedCollapse = getStoredCollapseState(collection.id, requestId);
        setRequestBodyCollapsed(storedCollapse?.requestBodyCollapsed ?? false);
        setResponseCollapsed(storedCollapse?.responseCollapsed ?? false);
        setConfigSectionCollapsed(storedCollapse?.configSectionCollapsed ?? false);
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
        lastCollectionIdRef.current = collection.id;
        return;
      }
    }
    if (collection && !requestId) {
      lastLoadedRequestKeyRef.current = '';
      // New request: always start with all sections expanded and reset layout so split position is not inherited.
      setRequestBodyCollapsed(false);
      setResponseCollapsed(false);
      setConfigSectionCollapsed(false);
      setHasUserResized(false);
      setRequestHeight(400);
      if (lastId == null) {
        lastRequestIdRef.current = '';
        lastCollectionIdRef.current = collection?.id ?? '';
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
        setTimeoutSeconds(DEFAULT_REQUEST_TIMEOUT_SECONDS);
        setHeaders([]);
        setBody([]);
        setMessageFields([]);
        setSchema(null);
        setResponse(null);
        setIsSaved(false); // New request is not saved yet
        setIsLoadingMessageFields(false);
        originalRef.current = { name: 'Untitled Request', method: 'GET', url: '', protoMessage: '', responseType: '', errorResponseType: '', headers: [], body: [] };
        lastRequestIdRef.current = '';
        lastCollectionIdRef.current = collection?.id ?? '';
      }
    }
    if (!collection) {
      lastLoadedRequestKeyRef.current = '';
      setRequestName('Untitled Request');
      setNameIsAuto(true);
      setMethod('GET');
      setUrl('');
      setProtoMessage('');
      setResponseType('');
      setErrorResponseType('');
      setTimeoutSeconds(DEFAULT_REQUEST_TIMEOUT_SECONDS);
      setHeaders([]);
      setBody([]);
      setHttpBodyMode('protobuf');
      setRawJsonBody('');
      setMessageFields([]);
      setSchema(null);
      setResponse(null);
      setIsSaved(false); // No collection means no saved request
      setRequestBodyCollapsed(false);
      setResponseCollapsed(false);
      setConfigSectionCollapsed(false);
      setIsLoadingMessageFields(false);
      originalRef.current = { name: 'Untitled Request', method: 'GET', url: '', protoMessage: '', responseType: '', errorResponseType: '', headers: [], body: [] };
    }
  }, [collection, requestId, activeRpcMethod]);

  // Persist collapse state when user toggles a section on a saved request (so we don't rely only on save-on-leave).
  useEffect(() => {
    if (collection?.id && requestId) {
      setStoredCollapseState(collection.id, requestId, {
        requestBodyCollapsed,
        responseCollapsed,
        configSectionCollapsed,
      });
    }
  }, [collection?.id, requestId, requestBodyCollapsed, responseCollapsed, configSectionCollapsed]);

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
    if (!value) {
      setBody([]);
      setMessageFields([]);
      setSchema(null);
      setIsLoadingMessageFields(false);
    }
    // Auto-collapse response to give maximum space to request body
    if (!responseCollapsed) {
      setResponseCollapsed(true);
    }
  };

  useEffect(() => {
    if (protoMessage) {
      setIsLoadingMessageFields(true);
      (async () => {
        try {
          const r = await protoApi.getMessageFields(protoMessage, collection?.id);
          setMessageFields(r.fields ?? []);
        } catch {
          setMessageFields([]);
        }
        try {
          setSchema(await protoApi.getMessageSchema(protoMessage, collection?.id));
        } catch {
          setSchema(null);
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
    setBody(generateMinimalBody(messageFields));
  }, [protoMessage, messageFields]);

  // Auto-name from HTTP verb (not URL) while name remains auto-managed
  useEffect(() => {
    if (!nameIsAuto) return;
    const coll = (collection?.name || '').trim();
    const collSlug = coll ? coll.replace(/\s+/g, '-').toLowerCase() : 'request';
    const pathPart = `/${collSlug}`;
    const suggested = `${method} ${pathPart}`.trim();
    if (suggested !== requestName) {
      setRequestName(suggested);
      lastAutoNameRef.current = suggested;
      setNameIsAuto(true);
    }
  }, [method, collection?.name, nameIsAuto]);

  useEffect(() => {
    setIsEditingRequestName(false);
  }, [requestId, collection?.id]);

  useEffect(() => {
    if (!isEditingRequestName) return;
    const el = requestNameInputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [isEditingRequestName]);

  const finishEditingRequestName = () => {
    setIsEditingRequestName(false);
    if (!requestName.trim()) {
      setRequestName('Untitled Request');
      setNameIsAuto(true);
    }
  };

  // Clear request body and request message type only when user switches to a body-less method.
  useEffect(() => {
    if (method !== 'GET' && method !== 'HEAD') return;
    const pending = pendingBodylessSwitchRef.current;
    if (!pending || pending.to !== method) return;
    if (protoMessage || (body && body.length > 0)) {
      setProtoMessage('');
      setBody([]);
      setMessageFields([]);
      setSchema(null);
      setShowBodyClearedNotice(true);
    }
    pendingBodylessSwitchRef.current = null;
  }, [method, protoMessage, body]);

  // Sync composed URL whenever rpcServer changes for an active RPC method
  useEffect(() => {
    if (isRpcMethod && activeRpcMethod && rpcPath && requestId && collection?.id) {
      const server = rpcServer.replace(/\/+$/, ''); // strip trailing slashes
      setUrl(server ? server + rpcPath : '');
      // Persist the server per-request (collection + requestId) so each RPC method has its own server
      const perRequestKey = `rpcServer:${collection.id}:${requestId}`;
      if (server) {
        try { localStorage.setItem(perRequestKey, server); } catch {}
      }
    } else if (isRpcMethod && activeRpcMethod && rpcPath) {
      const server = rpcServer.replace(/\/+$/, '');
      setUrl(server ? server + rpcPath : '');
    }
  }, [isRpcMethod, activeRpcMethod, rpcServer, rpcPath, collection?.id, requestId]);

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
    setBody(generateMinimalBody(fields));
  };

  const generateRealisticSample = (currentValues: BodyField[]) =>
    buildRealisticSampleBody(messageFields, schema || undefined, undefined, {
      currentBody: currentValues,
    });

  const handleFillSample = (currentValues: BodyField[], update: (next: BodyField[]) => void) => {
    if ((currentValues?.length || 0) > 0) {
      const ok = window.confirm('Replace current body with realistic sample values?');
      if (!ok) return;
    }
    update(generateRealisticSample(currentValues));
  };

  const handleClearAll = (currentValues: BodyField[], update: (next: BodyField[]) => void) => {
    if ((currentValues?.length || 0) > 0) {
      const ok = window.confirm('Clear all request body fields?');
      if (!ok) return;
    }
    update(clearBodyValues());
  };

  const isJsonHttpMode = !isGrpcUi && httpBodyMode === 'json';
  const savedRequestRow = requestId && !isRpcMethod
    ? collection?.requests?.find((r) => r.id === requestId)
    : undefined;
  const savedHasProtobufConfig = hasSavedProtobufConfiguration(savedRequestRow);
  const showHttpBodyModeToggle = !isGrpcUi && isJsonBodyModeEnabled() && (!isSaved || !savedHasProtobufConfig);
  // Hide Request Body for saved GET/DELETE/HEAD/OPTIONS requests without a Request Message Type
  // Always show for unsaved requests (allows full configuration)
  const shouldHideRequestBody =
    isSaved &&
    (method === 'GET' || method === 'DELETE' || method === 'HEAD' || method === 'OPTIONS') &&
    !protoMessage &&
    !isJsonHttpMode &&
    !rawJsonBody.trim();
  const showRequestBody = !shouldHideRequestBody;
  const prevShowRef = useRef<boolean>(showRequestBody);
  // Keep a memory of body availability, but do not auto-collapse; default is expanded
  useEffect(() => { prevShowRef.current = showRequestBody; }, [showRequestBody]);

  const showProtoConfigTab = isGrpcUi || !isJsonHttpMode;
  const requiresRequestType = isGrpcUi || (!(method === 'GET' || method === 'HEAD') && !isJsonHttpMode);
  useEffect(() => {
    if (!isGrpcUi && isSaved && savedHasProtobufConfig && httpBodyMode === 'json') {
      setHttpBodyMode('protobuf');
    }
  }, [isGrpcUi, isSaved, savedHasProtobufConfig, httpBodyMode]);
  useEffect(() => {
    if (!isJsonHttpMode) {
      setJsonValidation({ ok: true, parsed: null });
      return;
    }
    const t = window.setTimeout(() => {
      setJsonValidation(validateJsonString(rawJsonBody, { allowVariables: true }));
    }, 160);
    return () => window.clearTimeout(t);
  }, [isJsonHttpMode, rawJsonBody]);
  useEffect(() => {
    if ((!showProtoConfigTab || isJsonHttpMode) && activeLeftTab === 'proto') {
      setActiveLeftTab('headers');
    }
  }, [showProtoConfigTab, isJsonHttpMode, activeLeftTab]);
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

  const resolvedHeaders = React.useMemo(() => {
    const out: Record<string, string> = {};
    headers.forEach((h) => {
      if (!h.key.trim()) return;
      let val = String(h.value ?? '');
      try {
        for (const [k, v] of Object.entries(mergedVariables)) {
          val = val.replace(new RegExp(`\\{\\{\\s*${escapeRegExp(k)}\\s*\\}}`, 'g'), String(v ?? ''));
        }
      } catch {}
      out[h.key.trim()] = val;
    });
    return out;
  }, [headers, mergedVariables]);

  const isClientStreaming = activeRpcMethod?.methodType === 'CLIENT_STREAMING';
  const isBidiStreaming = activeRpcMethod?.methodType === 'BIDI_STREAMING';
  const clientStream = useClientStream({
    protoMessage: activeRpcMethod?.inputType ?? protoMessage ?? '',
    responseType: activeRpcMethod?.outputType ?? responseType ?? '',
    errorResponseType: errorResponseType ?? '',
    resolvedUrl: resolvedUrl || url || '',
    resolvedHeaders,
    requestId: requestId ?? '',
    timeoutSeconds,
  });
  const bidiStream = useBidiStream({
    protoMessage: activeRpcMethod?.inputType ?? protoMessage ?? '',
    responseType: activeRpcMethod?.outputType ?? responseType ?? '',
    errorResponseType: errorResponseType ?? '',
    resolvedUrl: resolvedUrl || url || '',
    resolvedHeaders,
    requestId: requestId ?? '',
    timeoutSeconds,
  });
  const [isEndingStream, setIsEndingStream] = useState(false);

  const lastClientStreamRpcRef = useRef<string | null>(null);
  React.useEffect(() => {
    const key = activeRpcMethod?.fullMethod ?? null;
    if (isClientStreaming && key && key !== lastClientStreamRpcRef.current) {
      // Load effect may have just seeded this method; do not overwrite with stale clientStreamMessages.
      if (lastSeededClientKeyRef.current === key) {
        lastSeededClientKeyRef.current = null;
        lastClientStreamRpcRef.current = key;
        return;
      }
      lastClientStreamRpcRef.current = key;
      const firstBody = clientStreamMessages.length > 0 ? clientStreamMessages[0] : [];
      clientStream.setMessagesFromBodies([firstBody]);
    }
    if (!isClientStreaming) lastClientStreamRpcRef.current = null;
  }, [isClientStreaming, activeRpcMethod?.fullMethod]);

  const lastBidiStreamRpcRef = useRef<string | null>(null);
  React.useEffect(() => {
    const key = activeRpcMethod?.fullMethod ?? null;
    if (isBidiStreaming && key && key !== lastBidiStreamRpcRef.current) {
      // Load effect may have just seeded this method; do not overwrite with stale clientStreamMessages.
      if (lastSeededBidiKeyRef.current === key) {
        lastSeededBidiKeyRef.current = null;
        lastBidiStreamRpcRef.current = key;
        return;
      }
      lastBidiStreamRpcRef.current = key;
      const firstBody = clientStreamMessages.length > 0 ? clientStreamMessages[0] : [];
      bidiStream.setMessagesFromBodies([firstBody]);
    }
    if (!isBidiStreaming) lastBidiStreamRpcRef.current = null;
  }, [isBidiStreaming, activeRpcMethod?.fullMethod]);

  const isServerStreaming = activeRpcMethod?.methodType === 'SERVER_STREAMING';
  React.useEffect(() => {
    return () => {
      const sid = serverStreamIdRef.current;
      if (!sid) return;
      serverStreamUnsubscribeRef.current.forEach((un) => un());
      serverStreamUnsubscribeRef.current = [];
      serverStreamIdRef.current = null;
      cancelServerStream(sid).catch(() => {});
      setServerStreamStatus('idle');
      setServerStreamResponses([]);
      setServerStreamError(null);
      setServerStreamErrorCode(null);
    };
  }, [requestId, isServerStreaming]);

  // For server streaming, set response (status/headers only); decoded tab content comes from serverStreamEntries prop. Always set gRPC status so badge shows gRPC code (0 OK or e.g. 14 UNAVAILABLE).
  React.useEffect(() => {
    if (!isServerStreaming) return;
    if (serverStreamStatus === 'idle' && serverStreamResponses.length === 0 && !serverStreamError) return;
    setResponse({
      status: serverStreamError ? 500 : 200,
      headers: {},
      grpcStatus: serverStreamError && serverStreamErrorCode != null ? serverStreamErrorCode : 0,
      ...(serverStreamError ? { grpcMessage: serverStreamError } : {}),
    });
  }, [isServerStreaming, serverStreamStatus, serverStreamResponses.length, serverStreamError, serverStreamErrorCode]);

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
  const missingGrpcTypes = isGrpcUi && (!protoMessage || !responseType);
  const grpcEndpointValidation = React.useMemo(() => {
    if (!isGrpcUi || activeRpcMethod || !url.trim()) return { ok: true, error: '' };
    try {
      parseGrpcEndpoint(resolvedUrl || url);
      return { ok: true, error: '' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Invalid gRPC URL' };
    }
  }, [isGrpcUi, activeRpcMethod, url, resolvedUrl]);

  const canSend = !!url.trim() && grpcEndpointValidation.ok && (!requiresRequestType || !!protoMessage) && !missingGrpcTypes && !isUrlRestricted
    && (!isJsonHttpMode || jsonValidation.ok)
    && !(isServerStreaming && serverStreamStatus === 'streaming');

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
    if (a === b) return true;
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    const na = [...a].sort((x, y) => (x.path || '').localeCompare(y.path || ''));
    const nb = [...b].sort((x, y) => (x.path || '').localeCompare(y.path || ''));
    for (let i = 0; i < na.length; i++) {
      if ((na[i].path || '') !== (nb[i].path || '') || JSON.stringify(na[i].value) !== JSON.stringify(nb[i].value)) return false;
    }
    return true;
  };
  const original = originalRef.current;
  const hasManualNameChange = !nameIsAuto && requestName.trim() !== (original.name || '').trim();
  const bodySameRef = body === (original.body ?? []);
  const hasChanges = !isSaved ? (
    // For new unsaved requests, show as having changes if URL is provided
    url.trim() !== ''
  ) : (
    // For existing saved requests, compare against original values.
    // If body and original.body are the same reference, treat as having changes (avoid stuck "Saved" when state was shared).
    bodySameRef ||
    (method !== original.method) ||
    (url !== original.url) ||
    (requiresRequestType ? (protoMessage !== original.protoMessage) : false) ||
    (responseType !== original.responseType) ||
    (errorResponseType !== original.errorResponseType) ||
    (!headersEqual(headers, original.headers)) ||
    (!bodyEqual(body, original.body ?? [])) ||
    hasManualNameChange
  );

  const handleSend = async () => {
    if (!url.trim()) return;
    if (requiresRequestType && !protoMessage) return;
    if (isGrpcUi && !responseType) return;
    if (isJsonHttpMode && !jsonValidation.ok) {
      setError(jsonValidation.error);
      return;
    }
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

      if (isServerStreaming && typeof window !== 'undefined' && window.dh?.grpcServerStreamStart) {
        try {
          const { streamId } = await startServerStream({
            resolvedUrl: resolvedUrl || url,
            resolvedHeaders,
            requestId: requestId || '',
            protoMessage,
            fields: effectiveBody.map((b) => ({ path: b.path, value: b.value })),
            errorResponseType: errorResponseType || undefined,
            timeoutSeconds,
          });
          serverStreamIdRef.current = streamId;
          setServerStreamStatus('streaming');
          setServerStreamResponses([]);
          setServerStreamError(null);
          setServerStreamErrorCode(null);
          const responseTypeForDecode = activeRpcMethod?.outputType ?? responseType;
          const errResponseType = errorResponseType ?? '';
          const unChunk = window.dh.onServerStreamChunk(async (data: { streamId: string; chunkBase64: string; index: number }) => {
            if (data.streamId !== streamId) return;
            try {
              const dec = await decodeProtobufChunk({
                responseType: responseTypeForDecode,
                errorResponseType: errResponseType,
                bodyBase64: data.chunkBase64,
                status: 200,
              });
              setServerStreamResponses((prev) => [...prev, { index: data.index, timestamp: new Date(), decoded: dec.decoded || '', rawBase64: data.chunkBase64 }]);
            } catch (e) {
              setServerStreamResponses((prev) => [...prev, { index: data.index, timestamp: new Date(), decoded: `[decode error: ${String(e)}]`, rawBase64: data.chunkBase64 }]);
            }
          });
          const unEnd = window.dh.onServerStreamEnd((data: { streamId: string }) => {
            if (data.streamId !== streamId) return;
            serverStreamUnsubscribeRef.current.forEach((un) => un());
            serverStreamUnsubscribeRef.current = [];
            serverStreamIdRef.current = null;
            setServerStreamStatus('ended');
          });
          const unError = window.dh.onServerStreamError((data: { streamId: string; code: number; message: string }) => {
            if (data.streamId !== streamId) return;
            serverStreamUnsubscribeRef.current.forEach((un) => un());
            serverStreamUnsubscribeRef.current = [];
            serverStreamIdRef.current = null;
            setServerStreamStatus('error');
            setServerStreamError(data.message);
            setServerStreamErrorCode(data.code);
          });
          serverStreamUnsubscribeRef.current = [unChunk, unEnd, unError];
        } catch (err) {
          console.error('Failed to start server stream:', err);
          setServerStreamStatus('error');
          setServerStreamError(err instanceof Error ? err.message : 'Failed to start stream');
        }
        setIsLoading(false);
        return;
      }

      if (isBidiStreaming && typeof window !== 'undefined' && window.dh?.grpcBidiStreamOpen) {
        try {
          await bidiStream.sendAllBatch();
        } catch (err) {
          console.error('BIDI sendAllBatch failed:', err);
          setError(err instanceof Error ? err.message : 'BIDI stream failed');
        }
        setIsLoading(false);
        return;
      }

      let effectiveRequestId = requestId || undefined;
      if (isGrpcUi && !isRpcMethod) {
        try {
          const { fullMethod } = parseGrpcEndpoint(resolvedUrl || url);
          effectiveRequestId = `rpc::${fullMethod}`;
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Invalid gRPC URL';
          setError(message);
          setIsLoading(false);
          return;
        }
      }

      const requestData: RunRequest = {
        method,
        // Use the client-resolved URL so desktop local-exec can correctly detect localhost/private hosts
        url: resolvedUrl || url,
        httpBodyMode: isJsonHttpMode ? 'json' : 'protobuf',
        rawJsonBody: isJsonHttpMode ? rawJsonBody : undefined,
        protoMessage: protoMessage || undefined,
        responseType: responseType || undefined,
        errorResponseType: errorResponseType || undefined,
        headers: headersMap, body: effectiveBody, timeoutSeconds, variables
      } as any;

      (requestData as any).collectionId = collection?.id || undefined;
      (requestData as any).requestId = effectiveRequestId;
      if (isGrpcUi) {
        (requestData as any).methodType = activeRpcMethod?.methodType || 'UNARY';
      }
      if (isRpcMethod && activeRpcMethod) {
        if (activeRpcMethod.methodType === 'CLIENT_STREAMING') {
          const bodies = clientStream.getBodiesForRequest();
          if (bodies.length > 0) (requestData as any).bodyMessages = bodies;
        }
      }

      const resp = await runRequest.mutateAsync(requestData);
      setResponse(resp);
      try {
        window.dispatchEvent(new CustomEvent('dh:firstRun:request:sent'));
      } catch {}

      if (!isJsonHttpMode) {
        if (protoMessage && collection?.id) trackProtobufUsage(protoMessage, 'request_message', collection.id, requestId || undefined);
        if (responseType && collection?.id) trackProtobufUsage(responseType, 'response_message', collection.id, requestId || undefined);
        if (errorResponseType && collection?.id) trackProtobufUsage(errorResponseType, 'error_response', collection.id, requestId || undefined);
      }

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
          isProtobuf: !isJsonHttpMode && !!protoMessage,
          responseFormat: (resp as any).responseFormat,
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

  const shortcutMod = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl';

  // Cmd+F: focus request search when focus is not in response panel
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMac = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac');
      const cmd = isMac ? e.metaKey : e.ctrlKey;
      if (cmd && e.key === 'f') {
        if (responsePanelRef.current?.contains(document.activeElement)) return;
        e.preventDefault();
        bodyEditorRef.current?.focusSearch?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Cmd+Enter: Send or Start stream when focus is not in response panel
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMac = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('mac');
      const cmd = isMac ? e.metaKey : e.ctrlKey;
      if (!cmd || e.key !== 'Enter') return;
      if (responsePanelRef.current?.contains(document.activeElement)) return;
      if (!canSend || runRequest.isLoading) return;
      e.preventDefault();
      if (isClientStreaming || isBidiStreaming) {
        const stream = isClientStreaming ? clientStream : bidiStream;
        const streamActive = stream.streamState.status === 'connected' || stream.streamState.status === 'streaming' || stream.streamState.status === 'write_ended';
        if (!streamActive && stream.streamState.status !== 'connecting') {
          setResponse(null);
          setResponseCollapsed(false);
          if (isClientStreaming) void clientStream.startStream();
          else void bidiStream.startStream();
        }
      } else {
        void handleSend();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canSend, runRequest.isLoading, isClientStreaming, isBidiStreaming, clientStream, bidiStream, handleSend]);

  const handleSave = async () => {
    if (!collection) return;
    // Require URL before allowing save
    if (!url.trim()) {
      return;
    }
    let savedFeedbackTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      const headersMap: Record<string, any> = {};
      headers.forEach(h => { if (h.key.trim()) headersMap[h.key.trim()] = h.value; });
      const bodyModel: Record<string, any> = {};
      body.forEach(b => { if (b.path) bodyModel[b.path] = b.value; });

      const isGrpcSave = !!(requestId && String(requestId).startsWith('rpc::'));
      let manualGrpcFullMethod = '';
      if (isGrpcUi && !isGrpcSave) {
        try {
          manualGrpcFullMethod = parseGrpcEndpoint(url).fullMethod;
        } catch {
          manualGrpcFullMethod = '';
        }
      }
      // Use activeRpcMethod.fullMethod when available so we save to the method currently displayed (avoids cross-save when stream effects race with load).
      const fullMethod = isGrpcSave ? (activeRpcMethod?.fullMethod ?? String(requestId).slice(5)) : manualGrpcFullMethod;
      const stableName = (isGrpcSave && activeRpcMethod) ? activeRpcMethod.methodName : (requestName || 'Untitled Request');

      const payload = {
        collection: collection.id ? { id: collection.id } : { name: collection.name, description: (collection as any).description },
        request: {
          id: (requestId && !String(requestId).startsWith('rpc::')) ? requestId : undefined,
          name: stableName,
          verb: method,
          url,
          ...(fullMethod ? { grpcFullMethod: fullMethod } : {}),
          httpBodyMode: isGrpcUi ? 'protobuf' : httpBodyMode,
          rawJsonBody: !isGrpcUi && isJsonHttpMode ? rawJsonBody : undefined,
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
      setShowSavedFeedback(true);
      savedFeedbackTimer = setTimeout(() => setShowSavedFeedback(false), 3000);

      originalRef.current = {
        name: requestName || 'Untitled Request',
        method,
        url,
        protoMessage: protoMessage || '',
        responseType: responseType || '',
        errorResponseType: errorResponseType || '',
        headers: headers || [],
        body: (body || []).map((b) => ({ path: b.path, value: b.value })),
      };
      try {
        const newReqId = String((saved as any)?.request?.id || requestId || '');
        const colId = String((saved as any)?.collection?.id || collection.id || '');
        if (newReqId) {
          saveHttpBodyMode(newReqId, isGrpcUi ? 'protobuf' : httpBodyMode);
          if (!isGrpcUi && isJsonHttpMode) {
            saveRawJsonBody(newReqId, rawJsonBody);
          }
        }
        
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
        
        // Option C: do not switch selection to saved request when saving a gRPC method
        if (onSaved && colId && newReqId && !requestId?.startsWith('rpc::')) {
          onSaved(colId, fullMethod ? `rpc::${fullMethod}` : newReqId);
        }
        } catch {}
    } catch (e: any) {
      if (savedFeedbackTimer) clearTimeout(savedFeedbackTimer);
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

  const hasRpcSuggestions = (collectionRpcMethods?.length || 0) > 0;

  const saveButton = (
    <button
      onClick={handleSave}
      disabled={!collection || !hasChanges || !url.trim()}
      className="inline-flex items-center px-3 py-2 border border-border rounded-md text-sm font-medium text-muted bg-transparent hover:enabled:text-fg hover:enabled:bg-accent/10 focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0"
    >
      {(hasChanges && !showSavedFeedback) ? (
        <span className="relative inline-flex items-center">
          <span className="mr-2 inline-block h-2 w-2 rounded-full bg-warning" />
          <Save className="h-4 w-4 mr-2" /> Save
        </span>
      ) : (isSaved || showSavedFeedback) ? (
        <span className="relative inline-flex items-center text-success-fg">
          <Check className="h-4 w-4 mr-2" /> Saved
        </span>
      ) : (
        <span className="relative inline-flex items-center">
          <Save className="h-4 w-4 mr-2" /> Save
        </span>
      )}
    </button>
  );

  const httpMethodDropdown = (
    <Dropdown
      options={['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => ({ label: m, value: m }))}
      value={method}
      onChange={handleMethodChange}
      labelClassName={
        method === 'GET' ? 'text-success' :
        method === 'POST' ? 'text-info' :
        method === 'PUT' ? 'text-warning' :
        method === 'PATCH' ? 'text-grpc' :
        method === 'DELETE' ? 'text-danger' :
        method === 'HEAD' ? 'text-grpc-server-stream' :
        method === 'OPTIONS' ? 'text-grpc-bidi' :
        undefined
      }
      itemClassNameFn={(opt) => (
        opt.value === 'GET' ? 'text-success' :
        opt.value === 'POST' ? 'text-info' :
        opt.value === 'PUT' ? 'text-warning' :
        opt.value === 'PATCH' ? 'text-grpc' :
        opt.value === 'DELETE' ? 'text-danger' :
        opt.value === 'HEAD' ? 'text-grpc-server-stream' :
        opt.value === 'OPTIONS' ? 'text-grpc-bidi' :
        'text-fg'
      )}
    />
  );

  const sendActionButton = (isClientStreaming || isBidiStreaming) ? (
    (() => {
      const stream = isClientStreaming ? clientStream : bidiStream;
      const streamActive = stream.streamState.status === 'connected' || stream.streamState.status === 'streaming' || stream.streamState.status === 'write_ended';
      return streamActive ? (
        <Tooltip content="End stream">
          <button
            type="button"
            onClick={async () => {
              setResponseCollapsed(false);
              setIsEndingStream(true);
              try {
                if (isClientStreaming) {
                  const res = await clientStream.endStream();
                  if (res) {
                    setResponse(res);
                    onRequestRun(res);
                  }
                } else {
                  await bidiStream.endStream();
                }
              } finally {
                setIsEndingStream(false);
              }
            }}
            disabled={isEndingStream}
            data-tour="send-btn"
            className="inline-flex items-center px-4 py-2 border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-accent/50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <Square className="h-4 w-4 mr-2" />
            {isEndingStream ? 'Ending…' : 'End stream'}
          </button>
        </Tooltip>
      ) : (
        <RichTooltip compact content={<span className="inline-flex items-center gap-1">Start stream ({shortcutMod}<CornerDownLeft className="h-3 w-3 inline-block shrink-0" />)</span>}>
          <button
            type="button"
            onClick={() => {
              setResponse(null);
              setResponseCollapsed(false);
              if (isClientStreaming) {
                void clientStream.startStream();
              } else {
                void bidiStream.startStream();
              }
            }}
            disabled={stream.streamState.status === 'connecting' || !canSend}
            data-tour="send-btn"
            className="inline-flex items-center px-4 py-2 border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-accent/50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <Play className="h-4 w-4 mr-2" />
            {stream.streamState.status === 'connecting' ? 'Starting…' : 'Start stream'}
          </button>
        </RichTooltip>
      );
    })()
  ) : (
    <RichTooltip compact content={<span className="inline-flex items-center gap-1">Send ({shortcutMod}<CornerDownLeft className="h-3 w-3 inline-block shrink-0" />)</span>}>
      <button
        onClick={handleSend}
        data-tour="send-btn"
        disabled={runRequest.isLoading || !canSend}
        className="inline-flex items-center px-4 py-2 border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-accent/50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
      >
        <Play className="h-4 w-4 mr-2" />
        {runRequest.isLoading ? 'Sending...' : 'Send'}
      </button>
    </RichTooltip>
  );

  return (
    <div
      data-tour="request-section"
      className={`flex-1 min-h-0 flex flex-col bg-bg text-fg ${isResizingVertical ? 'select-none' : ''}`}
    >
      {/* Header */}
      <div className="border-b border-border p-4 pb-[9px] relative z-40">
        <div className="space-y-3">
          {isGrpcUi && activeRpcMethod ? (
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-xs text-muted min-w-0 flex-1">
                <span>{activeRpcMethod.sourceProto}</span>
                <ChevronRight className="h-3 w-3 flex-shrink-0" />
                <span>{activeRpcMethod.serviceName}</span>
                <ChevronRight className="h-3 w-3 flex-shrink-0" />
                <span className="text-fg font-medium">{activeRpcMethod.methodName}</span>
                <span className={clsx('ml-2 px-1.5 py-0.5 rounded text-[10px] flex-shrink-0', getGrpcMethodTypeBadgeClass(activeRpcMethod.methodType || ''))}>
                  {activeRpcMethod.methodType.replace('_', ' ')}
                </span>
              </div>
              {saveButton}
            </div>
          ) : null}

          {!isGrpcUi ? (
            <div className="grid grid-cols-[7rem_minmax(0,1fr)_auto] gap-x-3 gap-y-2 items-center">
              <div className="col-span-2 min-w-0">
                {isEditingRequestName ? (
                  <label className="inline-grid max-w-full align-middle">
                    <span
                      className="invisible col-start-1 row-start-1 whitespace-pre px-1.5 py-0.5 text-sm font-medium"
                      aria-hidden
                    >
                      {requestName || 'Untitled Request'}
                    </span>
                    <input
                      ref={requestNameInputRef}
                      type="text"
                      value={requestName}
                      onChange={(e) => {
                        setRequestName(e.target.value);
                        setNameIsAuto(false);
                      }}
                      onBlur={finishEditingRequestName}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          finishEditingRequestName();
                        }
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          setIsEditingRequestName(false);
                        }
                      }}
                      aria-label="Request name"
                      className="col-start-1 row-start-1 min-w-[2ch] max-w-full bg-transparent rounded border border-accent/80 px-1.5 py-0.5 text-sm font-medium text-fg outline-none ring-0 shadow-none focus:border-accent"
                    />
                  </label>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsEditingRequestName(true)}
                    title={requestName || 'Untitled Request'}
                    className="inline-block max-w-full truncate text-left bg-transparent border-0 px-0 py-0.5 text-sm font-medium text-fg hover:text-fg/90 cursor-text focus:outline-none focus-visible:underline focus-visible:underline-offset-2"
                  >
                    {requestName.trim() || 'Untitled Request'}
                  </button>
                )}
              </div>
              {saveButton}

              <div className="w-28 shrink-0">{httpMethodDropdown}</div>
              <div className="flex min-w-0 items-center gap-3">
                {hasRpcSuggestions ? (
                  <GrpcCatalogUrlInput
                    value={url}
                    onChange={setUrl}
                    collectionId={collection?.id}
                    methods={collectionRpcMethods || []}
                    variables={{ ...(collection?.variables || {}), ...(environment?.variables || {}) }}
                    placeholder="Enter the request URL— variables are allowed with {{name}}"
                    containerClassName="flex-1 min-w-0"
                    onSelectCatalogMethod={(fullMethod) => {
                      if (!collection || !onRequestSelect) return;
                      onRequestSelect(collection.id, `rpc::${fullMethod}`);
                    }}
                  />
                ) : (
                  <VariableAwareInput
                    value={url}
                    onChange={(e) => setUrl((e.target as HTMLInputElement).value)}
                    placeholder="Enter the request URL— variables are allowed with {{name}}"
                    variables={{ ...(collection?.variables || {}), ...(environment?.variables || {}) }}
                    showExplainButton
                    containerClassName="flex-1 min-w-0"
                  />
                )}
              </div>
              {sendActionButton}
            </div>
          ) : (
            <div className="space-y-3">
              {activeRpcMethod ? (
                <div className="flex items-center gap-4">
                  <div className="flex flex-1 min-w-0 items-stretch gap-4">
                    <div className="flex items-center flex-shrink-0 gap-2 min-w-0" style={{ minWidth: '280px', maxWidth: '55%' }}>
                      <span className="pl-0 pr-1 text-xs text-muted whitespace-nowrap select-none font-medium shrink-0">Server:</span>
                      <VariableAwareInput
                        value={typeof rpcServer === 'string' && rpcServer !== 'null' ? rpcServer : ''}
                        onChange={(e) => setRpcServer((e.target as HTMLInputElement).value)}
                        placeholder="host:port or {{URL}}"
                        variables={{ ...(collection?.variables || {}), ...(environment?.variables || {}) }}
                        showExplainButton
                        explainTitle="Server & variables"
                        explainPath={rpcPath || undefined}
                        containerClassName="flex-1 min-w-0"
                      />
                    </div>
                    <div
                      className="flex items-center flex-1 min-w-0 border border-border rounded-md bg-card/50 cursor-not-allowed select-none"
                      title="RPC path is defined by the proto file and cannot be edited"
                    >
                      <span className="pl-3 pr-2 text-xs text-muted whitespace-nowrap font-medium">Path:</span>
                      <span className="flex-1 text-sm text-muted truncate py-2">{rpcPath}</span>
                      <Lock className="h-3.5 w-3.5 text-muted/50 mr-3 flex-shrink-0" />
                    </div>
                  </div>
                  {sendActionButton}
                </div>
              ) : (
                <div className="rounded-md border border-border bg-card/60 px-3 py-2 text-sm text-muted">
                  Loading RPC method details...
                </div>
              )}
            </div>
          )}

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
                : ((!url || !url.trim())
                    ? 'Add URL to enable Send.'
                    : (isGrpcUi && !grpcEndpointValidation.ok)
                      ? grpcEndpointValidation.error
                    : (isJsonHttpMode && !jsonValidation.ok)
                      ? 'Fix JSON body validation errors to enable Send.'
                      : (isGrpcUi && missingGrpcTypes)
                        ? 'Select request and response message types to enable Send.'
                      : (requiresRequestType
                        ? 'Add request type to enable Send.'
                        : 'Add URL to enable Send.'))}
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
                {showProtoConfigTab && (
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
                )}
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
              {activeLeftTab === 'headers' || !showProtoConfigTab ? (
                <HeadersEditor
                  headers={headers}
                  onChange={setHeaders}
                  variables={{ ...(collection?.variables || {}), ...(environment?.variables || {}) }}
                />
              ) : activeLeftTab === 'proto' && isGrpcUi && isRpcMethod && activeRpcMethod ? (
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
                  {showHttpBodyModeToggle && (
                    <div className="relative z-10 inline-flex items-center rounded-md border border-border bg-card p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setHttpBodyMode('json')}
                        className={clsx(
                          'px-2 py-1 rounded transition-colors',
                          isJsonHttpMode ? 'bg-accent text-accent-contrast' : 'text-muted hover:text-fg'
                        )}
                        aria-pressed={isJsonHttpMode}
                      >
                        JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => setHttpBodyMode('protobuf')}
                        className={clsx(
                          'px-2 py-1 rounded transition-colors',
                          !isJsonHttpMode ? 'bg-accent text-accent-contrast' : 'text-muted hover:text-fg'
                        )}
                        aria-pressed={!isJsonHttpMode}
                      >
                        Protobuf
                      </button>
                    </div>
                  )}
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
                    {isJsonHttpMode ? (
                      <RawJsonBodyEditor
                        value={rawJsonBody}
                        onChange={setRawJsonBody}
                        variables={mergedVariables}
                      />
                    ) : isRpcMethod && (isClientStreaming || isBidiStreaming) ? (
                      isBidiStreaming ? (
                      <div className="flex-1 min-h-0 flex flex-col">
                          {protoMessage && isLoadingMessageFields ? (
                            <div className="text-center py-4 text-muted text-sm">Loading message fields...</div>
                          ) : messageFields?.length ? (
                            <JsonSkinBodyEditor
                              ref={bodyEditorRef}
                              key={bidiStream.messages[0]?.id ?? 0}
                              protoMessage={protoMessage}
                              fields={messageFields}
                              values={bidiStream.messages[0]?.content ?? body}
                              onChange={(newVal) => {
                                bidiStream.updateMessageContent(0, newVal);
                                setBody(newVal);
                              }}
                              schema={schema || undefined}
                              collectionId={collection?.id}
                              toolbarPortalRef={jsonSkinToolbarRef}
                              toolbarExtraRight={(bidiStream.streamState.status === 'connected' || bidiStream.streamState.status === 'streaming' || bidiStream.streamState.status === 'write_ended') && (() => {
                                const msg = bidiStream.messages[0];
                                if (!msg) return null;
                                const sending = msg.status === 'sending';
                                return (
                                  <button
                                    type="button"
                                    onClick={() => bidiStream.sendMessage(0)}
                                    disabled={sending}
                                    className="inline-flex items-center gap-1.5 px-3 py-2 border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-accent/50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex-shrink-0"
                                  >
                                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                                    {sending ? 'Sending…' : 'Send'}
                                  </button>
                                );
                              })()}
                              footerRight={(() => {
                                const st = bidiStream.streamState;
                                const sentCount = bidiStream.messages.filter((m) => m.status === 'sent').length;
                                const pendingCount = bidiStream.messages.filter((m) => m.status === 'draft' || m.status === 'queued').length;
                                const displaySent = st.messagesSent ?? sentCount;
                                const dotClass = st.status === 'connected' || st.status === 'streaming' || st.status === 'write_ended' ? 'bg-green-500' : st.status === 'connecting' || st.status === 'ended' ? 'bg-amber-500' : st.status === 'error' ? 'bg-red-500' : 'bg-muted';
                                const errMsg = st.error?.message ?? '';
                                const shortErrorLabel = st.status === 'error'
                                  ? (errMsg && /connection|refused|ECONNREFUSED|unavailable/i.test(errMsg) ? 'No connection established' : 'Stream error')
                                  : '';
                                const label = st.status === 'connecting' ? 'Connecting…' : st.status === 'connected' ? 'Connected' : st.status === 'streaming' ? 'Streaming' : st.status === 'write_ended' ? 'Write ended (waiting for server)' : st.status === 'ended' ? 'Ended' : st.status === 'error' ? shortErrorLabel : 'Idle';
                                return (
                                  <>
                                    <span className={clsx('h-2 w-2 rounded-full flex-shrink-0', dotClass)} aria-hidden />
                                    <span className="font-medium text-fg truncate">{label}</span>
                                    {(displaySent > 0 || pendingCount > 0) && (
                                      <span className="tabular-nums">{displaySent} sent, {pendingCount} pending</span>
                                    )}
                                  </>
                                );
                              })()}
                            />
                          ) : (
                            <div className="text-center py-4 text-muted text-sm">No message type selected or fields not loaded.</div>
                          )}
                        </div>
                      ) : (
                      <div className="flex-1 min-h-0 flex flex-col">
                          {protoMessage && isLoadingMessageFields ? (
                            <div className="text-center py-4 text-muted text-sm">Loading message fields...</div>
                          ) : messageFields?.length ? (
                            <JsonSkinBodyEditor
                              ref={bodyEditorRef}
                              key={clientStream.messages[0]?.id ?? 0}
                              protoMessage={protoMessage}
                              fields={messageFields}
                              values={clientStream.messages[0]?.content ?? body}
                              onChange={(newVal) => {
                                clientStream.updateMessageContent(0, newVal);
                                setBody(newVal);
                              }}
                              schema={schema || undefined}
                              collectionId={collection?.id}
                              toolbarPortalRef={jsonSkinToolbarRef}
                              toolbarExtraRight={(clientStream.streamState.status === 'connected' || clientStream.streamState.status === 'streaming') && (() => {
                                const msg = clientStream.messages[0];
                                if (!msg) return null;
                                const sending = msg.status === 'sending';
                                return (
                                  <button
                                    type="button"
                                    onClick={() => clientStream.sendMessage(0)}
                                    disabled={sending}
                                    className="inline-flex items-center gap-1.5 px-3 py-2 border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-accent/50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex-shrink-0"
                                  >
                                    {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                                    {sending ? 'Sending…' : 'Send'}
                                  </button>
                                );
                              })()}
                              footerRight={(() => {
                                const st = clientStream.streamState;
                                const sentCount = clientStream.messages.filter((m) => m.status === 'sent').length;
                                const pendingCount = clientStream.messages.filter((m) => m.status === 'draft' || m.status === 'queued').length;
                                const displaySent = st.messagesSent ?? sentCount;
                                const dotClass = st.status === 'connected' || st.status === 'streaming' ? 'bg-green-500' : st.status === 'connecting' || st.status === 'ended' ? 'bg-amber-500' : st.status === 'error' ? 'bg-red-500' : 'bg-muted';
                                const errMsg = st.error?.message ?? '';
                                const shortErrorLabel = st.status === 'error'
                                  ? (errMsg && /connection|refused|ECONNREFUSED|unavailable/i.test(errMsg) ? 'No connection established' : 'Stream error')
                                  : '';
                                const label = st.status === 'connecting' ? 'Connecting…' : st.status === 'connected' ? 'Connected' : st.status === 'streaming' ? 'Streaming' : st.status === 'ended' ? 'Ended' : st.status === 'error' ? shortErrorLabel : 'Idle';
                                return (
                                  <>
                                    <span className={clsx('h-2 w-2 rounded-full flex-shrink-0', dotClass)} aria-hidden />
                                    <span className="font-medium text-fg truncate">{label}</span>
                                    {(displaySent > 0 || pendingCount > 0) && (
                                      <span className="tabular-nums">{displaySent} sent, {pendingCount} pending</span>
                                    )}
                                  </>
                                );
                              })()}
                            />
                          ) : (
                            <div className="text-center py-4 text-muted text-sm">No message type selected or fields not loaded.</div>
                          )}
                        </div>
                      )
                    ) : protoMessage && isLoadingMessageFields ? (
                      <div className="text-center py-4 text-muted text-sm">
                        Loading message fields...
                      </div>
                    ) : messageFields?.length ? (
                      <JsonSkinBodyEditor
                        ref={bodyEditorRef}
                        protoMessage={protoMessage}
                        fields={messageFields}
                        values={body}
                        schema={schema || undefined}
                        collectionId={collection?.id}
                        onChange={setBody}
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
                        onFillSample={() => handleFillSample(body, setBody)}
                        onClearAll={() => handleClearAll(body, setBody)}
                        showHeader={false}
                        showToolbarWhenHeaderHidden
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
          ref={responsePanelRef}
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
          requestType={protoMessage || undefined}
          collectionId={collection?.id}
          isGrpcRequest={isRpcMethod}
          serverStreamEntries={isServerStreaming ? {
            entries: serverStreamResponses.map((e) => ({
              index: e.index + 1,
              timestamp: e.timestamp.toLocaleTimeString(undefined, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }),
              decoded: e.decoded,
              rawBase64: e.rawBase64,
            })),
            status: serverStreamStatus,
            errorMessage: serverStreamError,
            errorCode: serverStreamErrorCode ?? undefined,
          } : undefined}
          onCancelServerStream={isServerStreaming ? async () => {
            const sid = serverStreamIdRef.current;
            if (!sid) return;
            serverStreamUnsubscribeRef.current.forEach((un) => un());
            serverStreamUnsubscribeRef.current = [];
            serverStreamIdRef.current = null;
            try {
              await cancelServerStream(sid);
              setServerStreamStatus('cancelled');
            } catch (e) {
              setServerStreamStatus('error');
              setServerStreamError(e instanceof Error ? e.message : 'Cancel failed');
            }
          } : undefined}
          clientStreamStatus={isClientStreaming ? { status: clientStream.streamState.status, errorMessage: clientStream.streamState.error?.message ?? null, errorCode: clientStream.streamState.error?.grpcCode, errorCodeName: clientStream.streamState.error?.code ?? undefined } : isBidiStreaming ? { status: bidiStream.streamState.status, errorMessage: bidiStream.streamState.error?.message ?? null, errorCode: bidiStream.streamState.error?.grpcCode, errorCodeName: bidiStream.streamState.error?.code ?? undefined } : undefined}
          clientStreamTimeline={isClientStreaming ? {
            entries: clientStream.timeline,
            getMessageBody: (messageId: string) => {
              const msg = clientStream.messages.find((m) => m.id === messageId);
              return msg ? JSON.stringify(msg.content, null, 2) : '';
            },
          } : undefined}
          bidiStreamTimeline={isBidiStreaming ? {
            entries: bidiStream.timeline,
            getMessageBody: (messageId: string) => {
              const msg = bidiStream.messages.find((m) => m.id === messageId);
              return msg ? JSON.stringify(msg.content, null, 2) : '';
            },
          } : undefined}
          requestKey={requestId}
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
