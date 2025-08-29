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

const API_BASE = (import.meta as any).env?.VITE_API_BASE || 'http://localhost:8088';

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}

async function apiRequest<T>(
  endpoint: string, 
  options: RequestInit = {}
): Promise<T> {
  const url = `${API_BASE}${endpoint}`;
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const headers: Record<string, any> = {
    ...(isForm ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {}),
  };

  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new ApiError(response.status, errorText || `HTTP ${response.status}`);
  }

  if (response.status === 204) {
    return {} as T;
  }

  return response.json();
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

  listMessages: (): Promise<MessageType[]> =>
    apiRequest('/api/registry/messages'),
    
  getMessageFields: (fqn: string): Promise<MessageFieldsResponse> =>
    apiRequest(`/api/registry/messages/${encodeURIComponent(fqn)}/fields`),

  // Optional advanced schema endpoint (backend may or may not expose it)
  getMessageSchema: async (fqn: string): Promise<MessageSchemaMeta> =>
    apiRequest(`/api/registry/messages/${encodeURIComponent(fqn)}/schema`),

  validateFiles: (files: File[]): Promise<ValidationResponse> => {
    const formData = new FormData();
    const rels: string[] = [];
    files.forEach(file => {
      const rel = (file as any).webkitRelativePath || (file as any)._relativePath || file.name;
      rels.push(rel);
      formData.append('files', file, rel);
    });
    formData.append('relativePaths', JSON.stringify(rels));
    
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
    const response = await fetch('/api/protos/register/collection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error('Failed to register protobuf');
    return response.json();
  },

  // List global protobuf descriptors
  listGlobal: async () => {
    const response = await fetch(`/api/protobufs`);
    if (!response.ok) throw new Error('Failed to fetch global protobufs');
    return response.json();
  },

  // List all protobuf descriptors for a collection (including global ones)
  listForCollection: async (collectionId: string) => {
    const response = await fetch(`/api/collections/${collectionId}/protobufs`);
    if (!response.ok) throw new Error('Failed to fetch collection protobufs');
    return response.json();
  },

  // Get message types for a collection (parsed from protobuf content)
  getMessageTypes: async (collectionId: string) => {
    const response = await fetch(`/api/collections/${collectionId}/messages`);
    if (!response.ok) throw new Error('Failed to fetch collection message types');
    return response.json();
  },

  // Delete a collection-specific protobuf descriptor
  delete: async (collectionId: string, protoId: string) => {
    const response = await fetch(`/api/collections/${collectionId}/protobufs/${protoId}`, {
      method: 'DELETE',
    });
    if (!response.ok) throw new Error('Failed to delete protobuf');
    return response.json();
  },
};

export { ApiError };
