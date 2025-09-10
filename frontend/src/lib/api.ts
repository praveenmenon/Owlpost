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
  MessageSchemaMeta,
  ValidationResponse 
} from './types';

const API_BASE_RAW = (import.meta as any).env?.VITE_API_BASE || '';
const API_BASE = API_BASE_RAW.replace(/\/+$/, ''); // trim trailing slash


class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

async function apiRequest<T = any>(
  endpoint: string, 
  options: RequestInit = {}
): Promise<T> {
  const url = `${API_BASE}${endpoint}`;
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, any> = {
    ...(isForm ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {}),
  };

  // Fail fast if a request hangs (helps avoid infinite spinners)
  const controller = new AbortController();
  const timeoutMs = 15000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      ...options,
      headers,
      // Send cookies for session-based auth
      credentials: 'include',
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new ApiError(response.status, errorText || `HTTP ${response.status}`);
    }

    if (response.status === 204) {
      return {} as T;
    }

    return response.json();
  } finally {
    clearTimeout(timeout);
  }
}

// Protobuf Registry API
export const protoApi = {
  register: (data: ProtoRegisterRequest): Promise<void> =>
    apiRequest('/api/protos/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  registerFromFiles: (files: File[]): Promise<void> => {
    const formData = new FormData();
    
    // Add files with just their filenames - backend will handle import resolution
    const rels: string[] = [];
    files.forEach(file => {
      const rel = (file as any).webkitRelativePath || (file as any)._relativePath || file.name;
      rels.push(rel);
      console.log('Adding to FormData:', { 
        fileName: rel, 
        size: file.size
      });
      // Supply the filename parameter to preserve relative path on backend (may be sanitized by server)
      formData.append('files', file, rel);
    });
    // Also include an explicit ordered list of relative paths for servers that strip directory from filename
    formData.append('relativePaths', JSON.stringify(rels));
    
    return apiRequest('/api/protos/register/upload', {
      method: 'POST',
      body: formData,
      // Don't set Content-Type header for FormData, let the browser set it
      headers: {},
    });
  },

  listMessages: async (): Promise<MessageType[]> => {
    const data = await apiRequest<any>('/api/registry/messages');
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
  },
    
  getMessageFields: (fqn: string): Promise<MessageFieldsResponse> =>
    apiRequest(`/api/registry/messages/${encodeURIComponent(fqn)}/fields`),

  // Optional advanced schema endpoint (backend may or may not expose it)
  getMessageSchema: async (fqn: string): Promise<MessageSchemaMeta> =>
    apiRequest(`/api/registry/messages/${encodeURIComponent(fqn)}/schema`),

  validateFiles: (files: File[], extra?: Record<string, string>): Promise<ValidationResponse> => {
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
    
    return apiRequest('/api/protos/validate', {
      method: 'POST',
      body: formData,
      headers: {}, // Let browser set Content-Type for FormData
    });
  },
};

// Collections API
export const collectionsApi = {
  list: (): Promise<Collection[]> =>
    apiRequest('/api/collections'),

  get: (id: string): Promise<Collection> =>
    apiRequest(`/api/collections/${id}`),

  create: (data: CreateCollectionRequest): Promise<Collection> =>
    apiRequest('/api/collections', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: Partial<Collection>): Promise<Collection> =>
    apiRequest(`/api/collections/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (id: string): Promise<void> =>
    apiRequest(`/api/collections/${id}`, {
      method: 'DELETE',
    }),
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
  list: (): Promise<Environment[]> =>
    apiRequest('/api/environments'),

  create: (data: Omit<Environment, 'name'> & { name: string }): Promise<Environment> =>
    apiRequest('/api/environments', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (name: string, data: Partial<Environment>): Promise<Environment> =>
    apiRequest(`/api/environments/${name}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  delete: (name: string): Promise<void> =>
    apiRequest(`/api/environments/${name}`, {
      method: 'DELETE',
    }),
};

// Request Runner API
export const runnerApi = {
  run: (data: RunRequest): Promise<RunResponse> =>
    apiRequest('/api/run', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

// Preferences API
export const preferencesApi = {
  get: (): Promise<{ confirmDeleteRequest?: boolean; activeEnvironment?: string }> =>
    apiRequest('/api/preferences'),
  update: (data: { confirmDeleteRequest?: boolean; activeEnvironment?: string }): Promise<{ confirmDeleteRequest?: boolean; activeEnvironment?: string }> =>
    apiRequest('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
};

// Transactional save-request API
export type SaveRequestPayload = {
  collection: { id?: string; name?: string; description?: string };
  request: {
    id?: string;
    name: string;
    verb: string;
    url: string;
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

export const saveRequest = (payload: SaveRequestPayload): Promise<SaveRequestResponse> =>
  apiRequest('/api/v1/save-request', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

// Collection-specific protobuf management
export const collectionProtobufApi = {
  // Register a protobuf descriptor (global or collection-scoped)
  register: async (payload: {
    name: string;
    content: string;
    scope: 'global' | 'collection';
    collectionId?: string;
  }) => {
    return apiRequest('/api/protos/register/collection', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // List global protobuf descriptors (supports cursor pagination)
  listGlobal: async (opts?: { cursor?: string; limit?: number; search?: string }) => {
    const q = new URLSearchParams();
    if (opts?.cursor) q.set('cursor', opts.cursor);
    if (opts?.limit) q.set('limit', String(opts.limit));
    if (opts?.search) q.set('search', opts.search);
    const qs = q.toString();
    return apiRequest(`/api/protobufs${qs ? `?${qs}` : ''}`);
  },

  // Delete a global protobuf (soft delete). If version provided, deletes only that version.
  deleteGlobal: async (name: string, version?: string) => {
    const vq = version ? `?version=${encodeURIComponent(version)}` : '';
    return apiRequest(`/api/protobufs/${encodeURIComponent(name)}${vq}`, { method: 'DELETE' });
  },

  // List all protobuf descriptors for a collection (including global ones)
  listForCollection: async (collectionId: string, opts?: { cursor?: string; limit?: number; search?: string }) => {
    const q = new URLSearchParams();
    if (opts?.cursor) q.set('cursor', opts.cursor);
    if (opts?.limit) q.set('limit', String(opts.limit));
    if (opts?.search) q.set('search', opts.search);
    const qs = q.toString();
    return apiRequest(`/api/collections/${collectionId}/protobufs${qs ? `?${qs}` : ''}`);
  },

  // Dependency check for a collection's protos against globals
  checkForCollection: async (collectionId: string) =>
    apiRequest(`/api/collections/${collectionId}/protobufs/check`),

  // Get message types for a collection (parsed from protobuf content)
  getMessageTypes: async (collectionId: string) =>
    apiRequest(`/api/collections/${collectionId}/messages`),

  // Delete a collection-specific protobuf descriptor
  delete: async (collectionId: string, protoId: string) =>
    apiRequest(`/api/collections/${collectionId}/protobufs/${protoId}`, { method: 'DELETE' }),
};

export { ApiError };
