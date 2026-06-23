import { 
  Collection, 
  Request, 
  Environment, 
  MessageType, 
  CreateCollectionRequest, 
  CreateRequestRequest, 
  UpdateRequestRequest, 
  RunRequest, 
  RunResponse,
  ProtoRegisterRequest,
  MessageFieldsResponse,
  MessageField,
  MessageSchemaMeta,
  ValidationResponse 
} from './types';
import { getApiBase, isGuestLocalMode, getSidecarBase } from './config';
import { readGuestEnvironments, writeGuestEnvironments } from './guestEnvironments';
import { persistLastResponse } from './lastResponseBridge';
import { sidecarFetch, SidecarClientError, sidecarDecode, sidecarEncode } from './sidecarClient';
import {
  filesToProtoMap,
  loadGuestSidecarProtosForCollection,
  ensureGuestSidecarProtosBeforeCodec,
  preferSidecarForDemoMocks,
  shouldUseSidecarCodec,
} from './guestSidecar';
import { DEFAULT_REQUEST_TIMEOUT_SECONDS } from './constants';
import { demoGrpcRunUrl, resolveDemoGrpcRunUrl } from './sampleDemoGrpc';
import { formatRequestError } from './requestErrorMessage';
import { crossFetch } from '../platform/transport';
import { trackAPIRequestExecution, trackRequestError, trackRateLimitExceeded, trackProtobufError } from '../analytics';


class ApiError extends Error {
  dependencyCheck?: import('./types').ProtoDependencyCheck;

  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

async function sidecarRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const base = getSidecarBase();
  if (!base) {
    throw new ApiError(503, 'Local sidecar is not running');
  }
  try {
    return await sidecarFetch<T>(base, path, init);
  } catch (err) {
    if (err instanceof SidecarClientError) {
      const apiErr = new ApiError(err.status, err.message);
      if (err.isErrorResponse && err.decodedError) {
        (apiErr as any).isErrorResponse = true;
        (apiErr as any).decodedError = err.decodedError;
        (apiErr as any).errorBodyBase64 = err.errorBodyBase64;
      }
      throw apiErr;
    }
    throw err;
  }
}

function messageTypesFromRegistryPayload(data: unknown): MessageType[] {
  const fqns: string[] = Array.isArray(data)
    ? data
        .map((d: any) => (typeof d === 'string' ? d : (d?.fqName ?? d?.fqn ?? '')))
        .filter((s: string) => !!s && typeof s === 'string')
    : [];
  return (fqns || []).map((fqn) => {
    const parts = fqn.split('.');
    const name = parts.pop() || '';
    const pkg = parts.join('.');
    return { fqName: fqn, package: pkg, name, description: '' } as MessageType;
  });
}

async function listSidecarMessageTypes(): Promise<MessageType[]> {
  const data = await sidecarRequest<unknown>('/v1/registry/messages');
  return messageTypesFromRegistryPayload(data);
}

function mapLocalCollection(file: Record<string, any>): Collection {
  const stats = file.stats
    ? {
        httpRequestCount: Number(file.stats.httpRequestCount ?? 0),
        rpcMethodCount: Number(file.stats.rpcMethodCount ?? 0),
        itemCount: Number(file.stats.itemCount ?? 0),
        protosReady: Boolean(file.stats.protosReady ?? true),
      }
    : undefined;
  return {
    id: String(file.id),
    name: String(file.name),
    description: file.description,
    isSample: Boolean(file.isSample),
    protoRoots: Array.isArray(file.protoRoots) ? file.protoRoots : [],
    variables: file.variables,
    requests: (file.requests || []) as Request[],
    stats,
    createdAt: String(file.createdAt || new Date().toISOString()),
    updatedAt: String(file.updatedAt || new Date().toISOString()),
  };
}

async function guestWorkspaceBootstrap() {
  const dh = (window as any).dh;
  if (!dh?.ensureGuestWorkspace) {
    throw new ApiError(503, 'Guest workspace is unavailable');
  }
  return dh.ensureGuestWorkspace();
}

