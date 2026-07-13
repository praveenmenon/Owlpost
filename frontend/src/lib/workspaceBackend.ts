import { isGuestLocalMode } from './config';
import type {
  Collection,
  CreateCollectionRequest,
  CreateRequestRequest,
  Environment,
  Request,
  UpdateRequestRequest,
} from './types';
import { createCloudWorkspaceBackend } from './workspaceBackend.cloud';
import { createGuestWorkspaceBackend } from './workspaceBackend.guest';

export type WorkspaceBackend = {
  readonly kind: 'guest' | 'cloud';
  listCollections(): Promise<Collection[]>;
  getCollection(id: string): Promise<Collection>;
  createCollection(data: CreateCollectionRequest): Promise<Collection>;
  updateCollection(id: string, data: Partial<Collection>): Promise<Collection>;
  deleteCollection(id: string): Promise<void>;
  listEnvironments(): Promise<Environment[]>;
  createEnvironment(data: Omit<Environment, 'name'> & { name: string }): Promise<Environment>;
  updateEnvironment(name: string, data: Partial<Environment>): Promise<Environment>;
  deleteEnvironment(name: string): Promise<void>;
  createRequest(collectionId: string, data: CreateRequestRequest): Promise<Request>;
  updateRequest(
    collectionId: string,
    requestId: string,
    data: UpdateRequestRequest,
  ): Promise<Request>;
  deleteRequest(collectionId: string, requestId: string): Promise<void>;
};

export function resolveWorkspaceBackend(): WorkspaceBackend {
  if (isGuestLocalMode()) return createGuestWorkspaceBackend();
  return createCloudWorkspaceBackend();
}
