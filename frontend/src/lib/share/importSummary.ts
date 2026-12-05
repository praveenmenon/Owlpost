import {
  buildCollectionDisplayItems,
  summarizeDisplayItems,
} from '../collectionDisplayItems';
import type { Collection, RPCMethod, Request } from '../types';
import { parseProtoMethodsFromFiles } from './protoMethods';
import type { ShareBundle, ShareCollection } from './types';

export function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function shareColAsCollection(col: ShareCollection): Collection {
  return {
    id: col.sourceId || col.name,
    name: col.name,
    requests: (col.requests || []).map(
      (r, i) =>
        ({
          id: `${col.sourceId || col.name}:${i}:${r.name}`,
          name: r.name,
          method: r.method,
          url: r.url,
          grpcFullMethod: r.grpcFullMethod,
          headers: (r.headers || []).map((h) => ({ key: h.key, value: h.value })),
          body: (r.body || []).map((b) => ({ path: b.path, value: b.value })),
          createdAt: '',
          updatedAt: '',
        }) as Request,
    ),
  } as Collection;
}

export function methodsForShareCollection(
  col: ShareCollection,
  globalProtos: Record<string, string>,
): { methods: RPCMethod[]; someFilesUnparsed: boolean } {
  const files: Record<string, string> = { ...(col.collectionProtos || {}) };
  for (const path of col.usedGlobalProtoPaths || []) {
    if (globalProtos[path] !== undefined) files[path] = globalProtos[path];
  }
  return parseProtoMethodsFromFiles(files);
}

export function countBundleRequests(bundle: ShareBundle): {
  collectionCount: number;
  requestCount: number;
  someFilesUnparsed: boolean;
  methodsBySourceId: Record<string, RPCMethod[]>;
} {
  let requestCount = 0;
  let someFilesUnparsed = false;
  const methodsBySourceId: Record<string, RPCMethod[]> = {};
  for (const col of bundle.collections) {
    const { methods, someFilesUnparsed: unparsed } = methodsForShareCollection(
      col,
      bundle.globalProtos,
    );
    if (unparsed) someFilesUnparsed = true;
    const id = col.sourceId || col.name;
    methodsBySourceId[id] = methods;
    const items = buildCollectionDisplayItems(shareColAsCollection(col), methods);
    const sums = summarizeDisplayItems(items);
    requestCount += sums.grpcCount + sums.httpCount;
  }
  return {
    collectionCount: bundle.collections.length,
    requestCount,
    someFilesUnparsed,
    methodsBySourceId,
  };
}

export function formatLoadAnnouncement(opts: {
  bundle: ShareBundle;
  requestCount: number;
  repeatImport: boolean;
}): string {
  const n = opts.bundle.collections.length;
  const req = plural(opts.requestCount, 'request');
  let msg =
    n === 1
      ? `${opts.bundle.collections[0].name} loaded. ${req}.`
      : `${plural(n, 'collection')} loaded. ${req}.`;
  if (opts.repeatImport) msg += " You've imported this before.";
  return msg;
}

export function formatStripCounts(grpcCount: number, httpCount: number): string {
  const parts: string[] = [];
  if (grpcCount) parts.push(plural(grpcCount, 'gRPC method'));
  if (httpCount) parts.push(plural(httpCount, 'HTTP request'));
  if (!parts.length) return plural(0, 'request');
  return parts.join(' · ');
}
