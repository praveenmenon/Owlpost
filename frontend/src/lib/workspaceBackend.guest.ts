import type { WorkspaceBackend } from './workspaceBackend';

const notImplemented = async (): Promise<never> => {
  throw new Error('not implemented');
};

export function createGuestWorkspaceBackend(): WorkspaceBackend {
  return {
    kind: 'guest',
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
