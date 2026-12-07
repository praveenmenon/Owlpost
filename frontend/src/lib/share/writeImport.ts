import { collectionsApi, saveRequest, collectionProtobufApi, environmentsApi } from '../api';
import { isGuestLocalMode } from '../config';
import { writeGuestCollectionWithRequests } from '../guestBulkWrite';
import { withImportedSuffix } from '../naming';
import { createEnvironmentWithSecrets } from '../persistEnvironment';
import type { Collection, Environment, Request } from '../types';
import type { ShareBundle, ShareCollection, ShareEnvironment } from './types';
import { matchesSensitiveName, looksLikeCredentialValue } from './sensitive';

export type ImportWriteOptions = {
  bundle: ShareBundle;
  /** Environment names from the zip the user ticked */
  selectedEnvironmentNames: string[];
  existingCollections: Collection[];
  existingEnvironments: Environment[];
  ownerSub: string;
  /** Guest: skip writing a global proto copy when identical content exists */
  guestIdenticalGlobals?: Set<string>;
  /**
   * Retry path: skip collection writes and only process selected environments.
   * Caller must pass a fresh `existingEnvironments` list.
   */
  environmentsOnly?: boolean;
};

export type ImportWriteResult = {
  collections: Collection[];
  environmentErrors: { name: string; error: string }[];
  warnings: string[];
};

function sanitizeEnvName(name: string): string {
  let safe = String(name || '').trim() || 'environment';
  safe = safe.replace(/[/\\]/g, '_').replace(/\.\./g, '_');
  if (safe.endsWith('.local')) safe = safe.slice(0, -('.local'.length)) + '_local';
  return safe || 'environment';
}

function shareRequestToRequest(req: ShareCollection['requests'][number], id: string): Request {
  return {
    id,
    name: req.name,
    method: req.method,
    url: req.url,
    ...(req.grpcFullMethod ? { grpcFullMethod: req.grpcFullMethod } : {}),
    ...(req.httpBodyMode ? { httpBodyMode: req.httpBodyMode as Request['httpBodyMode'] } : {}),
    ...(req.rawJsonBody !== undefined ? { rawJsonBody: req.rawJsonBody } : {}),
    headers: (req.headers || []).map((h) => ({ key: h.key, value: h.value })),
    body: (req.body || []).map((b) => ({ path: b.path, value: b.value })),
    ...(req.protoMessage ? { protoMessage: req.protoMessage } : {}),
    ...(req.responseType ? { responseType: req.responseType } : {}),
    ...(req.errorResponseType ? { errorResponseType: req.errorResponseType } : {}),
    ...(req.timeoutSeconds !== undefined ? { timeoutSeconds: req.timeoutSeconds } : {}),
    ...(req.methodType ? { methodType: req.methodType } : {}),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as Request;
}

async function deleteCollectionSafe(id: string, errors: string[]): Promise<void> {
  try {
    if (isGuestLocalMode()) {
      const dh = (window as unknown as { dh?: { deleteGuestCollection?: (id: string) => Promise<unknown> } }).dh;
      if (dh?.deleteGuestCollection) {
        await dh.deleteGuestCollection(id);
        return;
      }
    }
    await collectionsApi.delete(id);
  } catch (e) {
    errors.push(`could not remove partial collection ${id}: ${e instanceof Error ? e.message : e}`);
  }
}

async function writeGuestCollection(
  col: ShareCollection,
  name: string,
  bundledProtos: string[],
  identicalGlobals: Set<string>,
): Promise<Collection> {
  const requests = col.requests.map((r) =>
    shareRequestToRequest(r, crypto.randomUUID()),
  );
  // Import bypasses workspaceBackend.createCollection, so mint an id here —
  // writeGuestProtos with scope "collection" requires collectionId.
  const collectionId = crypto.randomUUID();
  const now = new Date().toISOString();
  const saved = await writeGuestCollectionWithRequests(
    {
      id: collectionId,
      name,
      description: col.description,
      variables: col.variables,
      protoRoots: [],
      importedFrom: {
        sourceId: col.sourceId,
        exportedAt: col.exportedAt,
        trustedHosts: [],
      },
      bundledProtos,
      createdAt: now,
      updatedAt: now,
    } as Partial<Collection> & { name: string; importedFrom?: unknown; bundledProtos?: string[] },
    requests,
  );

  const dh = (window as unknown as {
    dh?: {
      writeGuestProtos?: (payload: {
        scope: 'global' | 'collection';
        collectionId?: string;
        files: Record<string, string>;
      }) => Promise<unknown>;
    };
  }).dh;

  const files: Record<string, string> = { ...(col.collectionProtos || {}) };
  void identicalGlobals;

  const id = String(saved.id || collectionId).trim();
  if (!id) {
    throw new Error('Guest collection save returned no id');
  }

  if (dh?.writeGuestProtos && Object.keys(files).length > 0) {
    try {
      await dh.writeGuestProtos({
        scope: 'collection',
        collectionId: id,
        files,
      });
    } catch (e) {
      const cleanup: string[] = [];
      await deleteCollectionSafe(id, cleanup);
      const extra = cleanup.length ? ` (${cleanup.join('; ')})` : '';
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`${msg}${extra}`);
    }
  }

  return { ...saved, id };
}

