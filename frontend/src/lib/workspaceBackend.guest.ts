import { ApiError } from './apiRequest';
import {
  clearGuestEnvironments,
  guestEnvironmentsMigrated,
  readGuestEnvironments,
  writeGuestEnvironments,
} from './guestEnvironments';
import type {
  Collection,
  CreateCollectionRequest,
  CreateRequestRequest,
  Environment,
  Request,
  UpdateRequestRequest,
} from './types';
import type { WorkspaceBackend } from './workspaceBackend';

type GuestDh = {
  ensureGuestWorkspace?: () => Promise<{ installId: string; collections?: Record<string, unknown>[] }>;
  listGuestCollections?: () => Promise<Record<string, unknown>[]>;
  saveGuestCollection?: (collection: Record<string, unknown>) => Promise<Record<string, unknown>>;
  deleteGuestCollection?: (collectionId: string) => Promise<{ ok: boolean }>;
  writeGuestRequest?: (payload: { collectionId: string; request: Record<string, unknown> }) => Promise<{ ok: boolean }>;
  deleteGuestRequest?: (payload: { collectionId: string; requestId: string }) => Promise<{ ok: boolean }>;
  listGuestEnvironments?: () => Promise<Environment[]>;
  saveGuestEnvironment?: (env: {
    name: string;
    variables?: Record<string, string>;
    secretKeys?: string[];
    variableMeta?: Record<string, { isSecret?: boolean }>;
  }) => Promise<unknown>;
  deleteGuestEnvironment?: (name: string) => Promise<{ ok: boolean }>;
};

function getDh(): GuestDh {
  return (window as Window & { dh?: GuestDh }).dh ?? {};
}

/** Disk-only guest fields that must survive map→save so sample seed is not re-written. */
type GuestDiskCollection = Collection & {
  version?: number;
  sampleSeedVersion?: number;
  demoEndpointPending?: boolean;
};

function mapLocalCollection(file: Record<string, unknown>): GuestDiskCollection {
  const stats = file.stats
    ? {
        httpRequestCount: Number((file.stats as Record<string, unknown>).httpRequestCount ?? 0),
        rpcMethodCount: Number((file.stats as Record<string, unknown>).rpcMethodCount ?? 0),
        itemCount: Number((file.stats as Record<string, unknown>).itemCount ?? 0),
        protosReady: Boolean((file.stats as Record<string, unknown>).protosReady ?? true),
      }
    : undefined;
  const rawId = typeof file.id === 'string' ? file.id.trim() : '';
  const mapped: GuestDiskCollection = {
    // Prefer a real id. If disk metadata omitted id (legacy buggy import),
    // keep the historical "undefined" sentinel so delete can still target the
    // single orphan folder; desktop list/read now self-heals missing ids.
    id: rawId || (file.id == null ? 'undefined' : String(file.id)),
    name: String(file.name),
    description: file.description as string | undefined,
    isSample: Boolean(file.isSample),
    protoRoots: Array.isArray(file.protoRoots) ? (file.protoRoots as string[]) : [],
    variables: file.variables as Record<string, string> | undefined,
    requests: (file.requests || []) as Request[],
    stats,
    importedFrom: file.importedFrom as Collection['importedFrom'],
    bundledProtos: Array.isArray(file.bundledProtos) ? (file.bundledProtos as string[]) : undefined,
    createdAt: String(file.createdAt || new Date().toISOString()),
    updatedAt: String(file.updatedAt || new Date().toISOString()),
  };
  if (file.version !== undefined) {
    mapped.version = Number(file.version);
  }
  if (file.sampleSeedVersion !== undefined) {
    mapped.sampleSeedVersion = Number(file.sampleSeedVersion);
  }
  if (file.demoEndpointPending !== undefined) {
    mapped.demoEndpointPending = Boolean(file.demoEndpointPending);
  }
  return mapped;
}

async function guestWorkspaceBootstrap() {
  const dh = getDh();
  if (!dh.ensureGuestWorkspace) {
    throw new ApiError(503, 'Guest workspace is unavailable');
  }
  return dh.ensureGuestWorkspace();
}

async function listGuestCollectionRows(): Promise<Record<string, unknown>[]> {
  const dh = getDh();
  if (dh.listGuestCollections) {
    return (await dh.listGuestCollections()) || [];
  }
  const boot = await guestWorkspaceBootstrap();
  return (boot.collections || []) as Record<string, unknown>[];
}

