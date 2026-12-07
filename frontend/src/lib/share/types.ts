export type ProtoFolderHint = {
  folderName: string;
  gitRemote?: string;
};

export type ShareClear = {
  where: string;
  key: string;
  /** True when the clear was only because of the key name (Keep value is offered). */
  nameOnly?: boolean;
  keepable?: boolean;
};

export type ShareWarning = {
  kind: string;
  message: string;
  requestName?: string;
};

export type ShareRequest = {
  name: string;
  method: string;
  url: string;
  grpcFullMethod?: string;
  httpBodyMode?: string;
  rawJsonBody?: string;
  body?: { path: string; value: string }[];
  headers?: { key: string; value: string }[];
  protoMessage?: string;
  responseType?: string;
  errorResponseType?: string;
  timeoutSeconds?: number;
  methodType?: string;
};

export type ShareCollection = {
  name: string;
  description?: string;
  variables?: Record<string, string>;
  secretKeys?: string[];
  variableMeta?: Record<string, { isSecret?: boolean }>;
  sourceId: string;
  exportedAt: string;
  protoFolderHints?: ProtoFolderHint[];
  requests: ShareRequest[];
  /** Relative paths under collections/{slug}/protos/ */
  collectionProtos?: Record<string, string>;
  /** Relative paths under protos/global/ that this collection uses */
  usedGlobalProtoPaths?: string[];
  /** Slug used in the zip layout */
  slug?: string;
};

export type ShareEnvironment = {
  name: string;
  variables: Record<string, string>;
  secretKeys?: string[];
  variableMeta?: Record<string, { isSecret?: boolean }>;
};

export type ShareManifest = {
  formatVersion: number;
  exportedAt: string;
  scope: 'collection' | 'all';
};

export type ShareBundle = {
  manifest: ShareManifest;
  collections: ShareCollection[];
  environments: ShareEnvironment[];
  /** All global proto contents keyed by relative path */
  globalProtos: Record<string, string>;
  clears: ShareClear[];
  warnings: ShareWarning[];
};

export type ImportedFrom = {
  sourceId: string;
  exportedAt: string;
  trustedHosts?: string[];
};

export const SHARE_MAX_COMPRESSED_BYTES = 20 * 1024 * 1024;
export const SHARE_MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const SHARE_MAX_ENTRIES = 2000;
export const SHARE_MAX_ENTRY_BYTES = 5 * 1024 * 1024;