/**
 * Attach global protos that should be copied into the collection onto collectionProtos.
 */
export function mergeBundledGlobals(
  col: ShareCollection,
  globalProtos: Record<string, string>,
  identicalGlobals: Set<string>,
): { collection: ShareCollection; bundledProtos: string[] } {
  const collectionProtos = { ...(col.collectionProtos || {}) };
  const bundledProtos: string[] = [];
  const used = col.usedGlobalProtoPaths || Object.keys(globalProtos);
  for (const path of used) {
    const content = globalProtos[path];
    if (content === undefined) continue;
    if (identicalGlobals.has(path)) continue;
    if (collectionProtos[path] === undefined) {
      collectionProtos[path] = content;
      bundledProtos.push(path);
    }
  }
  // Also record collection's own uploaded protos as bundled? Plan: bundledProtos
  // are the copied globals. Collection copies are just collection protos.
  return {
    collection: { ...col, collectionProtos },
    bundledProtos,
  };
}

async function writeCloudCollection(
  col: ShareCollection,
  name: string,
  globalProtos: Record<string, string>,
  identicalGlobals: Set<string>,
): Promise<Collection> {
  const created = await collectionsApi.create({
    name,
    description: col.description,
    // variables not persisted on cloud
    importedFrom: {
      sourceId: col.sourceId,
      exportedAt: col.exportedAt,
    },
  } as Parameters<typeof collectionsApi.create>[0] & {
    importedFrom?: { sourceId: string; exportedAt: string };
  });

  try {
    for (const req of col.requests) {
      await saveRequest({
        collection: { id: created.id },
        request: {
          name: req.name,
          verb: req.method,
          url: req.url,
          grpcFullMethod: req.grpcFullMethod,
          httpBodyMode: req.httpBodyMode as 'json' | 'protobuf' | 'none' | undefined,
          rawJsonBody: req.rawJsonBody,
          headers: Object.fromEntries((req.headers || []).map((h) => [h.key, h.value])),
          bodyModel: Object.fromEntries((req.body || []).map((b) => [b.path, b.value])),
          protoMessageFqmn: req.protoMessage,
          responseMessageFqmn: req.responseType,
          errorResponseMessageFqmn: req.errorResponseType,
          timeoutMs: req.timeoutSeconds ? req.timeoutSeconds * 1000 : undefined,
        },
      } as Parameters<typeof saveRequest>[0]);
    }

    const { collection: withGlobals, bundledProtos: _bp } = mergeBundledGlobals(
      col,
      globalProtos,
      identicalGlobals,
    );
    for (const [path, content] of Object.entries(withGlobals.collectionProtos || {})) {
      await collectionProtobufApi.register({
        name: path,
        content,
        scope: 'collection',
        collectionId: created.id,
      });
    }
  } catch (e) {
    await collectionsApi.delete(created.id).catch(() => undefined);
    throw e;
  }

  return created;
}