async function saveGuestCollection(
  collection: Collection | Record<string, unknown>,
): Promise<Collection> {
  const dh = getDh();
  if (!dh.saveGuestCollection) {
    throw new ApiError(503, 'Guest workspace is unavailable');
  }
  const saved = await dh.saveGuestCollection(collection as Record<string, unknown>);
  return mapLocalCollection(saved);
}

async function getGuestCollectionDoc(id: string): Promise<Record<string, unknown>> {
  const rows = await listGuestCollectionRows();
  const found = rows.find((c) => c.id === id);
  if (!found) {
    throw new ApiError(404, 'collection not found');
  }
  return found;
}

async function getGuestCollection(id: string): Promise<GuestDiskCollection> {
  return mapLocalCollection(await getGuestCollectionDoc(id));
}

function buildRequestFromCreate(data: CreateRequestRequest, requestId: string): Request {
  const now = new Date().toISOString();
  return {
    id: requestId,
    name: data.name,
    method: data.method,
    url: data.url,
    ...(data.httpBodyMode ? { httpBodyMode: data.httpBodyMode } : {}),
    ...(data.rawJsonBody !== undefined ? { rawJsonBody: data.rawJsonBody } : {}),
    ...(data.protoMessage ? { protoMessage: data.protoMessage } : {}),
    ...(data.responseType ? { responseType: data.responseType } : {}),
    ...(data.errorResponseType ? { errorResponseType: data.errorResponseType } : {}),
    headers: data.headers || [],
    body: data.body || [],
    ...(data.timeoutSeconds !== undefined ? { timeoutSeconds: data.timeoutSeconds } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

function mergeRequestUpdate(existing: Request, data: UpdateRequestRequest): Request {
  const now = new Date().toISOString();
  const { httpBodyMode, headers, body, ...rest } = data;
  const updated: Request = {
    ...existing,
    ...rest,
    id: existing.id,
    headers: headers ?? existing.headers,
    body: body ?? existing.body,
    updatedAt: now,
  };
  if (httpBodyMode === '') {
    delete updated.httpBodyMode;
  } else if (httpBodyMode !== undefined) {
    updated.httpBodyMode = httpBodyMode;
  }
  return updated;
}

export function createGuestWorkspaceBackend(): WorkspaceBackend {
  return {
    kind: 'guest',

    listCollections: async () => {
      const rows = await listGuestCollectionRows();
      return rows.map((c) => mapLocalCollection(c));
    },

    getCollection: getGuestCollection,

    createCollection: async (data: CreateCollectionRequest) => {
      const now = new Date().toISOString();
      const collection = mapLocalCollection({
        version: 1,
        id: crypto.randomUUID(),
        name: data.name,
        description: data.description,
        protoRoots: data.protoRoots || [],
        variables: data.variables,
        requests: [],
        importedFrom: data.importedFrom
          ? { ...data.importedFrom, trustedHosts: data.importedFrom.trustedHosts || [] }
          : undefined,
        createdAt: now,
        updatedAt: now,
      });
      return saveGuestCollection(collection);
    },

    updateCollection: async (id: string, data: Partial<Collection>) => {
      const doc = await getGuestCollectionDoc(id);
      const current = mapLocalCollection(doc);
      // Spread raw doc first so disk-only seed fields survive Partial<Collection> updates.
      return saveGuestCollection({ ...doc, ...current, ...data, id: current.id });
    },

    deleteCollection: async (id: string) => {
      const dh = getDh();
      if (!dh.deleteGuestCollection) {
        throw new ApiError(503, 'Guest workspace is unavailable');
      }
      await dh.deleteGuestCollection(id);
    },

    listEnvironments: async () => {
      const dh = getDh();
      if (dh.listGuestEnvironments && dh.saveGuestEnvironment) {
        const fileEnvs = await dh.listGuestEnvironments();
        if (fileEnvs.length > 0) return fileEnvs;
        // One-time migrate localStorage envs into env files. The
        // completion marker (and clearing the legacy copy) keeps this
        // from re-running — and resurrecting deleted envs — after the
        // user deletes their last environment.
        const boot = await guestWorkspaceBootstrap();
        if (guestEnvironmentsMigrated(boot.installId)) return [];
        const legacy = readGuestEnvironments(boot.installId);
        for (const env of legacy) {
          await dh.saveGuestEnvironment({
            name: env.name,
            variables: env.variables,
            secretKeys: env.secretKeys,
            variableMeta: env.variableMeta,
          });
        }
        clearGuestEnvironments(boot.installId);
        return legacy;
      }
      const boot = await guestWorkspaceBootstrap();
      return readGuestEnvironments(boot.installId);
    },

    createEnvironment: async (data: Omit<Environment, 'name'> & { name: string }) => {
      const created: Environment = {
        name: data.name,
        variables: data.variables || {},
        secretKeys: data.secretKeys,
        variableMeta: data.variableMeta,
      };
      const dh = getDh();
      if (dh.listGuestEnvironments && dh.saveGuestEnvironment) {
        const envs = await dh.listGuestEnvironments();
        if (envs.some((e) => e.name === data.name)) {
          throw new ApiError(409, 'environment already exists');
        }
        await dh.saveGuestEnvironment({
          name: created.name,
          variables: created.variables,
          secretKeys: created.secretKeys,
          variableMeta: created.variableMeta,
        });
        return created;
      }
      const boot = await guestWorkspaceBootstrap();
      const envs = readGuestEnvironments(boot.installId);
      if (envs.some((e) => e.name === data.name)) {
        throw new ApiError(409, 'environment already exists');
      }
      writeGuestEnvironments(boot.installId, [...envs, created]);
      return created;
    },

    updateEnvironment: async (name: string, data: Partial<Environment>) => {
      const dh = getDh();
      if (dh.listGuestEnvironments && dh.saveGuestEnvironment && dh.deleteGuestEnvironment) {
        const envs = await dh.listGuestEnvironments();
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
        // Save the new name first: if the write fails (or the name is
        // invalid), the original environment must survive the rename.
        await dh.saveGuestEnvironment({
          name: updated.name,
          variables: updated.variables,
          secretKeys: updated.secretKeys,
          variableMeta: updated.variableMeta,
        });
        if (nextName !== name) await dh.deleteGuestEnvironment(name);
        return updated;
      }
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
    },

    deleteEnvironment: async (name: string) => {
      const dh = getDh();
      if (dh.deleteGuestEnvironment) {
        await dh.deleteGuestEnvironment(name);
        return;
      }
      const boot = await guestWorkspaceBootstrap();
      writeGuestEnvironments(
        boot.installId,
        readGuestEnvironments(boot.installId).filter((e) => e.name !== name),
      );
    },

    createRequest: async (collectionId: string, data: CreateRequestRequest) => {
      const requestId = crypto.randomUUID();
      const newRequest = buildRequestFromCreate(data, requestId);
      const dh = getDh();
      if (dh.writeGuestRequest) {
        await dh.writeGuestRequest({ collectionId, request: newRequest as unknown as Record<string, unknown> });
        return newRequest;
      }
      const doc = await getGuestCollectionDoc(collectionId);
      const current = mapLocalCollection(doc);
      const saved = await saveGuestCollection({
        ...doc,
        requests: [...(current.requests || []), newRequest],
      });
      const savedReq = saved.requests.find((r) => r.id === requestId);
      if (!savedReq) {
        throw new ApiError(500, 'failed to create request');
      }
      return savedReq;
    },

    updateRequest: async (
      collectionId: string,
      requestId: string,
      data: UpdateRequestRequest,
    ) => {
      const doc = await getGuestCollectionDoc(collectionId);
      const current = mapLocalCollection(doc);
      const requests = [...(current.requests || [])];
      const idx = requests.findIndex((r) => r.id === requestId);
      if (idx < 0) {
        throw new ApiError(404, 'request not found');
      }
      requests[idx] = mergeRequestUpdate(requests[idx], data);
      const dh = getDh();
      if (dh.writeGuestRequest) {
        await dh.writeGuestRequest({ collectionId, request: requests[idx] as unknown as Record<string, unknown> });
        return requests[idx];
      }
      const saved = await saveGuestCollection({ ...doc, requests });
      const savedReq = saved.requests.find((r) => r.id === requestId);
      if (!savedReq) {
        throw new ApiError(500, 'failed to update request');
      }
      return savedReq;
    },

    deleteRequest: async (collectionId: string, requestId: string) => {
      const dh = getDh();
      if (dh.deleteGuestRequest) {
        await dh.deleteGuestRequest({ collectionId, requestId });
        return;
      }
      const doc = await getGuestCollectionDoc(collectionId);
      const current = mapLocalCollection(doc);
      const requests = (current.requests || []).filter((r) => r.id !== requestId);
      if (requests.length === (current.requests || []).length) {
        throw new ApiError(404, 'request not found');
      }
      await saveGuestCollection({ ...doc, requests });
    },
  };
}
