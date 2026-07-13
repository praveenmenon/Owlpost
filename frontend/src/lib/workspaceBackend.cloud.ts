import { apiRequest } from './apiRequest';
import type {
  Collection,
  CreateCollectionRequest,
  CreateRequestRequest,
  Environment,
  Request,
  UpdateRequestRequest,
} from './types';
import type { WorkspaceBackend } from './workspaceBackend';

export function createCloudWorkspaceBackend(): WorkspaceBackend {
  return {
    kind: 'cloud',
    listCollections: () => apiRequest<Collection[]>('/api/collections'),
    getCollection: (id) => apiRequest<Collection>(`/api/collections/${id}`),
    createCollection: (data) =>
      apiRequest<Collection>('/api/collections', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    updateCollection: (id, data) =>
      apiRequest<Collection>(`/api/collections/${id}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    deleteCollection: (id) =>
      apiRequest<void>(`/api/collections/${id}`, {
        method: 'DELETE',
      }),
    listEnvironments: () => apiRequest<Environment[]>('/api/environments'),
    createEnvironment: (data) =>
      apiRequest<Environment>('/api/environments', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    updateEnvironment: (name, data) =>
      apiRequest<Environment>(`/api/environments/${name}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    deleteEnvironment: (name) =>
      apiRequest<void>(`/api/environments/${name}`, {
        method: 'DELETE',
      }),
    createRequest: (collectionId, data) =>
      apiRequest<Request>(`/api/collections/${collectionId}/requests`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    updateRequest: (collectionId, requestId, data) =>
      apiRequest<Request>(`/api/collections/${collectionId}/requests/${requestId}`, {
        method: 'PUT',
        body: JSON.stringify(data),
      }),
    deleteRequest: (collectionId, requestId) =>
      apiRequest<void>(`/api/collections/${collectionId}/requests/${requestId}`, {
        method: 'DELETE',
      }),
  };
}
