import type { WorkspaceBackend } from './workspaceBackend';

const notImplemented = async (): Promise<never> => {
  throw new Error('not implemented');
};

export function createCloudWorkspaceBackend(): WorkspaceBackend {
  return {
    kind: 'cloud',
    listCollections: notImplemented,
    getCollection: notImplemented,
    createCollection: notImplemented,
    updateCollection: notImplemented,
    deleteCollection: notImplemented,
    listEnvironments: notImplemented,
    createEnvironment: notImplemented,
    updateEnvironment: notImplemented,
    deleteEnvironment: notImplemented,
    createRequest: notImplemented,
    updateRequest: notImplemented,
    deleteRequest: notImplemented,
  };
}