export function findEnvCaseInsensitive(
  existing: Environment[],
  name: string,
): Environment | undefined {
  const lower = name.trim().toLowerCase();
  return existing.find((e) => e.name.trim().toLowerCase() === lower);
}

async function writeEnvironment(
  payload: Environment,
  opts: { ownerSub: string; existingName?: string },
): Promise<void> {
  if (opts.existingName) {
    await environmentsApi.update(opts.existingName, payload);
    return;
  }
  if (isGuestLocalMode()) {
    await environmentsApi.create(payload);
    return;
  }
  await createEnvironmentWithSecrets(opts.ownerSub, payload);
}

/** True if `record` already has `key` under any casing. */
export function hasKeyCaseInsensitive(
  record: Record<string, unknown> | undefined,
  key: string,
): boolean {
  const lower = key.toLowerCase();
  return Object.keys(record || {}).some((k) => k.toLowerCase() === lower);
}

function hasSecretKeyCaseInsensitive(secretKeys: Iterable<string>, key: string): boolean {
  const lower = key.toLowerCase();
  for (const k of secretKeys) {
    if (k.toLowerCase() === lower) return true;
  }
  return false;
}

function mergeEnvironmentKeys(
  existing: Environment,
  incoming: ShareEnvironment,
): Environment {
  const variables = { ...(existing.variables || {}) };
  const secretKeys = new Set(existing.secretKeys || []);
  const variableMeta = { ...(existing.variableMeta || {}) };

  for (const [k, meta] of Object.entries(incoming.variableMeta || {})) {
    // An existing local value keeps its classification. Incoming secret
    // metadata must not turn it into a secret and wipe it on save.
    if (hasKeyCaseInsensitive(variables, k) || hasKeyCaseInsensitive(variableMeta, k)) continue;
    variableMeta[k] = { isSecret: !!meta.isSecret };
  }
  for (const k of incoming.secretKeys || []) {
    if (hasKeyCaseInsensitive(variables, k)) continue;
    if (!hasSecretKeyCaseInsensitive(secretKeys, k)) secretKeys.add(k);
  }

  for (const [k, v] of Object.entries(incoming.variables || {})) {
    // Match preview: existing keys compared case-insensitively — do not add a duplicate.
    if (hasKeyCaseInsensitive(variables, k)) continue;
    const metaSecret = Object.entries(variableMeta).some(
      ([mk, meta]) => mk.toLowerCase() === k.toLowerCase() && meta?.isSecret === true,
    );
    const explicitClear = hasKeyCaseInsensitive(variableMeta, k) && !metaSecret && !hasSecretKeyCaseInsensitive(secretKeys, k);
    const looksSecret = explicitClear
      ? looksLikeCredentialValue(v)
      : hasSecretKeyCaseInsensitive(secretKeys, k) ||
        metaSecret ||
        matchesSensitiveName(k) ||
        looksLikeCredentialValue(v);
    if (looksSecret) {
      if (!hasSecretKeyCaseInsensitive(secretKeys, k)) secretKeys.add(k);
      if (!hasKeyCaseInsensitive(variableMeta, k)) variableMeta[k] = { isSecret: true };
      variables[k] = '';
    } else {
      variables[k] = v;
    }
  }

  return {
    name: existing.name,
    variables,
    secretKeys: [...secretKeys],
    variableMeta,
  };
}

