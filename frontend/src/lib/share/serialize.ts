import type { Collection, Environment, Request } from '../types';
import type { ProtoFolderHint, ShareCollection, ShareEnvironment, ShareRequest } from './types';

const REQUEST_FIELDS = [
  'name',
  'method',
  'url',
  'grpcFullMethod',
  'httpBodyMode',
  'rawJsonBody',
  'body',
  'headers',
  'protoMessage',
  'responseType',
  'errorResponseType',
  'timeoutSeconds',
  'methodType',
] as const;

export function serializeRequest(req: Partial<Request> | Record<string, unknown>): ShareRequest {
  const src = req as Record<string, unknown>;
  const out: ShareRequest = {
    name: String(src.name || 'Request'),
    method: String(src.method || 'GET'),
    url: String(src.url || ''),
  };
  for (const field of REQUEST_FIELDS) {
    if (field === 'name' || field === 'method' || field === 'url') continue;
    if (src[field] === undefined || src[field] === null) continue;
    (out as Record<string, unknown>)[field] = src[field];
  }
  // Never copy id, timestamps, lastResponse, etc.
  return out;
}

export function serializeCollectionMeta(input: {
  collection: Collection;
  exportedAt: string;
  protoFolderHints?: ProtoFolderHint[];
  variables?: Record<string, string>;
  secretKeys?: string[];
  variableMeta?: Record<string, { isSecret?: boolean }>;
}): Omit<ShareCollection, 'requests' | 'collectionProtos' | 'usedGlobalProtoPaths' | 'slug'> {
  const variableMeta: Record<string, { isSecret: boolean }> = {};
  for (const [k, v] of Object.entries(input.variableMeta || {})) {
    if (v && typeof v.isSecret === 'boolean') variableMeta[k] = { isSecret: v.isSecret };
  }
  return {
    name: input.collection.name,
    description: input.collection.description || undefined,
    variables: input.variables,
    secretKeys: input.secretKeys?.length ? [...input.secretKeys] : undefined,
    variableMeta: Object.keys(variableMeta).length ? variableMeta : undefined,
    sourceId: input.collection.id,
    exportedAt: input.exportedAt,
    protoFolderHints: input.protoFolderHints?.length ? input.protoFolderHints : undefined,
  };
}

export function serializeEnvironment(env: Environment): ShareEnvironment {
  const variableMeta: Record<string, { isSecret: boolean }> = {};
  for (const [k, v] of Object.entries(env.variableMeta || {})) {
    if (v && typeof v.isSecret === 'boolean') {
      variableMeta[k] = { isSecret: v.isSecret };
    }
  }
  return {
    name: env.name,
    variables: { ...(env.variables || {}) },
    secretKeys: env.secretKeys?.length ? [...env.secretKeys] : undefined,
    variableMeta: Object.keys(variableMeta).length ? variableMeta : undefined,
  };
}

/** Read only allowed request fields from a parsed YAML object. */
export function readRequestFields(raw: unknown): ShareRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const name = String(src.name || '').trim();
  if (!name) return null;
  const out: ShareRequest = {
    name,
    method: String(src.method || 'GET'),
    url: String(src.url || ''),
  };
  for (const field of REQUEST_FIELDS) {
    if (field === 'name' || field === 'method' || field === 'url') continue;
    if (src[field] === undefined || src[field] === null) continue;
    (out as Record<string, unknown>)[field] = src[field];
  }
  return out;
}

export function readCollectionFields(raw: unknown): {
  name: string;
  description?: string;
  variables?: Record<string, string>;
  secretKeys?: string[];
  variableMeta?: Record<string, { isSecret: boolean }>;
  sourceId: string;
  exportedAt: string;
  protoFolderHints?: ProtoFolderHint[];
  usedGlobalProtoPaths?: string[];
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const name = String(src.name || '').trim();
  const sourceId = String(src.sourceId || '').trim();
  if (!name || !sourceId) return null;
  const variables =
    src.variables && typeof src.variables === 'object' && !Array.isArray(src.variables)
      ? Object.fromEntries(
          Object.entries(src.variables as Record<string, unknown>).map(([k, v]) => [
            k,
            v == null ? '' : String(v),
          ]),
        )
      : undefined;
  let protoFolderHints: ProtoFolderHint[] | undefined;
  if (Array.isArray(src.protoFolderHints)) {
    protoFolderHints = src.protoFolderHints
      .filter((h): h is Record<string, unknown> => !!h && typeof h === 'object')
      .map((h) => ({
        folderName: String(h.folderName || '').trim(),
        ...(h.gitRemote ? { gitRemote: String(h.gitRemote) } : {}),
      }))
      .filter((h) => h.folderName);
  }
  const usedGlobalProtoPaths = Array.isArray(src.usedGlobalProtoPaths)
    ? src.usedGlobalProtoPaths.map((p) => String(p)).filter(Boolean)
    : undefined;
  const secretKeys = Array.isArray(src.secretKeys)
    ? src.secretKeys.map((k) => String(k)).filter(Boolean)
    : undefined;
  const variableMeta: Record<string, { isSecret: boolean }> = {};
  if (src.variableMeta && typeof src.variableMeta === 'object' && !Array.isArray(src.variableMeta)) {
    for (const [k, v] of Object.entries(src.variableMeta as Record<string, unknown>)) {
      if (v && typeof v === 'object' && 'isSecret' in (v as object)) {
        variableMeta[k] = { isSecret: !!(v as { isSecret?: boolean }).isSecret };
      }
    }
  }
  return {
    name,
    description: src.description ? String(src.description) : undefined,
    variables,
    secretKeys,
    variableMeta: Object.keys(variableMeta).length ? variableMeta : undefined,
    sourceId,
    exportedAt: String(src.exportedAt || ''),
    protoFolderHints,
    usedGlobalProtoPaths,
  };
}

export function readEnvironmentFields(raw: unknown): ShareEnvironment | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const name = String(src.name || '').trim();
  if (!name) return null;
  const variables: Record<string, string> = {};
  if (src.variables && typeof src.variables === 'object' && !Array.isArray(src.variables)) {
    for (const [k, v] of Object.entries(src.variables as Record<string, unknown>)) {
      variables[k] = v == null ? '' : String(v);
    }
  }
  const secretKeys = Array.isArray(src.secretKeys)
    ? src.secretKeys.map((k) => String(k)).filter(Boolean)
    : undefined;
  const variableMeta: Record<string, { isSecret: boolean }> = {};
  if (src.variableMeta && typeof src.variableMeta === 'object' && !Array.isArray(src.variableMeta)) {
    for (const [k, v] of Object.entries(src.variableMeta as Record<string, unknown>)) {
      if (v && typeof v === 'object' && 'isSecret' in (v as object)) {
        variableMeta[k] = { isSecret: !!(v as { isSecret?: boolean }).isSecret };
      }
    }
  }
  return {
    name,
    variables,
    secretKeys,
    variableMeta: Object.keys(variableMeta).length ? variableMeta : undefined,
  };
}

export function slugifyName(name: string): string {
  return String(name || 'collection')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'collection';
}
