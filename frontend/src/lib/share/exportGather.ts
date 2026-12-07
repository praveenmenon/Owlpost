import { collectionProtobufApi, environmentsApi } from '../api';
import { isGuestLocalMode } from '../config';
import { resolveWorkspaceBackend } from '../workspaceBackend';
import { extractProtoImports, resolveUsedGlobals, seedGlobalsForSymbols } from './protoDeps';
import type { ProtoFolderHint } from './types';
import type { Collection, Environment } from '../types';

export type GatheredExport = {
  collections: Collection[];
  environments: Environment[];
  collectionProtos: Record<string, Record<string, string>>;
  globalProtos: Record<string, string>;
  usedGlobalsByCollection: Record<string, string[]>;
  /** collectionId -> global paths that were resolved by basename only */
  matchedByBasenameByCollection: Record<string, string[]>;
  protoFolderHintsByCollection: Record<string, ProtoFolderHint[]>;
  warnings: string[];
};

async function pageAllCloudProtos(
  listFn: (opts: { cursor?: string; limit: number }) => Promise<{
    global?: Array<{ name: string; content?: string; importPath?: string }>;
    collection?: Array<{ name: string; content?: string; importPath?: string }>;
    items?: Array<{ name: string; content?: string; importPath?: string }>;
    nextCursor?: string;
  }>,
  key: 'global' | 'collection' | 'items',
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  let cursor: string | undefined;
  for (let i = 0; i < 50; i++) {
    const page = await listFn({ cursor, limit: 500 });
    const rows = (page[key] || page.items || []) as Array<{
      name: string;
      content?: string;
      importPath?: string;
    }>;
    for (const row of rows) {
      const path = (row.importPath || row.name || '').replace(/\\/g, '/');
      if (path && row.content != null) out[path] = row.content;
    }
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return out;
}

async function readGuestProtos(collectionId: string): Promise<{
  collection: Record<string, string>;
  global: Record<string, string>;
  rootImports: Record<string, string[]>;
}> {
  const dh = (window as unknown as {
    dh?: {
      readGuestProtos?: (payload: {
        collectionId: string;
      }) => Promise<{
        collection: Record<string, string>;
        global: Record<string, string>;
        rootImports: Record<string, string[]>;
      }>;
    };
  }).dh;
  if (!dh?.readGuestProtos) {
    return { collection: {}, global: {}, rootImports: {} };
  }
  return dh.readGuestProtos({ collectionId });
}

function requestProtoSymbols(col: Collection): string[] {
  const out: string[] = [];
  for (const req of col.requests || []) {
    for (const raw of [req.protoMessage, req.responseType, req.errorResponseType, req.grpcFullMethod]) {
      const symbol = String(raw || '').trim().replace(/^\./, '');
      if (!symbol) continue;
      out.push(symbol.includes('/') ? symbol.split('/')[0] : symbol);
    }
  }
  return out;
}

async function protoFolderHints(roots: string[]): Promise<ProtoFolderHint[]> {
  const dh = (window as unknown as {
    dh?: { protoFolderHint?: (path: string) => Promise<ProtoFolderHint> };
  }).dh;
  if (!dh?.protoFolderHint || !roots?.length) return [];
  const out: ProtoFolderHint[] = [];
  for (const root of roots) {
    try {
      const hint = await dh.protoFolderHint(root);
      if (hint?.folderName) out.push(hint);
    } catch {
      const parts = root.replace(/\\/g, '/').split('/');
      const folderName = parts[parts.length - 1] || root;
      out.push({ folderName });
    }
  }
  return out;
}

export async function gatherExportData(
  collectionIds: string[] | 'all',
): Promise<GatheredExport> {
  const warnings: string[] = [];
  const backend = resolveWorkspaceBackend();
  const allCollections = await backend.listCollections();
  const collections =
    collectionIds === 'all'
      ? allCollections
      : allCollections.filter((c) => collectionIds.includes(c.id));

  // Load full collections (with requests)
  const full: Collection[] = [];
  for (const c of collections) {
    try {
      full.push(await backend.getCollection(c.id));
    } catch {
      full.push(c);
      warnings.push(`Could not fully load collection "${c.name}"`);
    }
  }

  let environments: Environment[] = [];
  try {
    environments = await environmentsApi.list();
  } catch {
    warnings.push('Could not list environments');
  }

  const collectionProtos: Record<string, Record<string, string>> = {};
  const usedGlobalsByCollection: Record<string, string[]> = {};
  const matchedByBasenameByCollection: Record<string, string[]> = {};
  const protoFolderHintsByCollection: Record<string, ProtoFolderHint[]> = {};
  const allGlobals: Record<string, string> = {};

  for (const col of full) {
    protoFolderHintsByCollection[col.id] = await protoFolderHints(col.protoRoots || []);
    matchedByBasenameByCollection[col.id] = [];

    if (isGuestLocalMode()) {
      try {
        const protos = await readGuestProtos(col.id);
        collectionProtos[col.id] = protos.collection;
        Object.assign(allGlobals, protos.global);

        const provided = new Set([
          ...Object.keys(protos.collection),
          ...Object.keys(protos.rootImports),
        ]);
        const startingImports: Record<string, string[]> = {};
        for (const [path, content] of Object.entries(protos.collection)) {
          startingImports[path] = extractProtoImports(content);
        }
        for (const [path, imports] of Object.entries(protos.rootImports)) {
          startingImports[path] = imports;
        }
        const seeded = seedGlobalsForSymbols({
          symbols: requestProtoSymbols(col),
          collectionFiles: protos.collection,
          globals: protos.global,
          startingImports,
        });
        const resolved = resolveUsedGlobals({
          startingImports,
          providedPaths: provided,
          globals: protos.global,
        });
        usedGlobalsByCollection[col.id] = [...new Set([...resolved.usedPaths, ...seeded])].sort();
        matchedByBasenameByCollection[col.id] = resolved.matchedByBasename;
        for (const m of resolved.missing) {
          warnings.push(`Missing proto import "${m}" for collection "${col.name}"`);
        }
      } catch {
        warnings.push('Protos couldn’t be read and won’t be included');
        collectionProtos[col.id] = {};
        usedGlobalsByCollection[col.id] = [];
      }
    } else {
      try {
        const colProtos = await pageAllCloudProtos(
          (opts) => collectionProtobufApi.listForCollection(col.id, opts) as Promise<{
            collection?: Array<{ name: string; content?: string; importPath?: string }>;
            nextCursor?: string;
          }>,
          'collection',
        );
        collectionProtos[col.id] = colProtos;

        const globals = await pageAllCloudProtos(
          (opts) => collectionProtobufApi.listGlobal(opts) as Promise<{
            global?: Array<{ name: string; content?: string; importPath?: string }>;
            nextCursor?: string;
          }>,
          'global',
        );
        Object.assign(allGlobals, globals);

        const startingImports: Record<string, string[]> = {};
        for (const [path, content] of Object.entries(colProtos)) {
          startingImports[path] = extractProtoImports(content);
        }
        const seeded = seedGlobalsForSymbols({
          symbols: requestProtoSymbols(col),
          collectionFiles: colProtos,
          globals,
          startingImports,
        });
        const resolved = resolveUsedGlobals({
          startingImports,
          providedPaths: new Set(Object.keys(colProtos)),
          globals,
        });
        usedGlobalsByCollection[col.id] = [...new Set([...resolved.usedPaths, ...seeded])].sort();
        matchedByBasenameByCollection[col.id] = resolved.matchedByBasename;
        for (const m of resolved.missing) {
          warnings.push(`Missing proto import "${m}" for collection "${col.name}"`);
        }
      } catch {
        warnings.push('Protos couldn’t be read and won’t be included');
        collectionProtos[col.id] = {};
        usedGlobalsByCollection[col.id] = [];
      }
    }
  }

  // Only keep globals that are used
  const needed = new Set<string>();
  for (const paths of Object.values(usedGlobalsByCollection)) {
    for (const p of paths) needed.add(p);
  }
  const globalProtos: Record<string, string> = {};
  for (const p of needed) {
    if (allGlobals[p] !== undefined) globalProtos[p] = allGlobals[p];
  }

  return {
    collections: full,
    environments,
    collectionProtos,
    globalProtos,
    usedGlobalsByCollection,
    matchedByBasenameByCollection,
    protoFolderHintsByCollection,
    warnings,
  };
}
