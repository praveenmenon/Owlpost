// NOTE: This is the full component with the resize/jump fixes applied.

import React, { useState, useEffect, useRef } from 'react';
import { Play, Save, Code2, List, Check, ChevronDown, ChevronRight, AlertTriangle, X, Lock, Loader2, CornerDownLeft, Folder } from 'lucide-react';
import clsx from 'clsx';
import { Collection, Environment, MessageType, BodyField, HeaderKV, MessageField, RunRequest, RPCMethod, Request, HttpBodyMode } from '../lib/types';
import { BodyEditor } from './BodyEditor';
import { JsonSkinBodyEditor, type JsonSkinBodyEditorHandle } from './JsonSkinBodyEditor';
import { RawJsonBodyEditor } from './RawJsonBodyEditor';
import { VariableAwareInput } from './VariableAwareInput';
import { UrlHistoryInput } from './UrlHistoryInput';
import { HeadersEditor } from './HeadersEditor';
import { ResponsePanel } from './ResponsePanel';
import type { ServerStreamResponseEntry } from './ServerStreamResponseTimeline';
import { useClientStream } from '../hooks/useClientStream';
import { useBidiStream } from '../hooks/useBidiStream';

import { loadLastResponse, migrateCloudLastResponseToLocal } from '../lib/lastResponseBridge';
import { useRunRequest, useCollectionMessageTypes, useCollectionRPCMethods } from '../lib/useData';
import { protoApi, saveRequest as saveRequestApi, startServerStream, cancelServerStream, decodeProtobufChunk, fetchDemoServerStreamChunks, isDemoURL } from '../lib/api';
import { DEFAULT_REQUEST_TIMEOUT_SECONDS } from '../lib/constants';
import { MessageSchemaMeta } from '../lib/types';
import { useQueryClient } from 'react-query';
import { Dropdown } from './Dropdown';
import { HttpBodyModeSelector } from './requestBody/HttpBodyModeSelector';
import { trackRequestExecution, trackRequestError, trackRequestPerformance, trackEnvironmentVariableResolution, trackProtobufUsage, trackRequestSave, trackActivationMilestone } from '../analytics';
import { TransportPlatform } from '../platform/transport';
import { Tooltip, RichTooltip } from './Tooltip';
import { requestHeaderActionButtonLayoutClass, requestSendActionButtonClass, requestCancelInFlightButtonClass, requestToolbarDropdownButtonClass, requestToolbarInputClass, appSecondaryButtonClass } from './requestActionButton';
import { buildRealisticSampleBody, clearBodyValues, generateMinimalBody } from '../lib/bodySampleFill';
import { resolveHttpBodyMode, validateJsonString, type JsonValidationResult } from '../lib/jsonBody';
import { extractGrpcServerBaseFromSavedUrl, parseGrpcEndpoint } from '../lib/grpcEndpoint';
import { DEMO_GRPC_SERVER, isSampleDemoGrpcFullMethod, sampleDemoGrpcUrl } from '../lib/sampleDemoGrpc';
import { isBodyWithoutUserValues, sampleDemoGrpcBody } from '../lib/sampleDemoBody';
import { substituteVariables } from '../lib/variables';
import { loadHttpBodyMode, loadRawJsonBody, saveHttpBodyMode, saveRawJsonBody } from '../lib/jsonBodyModeStorage';
import { isJsonBodyModeEnabled } from '../lib/features';
import { formatRequestError } from '../lib/requestErrorMessage';
import {
  buildSyntheticCancelledResponse,
  buildSyntheticClientFailureResponse,
} from '../lib/syntheticRunResponse';
import { cloneBody, cloneHeaders, hasNewRequestDraft, hasRequestChanges, snapshotFromEditorState, type RequestEditorSnapshot } from '../lib/requestDirty';
import { loadPerRequestUiState, patchPerRequestUiState, type RequestEditorLeftTab } from '../lib/requestEditorUiState';
import { messageFieldsPanelState, type MessageFieldsPanelState } from '../lib/messageFieldsState';
import { useConfirm } from './confirmDialogContext';
import { confirmClearAll, confirmFillSample } from '../lib/requestBodyActions';
import { addUrlHistoryEntry } from '../lib/urlHistory';
import { ConfirmDialog } from './ConfirmDialog';
import { PanelChrome } from './PanelChrome';
import { ensureImportedHostTrusted } from '../lib/share/sendGuard';
import { collectionsApi } from '../lib/api';
import { isGuestLocalMode } from '../lib/config';
import { resolveWorkspaceBackend } from '../lib/workspaceBackend';
import { canExportFixture } from '../lib/fixtureExport/eligibility';
import { ExportFixtureModal } from './ExportFixtureModal';

interface RequestEditorProps {
  userKey?: string;
  ownerSub?: string;
  collections?: Collection[];
  collection: Collection | null;
  requestId: string | null;
  environment: Environment | null;
  messageTypes: MessageType[];
  onRequestRun: (response: any) => void;
  onRequestDataChange?: (data: { url: string; headers: HeaderKV[]; body: BodyField[] }) => void;
  onSaved?: (collectionId: string, requestId: string) => void;
  onRequestSelect?: (collectionId: string, requestId: string) => void;
}