async function writeSelectedEnvironments(
  opts: ImportWriteOptions,
  selected: Set<string>,
): Promise<{ name: string; error: string }[]> {
  const environmentErrors: { name: string; error: string }[] = [];
  const workingEnvs = [...opts.existingEnvironments];

  for (const env of opts.bundle.environments) {
    if (!selected.has(env.name.trim().toLowerCase())) continue;
    const cleanName = sanitizeEnvName(env.name);
    try {
      const existing = findEnvCaseInsensitive(workingEnvs, cleanName);
      if (existing) {
        const merged = mergeEnvironmentKeys(existing, { ...env, name: existing.name });
        await writeEnvironment(merged, { ownerSub: opts.ownerSub, existingName: existing.name });
        const idx = workingEnvs.findIndex(
          (e) => e.name.trim().toLowerCase() === existing.name.trim().toLowerCase(),
        );
        if (idx >= 0) workingEnvs[idx] = merged;
      } else {
        const newName = cleanName;
        const finalName = findEnvCaseInsensitive(workingEnvs, newName)
          ? withImportedSuffix(newName, workingEnvs.map((e) => e.name))
          : newName;
        const variables: Record<string, string> = {};
        const secretKeys = new Set(env.secretKeys || []);
        const variableMeta = { ...(env.variableMeta || {}) };
        for (const [k, v] of Object.entries(env.variables || {})) {
          const explicitSecret =
            hasSecretKeyCaseInsensitive(secretKeys, k) || variableMeta[k]?.isSecret === true;
          const explicitClear =
            variableMeta[k]?.isSecret === false && !hasSecretKeyCaseInsensitive(secretKeys, k);
          const secret = explicitClear
            ? looksLikeCredentialValue(v)
            : explicitSecret || matchesSensitiveName(k) || looksLikeCredentialValue(v);
          if (secret) {
            secretKeys.add(k);
            variableMeta[k] = { isSecret: true };
            variables[k] = '';
          } else {
            variables[k] = v;
          }
        }
        const payload: Environment = {
          name: finalName,
          variables,
          secretKeys: [...secretKeys],
          variableMeta,
        };
        await writeEnvironment(payload, { ownerSub: opts.ownerSub });
        workingEnvs.push(payload);
      }
    } catch (e) {
      environmentErrors.push({
        name: env.name,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  return environmentErrors;
}

export async function writeImportedBundle(
  opts: ImportWriteOptions,
): Promise<ImportWriteResult> {
  const warnings: string[] = [];
  const created: Collection[] = [];
  const cleanupErrors: string[] = [];
  const identical = opts.guestIdenticalGlobals || new Set<string>();

  const existingColNames = opts.existingCollections.map((c) => c.name);
  const selected = new Set(
    opts.selectedEnvironmentNames.map((n) => n.trim().toLowerCase()),
  );

  if (!opts.environmentsOnly) {
    try {
      for (const col of opts.bundle.collections) {
        if (col.variables && Object.keys(col.variables).length && !isGuestLocalMode()) {
          warnings.push(
            `Collection "${col.name}" has variables that are not stored on cloud: ${Object.keys(col.variables).join(', ')}`,
          );
        }
        for (const [k, v] of Object.entries(col.variables || {})) {
          if (!v) {
            warnings.push(
              `Collection variable "${k}": fill this secret in an environment. Values typed into collection variables are saved in plain text.`,
            );
          }
        }

        const name = withImportedSuffix(col.name, [
          ...existingColNames,
          ...created.map((c) => c.name),
        ]);
        const { collection: merged, bundledProtos } = mergeBundledGlobals(
          col,
          opts.bundle.globalProtos,
          identical,
        );

        try {
          const saved = isGuestLocalMode()
            ? await writeGuestCollection(merged, name, bundledProtos, identical)
            : await writeCloudCollection(merged, name, opts.bundle.globalProtos, identical);
          created.push(saved);
        } catch (e) {
          for (const c of [...created].reverse()) {
            await deleteCollectionSafe(c.id, cleanupErrors);
          }
          created.length = 0;
          throw e;
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const suffix = cleanupErrors.length ? ` (${cleanupErrors.join('; ')})` : '';
      throw new Error(`${msg}${suffix}`);
    }
  }

  const environmentErrors = await writeSelectedEnvironments(opts, selected);
  return { collections: created, environmentErrors, warnings };
}
