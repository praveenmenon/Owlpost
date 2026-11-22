import type { Collection, Request, RPCMethod } from './types';

export type CollectionDisplayItem =
  | { kind: 'rpc'; rpc: RPCMethod }
  | { kind: 'request'; request: Request };

/** Same merge the Sidebar uses: RPC methods first, then plain HTTP (no grpcFullMethod rows). */
export function buildCollectionDisplayItems(
  collection: Pick<Collection, 'requests'>,
  rpcMethods: RPCMethod[],
): CollectionDisplayItem[] {
  const plainRequests = (collection.requests || []).filter(
    (r) => !(r as { grpcFullMethod?: string }).grpcFullMethod,
  );
  return [
    ...rpcMethods.map((rpc): CollectionDisplayItem => ({ kind: 'rpc', rpc })),
    ...plainRequests.map((request): CollectionDisplayItem => ({ kind: 'request', request })),
  ];
}

export function findSavedGrpcRequest(
  collection: Pick<Collection, 'requests'>,
  fullMethod: string,
): Request | undefined {
  return (collection.requests || []).find(
    (r) => (r as { grpcFullMethod?: string }).grpcFullMethod === fullMethod,
  );
}

/** Whether a discovered method's source proto is among the paths going into the zip. */
export function isSourceProtoExported(
  sourceProto: string,
  exportedPaths: Iterable<string>,
): boolean {
  const norm = String(sourceProto || '').replace(/\\/g, '/').trim();
  if (!norm) return false;
  const base = norm.split('/').pop() || norm;
  for (const raw of exportedPaths) {
    const p = String(raw || '').replace(/\\/g, '/');
    if (!p) continue;
    if (p === norm || p === base) return true;
    if (p.endsWith(`/${base}`) || p.endsWith(`/${norm}`)) return true;
  }
  return false;
}

export function summarizeDisplayItems(items: CollectionDisplayItem[]): {
  grpcCount: number;
  httpCount: number;
} {
  let grpcCount = 0;
  let httpCount = 0;
  for (const item of items) {
    if (item.kind === 'rpc') grpcCount += 1;
    else httpCount += 1;
  }
  return { grpcCount, httpCount };
}