function MessageFieldsStatus({ state }: { state: Exclude<MessageFieldsPanelState, { kind: 'editor' }> }) {
  if (state.kind === 'loading' || state.kind === 'empty') {
    return (
      <div className="text-center py-4 text-muted text-sm" data-testid="message-fields-status">
        {state.label}
      </div>
    );
  }
  return (
    <div
      className="flex flex-col items-center justify-center gap-2 px-panel py-6 text-center"
      data-testid="message-fields-status"
      role="status"
    >
      <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
      <div className="text-sm font-medium text-fg">{state.title}</div>
      <div className="text-sm text-muted max-w-md">{state.detail}</div>
    </div>
  );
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

export const RequestEditor: React.FC<RequestEditorProps> = ({
  userKey = '',
  ownerSub = '',
  collections = [],
  collection,
  requestId,
  environment,
  messageTypes,
  onRequestRun,
  onRequestDataChange,
  onSaved,
  onRequestSelect
}) => {
  const confirm = useConfirm();
  const [exportFixtureOpen, setExportFixtureOpen] = useState(false);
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
  const [messageFieldsError, setMessageFieldsError] = useState<string | null>(null);
  const [messageFieldsResolved, setMessageFieldsResolved] = useState<boolean>(false);
  const [activeLeftTab, setActiveLeftTab] = useState<RequestEditorLeftTab>('headers');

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
  const sendEpochRef = useRef(0);
  const sendStartedAtRef = useRef(0);

  const applyLastResponse = React.useCallback(async (reqId: string, cloudLast?: Record<string, any> | null) => {
    if (!ownerSub?.trim() || !reqId) {
      setResponse(cloudLast ?? null);
      return;
    }
    const resolved = await loadLastResponse(ownerSub, reqId, cloudLast ?? null);
    setResponse(resolved);
    if (cloudLast) {
      migrateCloudLastResponseToLocal(ownerSub, reqId, cloudLast).catch(() => {});
    }
  }, [ownerSub]);
  const queryClient = useQueryClient();
  const trustedHostsRef = useRef<string[]>(collection?.importedFrom?.trustedHosts || []);
  useEffect(() => {
    trustedHostsRef.current = collection?.importedFrom?.trustedHosts || [];
  }, [collection?.importedFrom?.trustedHosts]);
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

  const buildSnapshot = React.useCallback((overrides?: Partial<RequestEditorSnapshot>): RequestEditorSnapshot => ({
    name: requestName || 'Untitled Request',
    method,
    url,
    protoMessage: protoMessage || '',
    responseType: responseType || '',
    errorResponseType: errorResponseType || '',
    headers: cloneHeaders(headers),
    body: cloneBody(body),
    httpBodyMode,
    rawJsonBody: rawJsonBody || '',
    timeoutSeconds,
    ...overrides,
  }), [requestName, method, url, protoMessage, responseType, errorResponseType, headers, body, httpBodyMode, rawJsonBody, timeoutSeconds]);
  const baselineRef = useRef<RequestEditorSnapshot>(snapshotFromEditorState(buildSnapshot({
    name: 'Untitled Request',
    method: 'GET',
    url: '',
    protoMessage: '',
    responseType: '',
    errorResponseType: '',
    headers: [],
    body: [],
    httpBodyMode: 'json',
    rawJsonBody: '',
    timeoutSeconds: DEFAULT_REQUEST_TIMEOUT_SECONDS,
  })));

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
      baselineRef.current = snapshotFromEditorState({
        ...baselineRef.current,
        httpBodyMode: 'protobuf',
        rawJsonBody: '',
      });
      return;
    }

    if (!requestId) {
      setHttpBodyMode('json');
      setRawJsonBody('');
      baselineRef.current = snapshotFromEditorState({
        ...baselineRef.current,
        httpBodyMode: 'json',
        rawJsonBody: '',
      });
      return;
    }

    const resolvedMode = resolveHttpBodyMode({
      isGrpcUi: false,
      savedHttpBodyMode: savedReq?.httpBodyMode,
      storedMode: loadHttpBodyMode(requestId),
      protoMessage: savedReq?.protoMessage,
      body: savedReq?.body,
      rawJsonBody: savedReq?.rawJsonBody,
      defaultMode: 'none',
    });
    setHttpBodyMode(resolvedMode);

    const storedRaw = loadRawJsonBody(requestId);
    const hasSavedRawJson = typeof savedReq?.rawJsonBody === 'string';
    const resolvedRaw = hasSavedRawJson ? savedReq!.rawJsonBody! : '';
    const clearedStaleLocal = !hasSavedRawJson && !!storedRaw?.trim();
    if (clearedStaleLocal) {
      saveRawJsonBody(requestId, '');
    }
    setRawJsonBody(resolvedRaw);
    baselineRef.current = snapshotFromEditorState({
      ...baselineRef.current,
      httpBodyMode: resolvedMode,
      rawJsonBody: resolvedRaw,
    });
  }, [collection, requestId, isGrpcUi, availableMessageTypes]);

  useEffect(() => {
    if (isGrpcUi || !requestId) return;
    saveHttpBodyMode(requestId, httpBodyMode);
  }, [isGrpcUi, requestId, httpBodyMode]);

  useEffect(() => {
    if (isGrpcUi || !requestId) return;
    const t = window.setTimeout(() => {
      saveRawJsonBody(requestId, rawJsonBody);
    }, 180);
    return () => window.clearTimeout(t);
  }, [isGrpcUi, requestId, rawJsonBody]);

  useEffect(() => {
    const lastId = lastRequestIdRef.current;

    // Save collapse state for the request we're leaving (so returning to it restores position).
    // Use previous collection id so we don't save under the wrong collection when switching collections.
    const prevCollectionId = lastCollectionIdRef.current;
    if (prevCollectionId && lastId) {
      patchPerRequestUiState(prevCollectionId, lastId, {
        requestBodyCollapsed,
        responseCollapsed,
        configSectionCollapsed,
        activeLeftTab,
      });
    }

    if (collection && requestId) {
      // When selection is a gRPC method, restore saved body/response as soon as we have collection
      // (so after refresh they appear even before activeRpcMethod has loaded).
      // Only apply when we're first loading this request (key changed) so refetches don't overwrite user edits.
      // Do not set lastLoadedRequestKeyRef here; the main RPC block sets it after applying full state including baselineRef.
      if (requestId.startsWith('rpc::')) {
        const requestKey = `${collection.id}:${requestId}`;
        if (requestKey !== lastLoadedRequestKeyRef.current) {
          const fullMethod = requestId.slice(5);
          const savedReq = collection.requests?.find((r) => (r as Request).grpcFullMethod === fullMethod);
          if (savedReq) {
            const bodyCopy = cloneBody(savedReq.body ?? []);
            setBody(bodyCopy);
            void applyLastResponse(savedReq?.id || requestId, savedReq.lastResponse ?? null);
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
        const rpcPathForLoad = rpc.httpUri || ('/' + rpc.fullMethod);
        if (savedReq?.url) {
          urlVal = savedReq.url;
          server = extractGrpcServerBaseFromSavedUrl(savedReq.url, rpcPathForLoad);
        }
        if (!server) {
          const perRequestKey = `rpcServer:${collection.id}:${requestId}`;
          const legacyKey = `rpcServer:${collection.id}`;
          try {
            server = localStorage.getItem(perRequestKey) || localStorage.getItem(legacyKey) || '';
          } catch {}
          if (server === 'null' || server === 'undefined') server = '';
          if (!server && collection.isSample && isSampleDemoGrpcFullMethod(fullMethod)) {
            server = DEMO_GRPC_SERVER;
            urlVal = sampleDemoGrpcUrl(fullMethod);
          } else {
            urlVal = server ? server + rpcPathForLoad : '';
          }
        }
        setRpcServer(server === 'null' || server === 'undefined' ? '' : server);
        setUrl(urlVal);
        setProtoMessage(savedReq?.protoMessage || rpc.inputType || '');
        setResponseType(savedReq?.responseType || rpc.outputType || '');
        setErrorResponseType(savedReq?.errorResponseType || '');
        setTimeoutSeconds(savedReq?.timeoutSeconds ?? DEFAULT_REQUEST_TIMEOUT_SECONDS);
        setHeaders(cloneHeaders(savedReq?.headers ?? []));
        let initialBody = savedReq?.body ?? [];
        if (
          initialBody.length === 0 &&
          collection.isSample &&
          isSampleDemoGrpcFullMethod(fullMethod)
        ) {
          initialBody = sampleDemoGrpcBody(fullMethod);
        }
        const isClientStream = (rpc.methodType || '') === 'CLIENT_STREAMING';
        const isBidi = (rpc.methodType || '') === 'BIDI_STREAMING';
        if (isFirstLoadForRequest) {
          setBody(cloneBody(initialBody));
        }
        if (isFirstLoadForRequest && (isClientStream || isBidi)) {
          const cloned = cloneBody(initialBody);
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
        const storedUiState = loadPerRequestUiState(collection.id, requestId);
        setRequestBodyCollapsed(false);
        setResponseCollapsed(storedUiState.responseCollapsed);
        setConfigSectionCollapsed(storedUiState.configSectionCollapsed);
        setActiveLeftTab(storedUiState.activeLeftTab ?? 'headers');
        const currentProtoMessage = baselineRef.current?.protoMessage || '';
        const newProtoMessage = savedReq?.protoMessage || rpc.inputType || '';
        const protoMessageChanged = currentProtoMessage !== newProtoMessage;
        setIsLoadingMessageFields(protoMessageChanged && !!newProtoMessage);
        if (isFirstLoadForRequest) {
          baselineRef.current = snapshotFromEditorState({
            name: savedReq?.name || rpcName,
            method: savedReq?.method || rpc.httpMethod || 'POST',
            url: urlVal,
            protoMessage: newProtoMessage,
            responseType: savedReq?.responseType || rpc.outputType || '',
            errorResponseType: savedReq?.errorResponseType || '',
            headers: cloneHeaders(savedReq?.headers ?? []),
            body: cloneBody(initialBody),
            httpBodyMode: 'protobuf',
            rawJsonBody: '',
            timeoutSeconds: savedReq?.timeoutSeconds ?? DEFAULT_REQUEST_TIMEOUT_SECONDS,
          });
          void applyLastResponse(savedReq?.id || requestId, savedReq?.lastResponse ?? null);
        }
        lastRequestIdRef.current = requestId;
        lastCollectionIdRef.current = collection.id;
        return;
      }

      const request = collection.requests?.find(r => r.id === requestId);
      if (request) {
        const storedUiState = loadPerRequestUiState(collection.id, requestId);
        setActiveLeftTab(storedUiState.activeLeftTab ?? 'headers');
        const requestKey = `${collection.id}:${requestId}:${request.updatedAt || ''}`;
        const isFirstLoadForRequest = requestKey !== lastLoadedRequestKeyRef.current;
        if (isFirstLoadForRequest) {
          lastLoadedRequestKeyRef.current = requestKey;
          const clonedHeaders = cloneHeaders(request.headers || []);
          const clonedBody = cloneBody(request.body || []);
          const currentProtoMessage = baselineRef.current?.protoMessage || '';
          const newProtoMessage = request.protoMessage || '';
          const protoMessageChanged = currentProtoMessage !== newProtoMessage;

          setRequestName(request.name || 'Untitled Request');
          setNameIsAuto(!request.name || request.name.trim().toLowerCase() === 'untitled request');
          setMethod(request.method);
          setUrl(request.url);
          setProtoMessage(newProtoMessage);
          setResponseType(request.responseType || '');
          setErrorResponseType(request.errorResponseType || '');
          setTimeoutSeconds(request.timeoutSeconds || DEFAULT_REQUEST_TIMEOUT_SECONDS);
          setHeaders(clonedHeaders);
          setBody(clonedBody);
          setIsSaved(true); // Existing request is saved
          setRequestBodyCollapsed(false);
          setResponseCollapsed(storedUiState.responseCollapsed);
          setConfigSectionCollapsed(storedUiState.configSectionCollapsed);
          setIsLoadingMessageFields(protoMessageChanged && !!newProtoMessage);
          const requestMode = resolveHttpBodyMode({
            isGrpcUi: false,
            savedHttpBodyMode: request.httpBodyMode,
            storedMode: loadHttpBodyMode(requestId),
            protoMessage: request.protoMessage,
            body: request.body,
            rawJsonBody: request.rawJsonBody,
            defaultMode: 'none',
          });
          baselineRef.current = snapshotFromEditorState({
            name: request.name || 'Untitled Request',
            method: request.method,
            url: request.url,
            protoMessage: newProtoMessage,
            responseType: request.responseType || '',
            errorResponseType: request.errorResponseType || '',
            headers: clonedHeaders,
            body: clonedBody,
            httpBodyMode: requestMode,
            rawJsonBody: request.rawJsonBody || '',
            timeoutSeconds: request.timeoutSeconds || DEFAULT_REQUEST_TIMEOUT_SECONDS,
          });
          void applyLastResponse(request.id, (request as any).lastResponse ?? null);
          if (!(request as any).lastResponse) {
            try {
              const cached = localStorage.getItem(`requestResp:${requestId}`);
              setResponse(cached ? JSON.parse(cached) : null);
            } catch {
              setResponse(null);
            }
          }
        }
        setIsSaved(true);
        lastRequestIdRef.current = requestId;
        lastCollectionIdRef.current = collection.id;
        return;
      }
    }
    if (collection && !requestId) {
      lastLoadedRequestKeyRef.current = '';
      // New request: always start with all sections expanded and reset layout so split position is not inherited.
      setActiveLeftTab('headers');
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
        baselineRef.current = snapshotFromEditorState({
          name: 'Untitled Request',
          method: 'GET',
          url: '',
          protoMessage: '',
          responseType: '',
          errorResponseType: '',
          headers: [],
          body: [],
          httpBodyMode: 'json',
          rawJsonBody: '',
          timeoutSeconds: DEFAULT_REQUEST_TIMEOUT_SECONDS,
        });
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
      setActiveLeftTab('headers');
      setRequestBodyCollapsed(false);
      setResponseCollapsed(false);
      setConfigSectionCollapsed(false);
      setIsLoadingMessageFields(false);
      baselineRef.current = snapshotFromEditorState({
        name: 'Untitled Request',
        method: 'GET',
        url: '',
        protoMessage: '',
        responseType: '',
        errorResponseType: '',
        headers: [],
        body: [],
        httpBodyMode: 'json',
        rawJsonBody: '',
        timeoutSeconds: DEFAULT_REQUEST_TIMEOUT_SECONDS,
      });
    }
  }, [collection, requestId, activeRpcMethod]);

  // Persist collapse state when user toggles a section on a saved request (so we don't rely only on save-on-leave).
  useEffect(() => {
    if (collection?.id && requestId) {
      patchPerRequestUiState(collection.id, requestId, {
        requestBodyCollapsed,
        responseCollapsed,
        configSectionCollapsed,
        activeLeftTab,
      });
    }
  }, [collection?.id, requestId, requestBodyCollapsed, responseCollapsed, configSectionCollapsed, activeLeftTab]);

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
    if (!protoMessage) {
      setMessageFields([]);
      setSchema(null);
      setMessageFieldsError(null);
      setMessageFieldsResolved(false);
      setIsLoadingMessageFields(false);
      return;
    }

    const fetchCollectionId = collection?.id;
    let cancelled = false;

    setMessageFields([]);
    setSchema(null);
    setMessageFieldsError(null);
    setMessageFieldsResolved(false);
    setIsLoadingMessageFields(true);

    (async () => {
      try {
        const r = await protoApi.getMessageFields(protoMessage, fetchCollectionId, collection?.name);
        if (cancelled) return;
        const loadedFields = r.fields ?? [];
        setMessageFields(loadedFields);
        setMessageFieldsError(null);
        setMessageFieldsResolved(true);
      } catch (err) {
        if (cancelled) return;
        setMessageFields([]);
        setMessageFieldsResolved(false);
        setMessageFieldsError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setIsLoadingMessageFields(false);
      }
      try {
        const nextSchema = await protoApi.getMessageSchema(protoMessage, fetchCollectionId, collection?.name);
        if (cancelled) return;
        setSchema(nextSchema);
      } catch {
        if (cancelled) return;
        setSchema(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [protoMessage, collection?.id, collection?.name]);

  useEffect(() => {
    if (!protoMessage || !messageFields.length) return;

    const fullMethod = requestId?.startsWith('rpc::') ? requestId.slice(5) : '';
    const isSampleDemoGrpc =
      !!collection?.isSample && !!fullMethod && isSampleDemoGrpcFullMethod(fullMethod);

    if (isSampleDemoGrpc && isBodyWithoutUserValues(body)) {
      const sample = sampleDemoGrpcBody(fullMethod);
      setBody(sample);
      if (
        activeRpcMethod?.methodType === 'CLIENT_STREAMING' ||
        activeRpcMethod?.methodType === 'BIDI_STREAMING'
      ) {
        setClientStreamMessages([cloneBody(sample)]);
      }
      return;
    }

    if (body.length > 0) return;
    setBody(generateMinimalBody(messageFields));
  }, [protoMessage, messageFields, body, collection?.isSample, requestId, activeRpcMethod?.methodType]);

  // Auto-name from HTTP verb (not URL) while name remains auto-managed
  useEffect(() => {
    const savedReq = requestId ? collection?.requests?.find((r) => r.id === requestId) : undefined;
    const savedName = savedReq?.name?.trim() || '';
    const hasNamedSavedReq = savedName && savedName.toLowerCase() !== 'untitled request';

    if (hasNamedSavedReq) {
      if (requestName !== savedName) {
        setRequestName(savedName);
      }
      if (nameIsAuto) {
        setNameIsAuto(false);
      }
      return;
    }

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
  }, [method, collection?.name, nameIsAuto, requestId, collection?.requests, requestName]);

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

  const handleFillSample = async (currentValues: BodyField[], update: (next: BodyField[]) => void) => {
    await confirmFillSample(confirm, currentValues, () => {
      update(generateRealisticSample(currentValues));
    });
  };

  const handleClearAll = async (currentValues: BodyField[], update: (next: BodyField[]) => void) => {
    await confirmClearAll(confirm, currentValues, () => {
      update(clearBodyValues());
    });
  };

  const isNoBodyMode = !isGrpcUi && httpBodyMode === 'none';
  const isJsonHttpMode = !isGrpcUi && httpBodyMode === 'json';
  const isProtobufHttpMode = !isGrpcUi && httpBodyMode === 'protobuf';
  const fieldsPanel = messageFieldsPanelState({
    protoMessage,
    isLoading: isLoadingMessageFields,
    fieldCount: messageFields?.length ?? 0,
    error: messageFieldsError,
    fieldsResolved: messageFieldsResolved,
    collectionName: collection?.name,
    collectionId: collection?.id,
  });
  const canPickBodyMode = !isGrpcUi && isJsonBodyModeEnabled();
  const showHttpBodyModeToggle = canPickBodyMode;
  const handleHttpBodyModeChange = React.useCallback((next: HttpBodyMode) => {
    setHttpBodyMode(next);
  }, []);

  // Hide Request Body for saved GET/DELETE/HEAD/OPTIONS requests without a Request Message Type
  // when body mode selection is unavailable (e.g. gRPC). HTTP requests always show the body tab.
  const shouldHideRequestBody =
    !canPickBodyMode &&
    isSaved &&
    (method === 'GET' || method === 'DELETE' || method === 'HEAD' || method === 'OPTIONS') &&
    !protoMessage &&
    !isJsonHttpMode &&
    !isNoBodyMode &&
    !rawJsonBody.trim();
  const showRequestBody = !shouldHideRequestBody;
  const bodyTabCollapsed = activeLeftTab === 'body' && requestBodyCollapsed;
  const canUseExpandedRequestLayout = showRequestBody && !bodyTabCollapsed && !configSectionCollapsed;
  /** Request pane should grow to fill space when response is collapsed or config/body is expanded. */
  const requestPaneFillsSpace = responseCollapsed || canUseExpandedRequestLayout;
  const prevShowRef = useRef<boolean>(showRequestBody);
  // Keep a memory of body availability, but do not auto-collapse; default is expanded
  useEffect(() => { prevShowRef.current = showRequestBody; }, [showRequestBody]);

  const showBodyTab = showRequestBody;
  const requiresRequestType = isGrpcUi || (!(method === 'GET' || method === 'HEAD') && isProtobufHttpMode);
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
    if (!showBodyTab && activeLeftTab === 'body') {
      setActiveLeftTab('headers');
    }
  }, [showBodyTab, activeLeftTab]);
  type RestrictionCategory = 'localhost' | 'private-ip' | 'mixed-content' | 'insecure' | 'none';
  type UrlRestriction = { willFail: boolean; category: RestrictionCategory; reason?: string; suggestion?: string } | null;

  const mergedVariables = React.useMemo(() => ({ ...(collection?.variables || {}), ...(environment?.variables || {}) }), [collection?.variables, environment?.variables]);

  const resolvedUrl = React.useMemo(() => {
    const r = (url || '').trim();
    if (!r) return r;
    return substituteVariables(r, mergedVariables);
  }, [url, mergedVariables]);

  const resolvedHeaders = React.useMemo(() => {
    const out: Record<string, string> = {};
    headers.forEach((h) => {
      if (!h.key.trim()) return;
      out[h.key.trim()] = substituteVariables(String(h.value ?? ''), mergedVariables);
    });
    return out;
  }, [headers, mergedVariables]);

  const isClientStreaming = activeRpcMethod?.methodType === 'CLIENT_STREAMING';
  const isBidiStreaming = activeRpcMethod?.methodType === 'BIDI_STREAMING';

  const guardImportedHost = React.useCallback(async (): Promise<boolean> => {
    const collectionForGuard = collection?.importedFrom
      ? {
          ...collection,
          importedFrom: {
            ...collection.importedFrom,
            trustedHosts: trustedHostsRef.current,
          },
        }
      : collection;
    const result = await ensureImportedHostTrusted(
      collectionForGuard,
      resolvedUrl || url || '',
      [
        ...Object.keys(collection?.variables || {}),
        ...Object.keys(environment?.variables || {}),
        ...headers.map((h) => h.key).filter(Boolean),
      ],
      {
        promptAllow: async ({ host, sentNames, collectionName }) => {
          const names = sentNames.filter(Boolean).slice(0, 8).join(', ') || 'variables/headers';
          return window.confirm(
            `This imported request in “${collectionName}” will send ${names} to ${host}. Allow for this collection?`,
          );
        },
        addTrustedHost: async (collectionId, host) => {
          const remember = (importedFrom: NonNullable<Collection['importedFrom']>) => {
            trustedHostsRef.current = importedFrom.trustedHosts || [];
            queryClient.setQueryData<Collection[] | undefined>('collections', (old) =>
              (old || []).map((c) => (c.id === collectionId ? { ...c, importedFrom } : c)),
            );
          };
          if (isGuestLocalMode()) {
            const current = await resolveWorkspaceBackend().getCollection(collectionId);
            const importedFrom = {
              ...(current.importedFrom || { sourceId: '', exportedAt: '' }),
              trustedHosts: [...new Set([...(current.importedFrom?.trustedHosts || []), host])],
            };
            await resolveWorkspaceBackend().updateCollection(collectionId, {
              importedFrom,
            } as Partial<Collection>);
            remember(importedFrom);
            return;
          }
          const importedFrom = {
            ...(collection?.importedFrom || { sourceId: '', exportedAt: '' }),
            trustedHosts: [...new Set([...(trustedHostsRef.current || []), host])],
          };
          await collectionsApi.update(collectionId, {
            trustedHostsAdd: [host],
          } as Partial<Collection> & { trustedHostsAdd?: string[] });
          remember(importedFrom);
        },
      },
    );
    if (!result.ok) {
      if ('error' in result && result.error) setError(result.error);
      return false;
    }
    return true;
  }, [collection, resolvedUrl, url, environment, headers]);

  const clientStream = useClientStream({
    protoMessage: activeRpcMethod?.inputType ?? protoMessage ?? '',
    responseType: activeRpcMethod?.outputType ?? responseType ?? '',
    errorResponseType: errorResponseType ?? '',
    resolvedUrl: resolvedUrl || url || '',
    resolvedHeaders,
    requestId: requestId ?? '',
    timeoutSeconds,
    collectionId: collection?.id,
    beforeConnect: guardImportedHost,
  });
  const bidiStream = useBidiStream({
    protoMessage: activeRpcMethod?.inputType ?? protoMessage ?? '',
    responseType: activeRpcMethod?.outputType ?? responseType ?? '',
    errorResponseType: errorResponseType ?? '',
    resolvedUrl: resolvedUrl || url || '',
    resolvedHeaders,
    requestId: requestId ?? '',
    timeoutSeconds,
    collectionId: collection?.id,
    beforeConnect: guardImportedHost,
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

  // Keep client/bidi stream hooks in sync when sample demo body is applied via clientStreamMessages.
  React.useEffect(() => {
    const streamBody = clientStreamMessages[0];
    if (!streamBody?.length || isBodyWithoutUserValues(streamBody)) return;
    if (isClientStreaming && isBodyWithoutUserValues(clientStream.messages[0]?.content ?? [])) {
      clientStream.setMessagesFromBodies([streamBody]);
      lastSeededClientKeyRef.current = activeRpcMethod?.fullMethod ?? null;
    }
    if (isBidiStreaming && isBodyWithoutUserValues(bidiStream.messages[0]?.content ?? [])) {
      bidiStream.setMessagesFromBodies([streamBody]);
      lastSeededBidiKeyRef.current = activeRpcMethod?.fullMethod ?? null;
    }
  }, [clientStreamMessages, isClientStreaming, isBidiStreaming, activeRpcMethod?.fullMethod, clientStream, bidiStream]);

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

  /** Body-tab hints for why Send is disabled — kept inline so JSON/Protobuf switching does not shift the URL header. */
  const bodySendHint = React.useMemo((): string | null => {
    if (canSend || !url.trim() || isUrlRestricted) return null;
    if (isGrpcUi && !grpcEndpointValidation.ok) return null;
    if (isJsonHttpMode && !jsonValidation.ok) {
      return ('error' in jsonValidation && jsonValidation.error)
        ? jsonValidation.error
        : 'Fix JSON validation errors to enable Send.';
    }
    if (isGrpcUi && missingGrpcTypes) {
      return 'Select request and response message types to enable Send.';
    }
    if (requiresRequestType && !protoMessage) {
      return 'Add a request message type to enable Send.';
    }
    return null;
  }, [
    canSend,
    url,
    isUrlRestricted,
    isGrpcUi,
    grpcEndpointValidation.ok,
    grpcEndpointValidation.error,
    isJsonHttpMode,
    jsonValidation.ok,
    'error' in jsonValidation ? jsonValidation.error : null,
    missingGrpcTypes,
    requiresRequestType,
    protoMessage,
  ]);

  const headerSendHint = React.useMemo((): string | null => {
    if (canSend || bodySendHint) return null;
    if (isUrlRestricted) return null;
    if (!url.trim()) return 'Add URL to enable Send.';
    if (isGrpcUi && !grpcEndpointValidation.ok) return grpcEndpointValidation.error;
    return null;
  }, [canSend, bodySendHint, isUrlRestricted, url, isGrpcUi, grpcEndpointValidation.ok, grpcEndpointValidation.error]);

  const currentSnapshot = snapshotFromEditorState(buildSnapshot());
  const baselineSnapshot = baselineRef.current;
  const hasChanges = !isSaved ? (
    hasNewRequestDraft(currentSnapshot, baselineSnapshot, { nameIsAuto })
  ) : (
    hasRequestChanges(currentSnapshot, baselineSnapshot, { nameIsAuto })
  );

  const handleSend = async () => {
    if (!url.trim()) return;
    if (requiresRequestType && !protoMessage) return;
    if (isGrpcUi && !responseType) return;
    if (isJsonHttpMode && !jsonValidation.ok) {
      setError(jsonValidation.error);
      return;
    }
    if (!(await guardImportedHost())) return;
    const sendEpoch = ++sendEpochRef.current;
    setResponseCollapsed(false);
    setIsLoading(true);
    setError(null);
    setResponse(null);
    const startedAt = performance.now();
    sendStartedAtRef.current = startedAt;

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

      if (isServerStreaming && isDemoURL(resolvedUrl || url) && !(typeof window !== 'undefined' && window.dh?.grpcServerStreamStart)) {
        try {
          const responseTypeForDecode = activeRpcMethod?.outputType ?? responseType;
          const errResponseType = errorResponseType ?? '';
          const chunks = await fetchDemoServerStreamChunks({
            url: resolvedUrl || url,
            requestId: requestId || '',
            protoMessage,
            fields: effectiveBody.map((b) => ({ path: b.path, value: b.value })),
            collectionId: collection?.id,
          });
          setServerStreamStatus('streaming');
          setServerStreamResponses([]);
          setServerStreamError(null);
          setServerStreamErrorCode(null);
          const entries: ServerStreamResponseEntry[] = [];
          for (let i = 0; i < chunks.length; i++) {
            const chunkBase64 = chunks[i];
            try {
              const dec = await decodeProtobufChunk({
                responseType: responseTypeForDecode,
                errorResponseType: errResponseType,
                bodyBase64: chunkBase64,
                status: 200,
                collectionId: collection?.id,
              });
              entries.push({ index: i, timestamp: new Date(), decoded: dec.decoded || '', rawBase64: chunkBase64 });
            } catch (e) {
              entries.push({ index: i, timestamp: new Date(), decoded: `[decode error: ${String(e)}]`, rawBase64: chunkBase64 });
            }
            setServerStreamResponses([...entries]);
            if (i < chunks.length - 1) {
              await new Promise((r) => setTimeout(r, 120));
            }
          }
          setServerStreamStatus('ended');
        } catch (err) {
          console.error('Failed to run demo server stream:', err);
          setServerStreamStatus('error');
          setServerStreamError(err instanceof Error ? err.message : 'Failed to start stream');
        }
        setIsLoading(false);
        return;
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
            collectionId: collection?.id,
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
                collectionId: collection?.id,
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
        httpBodyMode: isNoBodyMode ? undefined : (isJsonHttpMode ? 'json' : 'protobuf'),
        rawJsonBody: isJsonHttpMode ? rawJsonBody : undefined,
        protoMessage: isNoBodyMode ? undefined : (protoMessage || undefined),
        responseType: responseType || undefined,
        errorResponseType: errorResponseType || undefined,
        headers: headersMap,
        body: isNoBodyMode ? [] : (isJsonHttpMode ? [] : effectiveBody),
        timeoutSeconds,
        variables,
      } as any;

      (requestData as any).collectionId = collection?.id || undefined;
      if (collection?.importedFrom?.sourceId) {
        (requestData as any).allowedRedirectHosts = [...trustedHostsRef.current];
      }
      (requestData as any).requestId = effectiveRequestId;
      (requestData as any).ownerSub = ownerSub || undefined;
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
      if (sendEpochRef.current !== sendEpoch) return;
      setResponse(resp);
      if (!isGrpcUi && userKey && url.trim()) {
        addUrlHistoryEntry(userKey, { method, url: url.trim() });
      }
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
      if (sendEpochRef.current !== sendEpoch) return;
      console.error('Failed to run request:', err);
      const rawMessage = err instanceof Error ? err.message : 'Request failed';
      const displayMessage = formatRequestError(rawMessage, resolvedUrl || url);
      const durationMs = Math.round(performance.now() - startedAt);
      setError(null);
      setResponse(
        buildSyntheticClientFailureResponse({
          isGrpc: isGrpcUi,
          rawMessage,
          displayMessage,
          durationMs,
          isProtobuf: !!protoMessage,
        }),
      );
      const errorMessage = displayMessage;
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
      if (sendEpochRef.current === sendEpoch) {
        setIsLoading(false);
      }
    }
  };

  const handleCancelSend = () => {
    sendEpochRef.current += 1;
    try {
      void window.dh?.cancelInFlightRequest?.();
    } catch {
      // ignore
    }
    runRequest.reset();
    setIsLoading(false);
    setError(null);
    const durationMs = Math.round(performance.now() - sendStartedAtRef.current);
    setResponse(
      buildSyntheticCancelledResponse({
        isGrpc: isGrpcUi,
        durationMs,
        isProtobuf: !!protoMessage,
      }),
    );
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
      const isNoneBodyMode = !isGrpcUi && httpBodyMode === 'none';
      const bodyForSave = isNoneBodyMode ? [] : body;
      const rawJsonForSave = !isGrpcUi ? (isNoneBodyMode ? '' : rawJsonBody) : '';
      const protoMessageForSave = isNoneBodyMode ? '' : (protoMessage || '');
      const bodyModel: Record<string, any> = {};
      bodyForSave.forEach(b => { if (b.path) bodyModel[b.path] = b.value; });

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
      const savedReqName =
        requestId && !String(requestId).startsWith('rpc::')
          ? collection?.requests?.find((r) => r.id === requestId)?.name?.trim() || ''
          : '';
      const preserveSavedName =
        !isGrpcSave &&
        !!requestId &&
        nameIsAuto &&
        !!savedReqName &&
        savedReqName.toLowerCase() !== 'untitled request';
      const stableName = (isGrpcSave && activeRpcMethod)
        ? activeRpcMethod.methodName
        : (preserveSavedName ? savedReqName : (requestName || 'Untitled Request'));

      const payload = {
        collection: collection.id ? { id: collection.id } : { name: collection.name, description: (collection as any).description },
        request: {
          id: (requestId && !String(requestId).startsWith('rpc::')) ? requestId : undefined,
          name: stableName,
          verb: method,
          url,
          ...(fullMethod ? { grpcFullMethod: fullMethod } : {}),
          httpBodyMode: isGrpcUi ? 'protobuf' : (httpBodyMode === 'none' ? undefined : httpBodyMode),
          rawJsonBody: !isGrpcUi ? (isNoneBodyMode ? undefined : rawJsonBody) : undefined,
          headers: headersMap,
          bodyModel,
          protoMessageFqmn: protoMessageForSave || undefined,
          responseMessageFqmn: responseType || undefined,
          errorResponseMessageFqmn: errorResponseType || undefined,
          timeoutMs: timeoutSeconds * 1000,
        }
      };

      const saved = await saveRequestApi(payload as any);
      const persistedName = String((saved as any)?.request?.name || stableName);
      if (persistedName !== requestName) {
        setRequestName(persistedName);
      }
      if (requestId && persistedName.toLowerCase() !== 'untitled request') {
        setNameIsAuto(false);
      }
      if (!requestId && (saved as any)?.request?.id && response) {
        try { localStorage.setItem(`requestResp:${(saved as any).request.id}`, JSON.stringify(response)); } catch {}
      }
      queryClient.invalidateQueries('collections');
      if (collection.id) queryClient.invalidateQueries(['collection', collection.id]);
      
      // Mark as saved after successful save
      setIsSaved(true);
      setShowSavedFeedback(true);
      savedFeedbackTimer = setTimeout(() => setShowSavedFeedback(false), 3000);

      baselineRef.current = snapshotFromEditorState(buildSnapshot({
        name: persistedName,
        method,
        url,
        protoMessage: protoMessageForSave,
        responseType: responseType || '',
        errorResponseType: errorResponseType || '',
        headers: cloneHeaders(headers || []),
        body: cloneBody(bodyForSave || []),
        httpBodyMode: isGrpcUi ? 'protobuf' : httpBodyMode,
        rawJsonBody: !isGrpcUi ? rawJsonForSave : '',
        timeoutSeconds,
      }));
      try {
        const newReqId = String((saved as any)?.request?.id || requestId || '');
        const colId = String((saved as any)?.collection?.id || collection.id || '');
        if (newReqId) {
          if (!(httpBodyMode === 'none' && !isGrpcUi)) {
            saveHttpBodyMode(newReqId, isGrpcUi ? 'protobuf' : httpBodyMode);
          }
          if (!isGrpcUi) {
            saveRawJsonBody(newReqId, rawJsonForSave);
          }
        }

        if (isNoneBodyMode) {
          setBody([]);
          setRawJsonBody('');
          setProtoMessage('');
        }
        
        // Track request save
        trackRequestSave(
          colId,
          newReqId,
          method,
          !requestId, // isNewRequest
          !!protoMessageForSave,
          !!responseType,
          bodyForSave.length,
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

  /** Shared width so Save/Send/Start stream align in the request header action column. */
  const requestActionBtnClass = clsx(
    requestHeaderActionButtonLayoutClass,
    'transition-colors justify-self-end',
  );

  const saveButton = (
    <button
      onClick={handleSave}
      disabled={!collection || !hasChanges || !url.trim()}
      className={clsx(
        requestActionBtnClass,
        'border border-border text-muted bg-transparent hover:enabled:text-fg hover:enabled:bg-accent/10 focus:outline-hidden focus:ring-2 focus:ring-accent/50 focus:border-accent disabled:opacity-50 disabled:cursor-not-allowed',
      )}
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

  const offerFixtureExport = canExportFixture({
    guestLocalMode: isGuestLocalMode(),
    desktop: typeof window !== 'undefined' && window.dh?.platform === 'desktop',
    isGrpc: isGrpcUi,
    methodType: activeRpcMethod?.methodType,
    isSampleCollection: !!collection?.isSample,
    protoMessage,
    url,
    rpcServer,
  });

  const exportFixtureButton = offerFixtureExport ? (
    <button
      type="button"
      data-testid="request-export-fixture"
      onClick={() => setExportFixtureOpen(true)}
      className={clsx(appSecondaryButtonClass, 'px-2.5')}
    >
      Export fixture
    </button>
  ) : null;

  const requestHeaderActions = (
    <div className="flex items-center gap-2 flex-shrink-0">
      {exportFixtureButton}
      {saveButton}
    </div>
  );

  const httpMethodDropdown = (
    <Dropdown
      options={['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => ({ label: m, value: m }))}
      value={method}
      onChange={handleMethodChange}
      className="w-full"
      buttonClassName={requestToolbarDropdownButtonClass}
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
        <Tooltip content="End stream" triggerClassName="flex">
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
            className={requestSendActionButtonClass}
          >
            {isEndingStream ? 'Ending…' : 'End stream'}
          </button>
        </Tooltip>
      ) : (
        <RichTooltip
          compact
          triggerClassName="flex"
          content={<span className="inline-flex items-center gap-1">Start stream ({shortcutMod}<CornerDownLeft className="h-3 w-3 inline-block shrink-0" />)</span>}
        >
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
            className={requestSendActionButtonClass}
          >
            {stream.streamState.status === 'connecting' ? 'Starting…' : 'Start stream'}
          </button>
        </RichTooltip>
      );
    })()
  ) : (isLoading || runRequest.isLoading) ? (
    <button
      type="button"
      onClick={handleCancelSend}
      data-tour="send-btn"
      className={requestCancelInFlightButtonClass}
    >
      Cancel
    </button>
  ) : (
    <RichTooltip
      compact
      triggerClassName="flex"
      content={<span className="inline-flex items-center gap-1">Send ({shortcutMod}<CornerDownLeft className="h-3 w-3 inline-block shrink-0" />)</span>}
    >
      <button
        onClick={handleSend}
        data-tour="send-btn"
        disabled={!canSend}
        className={requestSendActionButtonClass}
      >
        Send
      </button>
    </RichTooltip>
  );

  const sendActionCell = (
    <div className="justify-self-end flex-shrink-0">
      {sendActionButton}
    </div>
  );

  const collectionName = collection?.name?.trim() || '';
  const collectionBreadcrumbElements = collectionName ? (
    <>
      <Folder className="h-3.5 w-3.5 text-muted flex-shrink-0" aria-hidden />
      <span className="truncate max-w-[40%] shrink min-w-0 text-xs text-muted" title={collectionName}>
        {collectionName}
      </span>
      {collection?.isSample ? (
        <span className="shrink-0 text-[10px] px-2 py-0.5 rounded-full bg-accent/10 text-accent border border-border">
          Sample
        </span>
      ) : null}
      <ChevronRight className="h-3 w-3 flex-shrink-0 text-muted/60" aria-hidden />
    </>
  ) : null;

  return (
    <div
      data-tour="request-section"
      className={`flex-1 min-h-0 flex flex-col bg-bg text-fg ${isResizingVertical ? 'select-none' : ''}`}
    >
      {/* Header */}
      <div className="relative z-40 flex flex-col flex-shrink-0">
        {!isGrpcUi ? (
          <>
            <PanelChrome.TitleBar className="min-w-0">
              <div className="min-w-0 flex items-center gap-2 flex-1 overflow-hidden">
                {collectionBreadcrumbElements}
                <div className="min-w-0 flex-1">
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
                        className="col-start-1 row-start-1 min-w-[2ch] max-w-full bg-transparent rounded-sm border border-accent/80 px-1.5 py-0.5 text-sm font-medium text-fg outline-hidden ring-0 shadow-none focus:border-accent"
                      />
                    </label>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsEditingRequestName(true)}
                      title={requestName || 'Untitled Request'}
                      className="block w-full max-w-full truncate text-left bg-transparent border-0 px-0 py-0.5 text-sm font-medium text-fg hover:text-fg/90 cursor-text focus:outline-hidden focus-visible:underline focus-visible:underline-offset-2"
                    >
                      {requestName.trim() || 'Untitled Request'}
                    </button>
                  )}
                </div>
              </div>
              {requestHeaderActions}
            </PanelChrome.TitleBar>
            <PanelChrome.Toolbar className="py-0">
              <div className="grid grid-cols-[7rem_minmax(0,1fr)_auto] gap-x-grid items-center w-full">
                <div className="w-28 shrink-0">{httpMethodDropdown}</div>
                <div className="flex min-w-0 items-center gap-3">
                  <UrlHistoryInput
                    userKey={userKey}
                    collections={collections}
                    value={url}
                    onChange={setUrl}
                    method={method}
                    onMethodChange={setMethod}
                    placeholder="Enter the request URL— variables are allowed with {{name}}"
                    variables={{ ...(collection?.variables || {}), ...(environment?.variables || {}) }}
                    showExplainButton
                    containerClassName="flex-1 min-w-0"
                    inputClassName={requestToolbarInputClass}
                    collectionId={collection?.id}
                    grpcMethods={hasRpcSuggestions ? (collectionRpcMethods || []) : []}
                    onSelectCatalogMethod={(fullMethod) => {
                      if (!collection || !onRequestSelect) return;
                      onRequestSelect(collection.id, `rpc::${fullMethod}`);
                    }}
                  />
                </div>
                {sendActionCell}
              </div>
            </PanelChrome.Toolbar>
          </>
        ) : (
          <>
            {activeRpcMethod ? (
              <PanelChrome.TitleBar>
                <div className="flex items-center gap-2 text-xs text-muted min-w-0 flex-1">
                  {collectionBreadcrumbElements}
                  <span>{activeRpcMethod.sourceProto}</span>
                  <ChevronRight className="h-3 w-3 flex-shrink-0" />
                  <span>{activeRpcMethod.serviceName}</span>
                  <ChevronRight className="h-3 w-3 flex-shrink-0" />
                  <span className="text-fg font-medium">{activeRpcMethod.methodName}</span>
                  <span className={clsx('ml-2 px-1.5 py-0.5 rounded-sm text-[10px] flex-shrink-0', getGrpcMethodTypeBadgeClass(activeRpcMethod.methodType || ''))}>
                    {activeRpcMethod.methodType.replace('_', ' ')}
                  </span>
                </div>
                {requestHeaderActions}
              </PanelChrome.TitleBar>
            ) : null}
            <PanelChrome.Toolbar className="py-0">
              {activeRpcMethod ? (
                <div className="flex items-center gap-grid w-full">
                  <div className="flex flex-1 min-w-0 items-stretch gap-grid">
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
                  {sendActionCell}
                </div>
              ) : (
                <div className="rounded-md border border-border bg-card/60 px-3 py-2 text-sm text-muted w-full">
                  Loading RPC method details...
                </div>
              )}
            </PanelChrome.Toolbar>
          </>
        )}

        <div className="dh-panel-padding-x">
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
                  className="px-2 py-1 rounded-sm border border-border bg-card text-fg hover:bg-accent/10"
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
                  className="p-1 rounded-sm hover:bg-warning/15"
                  onClick={() => setShowBodyClearedNotice(false)}
                  aria-label="Dismiss"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
          {!canSend && isUrlRestricted && (
            <div className="mt-1 text-xs">
              <div className="text-danger-fg bg-danger/15 border border-danger/30 rounded-sm px-2 py-1">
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
            </div>
          )}
          {headerSendHint && (
            <div className="mt-1 text-xs text-muted">{headerSendHint}</div>
          )}
        </div>
      </div>

      {/* Main - Request Section (expands when response is collapsed) */}
      <div
        ref={resizableAreaRef}
        className={clsx(
          // IMPORTANT: in split mode the request section must be allowed to shrink,
          // otherwise tall request bodies will push the response panel off-screen.
          responseCollapsed ? 'flex-1 flex flex-col min-h-0 overflow-hidden' : 'flex flex-col min-h-0 overflow-hidden',
          // Default split before first drag: make both panes flex-1 for a true 50/50 split.
          // When both sections are collapsed, don't use flex-1 to allow shrinking
          // Also don't use flex-1 when body is hidden (showRequestBody is false) to allow Response section to move up
          !responseCollapsed && !hasUserResized && canUseExpandedRequestLayout && 'flex-1',
          !responseCollapsed && !canUseExpandedRequestLayout && 'shrink'
        )}
        style={
          responseCollapsed
            ? undefined
            : hasUserResized && canUseExpandedRequestLayout
              ? { height: `${requestHeight}px` }
              : undefined
        }
      >
        <div className={clsx(
          'flex flex-col min-w-0 min-h-0 w-full',
          requestPaneFillsSpace && 'flex-1'
        )}>
          <div className={clsx(
            'flex flex-col min-h-0 w-full',
            requestPaneFillsSpace && 'flex-1'
          )}>
            {/* Tabs */}
            <div className="dh-tab-bar">
              <div className="flex items-center justify-between w-full">
                <nav className="flex space-x-tab-gap">
                  <button
                    type="button"
                    onClick={() => {
                      const nextTab: RequestEditorLeftTab = 'headers';
                      setActiveLeftTab(nextTab);
                      if (collection?.id && requestId) {
                        patchPerRequestUiState(collection.id, requestId, { activeLeftTab: nextTab });
                      }
                      if (configSectionCollapsed) setConfigSectionCollapsed(false);
                    }}
                    className={clsx(
                      'dh-tab-item',
                      activeLeftTab === 'headers' && !configSectionCollapsed
                        ? 'border-accent text-accent'
                        : 'border-transparent text-muted hover:text-fg hover:border-border'
                    )}
                  >
                    <List className="h-4 w-4 mr-2" /> Headers
                  </button>
                  {showBodyTab && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextTab: RequestEditorLeftTab = 'body';
                        setActiveLeftTab(nextTab);
                        if (collection?.id && requestId) {
                          patchPerRequestUiState(collection.id, requestId, { activeLeftTab: nextTab });
                        }
                        if (configSectionCollapsed) setConfigSectionCollapsed(false);
                      }}
                      className={clsx(
                        'dh-tab-item',
                        activeLeftTab === 'body' && !configSectionCollapsed
                          ? 'border-accent text-accent'
                          : 'border-transparent text-muted hover:text-fg hover:border-border'
                      )}
                    >
                      <Code2 className="h-4 w-4 mr-2" /> Body
                    </button>
                  )}
                </nav>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setConfigSectionCollapsed((v) => !v)}
                    className="pb-panel inline-flex items-center text-sm text-muted hover:text-fg transition-colors"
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
            </div>

            {/* Tab content */}
            {!configSectionCollapsed && (
              <div className={clsx('dh-panel-padding', requestPaneFillsSpace && (activeLeftTab !== 'body' || showBodyTab) && 'flex-1 min-h-0 flex flex-col')}>
                {activeLeftTab === 'headers' || !showBodyTab ? (
                  <HeadersEditor
                    headers={headers}
                    onChange={setHeaders}
                    variables={{ ...(collection?.variables || {}), ...(environment?.variables || {}) }}
                  />
                ) : (
                  <>
                    <div
                      ref={requestBodyHeaderRef}
                      className="w-full flex items-center gap-grid mb-row flex-shrink-0 min-h-[32px]"
                    >
                      {showHttpBodyModeToggle && (
                        <div className="flex-shrink-0">
                          <HttpBodyModeSelector
                            value={httpBodyMode}
                            onChange={handleHttpBodyModeChange}
                          />
                        </div>
                      )}
                      {bodySendHint && (
                        <span className="min-w-0 truncate text-xs text-muted shrink">
                          {bodySendHint}
                        </span>
                      )}
                      {!requestBodyCollapsed && isGrpcUi && isRpcMethod && activeRpcMethod && (
                        <div className="flex min-w-0 flex-1 items-center gap-4 overflow-hidden text-sm">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="text-muted font-medium flex-shrink-0">Request:</span>
                            <span
                              className="text-accent underline decoration-accent/30 underline-offset-2 truncate"
                              title={protoMessage || undefined}
                            >
                              {protoMessage || '—'}
                            </span>
                          </div>
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="text-muted font-medium flex-shrink-0">Response:</span>
                            <span
                              className="text-accent underline decoration-accent/30 underline-offset-2 truncate"
                              title={responseType || undefined}
                            >
                              {responseType || '—'}
                            </span>
                          </div>
                        </div>
                      )}
                      {!requestBodyCollapsed && !isNoBodyMode && (
                        <div
                          ref={jsonSkinToolbarRef}
                          className={clsx(
                            'flex min-w-0 items-center justify-end pointer-events-none',
                            !(isGrpcUi && isRpcMethod && activeRpcMethod) && 'ml-auto flex-1',
                            isGrpcUi && isRpcMethod && activeRpcMethod && 'flex-shrink-0',
                          )}
                        />
                      )}
                    </div>
                    {!requestBodyCollapsed && isProtobufHttpMode && !isGrpcUi && (
                      <div className="space-y-3 mb-3">
                        <div className="space-y-1">
                          {noMessageTypes && (
                            <div className="grid grid-cols-4">
                              <div />
                              <div className="col-span-3 text-xs text-muted">
                                {collection ? `No protos registered for "${collection.name}". Use Register protos to add .proto files.` : 'No message types available.'}
                              </div>
                            </div>
                          )}
                          <div className="grid grid-cols-4 items-center gap-grid">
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
                        <div className="grid grid-cols-4 items-center gap-grid">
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
                        <div className="grid grid-cols-4 items-center gap-grid">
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
                    )}
                    {!requestBodyCollapsed ? (
                      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                        {isNoBodyMode ? (
                          <div className="flex flex-1 min-h-[120px] items-center justify-center rounded-md border border-border bg-card/40 px-panel py-6 text-sm text-muted">
                            No request body will be sent.
                          </div>
                        ) : isJsonHttpMode ? (
                          <div
                            ref={requestBodyContentRef}
                            className="bg-card rounded-md border border-border overflow-hidden flex-1 min-h-0 flex flex-col"
                          >
                            <RawJsonBodyEditor
                              value={rawJsonBody}
                              onChange={setRawJsonBody}
                              variables={mergedVariables}
                              toolbarPortalRef={jsonSkinToolbarRef}
                            />
                          </div>
                        ) : (
                          <>
                            <div
                              ref={requestBodyContentRef}
                              className="bg-card rounded-md border border-border overflow-hidden flex-1 min-h-0 flex flex-col"
                            >
                              {isRpcMethod && (isClientStreaming || isBidiStreaming) ? (
                      isBidiStreaming ? (
                      <div className="flex-1 min-h-0 flex flex-col">
                          {fieldsPanel.kind === 'editor' ? (
                            <JsonSkinBodyEditor
                              ref={bodyEditorRef}
                              key={`${collection?.id ?? ''}:${protoMessage}`}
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
                                    className="inline-flex items-center gap-1.5 px-3 py-2 border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-hidden focus:ring-2 focus:ring-accent/50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex-shrink-0"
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
                            <MessageFieldsStatus state={fieldsPanel} />
                          )}
                        </div>
                      ) : (
                      <div className="flex-1 min-h-0 flex flex-col">
                          {fieldsPanel.kind === 'editor' ? (
                            <JsonSkinBodyEditor
                              ref={bodyEditorRef}
                              key={`${collection?.id ?? ''}:${protoMessage}`}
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
                                    className="inline-flex items-center gap-1.5 px-3 py-2 border border-transparent rounded-md text-sm font-medium text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-hidden focus:ring-2 focus:ring-accent/50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex-shrink-0"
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
                            <MessageFieldsStatus state={fieldsPanel} />
                          )}
                        </div>
                      )
                    ) : fieldsPanel.kind === 'editor' ? (
                      <JsonSkinBodyEditor
                        ref={bodyEditorRef}
                        key={`${collection?.id ?? ''}:${protoMessage}`}
                        protoMessage={protoMessage}
                        fields={messageFields}
                        values={body}
                        schema={schema || undefined}
                        collectionId={collection?.id}
                        onChange={setBody}
                        onSend={handleSend}
                        toolbarPortalRef={jsonSkinToolbarRef}
                      />
                    ) : isGrpcUi || fieldsPanel.kind === 'loading' ? (
                      <MessageFieldsStatus state={fieldsPanel} />
                    ) : (
                      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-3">
                      <BodyEditor
                        body={body}
                        onChange={setBody}
                        protoMessage={protoMessage}
                        messageFields={messageFields}
                        onGenerateFromProto={handleGenerateFromProtoClick}
                        onFillSample={protoMessage && messageFields?.length ? () => { void handleFillSample(body, setBody); } : undefined}
                        onClearAll={() => { void handleClearAll(body, setBody); }}
                        showHeader={false}
                        showToolbarWhenHeaderHidden
                        toolbarPortalRef={jsonSkinToolbarRef}
                        allowManualFieldAdd
                      />
                      </div>
                    )}
                            </div>
                          </>
                        )}
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Vertical Resize Handle (hidden when response is collapsed or when Request Body is hidden) */}
      {!responseCollapsed && canUseExpandedRequestLayout && (
        <div
          className="relative z-40 w-full h-px cursor-row-resize group bg-border hover:bg-accent transition-colors"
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
            ? 'border-t border-border h-[36px] flex-none shrink-0 bg-bg'
            : 'border-t border-border flex-1 min-h-0 flex flex-col overflow-hidden'
        }
        style={responseCollapsed ? undefined : { minHeight: 'var(--response-min-height)' }}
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
              if (configSectionCollapsed) setConfigSectionCollapsed(false);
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

      {offerFixtureExport && collection && activeRpcMethod && (
        <ExportFixtureModal
          open={exportFixtureOpen}
          onClose={() => setExportFixtureOpen(false)}
          collectionId={collection.id}
          rpc={activeRpcMethod.fullMethod}
          methodName={activeRpcMethod.methodName}
          requestName={requestName}
          fields={body}
          headers={headers}
          protoRoots={collection.protoRoots || []}
          environment={environment}
          collectionVariables={collection.variables}
        />
      )}

      <ConfirmDialog
        open={showOverwriteModal}
        title="Replace current body?"
        description="This will overwrite the existing body with fields from the selected proto."
        confirmLabel="Replace"
        variant="warning"
        onCancel={() => {
          setShowOverwriteModal(false);
          setPendingGeneratedFields(null);
        }}
        onConfirm={() => {
          if (pendingGeneratedFields) applyGeneratedFields(pendingGeneratedFields);
          setShowOverwriteModal(false);
          setPendingGeneratedFields(null);
        }}
      />
    </div>
  );
};