async function encodeBodyRequest(body: Record<string, unknown>): Promise<{
  contentType: string;
  bodyBase64: string;
  isError?: boolean;
  decoded?: string;
}> {
  if (shouldUseSidecarCodec(body.messageType)) {
    await ensureGuestSidecarProtosBeforeCodec(body.collectionId);
    try {
      return await sidecarEncode(getSidecarBase(), body);
    } catch (err) {
      if (err instanceof SidecarClientError) {
        const apiErr = new ApiError(err.status, err.message);
        if (err.isErrorResponse && err.decodedError) {
          (apiErr as any).isErrorResponse = true;
          (apiErr as any).decodedError = err.decodedError;
          (apiErr as any).errorBodyBase64 = err.errorBodyBase64;
        }
        throw apiErr;
      }
      throw err;
    }
  }
  return apiRequest('/api/encode', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

async function decodeBodyRequest(body: Record<string, unknown>): Promise<{
  decoded: string;
  decodeError?: string;
}> {
  if (shouldUseSidecarCodec(body.responseType)) {
    await ensureGuestSidecarProtosBeforeCodec(body.collectionId);
    return sidecarDecode(getSidecarBase(), body);
  }
  return apiRequest('/api/decode', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

// Fallback list for inferring rate-limit kind when the backend response doesn't include `limit_kind`
// (e.g., 429s from CDNs, proxies, or third-party services). For first-party 429s, we prefer
// the backend's `limit_kind` field (see rate-limit handling in apiRequest). Keep this in sync
// with backend/internal/httpapi/ratelimit.go if you need the fallback to be accurate.
const EXPENSIVE_ENDPOINTS = [
  '/api/run',
  '/api/demo/grpc/client-stream',
  '/api/demo/grpc/server-stream',
  '/api/demo/grpc/bidi-chunk',
  '/api/encode',
  '/api/decode',
  '/api/protobufs/register',
  '/api/protobufs/register/upload',
  '/api/protobufs/register/collection',
  '/api/protobufs/validate',
];

// Fallback inference for unstructured 429 responses; prefer errorData.limit_kind when available.
function inferRateLimitKind(endpoint: string): 'global' | 'auth' | 'expensive' {
  // Strip query string and hash, then trailing slash
  const pathNorm = endpoint.split(/[?#]/)[0].replace(/\/$/, '');
  if (pathNorm.includes('/login') || pathNorm.includes('/callback') || pathNorm === '/me' || pathNorm.endsWith('/me')) {
    return 'auth';
  }
  if (EXPENSIVE_ENDPOINTS.includes(pathNorm)) {
    return 'expensive';
  }
  return 'global';
}

async function apiRequest<T = any>(
  endpoint: string, 
  options: RequestInit = {}
): Promise<T> {
  const base = getApiBase();
  const url = `${base}${endpoint}`;
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, any> = {
    ...(isForm ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {}),
  };

  // Fail fast if a request hangs (helps avoid infinite spinners)
  const controller = new AbortController();
  const timeoutMs = 15000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const startTime = performance.now();
  
  try {
    const response = await crossFetch(url, {
      ...options,
      headers,
      // Send cookies for session-based auth
      credentials: 'include',
      signal: controller.signal,
    });

    const duration = Math.round(performance.now() - startTime);

    if (!response.ok) {
      // Try to parse as JSON to check if it's a structured error response
      let errorData: any = null;
      const errorText = await response.text();
      try {
        errorData = JSON.parse(errorText);
      } catch {
        // Not JSON, treat as plain text error
      }
      
      const errorType = response.status === 429 ? 'RATE_LIMIT' : 'HTTP_ERROR';
      // Track failed API request
      trackAPIRequestExecution(
        options.method || 'GET',
        endpoint,
        false, // success = false
        duration,
        response.status,
        errorType
      );
      
      // Track detailed error information
      trackRequestError(
        options.method || 'GET',
        url,
        errorType,
        `HTTP ${response.status}: ${errorText}`,
        duration,
        response.status
      );
      
      // If this is a structured error response (from /api/encode with errorResponseType),
      // attach it to the error so the caller can handle it
      const apiError = new ApiError(response.status, errorText || `HTTP ${response.status}`);
      if (errorData && errorData.isError && errorData.decoded) {
        (apiError as any).isErrorResponse = true;
        (apiError as any).decodedError = errorData.decoded;
        (apiError as any).errorBodyBase64 = errorData.bodyBase64;
      }
      if (errorData && errorData.dependencyCheck && typeof errorData.dependencyCheck === 'object') {
        apiError.dependencyCheck = errorData.dependencyCheck;
      }
      // Rate limit (429): user-friendly message, retry_after, and dedicated analytics.
      // Handle both structured (JSON with limit_kind) and unstructured (CDN/proxy) 429 responses.
      if (response.status === 429) {
        let retryAfter: number | undefined;
        // Prefer structured response, fall back to Retry-After header
        if (errorData && typeof errorData.retry_after_seconds === 'number') {
          retryAfter = errorData.retry_after_seconds;
        } else {
          const headerVal = response.headers.get('Retry-After');
          if (headerVal) {
            const parsed = parseInt(headerVal, 10);
            if (!isNaN(parsed)) {
              retryAfter = parsed;
            }
          }
        }
        (apiError as any).retryAfterSeconds = retryAfter;
        const retryMsg = retryAfter != null && retryAfter > 0
          ? `Too many requests; please try again in ${retryAfter} second${retryAfter === 1 ? '' : 's'}.`
          : 'Too many requests; please try again later.';
        apiError.message = retryMsg;
        const limitKind = (errorData && typeof errorData.limit_kind === 'string' && errorData.limit_kind)
          ? errorData.limit_kind
          : inferRateLimitKind(endpoint);
        trackRateLimitExceeded(
          limitKind,
          endpoint,
          retryAfter,
          options.method || 'GET'
        );
      }
      throw apiError;
    }

    // Track successful API request
    trackAPIRequestExecution(
      options.method || 'GET',
      endpoint,
      true, // success = true
      duration,
      response.status
    );

    if (response.status === 204) {
      return {} as T;
    }

    return response.json();
  } catch (error) {
    const duration = Math.round(performance.now() - startTime);
    
    // Track failed API request (for network errors, timeouts, etc.)
    if (error instanceof ApiError) {
      // Already tracked above for HTTP errors
    } else {
      // Network errors, timeouts, etc.
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      let errorType = 'NETWORK_ERROR';
      
      if (errorMessage.includes('timeout') || errorMessage.includes('aborted')) {
        errorType = 'TIMEOUT';
      } else if (errorMessage.includes('network') || errorMessage.includes('fetch')) {
        errorType = 'NETWORK_ERROR';
      }
      
      trackAPIRequestExecution(
        options.method || 'GET',
        endpoint,
        false, // success = false
        duration,
        undefined, // no status code for network errors
        errorType
      );
      
      trackRequestError(
        options.method || 'GET',
        url,
        errorType,
        errorMessage,
        duration
      );
    }
    
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/** Sidecar returns a bare field array; backend returns { fqn, fields }. */
export function normalizeMessageFieldsResponse(
  fqn: string,
  data: MessageFieldsResponse | MessageField[],
): MessageFieldsResponse {
  if (Array.isArray(data)) {
    return { fqn, fields: data };
  }
  return { fqn: data.fqn ?? fqn, fields: data.fields ?? [] };
}

// Protobuf Registry API
export const protoApi = {
  register: async (data: ProtoRegisterRequest): Promise<void> => {
    try {
      return await apiRequest('/api/protobufs/register', {
        method: 'POST',
        body: JSON.stringify(data),
      });
    } catch (error: any) {
      trackProtobufError('registration', error?.message || 'Registration failed', 'global');
      throw error;
    }
  },

  registerFromFiles: async (files: File[]): Promise<void> => {
    if (isGuestLocalMode()) {
      const dh = (window as any).dh;
      if (!dh?.writeGuestProtos) {
        throw new ApiError(503, 'Guest proto registration is unavailable');
      }
      try {
        const fileMap = await filesToProtoMap(files);
        await dh.writeGuestProtos({ scope: 'global', files: fileMap });
      } catch (error: any) {
        trackProtobufError('registration', error?.message || 'File registration failed', 'global');
        throw error;
      }
      return;
    }

    const formData = new FormData();
    
    // Add files with just their filenames - backend will handle import resolution
    const rels: string[] = [];
    files.forEach(file => {
      const rel = (file as any).webkitRelativePath || (file as any)._relativePath || file.name;
      rels.push(rel);
      // Supply the filename parameter to preserve relative path on backend (may be sanitized by server)
      formData.append('files', file, rel);
    });
    // Also include an explicit ordered list of relative paths for servers that strip directory from filename
    formData.append('relativePaths', JSON.stringify(rels));
    
    try {
      return await apiRequest('/api/protobufs/register/upload', {
        method: 'POST',
        body: formData,
        // Don't set Content-Type header for FormData, let the browser set it
        headers: {},
      });
    } catch (error: any) {
      trackProtobufError('registration', error?.message || 'File registration failed', 'global');
      throw error;
    }
  },

  listMessages: async (): Promise<MessageType[]> => {
    if (isGuestLocalMode()) {
      return listSidecarMessageTypes();
    }
    const data = await apiRequest<any>('/api/registry/messages');
    return messageTypesFromRegistryPayload(data);
  },
    
  /** Get message fields. Pass collectionId when resolving collection-scoped message types so the backend loads that collection's protos first. */
  getMessageFields: async (fqn: string, collectionId?: string | null): Promise<MessageFieldsResponse> => {
    if (isGuestLocalMode()) {
      if (collectionId) {
        await loadGuestSidecarProtosForCollection(collectionId);
      }
      const data = await sidecarRequest<MessageFieldsResponse | MessageField[]>(
        `/v1/registry/messages/${encodeURIComponent(fqn)}/fields`,
      );
      return normalizeMessageFieldsResponse(fqn, data);
    }
    const path = `/api/registry/messages/${encodeURIComponent(fqn)}/fields`;
    const url = collectionId ? `${path}?collectionId=${encodeURIComponent(collectionId)}` : path;
    return apiRequest(url);
  },

  /** Get message schema. Pass collectionId when resolving collection-scoped message types so the backend loads that collection's protos first. */
  getMessageSchema: async (fqn: string, collectionId?: string | null): Promise<MessageSchemaMeta> => {
    if (isGuestLocalMode()) {
      if (collectionId) {
        await loadGuestSidecarProtosForCollection(collectionId);
      }
      return sidecarRequest(`/v1/registry/messages/${encodeURIComponent(fqn)}/schema`);
    }
    const path = `/api/registry/messages/${encodeURIComponent(fqn)}/schema`;
    const url = collectionId ? `${path}?collectionId=${encodeURIComponent(collectionId)}` : path;
    return apiRequest(url);
  },

  validateFiles: async (files: File[], extra?: Record<string, string>): Promise<ValidationResponse> => {
    if (isGuestLocalMode()) {
      void extra;
      const fileMap = await filesToProtoMap(files);
      const fileNames = Object.keys(fileMap);
      try {
        await sidecarRequest<{ ok?: boolean }>('/v1/protos/validate', {
          method: 'POST',
          body: JSON.stringify({ files: fileMap }),
        });
        return {
          isValid: true,
          fileValidations: fileNames.map((fileName) => ({
            fileName,
            fileSize: fileMap[fileName]?.length ?? 0,
            status: 'success' as const,
            issues: [],
          })),
        };
      } catch (err) {
        let message = err instanceof ApiError ? err.message : String(err);
        try {
          const parsed = JSON.parse(message) as { error?: string };
          if (parsed?.error) message = parsed.error;
        } catch {
          // keep raw message
        }
        return {
          isValid: false,
          fileValidations: fileNames.map((fileName) => ({
            fileName,
            fileSize: fileMap[fileName]?.length ?? 0,
            status: 'error' as const,
            issues: [{ type: 'error' as const, message }],
          })),
        };
      }
    }

    const formData = new FormData();
    const rels: string[] = [];
    files.forEach(file => {
      const rel = (file as any).webkitRelativePath || (file as any)._relativePath || file.name;
      rels.push(rel);
      formData.append('files', file, rel);
    });
    formData.append('relativePaths', JSON.stringify(rels));
    if (extra) {
      Object.entries(extra).forEach(([k, v]) => {
        formData.append(k, v);
      });
    }
    
    return apiRequest('/api/protobufs/validate', {
      method: 'POST',
      body: formData,
      headers: {}, // Let browser set Content-Type for FormData
    });
  },
};

// Collections API
export const collectionsApi = {
  list: async (): Promise<Collection[]> => {
    if (isGuestLocalMode()) {
      const dh = (window as any).dh;
      if (dh?.listGuestCollections) {
        const rows = await dh.listGuestCollections();
        return (rows || []).map((c: Record<string, any>) => mapLocalCollection(c));
      }
      const boot = await guestWorkspaceBootstrap();
      return (boot.collections || []).map((c: Record<string, any>) => mapLocalCollection(c));
    }
    return apiRequest('/api/collections');
  },

  get: async (id: string): Promise<Collection> => {
    if (isGuestLocalMode()) {
      const dh = (window as any).dh;
      if (dh?.listGuestCollections) {
        const rows = await dh.listGuestCollections();
        const found = (rows || []).find((c: Record<string, any>) => c.id === id);
        if (!found) throw new ApiError(404, 'collection not found');
        return mapLocalCollection(found);
      }
      const boot = await guestWorkspaceBootstrap();
      const found = (boot.collections || []).find((c: Record<string, any>) => c.id === id);
      if (!found) throw new ApiError(404, 'collection not found');
      return mapLocalCollection(found);
    }
    return apiRequest(`/api/collections/${id}`);
  },

  create: async (data: CreateCollectionRequest): Promise<Collection> => {
    if (isGuestLocalMode()) {
      const now = new Date().toISOString();
      const collection = mapLocalCollection({
        version: 1,
        id: crypto.randomUUID(),
        name: data.name,
        description: data.description,
        protoRoots: data.protoRoots || [],
        variables: data.variables,
        requests: [],
        createdAt: now,
        updatedAt: now,
      });
      const saved = await (window as any).dh.saveGuestCollection(collection);
      return mapLocalCollection(saved);
    }
    return apiRequest('/api/collections', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  update: async (id: string, data: Partial<Collection>): Promise<Collection> => {
    if (isGuestLocalMode()) {
      const current = await collectionsApi.get(id);
      const merged = { ...current, ...data, id: current.id };
      const saved = await (window as any).dh.saveGuestCollection(merged);
      return mapLocalCollection(saved);
    }
    return apiRequest(`/api/collections/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  delete: async (id: string): Promise<void> => {
    if (isGuestLocalMode()) {
      void id;
      throw new ApiError(400, 'Delete is not supported in guest-local mode yet');
    }
    return apiRequest(`/api/collections/${id}`, {
      method: 'DELETE',
    });
  },
};

// Requests API
export const requestsApi = {
  create: (collectionId: string, data: CreateRequestRequest): Promise<Request> =>
    apiRequest(`/api/collections/${collectionId}/requests`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  get: (collectionId: string, requestId: string): Promise<Request> =>
    apiRequest(`/api/collections/${collectionId}/requests/${requestId}`),

  update: (collectionId: string, requestId: string, data: UpdateRequestRequest): Promise<Request> =>
    apiRequest(`/api/collections/${collectionId}/requests/${requestId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (collectionId: string, requestId: string): Promise<void> =>
    apiRequest(`/api/collections/${collectionId}/requests/${requestId}`, {
      method: 'DELETE',
    }),
};

// Environments API
export const environmentsApi = {
  list: async (): Promise<Environment[]> => {
    if (isGuestLocalMode()) {
      const boot = await guestWorkspaceBootstrap();
      return readGuestEnvironments(boot.installId);
    }
    return apiRequest('/api/environments');
  },

  create: async (data: Omit<Environment, 'name'> & { name: string }): Promise<Environment> => {
    if (isGuestLocalMode()) {
      const boot = await guestWorkspaceBootstrap();
      const envs = readGuestEnvironments(boot.installId);
      if (envs.some((e) => e.name === data.name)) {
        throw new ApiError(409, 'environment already exists');
      }
      const created: Environment = {
        name: data.name,
        variables: data.variables || {},
        secretKeys: data.secretKeys,
        variableMeta: data.variableMeta,
      };
      writeGuestEnvironments(boot.installId, [...envs, created]);
      return created;
    }
    return apiRequest('/api/environments', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  update: async (name: string, data: Partial<Environment>): Promise<Environment> => {
    if (isGuestLocalMode()) {
      const boot = await guestWorkspaceBootstrap();
      const envs = readGuestEnvironments(boot.installId);
      const idx = envs.findIndex((e) => e.name === name);
      if (idx < 0) {
        throw new ApiError(404, 'environment not found');
      }
      const nextName = data.name?.trim() || name;
      if (nextName !== name && envs.some((e) => e.name === nextName)) {
        throw new ApiError(409, 'environment already exists');
      }
      const updated: Environment = {
        ...envs[idx],
        ...data,
        name: nextName,
        variables: data.variables ?? envs[idx].variables ?? {},
      };
      const next = envs.filter((_, i) => i !== idx);
      next.push(updated);
      writeGuestEnvironments(boot.installId, next);
      return updated;
    }
    return apiRequest(`/api/environments/${name}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },

  delete: async (name: string): Promise<void> => {
    if (isGuestLocalMode()) {
      const boot = await guestWorkspaceBootstrap();
      writeGuestEnvironments(
        boot.installId,
        readGuestEnvironments(boot.installId).filter((e) => e.name !== name),
      );
      return;
    }
    return apiRequest(`/api/environments/${name}`, {
      method: 'DELETE',
    });
  },
};

// Request Runner API
function isDesktop(): boolean {
  return typeof window !== 'undefined' && !!window.dh && window.dh.platform === 'desktop';
}

/** Demo URLs are virtual mocks handled in-process (backend /api/run or sidecar /v1/demo/run). */
export function isDemoURL(urlStr: string): boolean {
  const trimmed = (urlStr || '').trim();
  if (!trimmed) return false;
  if (/\/api\/demo\//i.test(trimmed)) return true;
  try {
    const u = trimmed.includes('://')
      ? new URL(trimmed)
      : trimmed.startsWith('/')
        ? new URL(trimmed, 'http://x')
        : new URL(`http://${trimmed}`);
    if (/\/api\/demo\//i.test(u.pathname)) return true;
    if (u.hostname.toLowerCase() === 'demo.local') return true;
    return false;
  } catch {
    return false;
  }
}

function localExecEnabled(): boolean {
  try {
    if (!isDesktop()) return false;
    // Prefer new key; fall back to legacy key for backward compatibility.
    const v = localStorage.getItem('dh.localExec') ?? localStorage.getItem('dh.localExecPrivateHosts');
    return v == null ? true : v === '1' || v === 'true';
  } catch {
    return true;
  }
}

function buildObjectFromDotPaths(fields: { path: string; value: any }[]): any {
  const root: any = {};
  for (const { path, value } of fields || []) {
    if (!path) continue;
    const parts = path.split('.');
    let cursor = root;
    for (let i = 0; i < parts.length; i++) {
      const key = parts[i];
      const isLast = i === parts.length - 1;
      if (isLast) {
        cursor[key] = value;
      } else {
        if (typeof cursor[key] !== 'object' || cursor[key] === null) cursor[key] = {};
        cursor = cursor[key];
      }
    }
  }
  return root;
}

function tryPrettyJson(input: string): { ok: true; pretty: string } | { ok: false; error: string } {
  try {
    return { ok: true, pretty: JSON.stringify(JSON.parse(input), null, 2) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON response' };
  }
}

/** Demo client-stream batch (e.g. BatchCreateUsers) via sidecar or cloud mock. */
async function runDemoClientStreamBatch(
  data: RunRequest,
  resolvedBodyMessages: { path: string; value: any }[][],
): Promise<RunResponse> {
  const fullMethod = '/' + String(data.requestId || '').replace(/^rpc::/, '');
  const networkStart = performance.now();
  const payload = {
    fullMethod,
    messages: resolvedBodyMessages,
    collectionId: data.collectionId,
  };
  const mock = preferSidecarForDemoMocks(data.collectionId)
    ? await sidecarRequest<RunResponse>('/v1/demo/grpc/client-stream', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    : await apiRequest<RunResponse>('/api/demo/grpc/client-stream', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
  return {
    ...mock,
    networkDurationMs: mock.networkDurationMs ?? Math.round(performance.now() - networkStart),
    grpcStatus: mock.grpcStatus ?? 0,
  };
}

/** Fetch demo server-stream mock chunks (StreamUsers) via sidecar or cloud API. */
export async function fetchDemoServerStreamChunks(opts: {
  url: string;
  requestId?: string;
  protoMessage?: string;
  fields: { path: string; value: any }[];
  collectionId?: string;
}): Promise<string[]> {
  const payload = {
    method: 'POST',
    url: resolveDemoGrpcRunUrl(opts.url, opts.requestId),
    protoMessage: opts.protoMessage,
    body: opts.fields,
    collectionId: opts.collectionId,
  };
  const data = preferSidecarForDemoMocks(opts.collectionId)
    ? await sidecarRequest<{ chunks?: string[] }>('/v1/demo/grpc/server-stream', {
        method: 'POST',
        body: JSON.stringify(payload),
      })
    : await apiRequest<{ chunks?: string[] }>('/api/demo/grpc/server-stream', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
  return data.chunks || [];
}

/**
 * Desktop-only: execute a gRPC unary call via Electron's main process (@grpc/grpc-js).
 * Encoding and decoding still use the backend (/api/encode, /api/decode) because that's
 * where proto files are registered. Only the actual network call goes through Electron,
 * eliminating the backend hop for the gRPC round-trip.
 */
async function runGrpcViaElectron(
  data: RunRequest,
  resolvedUrl: string,
  resolvedHeaders: Record<string, string>,
  resolvedFields: { path: string; value: any }[],
  resolvedBodyMessages?: { path: string; value: any }[][]
): Promise<RunResponse> {
  // 1. Parse target (host:port) from URL and derive TLS from protocol
  let rawUrl = resolvedUrl.trim();
  if (!rawUrl.includes('://')) rawUrl = 'http://' + rawUrl;
  const useTls = rawUrl.toLowerCase().startsWith('https:');
  let target: string;
  try {
    const u = new URL(rawUrl);
    target = u.host;
  } catch {
    target = rawUrl.replace(/^https?:\/\//, '').split('/')[0];
  }
  if (!target) throw new Error('gRPC target (server:port) is empty');

  // 2. Derive gRPC method path from requestId
  const fullMethod = '/' + String(data.requestId || '').replace(/^rpc::/, '');

  const methodType = (data as any).methodType || 'UNARY';
  const timeoutMs = (data.timeoutSeconds && data.timeoutSeconds > 0 ? data.timeoutSeconds : DEFAULT_REQUEST_TIMEOUT_SECONDS) * 1000;
  const collectionId = data.collectionId ? String(data.collectionId) : undefined;

  // 3a. Client streaming: encode each message and send as stream
  if (methodType === 'CLIENT_STREAMING' && resolvedBodyMessages && resolvedBodyMessages.length > 0 && data.protoMessage) {
    if (isDemoURL(resolvedUrl)) {
      return runDemoClientStreamBatch(data, resolvedBodyMessages);
    }
    const encodeStart = performance.now();
    const requestBase64s: string[] = [];
    for (const fields of resolvedBodyMessages) {
      const enc = await encodeBodyRequest({
        messageType: data.protoMessage,
        fields,
        errorResponseType: data.errorResponseType || undefined,
        collectionId,
      });
      if (enc.bodyBase64) requestBase64s.push(enc.bodyBase64);
    }
    const encodeDurationMs = Math.round(performance.now() - encodeStart);
    const grpcRes = await window.dh!.grpcInvoke({
      target,
      fullMethod,
      requestBase64s,
      timeoutMs,
      metadata: resolvedHeaders,
      methodType,
      useTls,
    });
    const networkDurationMs = grpcRes.networkDurationMs;
    const isOk = grpcRes.grpcStatus === 0;
    let decoded = '';
    let decodeError = '';
    let decodeDurationMs: number | undefined;
    if (grpcRes.responseBase64 && data.responseType) {
      const decodeStart = performance.now();
      const decType = isOk ? (data.responseType || '') : (data.errorResponseType || data.responseType || '');
      const dec = await decodeBodyRequest({
        responseType: decType,
        errorResponseType: data.errorResponseType || '',
        status: isOk ? 200 : 500,
        bodyBase64: grpcRes.responseBase64,
        collectionId,
      });
      decodeDurationMs = Math.round(performance.now() - decodeStart);
      decoded = dec.decoded || '';
      decodeError = dec.decodeError || '';
    } else if (!isOk && grpcRes.grpcMessage) {
      decoded = grpcRes.grpcMessage;
    }
    const requestBodyBytes = requestBase64s.reduce((sum, b64) => sum + Math.floor((b64.length * 3) / 4), 0);
    const runRes: RunResponse = {
      status: isOk ? 200 : grpcStatusToHttp(grpcRes.grpcStatus),
      headers: { 'Content-Type': 'application/grpc', ...(grpcRes.trailerMetadata || {}) },
      decoded: decoded || undefined,
      decodeError: decodeError || undefined,
      raw: grpcRes.responseBase64 ? `base64:${grpcRes.responseBase64}` : (grpcRes.grpcMessage || ''),
      networkDurationMs,
      encodeDurationMs,
      decodeDurationMs,
      requestHeaderBytes: fullMethod.length + 32,
      requestBodyBytes,
      grpcStatus: grpcRes.grpcStatus,
      grpcMessage: grpcRes.grpcMessage || undefined,
    };
    try {
      const collectionId = String((data as any)?.collectionId || '');
      const requestId = String(data.requestId || '');
      const isRealRequestId = requestId && !requestId.startsWith('rpc::');
      if (collectionId && isRealRequestId && !isGuestLocalMode()) {
        const ownerSub = String((data as any)?.ownerSub || '');
        await persistLastResponse(ownerSub, collectionId, requestId, runRes as unknown as Record<string, unknown>);
      }
    } catch { /* best-effort */ }
    return runRes;
  }

  // 3b. Unary / server streaming: encode single request body
  let requestBase64 = '';
  let encodeDurationMs: number | undefined;
  if (data.protoMessage && resolvedFields.length > 0) {
    const encodeStart = performance.now();
    const enc = await encodeBodyRequest({
      messageType: data.protoMessage,
      fields: resolvedFields,
      errorResponseType: data.errorResponseType || undefined,
      collectionId,
    });
    encodeDurationMs = Math.round(performance.now() - encodeStart);
    requestBase64 = enc.bodyBase64 || '';
  }

  // 4. Call gRPC via Electron main process (no backend hop for the actual network call)
  const grpcRes = await window.dh!.grpcInvoke({
    target,
    fullMethod,
    requestBase64,
    timeoutMs,
    metadata: resolvedHeaders,
    methodType,
    useTls,
  });

  const networkDurationMs = grpcRes.networkDurationMs;
  const isOk = grpcRes.grpcStatus === 0; // grpc.status.OK
  const isStreaming = !!(grpcRes.streamResponsesBase64 && grpcRes.streamResponsesBase64.length > 0);

  // 5. Decode response via backend /api/decode (proto files are registered there)
  let decoded = '';
  let decodeError = '';
  let decodeDurationMs: number | undefined;
  if (isStreaming && data.responseType) {
    // Decode each streamed message separately and combine into a JSON array
    const decodeStart = performance.now();
    const decType = isOk ? (data.responseType || '') : (data.errorResponseType || data.responseType || '');
    const decodedMessages: string[] = [];
    for (const msgBase64 of grpcRes.streamResponsesBase64!) {
      try {
        const dec = await decodeBodyRequest({
          responseType: decType,
          errorResponseType: data.errorResponseType || '',
          status: isOk ? 200 : 500,
          bodyBase64: msgBase64,
          collectionId,
        });
        if (dec.decoded) decodedMessages.push(dec.decoded);
        if (dec.decodeError && !decodeError) decodeError = dec.decodeError;
      } catch (e) {
        if (!decodeError) decodeError = String(e);
      }
    }
    decodeDurationMs = Math.round(performance.now() - decodeStart);
    // Combine decoded JSON messages into an array
    if (decodedMessages.length > 0) {
      try {
        const parsed = decodedMessages.map(m => JSON.parse(m));
        decoded = JSON.stringify(parsed, null, 2);
      } catch {
        // Fallback: join with newlines
        decoded = decodedMessages.join('\n');
      }
    }
  } else if (grpcRes.responseBase64 && data.responseType) {
    const decodeStart = performance.now();
    const decType = isOk ? (data.responseType || '') : (data.errorResponseType || data.responseType || '');
    const dec = await decodeBodyRequest({
      responseType: decType,
      errorResponseType: data.errorResponseType || '',
      status: isOk ? 200 : 500,
      bodyBase64: grpcRes.responseBase64,
      collectionId,
    });
    decodeDurationMs = Math.round(performance.now() - decodeStart);
    decoded = dec.decoded || '';
    decodeError = dec.decodeError || '';
  } else if (!isOk && grpcRes.grpcMessage) {
    decoded = grpcRes.grpcMessage;
  }

  // 6. Map gRPC status to HTTP-like status for UI
  const httpStatus = isOk ? 200 : grpcStatusToHttp(grpcRes.grpcStatus);
  const requestBodyBytes = requestBase64
    ? Math.floor((requestBase64.length * 3) / 4)
    : 0;

  const runRes: RunResponse = {
    status: httpStatus,
    headers: { 'Content-Type': 'application/grpc', ...(grpcRes.trailerMetadata || {}) },
    decoded: decoded || undefined,
    decodeError: decodeError || undefined,
    raw: grpcRes.responseBase64 ? `base64:${grpcRes.responseBase64}` : (grpcRes.grpcMessage || ''),
    networkDurationMs,
    encodeDurationMs,
    decodeDurationMs,
    requestHeaderBytes: fullMethod.length + 32,
    requestBodyBytes,
    grpcStatus: grpcRes.grpcStatus,
    grpcMessage: grpcRes.grpcMessage || undefined,
  };

  // Persist last response for saved requests only (backend expects real request UUID; skip for synthetic rpc:: ids)
  try {
    const collectionId = String((data as any)?.collectionId || '');
    const requestId = String(data.requestId || '');
    const isRealRequestId = requestId && !requestId.startsWith('rpc::');
    if (collectionId && isRealRequestId && !isGuestLocalMode()) {
      const ownerSub = String((data as any)?.ownerSub || '');
      await persistLastResponse(ownerSub, collectionId, requestId, runRes as unknown as Record<string, unknown>);
    }
  } catch { /* best-effort */ }

  return runRes;
}

/** Desktop-only: open a client streaming gRPC stream. Returns streamId for send/end/cancel. */
export async function openClientStream(opts: {
  resolvedUrl: string;
  resolvedHeaders: Record<string, string>;
  requestId: string;
  timeoutSeconds?: number;
  useTls?: boolean;
  collectionId?: string;
}): Promise<{ streamId: string }> {
  if (!window.dh?.grpcStreamOpen) throw new Error('grpcStreamOpen is not available (desktop only)');
  let rawUrl = opts.resolvedUrl.trim();
  if (!rawUrl.includes('://')) rawUrl = 'http://' + rawUrl;
  const useTls = opts.useTls ?? rawUrl.toLowerCase().startsWith('https:');
  let target: string;
  try {
    const u = new URL(rawUrl);
    target = u.host;
  } catch {
    target = rawUrl.replace(/^https?:\/\//, '').split('/')[0];
  }
  if (!target) throw new Error('gRPC target (server:port) is empty');
  const fullMethod = '/' + String(opts.requestId || '').replace(/^rpc::/, '');
  const timeoutMs =
    opts.timeoutSeconds != null && opts.timeoutSeconds > 0
      ? opts.timeoutSeconds * 1000
      : 24 * 60 * 60 * 1000;
  return window.dh.grpcStreamOpen({
    target,
    fullMethod,
    timeoutMs,
    metadata: opts.resolvedHeaders,
    useTls,
    collectionId: opts.collectionId,
    demoMockViaSidecar: preferSidecarForDemoMocks(opts.collectionId),
  });
}

/** Desktop-only: encode one message via /api/encode and send it on the open stream. */
export async function sendStreamMessage(
  streamId: string,
  protoMessage: string,
  fields: { path: string; value: any }[],
  errorResponseType?: string,
  collectionId?: string
): Promise<{ ok: boolean; sentAt: number; error?: string }> {
  if (!window.dh?.grpcStreamSend) throw new Error('grpcStreamSend is not available (desktop only)');
  const enc = await encodeBodyRequest({
    messageType: protoMessage,
    fields,
    errorResponseType: errorResponseType || undefined,
    collectionId,
  });
  const requestBase64 = enc.bodyBase64 || '';
  return window.dh.grpcStreamSend({ streamId, requestBase64, demoFields: fields });
}

/** Desktop-only: end the client stream and decode the single response. */
export async function endClientStream(
  streamId: string,
  responseType: string,
  errorResponseType: string,
  collectionId?: string
): Promise<RunResponse> {
  if (!window.dh?.grpcStreamEnd) throw new Error('grpcStreamEnd is not available (desktop only)');
  const grpcRes = await window.dh.grpcStreamEnd({ streamId });
  const isOk = grpcRes.grpcStatus === 0;
  let decoded = '';
  let decodeError = '';
  let decodeDurationMs: number | undefined;
  if (grpcRes.responseBase64 && responseType) {
    const decodeStart = performance.now();
    const decType = isOk ? responseType : (errorResponseType || responseType);
    const dec = await decodeBodyRequest({
      responseType: decType,
      errorResponseType: errorResponseType || '',
      status: isOk ? 200 : 500,
      bodyBase64: grpcRes.responseBase64,
      collectionId,
    });
    decodeDurationMs = Math.round(performance.now() - decodeStart);
    decoded = dec.decoded || '';
    decodeError = dec.decodeError || '';
  } else if (!isOk && grpcRes.grpcMessage) {
    decoded = grpcRes.grpcMessage;
  }
  return {
    status: isOk ? 200 : grpcStatusToHttp(grpcRes.grpcStatus),
    headers: { 'Content-Type': 'application/grpc', ...(grpcRes.trailerMetadata || {}) },
    decoded: decoded || undefined,
    decodeError: decodeError || undefined,
    raw: grpcRes.responseBase64 ? `base64:${grpcRes.responseBase64}` : (grpcRes.grpcMessage || ''),
    networkDurationMs: grpcRes.networkDurationMs,
    decodeDurationMs,
    grpcStatus: grpcRes.grpcStatus,
    grpcMessage: grpcRes.grpcMessage || undefined,
  };
}

/** Desktop-only: cancel an open client stream. */
export async function cancelClientStream(streamId: string): Promise<{ cancelled: boolean }> {
  if (!window.dh?.grpcStreamCancel) throw new Error('grpcStreamCancel is not available (desktop only)');
  return window.dh.grpcStreamCancel({ streamId });
}

/** Desktop-only: start a server stream; returns streamId. Encode request via /api/encode. */
export async function startServerStream(opts: {
  resolvedUrl: string;
  resolvedHeaders: Record<string, string>;
  requestId: string;
  protoMessage: string;
  fields: { path: string; value: any }[];
  errorResponseType?: string;
  timeoutSeconds?: number;
  collectionId?: string;
}): Promise<{ streamId: string }> {
  if (!window.dh?.grpcServerStreamStart) throw new Error('grpcServerStreamStart is not available (desktop only)');
  let rawUrl = opts.resolvedUrl.trim();
  if (!rawUrl.includes('://')) rawUrl = 'http://' + rawUrl;
  const useTls = rawUrl.toLowerCase().startsWith('https:');
  let target: string;
  try {
    const u = new URL(rawUrl);
    target = u.host;
  } catch {
    target = rawUrl.replace(/^https?:\/\//, '').split('/')[0];
  }
  if (!target) throw new Error('gRPC target is empty');
  const fullMethod = '/' + String(opts.requestId || '').replace(/^rpc::/, '');
  const timeoutMs = (opts.timeoutSeconds && opts.timeoutSeconds > 0 ? opts.timeoutSeconds : DEFAULT_REQUEST_TIMEOUT_SECONDS) * 1000;
  const enc = await encodeBodyRequest({
    messageType: opts.protoMessage,
    fields: opts.fields,
    errorResponseType: opts.errorResponseType || undefined,
    collectionId: opts.collectionId,
  });
  const requestBase64 = enc.bodyBase64 || '';
  const demoRun = isDemoURL(opts.resolvedUrl)
    ? {
        method: 'POST',
        url: demoGrpcRunUrl(fullMethod.replace(/^\/+/, '')),
        protoMessage: opts.protoMessage,
        responseType: 'demo.v1.UserProfile',
        body: opts.fields,
        methodType: 'SERVER_STREAMING',
        collectionId: opts.collectionId,
        demoMockViaSidecar: preferSidecarForDemoMocks(opts.collectionId),
      }
    : undefined;
  return window.dh.grpcServerStreamStart({
    target,
    fullMethod,
    requestBase64,
    timeoutMs,
    metadata: opts.resolvedHeaders,
    useTls,
    demoRun,
  });
}

/** Desktop-only: cancel an open server stream. */
export async function cancelServerStream(streamId: string): Promise<{ cancelled: boolean }> {
  if (!window.dh?.grpcServerStreamCancel) throw new Error('grpcServerStreamCancel is not available (desktop only)');
  return window.dh.grpcServerStreamCancel({ streamId });
}

/** Desktop-only: open a BIDI stream (no request body yet). */
export async function openBidiStream(opts: {
  resolvedUrl: string;
  resolvedHeaders: Record<string, string>;
  requestId: string;
  timeoutSeconds?: number;
  useTls?: boolean;
  collectionId?: string;
}): Promise<{ streamId: string }> {
  if (!window.dh?.grpcBidiStreamOpen) throw new Error('grpcBidiStreamOpen is not available (desktop only)');
  let rawUrl = opts.resolvedUrl.trim();
  if (!rawUrl.includes('://')) rawUrl = 'http://' + rawUrl;
  const useTls = opts.useTls ?? rawUrl.toLowerCase().startsWith('https:');
  let target: string;
  try {
    const u = new URL(rawUrl);
    target = u.host;
  } catch {
    target = rawUrl.replace(/^https?:\/\//, '').split('/')[0];
  }
  if (!target) throw new Error('gRPC target is empty');
  const fullMethod = '/' + String(opts.requestId || '').replace(/^rpc::/, '');
  const timeoutMs =
    opts.timeoutSeconds != null && opts.timeoutSeconds > 0
      ? opts.timeoutSeconds * 1000
      : 24 * 60 * 60 * 1000;
  return window.dh.grpcBidiStreamOpen({
    target,
    fullMethod,
    timeoutMs,
    metadata: opts.resolvedHeaders,
    useTls,
    collectionId: opts.collectionId,
    demoMockViaSidecar: preferSidecarForDemoMocks(opts.collectionId),
  });
}

/** Desktop-only: send one message on an open BIDI stream (encode via /api/encode). Returns requestBase64 for Raw Proto display. */
export async function sendBidiStreamMessage(
  streamId: string,
  protoMessage: string,
  fields: { path: string; value: any }[],
  errorResponseType?: string,
  collectionId?: string
): Promise<{ ok: boolean; sentAt: number; requestBase64?: string; error?: string }> {
  if (!window.dh?.grpcBidiStreamSend) throw new Error('grpcBidiStreamSend is not available (desktop only)');
  const enc = await encodeBodyRequest({
    messageType: protoMessage,
    fields,
    errorResponseType: errorResponseType || undefined,
    collectionId,
  });
  const requestBase64 = enc.bodyBase64 || '';
  const result = await window.dh.grpcBidiStreamSend({ streamId, requestBase64, demoFields: fields });
  return { ...result, requestBase64 };
}

/** Desktop-only: end the write side of the BIDI stream (server may still send more). */
export async function endBidiStream(streamId: string): Promise<{ ok: boolean }> {
  if (!window.dh?.grpcBidiStreamEnd) throw new Error('grpcBidiStreamEnd is not available (desktop only)');
  return window.dh.grpcBidiStreamEnd({ streamId });
}

/** Desktop-only: cancel the BIDI stream. */
export async function cancelBidiStream(streamId: string): Promise<{ cancelled: boolean }> {
  if (!window.dh?.grpcBidiStreamCancel) throw new Error('grpcBidiStreamCancel is not available (desktop only)');
  return window.dh.grpcBidiStreamCancel({ streamId });
}

/** Decode a single protobuf message (e.g. server-stream chunk) via /api/decode. */
export async function decodeProtobufChunk(opts: {
  responseType: string;
  errorResponseType?: string;
  bodyBase64: string;
  status?: number;
  collectionId?: string;
}): Promise<{ decoded: string; decodeError?: string }> {
  return decodeBodyRequest({
    responseType: opts.responseType,
    errorResponseType: opts.errorResponseType || '',
    status: opts.status ?? 200,
    bodyBase64: opts.bodyBase64,
    collectionId: opts.collectionId,
  });
}

/** Map gRPC status codes to HTTP-like status for the UI (all 17 codes). */
function grpcStatusToHttp(code: number): number {
  switch (code) {
    case 0: return 200;   // OK
    case 1: return 499;   // CANCELLED
    case 2: return 500;   // UNKNOWN
    case 3: case 9: return 400; // INVALID_ARGUMENT, FAILED_PRECONDITION
    case 4: return 504;   // DEADLINE_EXCEEDED
    case 5: return 404;   // NOT_FOUND
    case 6: case 10: return 409; // ALREADY_EXISTS, ABORTED
    case 7: return 403;   // PERMISSION_DENIED
    case 8: return 429;   // RESOURCE_EXHAUSTED
    case 11: return 400;  // OUT_OF_RANGE
    case 12: return 501;  // UNIMPLEMENTED
    case 13: return 500;  // INTERNAL
    case 14: return 503;  // UNAVAILABLE
    case 15: return 500;  // DATA_LOSS
    case 16: return 401;  // UNAUTHENTICATED
    default: return 500;
  }
}

export const runnerApi = {
  run: async (data: RunRequest): Promise<RunResponse> => {
    // Resolve {{variable}} placeholders in URL, headers and body using provided variables
    const variables: Record<string, string> = { ...(data.variables || {}) };
    const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const resolveText = (input: any): any => {
      if (typeof input !== 'string') return input;
      let out = input;
      try {
        for (const [k, v] of Object.entries(variables)) {
          out = out.replace(new RegExp(`\\{\\{\\s*${escapeRegExp(k)}\\s*\\}}`, 'g'), String(v ?? ''));
        }
      } catch {
        // noop – fall back to original
      }
      return out;
    };
    const resolvedUrl = resolveText(data.url || '');
    const resolvedHeaders: Record<string, string> = {};
    Object.entries(data.headers || {}).forEach(([k, v]) => {
      resolvedHeaders[k] = resolveText(v);
    });
    const resolvedFields = (data.body || []).map(({ path, value }) => ({
      path,
      value: resolveText(value),
    }));
    const normalizedMode =
      data.httpBodyMode === 'json'
        ? 'json'
        : data.httpBodyMode === 'none'
          ? 'none'
          : 'protobuf';
    const resolvedRawJsonBody = typeof data.rawJsonBody === 'string' ? resolveText(data.rawJsonBody) : '';

    const isRpcRequest = !!(data.requestId && String(data.requestId).startsWith('rpc::'));
    const isDesktopApp = isDesktop() && localExecEnabled();

    // Resolved body messages for client streaming (each message = array of fields)
    const resolvedBodyMessages = (data.bodyMessages || []).map((msg) =>
      msg.map(({ path, value }) => ({ path, value: resolveText(value) }))
    );

    const methodType = data.methodType || 'UNARY';
    const isDemoClientStreamBatch =
      isDemoURL(resolvedUrl) &&
      isRpcRequest &&
      methodType === 'CLIENT_STREAMING' &&
      resolvedBodyMessages.length > 0;

    // Desktop + RPC: real gRPC targets, or demo client-stream batch (sidecar mock inside runGrpcViaElectron)
    if (isDesktopApp && isRpcRequest && window.dh?.grpcInvoke && (!isDemoURL(resolvedUrl) || isDemoClientStreamBatch)) {
      return runGrpcViaElectron(data, resolvedUrl, resolvedHeaders, resolvedFields, resolvedBodyMessages);
    }

    if (isDemoURL(resolvedUrl)) {
      if (isDemoClientStreamBatch) {
        return runDemoClientStreamBatch(data, resolvedBodyMessages);
      }
      const demoPayload = {
        method: data.method,
        url: resolvedUrl,
        protoMessage: data.protoMessage,
        responseType: data.responseType,
        errorResponseType: data.errorResponseType,
        headers: resolvedHeaders,
        body: normalizedMode === 'protobuf' ? resolvedFields : [],
        httpBodyMode: normalizedMode === 'none' ? undefined : normalizedMode,
        rawJsonBody: normalizedMode === 'json' ? resolvedRawJsonBody : undefined,
        timeoutSeconds: data.timeoutSeconds,
        collectionId: data.collectionId,
        requestId: data.requestId,
      };
      if (preferSidecarForDemoMocks(data.collectionId)) {
        return sidecarRequest<RunResponse>('/v1/demo/run', {
          method: 'POST',
          body: JSON.stringify(demoPayload),
        });
      }
      return apiRequest('/api/run', { method: 'POST', body: JSON.stringify(demoPayload) });
    }

    const shouldLocal = isDesktopApp && !isRpcRequest;
    if (!shouldLocal) {
      // Web version, local execution disabled, or web RPC — proxy through backend
      const resolvedPayload: RunRequest = {
        ...data,
        url: resolvedUrl,
        headers: resolvedHeaders,
        body: normalizedMode === 'protobuf' ? resolvedFields : [],
        httpBodyMode: normalizedMode === 'none' ? undefined : normalizedMode,
        rawJsonBody: normalizedMode === 'json' ? resolvedRawJsonBody : undefined,
      };
      return apiRequest('/api/run', { method: 'POST', body: JSON.stringify(resolvedPayload) });
    }

    // Desktop local execution — all requests run from Electron via net.fetch (like Postman)
    const headers: Record<string, string> = { ...resolvedHeaders };
    let bodyBase64: string | undefined;
    let textBody: string | undefined;
    let encodeDurationMs: number | undefined;
    let decodeDurationMs: number | undefined;

    // Default Accept header when a protobuf response type is expected (matches backend runner)
    if (normalizedMode !== 'json' && (data.responseType || data.errorResponseType) && !headers['Accept'] && !headers['accept']) {
      headers['Accept'] = 'application/x-protobuf, application/octet-stream, */*';
    }
    if (normalizedMode === 'json' && !headers['Accept'] && !headers['accept']) {
      headers['Accept'] = 'application/json, */*';
    }

    if (normalizedMode === 'json') {
      if (resolvedRawJsonBody && resolvedRawJsonBody.trim()) {
        const parsed = tryPrettyJson(resolvedRawJsonBody);
        if (!parsed.ok) throw new Error(`Invalid JSON body: ${parsed.error}`);
        textBody = resolvedRawJsonBody;
      } else {
        textBody = '';
      }
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
    } else if (normalizedMode !== 'none' && data.protoMessage && (resolvedFields?.length || 0) > 0) {
      try {
        const encodeStart = performance.now();
        const enc = await encodeBodyRequest({
          messageType: data.protoMessage,
          fields: resolvedFields || [],
          errorResponseType: data.errorResponseType || undefined,
          collectionId: data.collectionId ? String(data.collectionId) : undefined,
        });
        encodeDurationMs = Math.round(performance.now() - encodeStart);
        headers['Content-Type'] = enc.contentType || 'application/x-protobuf';
        bodyBase64 = enc.bodyBase64;
      } catch (err: any) {
        // If encoding failed but we got a structured error response, return it as the response
        if (err.isErrorResponse && err.decodedError && data.errorResponseType) {
          return {
            status: 400,
            headers: { 'Content-Type': 'application/x-protobuf' },
            decoded: err.decodedError,
            raw: err.errorBodyBase64 ? `base64:${err.errorBodyBase64}` : '',
            decodeError: '',
          } as RunResponse;
        }
        // Otherwise, re-throw the error
        throw err;
      }
    } else if (normalizedMode !== 'none' && (resolvedFields?.length || 0) > 0) {
      if (!headers['Content-Type'] && !headers['content-type']) {
        headers['Content-Type'] = 'application/json';
      }
      textBody = JSON.stringify(buildObjectFromDotPaths(resolvedFields));
    }

    // Actual outbound request sizes (final headers + body as sent)
    const requestHeaderBytes = new TextEncoder().encode(
      Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')
    ).length;
    const requestBodyBytes = bodyBase64 != null
      ? (Math.floor((bodyBase64.length * 3) / 4) - (bodyBase64.endsWith('==') ? 2 : bodyBase64.endsWith('=') ? 1 : 0))
      : (textBody != null ? new TextEncoder().encode(textBody).length : 0);

    // Pass per-request timeout (default 5 min, matching backend runner)
    const timeoutSec = data.timeoutSeconds && data.timeoutSeconds > 0 ? data.timeoutSeconds : DEFAULT_REQUEST_TIMEOUT_SECONDS;
    const networkStart = performance.now();
    let res: Awaited<ReturnType<NonNullable<typeof window.dh>['request']>>;
    try {
      res = await window.dh!.request({
        url: resolvedUrl,
        method: data.method,
        headers,
        body: textBody,
        bodyBase64,
        timeoutMs: timeoutSec * 1000,
      });
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      throw new Error(formatRequestError(rawMessage, resolvedUrl));
    }
    const networkDurationMs = Math.round(performance.now() - networkStart);

    const status = res.status ?? 0;
    const respHeaders = (res.headers as any) || {};
    const contentType = respHeaders['content-type'] || respHeaders['Content-Type'] || '';
    const bodyText = res.body ?? '';
    const respBase64 = (res as any).bodyBase64 as string | undefined;

    let decoded = '';
    let decodeError = '';
    let responseFormat: 'json' | 'protobuf' | undefined;
    if (normalizedMode === 'json' && /application\/(.+\+)?json/i.test(String(contentType))) {
      responseFormat = 'json';
      const pretty = tryPrettyJson(bodyText || '');
      if (pretty.ok) {
        decoded = pretty.pretty;
      } else if (bodyText) {
        decodeError = pretty.error;
      }
    } else if ((data.responseType || data.errorResponseType) && /application\/(x-protobuf|octet-stream)/i.test(String(contentType))) {
      const b64 = respBase64 || (typeof bodyText === 'string' ? btoa(unescape(encodeURIComponent(bodyText))) : '');
      const decodeStart = performance.now();
      const dec = await decodeBodyRequest({
        responseType: data.responseType || '',
        errorResponseType: data.errorResponseType || '',
        status,
        bodyBase64: b64,
        collectionId: data.collectionId ? String(data.collectionId) : undefined,
      });
      decodeDurationMs = Math.round(performance.now() - decodeStart);
      decoded = dec.decoded || '';
      decodeError = dec.decodeError || '';
      if (decoded || decodeError) responseFormat = 'protobuf';
    } else if (/application\/(.+\+)?json/i.test(String(contentType)) && bodyText) {
      responseFormat = 'json';
      const pretty = tryPrettyJson(bodyText);
      if (pretty.ok) {
        decoded = pretty.pretty;
      } else {
        decodeError = pretty.error;
      }
    }

    const raw = bodyText || (respBase64 ? `#binary(base64) ${respBase64.length}B` : '');
    const flatHeaders: Record<string, string> = {};
    Object.entries(respHeaders).forEach(([k, v]) => { flatHeaders[k] = Array.isArray(v) ? String(v[0]) : String(v as any); });
    const runRes: RunResponse = {
      status,
      headers: flatHeaders,
      decoded: decoded || undefined,
      decodeError: decodeError || undefined,
      raw,
      responseFormat,
      networkDurationMs,
      encodeDurationMs,
      decodeDurationMs,
      requestHeaderBytes,
      requestBodyBytes,
    };

    // Persist last response for saved requests only (backend expects real request UUID; skip for synthetic rpc:: ids).
    // Cap at 1MB to avoid bloating the database with oversized payloads.
    try {
      const collectionId = String((data as any)?.collectionId || '');
      const requestId = String((data as any)?.requestId || '');
      const isRealRequestId = requestId && !requestId.startsWith('rpc::');
      if (collectionId && isRealRequestId && !isGuestLocalMode()) {
        const ownerSub = String((data as any)?.ownerSub || '');
        await persistLastResponse(ownerSub, collectionId, requestId, runRes as unknown as Record<string, unknown>);
      }
    } catch {
      // Best-effort only; UI still shows response even if persistence fails.
    }

    return runRes;
  },
};

type PreferencesPayload = {
  confirmDeleteRequest?: boolean;
  activeEnvironment?: string;
  onboardingDismissed?: boolean;
  hasCompletedOnboarding?: boolean;
};

// Preferences API — cloud-backed for signed-in users; guest mode uses localStorage at call sites.
export const preferencesApi = {
  get: (): Promise<PreferencesPayload> => {
    if (isGuestLocalMode()) {
      return Promise.resolve({});
    }
    return apiRequest('/api/preferences');
  },
  update: (data: PreferencesPayload): Promise<PreferencesPayload> => {
    if (isGuestLocalMode()) {
      return Promise.resolve(data);
    }
    return apiRequest('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(data),
    });
  },
};

// Transactional save-request API
export type SaveRequestPayload = {
  collection: { id?: string; name?: string; description?: string };
  request: {
    id?: string;
    name: string;
    verb: string;
    url: string;
    grpcFullMethod?: string;
    httpBodyMode?: 'json' | 'protobuf';
    rawJsonBody?: string;
    headers: Record<string, any>;
    bodyModel: Record<string, any>;
    protoMessageFqmn?: string;
    responseMessageFqmn?: string;
    errorResponseMessageFqmn?: string;
    timeoutMs?: number;
  };
};

export type SaveRequestResponse = {
  collection: Record<string, any>;
  request: Record<string, any>;
};

/** Map save-request API payload to the on-disk guest Request shape (method, body[], headers[], etc.). */
function guestRequestFromSavePayload(
  reqPayload: SaveRequestPayload['request'],
  requestId: string,
  existing?: Request,
): Record<string, unknown> {
  const now = new Date().toISOString();
  const headers = Object.entries(reqPayload.headers || {})
    .filter(([key]) => key.trim())
    .map(([key, value]) => ({ key: key.trim(), value: String(value ?? '') }));
  const body = Object.entries(reqPayload.bodyModel || {})
    .filter(([path]) => path)
    .map(([path, value]) => ({ path, value }));
  const timeoutSeconds =
    reqPayload.timeoutMs != null && reqPayload.timeoutMs > 0
      ? Math.round(reqPayload.timeoutMs / 1000)
      : undefined;

  return {
    id: requestId,
    name: reqPayload.name,
    method: reqPayload.verb.toUpperCase(),
    url: reqPayload.url,
    ...(reqPayload.grpcFullMethod ? { grpcFullMethod: reqPayload.grpcFullMethod } : {}),
    ...(reqPayload.httpBodyMode ? { httpBodyMode: reqPayload.httpBodyMode } : {}),
    ...(reqPayload.rawJsonBody !== undefined ? { rawJsonBody: reqPayload.rawJsonBody } : {}),
    headers,
    body,
    ...(reqPayload.protoMessageFqmn ? { protoMessage: reqPayload.protoMessageFqmn } : {}),
    ...(reqPayload.responseMessageFqmn ? { responseType: reqPayload.responseMessageFqmn } : {}),
    ...(reqPayload.errorResponseMessageFqmn ? { errorResponseType: reqPayload.errorResponseMessageFqmn } : {}),
    ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}

export const saveRequest = async (payload: SaveRequestPayload): Promise<SaveRequestResponse> => {
  if (isGuestLocalMode()) {
    const collectionId = payload.collection.id;
    if (!collectionId) {
      throw new ApiError(400, 'collection.id is required');
    }
    const current = await collectionsApi.get(collectionId);
    const reqPayload = payload.request;
    const requestId = reqPayload.id || `local-req-${Date.now()}`;
    const existingReq = (current.requests || []).find((r) => r.id === requestId);
    const newRequest = guestRequestFromSavePayload(reqPayload, requestId, existingReq);
    const requests = [...(current.requests || [])];
    const idx = requests.findIndex((r) => r.id === requestId);
    if (idx >= 0) {
      requests[idx] = { ...requests[idx], ...newRequest } as Request;
    } else {
      requests.push(newRequest as unknown as Request);
    }
    const saved = await (window as any).dh.saveGuestCollection({ ...current, requests });
    const mapped = mapLocalCollection(saved);
    const savedReq = (mapped.requests || []).find((r) => r.id === requestId);
    return {
      collection: { id: mapped.id },
      request: (savedReq || newRequest) as Record<string, any>,
    };
  }
  return apiRequest('/api/save-request', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
};

// Collection-specific protobuf management
export const collectionProtobufApi = {
  // Register a protobuf descriptor (global or collection-scoped)
  register: async (payload: {
    name: string;
    content: string;
    scope: 'global' | 'collection';
    collectionId?: string;
  }) => {
    if (isGuestLocalMode()) {
      const dh = (window as any).dh;
      if (!dh?.writeGuestProtos) {
        throw new ApiError(503, 'Guest proto registration is unavailable');
      }
      try {
        await dh.writeGuestProtos({
          scope: payload.scope,
          collectionId: payload.collectionId,
          files: { [payload.name]: payload.content },
        });
        return { ok: true };
      } catch (error: any) {
        trackProtobufError('registration', error?.message || 'Collection protobuf registration failed', payload.scope, payload.collectionId);
        throw error;
      }
    }
    try {
      return await apiRequest('/api/protobufs/register/collection', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    } catch (error: any) {
      trackProtobufError('registration', error?.message || 'Collection protobuf registration failed', payload.scope, payload.collectionId);
      throw error;
    }
  },

  // List global protobuf descriptors (supports cursor pagination)
  listGlobal: async (opts?: { cursor?: string; limit?: number; search?: string }) => {
    if (isGuestLocalMode()) {
      void opts;
      const dh = (window as any).dh;
      if (!dh?.listGuestProtos) {
        return { global: [] };
      }
      const global = await dh.listGuestProtos({ scope: 'global' });
      return { global };
    }
    const q = new URLSearchParams();
    if (opts?.cursor) q.set('cursor', opts.cursor);
    if (opts?.limit) q.set('limit', String(opts.limit));
    if (opts?.search) q.set('search', opts.search);
    const qs = q.toString();
    return apiRequest(`/api/protobufs${qs ? `?${qs}` : ''}`);
  },

  // Delete a global protobuf (soft delete). If version provided, deletes only that version.
  deleteGlobal: async (name: string, version?: string) => {
    if (isGuestLocalMode()) {
      void version;
      const dh = (window as any).dh;
      if (!dh?.deleteGuestProto) {
        throw new ApiError(503, 'Guest proto deletion is unavailable');
      }
      try {
        await dh.deleteGuestProto({ scope: 'global', name });
        return { ok: true };
      } catch (error: any) {
        trackProtobufError('deletion', error?.message || 'Global protobuf deletion failed', 'global');
        throw error;
      }
    }
    const vq = version ? `?version=${encodeURIComponent(version)}` : '';
    try {
      return await apiRequest(`/api/protobufs/${encodeURIComponent(name)}${vq}`, { method: 'DELETE' });
    } catch (error: any) {
      trackProtobufError('deletion', error?.message || 'Global protobuf deletion failed', 'global');
      throw error;
    }
  },

  // List all protobuf descriptors for a collection (including global ones)
  listForCollection: async (collectionId: string, opts?: { cursor?: string; limit?: number; search?: string }) => {
    if (isGuestLocalMode()) {
      void opts;
      const dh = (window as any).dh;
      if (!dh?.listGuestProtos) {
        return { collection: [] };
      }
      const collection = await dh.listGuestProtos({ scope: 'collection', collectionId });
      return { collection };
    }
    const q = new URLSearchParams();
    if (opts?.cursor) q.set('cursor', opts.cursor);
    if (opts?.limit) q.set('limit', String(opts.limit));
    if (opts?.search) q.set('search', opts.search);
    const qs = q.toString();
    return apiRequest(`/api/collections/${collectionId}/protobufs${qs ? `?${qs}` : ''}`);
  },

  // Dependency check for a collection's protobufs against globals
  checkForCollection: async (collectionId: string) =>
    apiRequest(`/api/collections/${collectionId}/protobufs/check`),

  // Get message types for a collection (parsed from protobuf content)
  getMessageTypes: async (collectionId: string) => {
    if (isGuestLocalMode()) {
      const dh = (window as any).dh;
      if (dh?.loadSidecarProtosForCollection) {
        const loaded = await dh.loadSidecarProtosForCollection(collectionId);
        if (loaded?.fileCount === 0) return [];
      } else {
        await loadGuestSidecarProtosForCollection(collectionId);
      }
      const types = await listSidecarMessageTypes();
      return types.map((t) => t.fqName);
    }
    return apiRequest(`/api/collections/${collectionId}/messages`);
  },

  // Delete a collection-specific protobuf descriptor
  delete: async (collectionId: string, protoId: string) => {
    if (isGuestLocalMode()) {
      const dh = (window as any).dh;
      if (!dh?.deleteGuestProto) {
        throw new ApiError(503, 'Guest proto deletion is unavailable');
      }
      await dh.deleteGuestProto({ scope: 'collection', collectionId, name: protoId });
      return { ok: true };
    }
    return apiRequest(`/api/collections/${collectionId}/protobufs/${protoId}`, { method: 'DELETE' });
  },

  // List RPC methods discovered from proto files in a collection
  listRPCMethods: async (collectionId: string) => {
    if (isGuestLocalMode()) {
      if (!collectionId) return [];
      const dh = (window as any).dh;
      if (dh?.loadSidecarProtosForCollection) {
        const loaded = await dh.loadSidecarProtosForCollection(collectionId);
        if (loaded?.fileCount === 0) return [];
      } else {
        await loadGuestSidecarProtosForCollection(collectionId);
      }
      return sidecarRequest<import('./types').RPCMethod[]>('/v1/rpc-methods');
    }
    return apiRequest<import('./types').RPCMethod[]>(`/api/collections/${collectionId}/rpc-methods`);
  },
};

// Canny SSO token
export const getCannySSOToken = async (): Promise<string> => {
  const response = await apiRequest<{ token: string }>('/api/canny/sso-token', {
    method: 'GET',
  });
  return response.token;
};

export { ApiError };
