import type { Collection } from './types';

export function countPlainHttpRequests(collection: Collection): number {
  return (collection.requests || []).filter(
    (r) => !(r as { grpcFullMethod?: string }).grpcFullMethod,
  ).length;
}

/** Sidebar badge total: HTTP requests + RPC methods (from materialized stats when available). */
export function getCollectionItemCount(collection: Collection): number {
  if (collection.stats) {
    return collection.stats.itemCount;
  }
  return countPlainHttpRequests(collection);
}
