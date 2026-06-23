import { useQuery, useQueries, useMutation, useQueryClient, QueryClient } from 'react-query';
import { useEffect } from 'react';
import { 
  collectionsApi, 
  environmentsApi, 
  protoApi, 
  requestsApi, 
  runnerApi,
  ApiError,
  collectionProtobufApi
} from './api';
import { migrateCloudSecretsToLocal } from './environmentSecrets';
import { isGuestLocalMode } from './config';
import { 
  Collection, 
  Environment, 
  MessageType, 
  CreateCollectionRequest, 
  CreateRequestRequest, 
  UpdateRequestRequest, 
  RunRequest, 
  RunResponse,
  Request,
  RPCMethod,
  ProtoDependencyCheck,
} from './types';

/** Stable empty list — avoid new [] literals each render (useEffect dep churn). */
const EMPTY_RPC_METHODS: RPCMethod[] = [];

/** Invalidate and refetch all collection RPC method queries (sidebar icons + gRPC list). */
export async function refreshCollectionRPCMethods(queryClient: QueryClient) {
  await queryClient.invalidateQueries(['collectionRPCMethods']);
  await queryClient.refetchQueries(['collectionRPCMethods'], { active: true });
}

/** Refresh collection list (stats badges after proto register/delete). */
export async function refreshCollections(queryClient: QueryClient) {
  await queryClient.invalidateQueries('collections');
  await queryClient.refetchQueries('collections', { active: true });
}

// Collections
export const useCollections = (enabled: boolean = true) => {
  return useQuery<Collection[], ApiError>(
    'collections',
    async () => {
      try {
        return await collectionsApi.list();
      } catch (_error) {
        return [];
      }
    },
    { enabled }
  );
};

export const useCollection = (id: string) => {
  return useQuery<Collection, ApiError>(
    ['collection', id], 
    () => collectionsApi.get(id),
    { enabled: !!id }
  );
};

export const useCreateCollection = () => {
  const queryClient = useQueryClient();
  return useMutation<Collection, ApiError, CreateCollectionRequest>(
    collectionsApi.create,
    {
      onSuccess: () => {
        queryClient.invalidateQueries('collections');
      },
    }
  );
};

export const useUpdateCollection = () => {
  const queryClient = useQueryClient();
  return useMutation<Collection, ApiError, { id: string; data: Partial<Collection> }>(
    ({ id, data }) => collectionsApi.update(id, data),
    {
      onSuccess: (_, { id }) => {
        queryClient.invalidateQueries(['collection', id]);
        queryClient.invalidateQueries('collections');
      },
    }
  );
};

export const useDeleteCollection = () => {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, string>(
    collectionsApi.delete,
    {
      onSuccess: () => {
        queryClient.invalidateQueries('collections');
      },
    }
  );
};

// Requests
export const useCreateRequest = () => {
  const queryClient = useQueryClient();
  return useMutation<Request, ApiError, { collectionId: string; data: CreateRequestRequest }>(
    ({ collectionId, data }) => requestsApi.create(collectionId, data),
    {
      onSuccess: (_, { collectionId }) => {
        queryClient.invalidateQueries(['collection', collectionId]);
        queryClient.invalidateQueries('collections');
      },
    }
  );
};

export const useUpdateRequest = () => {
  const queryClient = useQueryClient();
  return useMutation<
    Request, 
    ApiError, 
    { collectionId: string; requestId: string; data: UpdateRequestRequest }
  >(
    ({ collectionId, requestId, data }) => requestsApi.update(collectionId, requestId, data),
    {
      onSuccess: (_, { collectionId }) => {
        queryClient.invalidateQueries(['collection', collectionId]);
        queryClient.invalidateQueries('collections');
      },
    }
  );
};

export const useDeleteRequest = () => {
  const queryClient = useQueryClient();
  return useMutation<
    void, 
    ApiError, 
    { collectionId: string; requestId: string }
  >(
    ({ collectionId, requestId }) => requestsApi.delete(collectionId, requestId),
    {
      onSuccess: (_, { collectionId }) => {
        queryClient.invalidateQueries(['collection', collectionId]);
        queryClient.invalidateQueries('collections');
      },
    }
  );
};

// Environments
export const useEnvironments = (enabled: boolean = true) => {
  return useQuery<Environment[], ApiError>('environments', environmentsApi.list, { enabled });
};

