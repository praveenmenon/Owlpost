import { collectionsApi, collectionProtobufApi, requestsApi } from './api';
import type { Collection, Request, RPCMethod } from './types';

export function requestSelectionIdForRequest(req: { id: string; grpcFullMethod?: string }): string {
  return req.grpcFullMethod ? `rpc::${req.grpcFullMethod}` : req.id;
}

function normalizeFullMethod(fullMethod: string | undefined): string {
  return String(fullMethod || '').replace(/^\//, '').trim();
}

export function compiledMethodSignature(methods: Array<Pick<RPCMethod, 'fullMethod'>>): string {
  return methods
    .map((m) => normalizeFullMethod(m.fullMethod))
    .filter(Boolean)
    .sort()
    .join('\n');
}

export function compiledMethodsChanged(
  previous: Array<Pick<RPCMethod, 'fullMethod'>>,
  next: Array<Pick<RPCMethod, 'fullMethod'>>,
): boolean {
  return compiledMethodSignature(previous) !== compiledMethodSignature(next);
}

/**
 * Destructive pruning is allowed only after a confirmed proto compile
 * (Open Proto Folder / registry add/delete, collection select with a
 * non-empty sidecar method list, or a changed sidecar method list).
 * Dismissing the registry, or an empty compile (protos not attached yet),
 * must not delete saved gRPC requests.
 */
export type GrpcPruneTrigger = 'registry-close' | 'proto-change' | 'protos-updated' | 'collection-load';

export function shouldPersistPrunedGrpcRequests(opts: {
  trigger: GrpcPruneTrigger;
  compiledMethods: Array<Pick<RPCMethod, 'fullMethod'>>;
  previousCompiledMethods?: Array<Pick<RPCMethod, 'fullMethod'>>;
}): boolean {
  if (opts.trigger === 'registry-close') return false;
  if (opts.compiledMethods.length === 0) return false;
  // Restart / collection select: sidecar compiled a real service list.
  // Drop imported stubs even when there is no previous query cache
  // (`protos-updated` still refuses that case).
  if (opts.trigger === 'collection-load') return true;
  if (opts.previousCompiledMethods && !compiledMethodsChanged(opts.previousCompiledMethods, opts.compiledMethods)) {
    return false;
  }
  if (opts.trigger === 'protos-updated' && opts.previousCompiledMethods === undefined) {
    return false;
  }
  return true;
}

/** Drop saved gRPC rows whose method is no longer in the compiled sidecar registry. */
export function pruneStaleGrpcRequests<T extends { grpcFullMethod?: string }>(
  requests: T[],
  compiledMethods: Array<Pick<RPCMethod, 'fullMethod'>>,
): { requests: T[]; removed: T[] } {
  const compiled = new Set(compiledMethods.map((m) => normalizeFullMethod(m.fullMethod)));
  const kept: T[] = [];
  const removed: T[] = [];
  for (const req of requests) {
    const grpc = normalizeFullMethod(req.grpcFullMethod);
    if (!grpc) {
      kept.push(req);
      continue;
    }
    if (compiled.has(grpc)) kept.push(req);
    else removed.push(req);
  }
  return { requests: kept, removed };
}

/**
 * Keep a valid selection; if the current rpc:: id is not in compiled methods,
 * prefer the first compiled RPC over imported demo stubs.
 */
export function resolveCollectionRequestSelection(input: {
  selectedRequest: string | null;
  requests: Array<{ id: string; grpcFullMethod?: string }>;
  rpcMethods: Array<Pick<RPCMethod, 'fullMethod'>> | undefined;
  rpcMethodsLoaded: boolean;
}): string | null {
  const { selectedRequest, requests, rpcMethods, rpcMethodsLoaded } = input;
  if (!selectedRequest) return null;

  const isRpcId = selectedRequest.startsWith('rpc::');
  if (isRpcId && !rpcMethodsLoaded) return selectedRequest;

  const methods = rpcMethods ?? [];
  const rpcInCompiled = isRpcId && methods.some((m) => `rpc::${m.fullMethod}` === selectedRequest);
  const plainMatch = requests.some((r) => r.id === selectedRequest && !r.grpcFullMethod);
  if (rpcInCompiled || plainMatch) return selectedRequest;

  if (isRpcId && !rpcMethodsLoaded) return selectedRequest;
  if (methods.length > 0) return `rpc::${methods[0].fullMethod}`;
  const firstHttp = requests.find((r) => !r.grpcFullMethod);
  if (firstHttp) return firstHttp.id;
  return null;
}

export async function persistPrunedGrpcRequests(
  collection: Pick<Collection, 'id' | 'requests'>,
  compiledMethods: Array<Pick<RPCMethod, 'fullMethod'>>,
): Promise<{ removed: Request[]; requests: Request[] }> {
  const current = collection.requests || [];
  const { requests, removed } = pruneStaleGrpcRequests(current, compiledMethods);
  for (const req of removed) {
    if (!req.id) continue;
    await requestsApi.delete(collection.id, req.id);
  }
  return { removed, requests };
}

export type SyncCollectionGrpcOptions = {
  trigger?: GrpcPruneTrigger;
  previousMethods?: Array<Pick<RPCMethod, 'fullMethod'>>;
};

/**
 * After protoRoots / registry compile succeeds, drop imported gRPC stubs that
 * are not in the sidecar's compiled method list. No-op on registry close,
 * empty compile, or an unchanged `protos-updated` list. Collection select
 * (`collection-load`) prunes when the compiled list is non-empty.
 */
export async function syncCollectionGrpcAfterProtoChange(
  collectionId: string,
  opts?: SyncCollectionGrpcOptions,
): Promise<RPCMethod[]> {
  const id = collectionId.trim();
  if (!id) return [];
  const methods = await collectionProtobufApi.listRPCMethods(id);
  if (
    !shouldPersistPrunedGrpcRequests({
      trigger: opts?.trigger ?? 'proto-change',
      compiledMethods: methods,
      previousCompiledMethods: opts?.previousMethods,
    })
  ) {
    return methods;
  }
  const col = await collectionsApi.get(id);
  await persistPrunedGrpcRequests(col, methods);
  return methods;
}