/** Lazy copy cloud secret values to local store (additive, idempotent). */
export function useMigrateEnvironmentSecrets(ownerSub: string, environments: Environment[]) {
  useEffect(() => {
    if (!ownerSub?.trim() || isGuestLocalMode() || environments.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const env of environments) {
        if (cancelled) return;
        try {
          await migrateCloudSecretsToLocal(ownerSub, env);
        } catch {
          // best-effort migration; cloud fallback remains available
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ownerSub, environments]);
}

export const useCreateEnvironment = () => {
  const queryClient = useQueryClient();
  return useMutation<Environment, ApiError, Environment>(
    environmentsApi.create,
    {
      onSuccess: () => {
        queryClient.invalidateQueries('environments');
      },
    }
  );
};

export const useUpdateEnvironment = () => {
  const queryClient = useQueryClient();
  return useMutation<Environment, ApiError, { name: string; data: Partial<Environment> }>(
    ({ name, data }) => environmentsApi.update(name, data),
    {
      onSuccess: () => {
        queryClient.invalidateQueries('environments');
      },
    }
  );
};

export const useDeleteEnvironment = () => {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, string>(
    environmentsApi.delete,
    {
      onSuccess: () => {
        queryClient.invalidateQueries('environments');
      },
    }
  );
};

// Protobuf Registry
export const useMessageTypes = (enabled: boolean = true) => {
  return useQuery<MessageType[], ApiError>('messageTypes', protoApi.listMessages, {
    staleTime: 0,
    cacheTime: 0,
    enabled,
  });
};

export const useRegisterProto = () => {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, { path: string; includePaths?: string[] }>(
    ({ path, includePaths }) => protoApi.register({ path, includePaths }),
    {
      onSuccess: () => {
        queryClient.invalidateQueries('messageTypes');
      },
    }
  );
};

// Hook to get message types for a specific collection (with precedence)
export const useCollectionMessageTypes = (collectionId: string | null) => {
  return useQuery({
    queryKey: ['collectionMessageTypes', collectionId],
    queryFn: async () => {
      if (!collectionId) return [];
      
      try {
        // Get parsed message types directly from the backend
        const collectionMessageTypes = await collectionProtobufApi.getMessageTypes(collectionId);
        
        // Convert to MessageType format
        const messageTypes: MessageType[] = collectionMessageTypes.map((fqn: string) => {
          const parts = fqn.split('.');
          const name = parts.pop() || '';
          const packageName = parts.join('.');
          
          return {
            fqName: fqn,
            package: packageName,
            name: name,
            description: `From collection protobufs`
          };
        });
        
        return messageTypes;
      } catch (error) {
        console.error('Failed to fetch collection message types:', error);
        return [];
      }
    },
    enabled: !!collectionId,
    staleTime: 5 * 60 * 1000, // 5 minutes
  });
};

// RPC Methods from proto files (single collection)
export const useCollectionRPCMethods = (collectionId: string | null | undefined) => {
  const query = useQuery<RPCMethod[], ApiError>(
    ['collectionRPCMethods', collectionId],
    async () => {
      if (!collectionId) return [];
      return await collectionProtobufApi.listRPCMethods(collectionId);
    },
    {
      enabled: !!collectionId,
      staleTime: 30_000,
      retry: false,
      refetchOnWindowFocus: false,
    }
  );

  // Treat errors as settled loads with an empty list so callers don't stay in "loading" forever.
  const data: RPCMethod[] | undefined = !collectionId
    ? EMPTY_RPC_METHODS
    : query.isLoading && !query.isFetched
      ? undefined
      : query.isError
        ? EMPTY_RPC_METHODS
        : (query.data ?? EMPTY_RPC_METHODS);

  const protoDependencyCheck =
    query.isError && query.error instanceof ApiError ? query.error.dependencyCheck : undefined;

  return { ...query, data, protoDependencyCheck };
};

export type CollectionsRPCMethodsResult = {
  methodsByCollectionId: Record<string, RPCMethod[]>;
  protoIssuesByCollectionId: Record<string, ProtoDependencyCheck | undefined>;
};

// RPC methods for multiple collections. Returns methods map and proto compile issues map.
export const useCollectionsRPCMethods = (collectionIds: string[]): CollectionsRPCMethodsResult => {
  const results = useQueries(
    collectionIds.map((id) => ({
      queryKey: ['collectionRPCMethods', id],
      queryFn: async () => collectionProtobufApi.listRPCMethods(id),
      enabled: !!id,
      staleTime: 30_000,
      retry: false,
      refetchOnWindowFocus: false,
    }))
  );
  const methodsByCollectionId: Record<string, RPCMethod[]> = {};
  const protoIssuesByCollectionId: Record<string, ProtoDependencyCheck | undefined> = {};
  collectionIds.forEach((id, i) => {
    const result = results[i];
    if (result?.isLoading && !result.isFetched) return;
    if (result?.isError && result.error instanceof ApiError) {
      methodsByCollectionId[id] = EMPTY_RPC_METHODS;
      if (result.error.dependencyCheck && result.error.dependencyCheck.ok === false) {
        protoIssuesByCollectionId[id] = result.error.dependencyCheck;
      }
      return;
    }
    methodsByCollectionId[id] = result?.data ?? EMPTY_RPC_METHODS;
  });
  return { methodsByCollectionId, protoIssuesByCollectionId };
};

// Request Runner
export const useRunRequest = () => {
  return useMutation<RunResponse, ApiError, RunRequest>(runnerApi.run);
};

// Collection protobufs (lists; not message types)
export const useCollectionProtobufs = (collectionId: string | null) => {
  return useQuery<{ collection: any[]; global: any[] }, ApiError>(
    ['collectionProtobufs', collectionId],
    async () => {
      if (!collectionId) return { collection: [], global: [] };
      const [col, glob] = await Promise.all([
        collectionProtobufApi.listForCollection(collectionId),
        collectionProtobufApi.listGlobal(),
      ]);
      return {
        collection: (col.collection ?? []),
        global: (glob.global ?? []),
      };
    },
    { enabled: !!collectionId }
  );
};

// Global protobufs count (for current user)
export const useGlobalProtobufsCount = () => {
  return useQuery<number, ApiError>(
    'globalProtosCount',
    async () => {
      const res = await collectionProtobufApi.listGlobal({ limit: 1 });
      const global = (res as any)?.global || [];
      return Array.isArray(global) ? global.length : 0;
    },
    { staleTime: 30_000, cacheTime: 60_000 }
  );
};
