import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, FileArchive, Folder, Loader2, Lock, Upload, X } from 'lucide-react';
import { useAuth0 } from '@auth0/auth0-react';
import { buildShareBundle, zipShareBundle } from '../lib/share/buildBundle';
import { gatherExportData } from '../lib/share/exportGather';
import { readShareBundle, ShareBundleError, SHARE_MAX_COMPRESSED_BYTES } from '../lib/share';
import { writeImportedBundle, findEnvCaseInsensitive } from '../lib/share/writeImport';
import { isSensitiveForExport } from '../lib/share/sensitive';
import {
  plural,
  shareColAsCollection,
  countBundleRequests,
  formatLoadAnnouncement,
  formatStripCounts,
} from '../lib/share/importSummary';
import type { ShareBundle, ShareClear, ShareCollection, ShareRequest } from '../lib/share/types';
import type { Collection, Environment, Request, RPCMethod } from '../lib/types';
import {
  buildCollectionDisplayItems,
  findSavedGrpcRequest,
  isSourceProtoExported,
  summarizeDisplayItems,
} from '../lib/collectionDisplayItems';
import { useCollectionsRPCMethods } from '../lib/useData';
import { resolveWorkspaceBackend } from '../lib/workspaceBackend';
import { environmentsApi } from '../lib/api';
import { withImportedSuffix } from '../lib/naming';
import { useScrollLock } from '../lib/useScrollLock';
import { useInitialFocus } from '../lib/useInitialFocus';
import { appPrimaryButtonClass, appSecondaryButtonClass } from './requestActionButton';
import { GrpcMethodTypeIcon } from './GrpcMethodTypeIcon';
import { Tooltip } from './Tooltip';
import { TruncatedFileName } from './TruncatedFileName';

type Mode = 'export-one' | 'export-all' | 'import';
type ImportPhase = 'pick' | 'preview' | 'partial';

type Props = {
  open: boolean;
  mode: Mode;
  collectionId?: string;
  onClose: () => void;
  onDone?: (result?: { importedCollectionIds?: string[] }) => void;
};

type ExportPhase = 'idle' | 'building' | 'saved';

const PROTO_FAIL_MSG = 'Protos couldn\u2019t be read and won\u2019t be included';

function methodPillClass(method?: string): string {
  const m = (method || '').toUpperCase();
  if (m === 'GET') return 'bg-success/15 text-success-fg border border-success/15';
  if (m === 'POST') return 'bg-info/15 text-info-fg border border-info/15';
  if (m === 'PUT') return 'bg-warning/15 text-warning-fg border border-warning/15';
  if (m === 'PATCH') return 'bg-grpc/15 text-grpc-fg border border-grpc/40';
  if (m === 'DELETE') return 'bg-danger/15 text-danger-fg border border-danger/15';
  if (m === 'HEAD') return 'bg-grpc-server-stream/15 text-grpc-server-stream-fg border border-grpc-server-stream/40';
  if (m === 'OPTIONS') return 'bg-grpc-bidi/15 text-grpc-bidi-fg border border-grpc-bidi/40';
  if (m === 'GRPC') return 'bg-grpc/25 text-grpc border border-grpc/40';
  return 'bg-card text-muted border border-border';
}

function requestMethodLabel(req: ShareRequest): string {
  if (req.grpcFullMethod || (req.methodType || '').toLowerCase().includes('grpc')) return 'gRPC';
  return (req.method || 'GET').toUpperCase();
}

function formatWhere(where: string, opts?: { importMode?: boolean }): string {
  if (opts?.importMode) {
    if (where.startsWith('header:')) return where.slice('header:'.length);
    if (where.startsWith('query:')) return where.slice('query:'.length);
    if (where.startsWith('body:')) return where.slice('body:'.length);
    if (where.startsWith('auth:')) return `auth · ${where.slice('auth:'.length)}`;
    if (where.startsWith('request:')) return where.slice('request:'.length);
    if (where.startsWith('environment:')) return where.slice('environment:'.length);
    if (where.startsWith('collection:')) return where.slice('collection:'.length);
    return where;
  }
  if (where.startsWith('header:')) return `Header · ${where.slice('header:'.length)}`;
  if (where.startsWith('query:')) return `Query · ${where.slice('query:'.length)}`;
  if (where.startsWith('body:')) return `Body · ${where.slice('body:'.length)}`;
  if (where.startsWith('request:')) return where.slice('request:'.length);
  if (where.startsWith('environment:')) return `Env · ${where.slice('environment:'.length)}`;
  if (where.startsWith('collection:')) return 'Collection variable';
  return where;
}

const CHECKBOX_CLASS =
  'size-4 shrink-0 rounded-sm border-border focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-1 focus-visible:ring-offset-(--modal-bg)';

const RADIO_CLASS =
  'size-4 shrink-0 border-border focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:ring-offset-1 focus-visible:ring-offset-(--modal-bg)';

type EnvIncludeMode = 'omit' | 'include';

function shortenValue(value: string): string {
  const shown = JSON.stringify(value);
  if (shown.length <= 14) return shown;
  return `${shown.slice(0, 12)}\u2026`;
}

/** Shorten without surrounding quotes (for env var preview). */
function shortenPlainValue(value: string): string {
  if (value.length <= 14) return value;
  return `${value.slice(0, 12)}\u2026`;
}

function lookupClearValue(
  clear: ShareClear,
  gather: Awaited<ReturnType<typeof gatherExportData>> | null,
  bundle: ShareBundle | null,
): string | undefined {
  if (gather) {
    if (clear.where.startsWith('collection:')) {
      const name = clear.where.slice('collection:'.length).trim().toLowerCase();
      const col = gather.collections.find((c) => c.name.trim().toLowerCase() === name);
      return col?.variables?.[clear.key];
    }
    if (clear.where.startsWith('environment:')) {
      const name = clear.where.slice('environment:'.length).trim().toLowerCase();
      const env = gather.environments.find((e) => e.name.trim().toLowerCase() === name);
      return env?.variables?.[clear.key];
    }
    const reqWhere =
      clear.where.startsWith('header:') ||
      clear.where.startsWith('query:') ||
      clear.where.startsWith('body:') ||
      clear.where.startsWith('request:')
        ? clear.where.replace(/^(header|query|body|request):/, '')
        : null;
    if (reqWhere != null) {
      const reqName = reqWhere.trim().toLowerCase();
      for (const col of gather.collections) {
        const req = (col.requests || []).find((r) => r.name.trim().toLowerCase() === reqName);
        if (!req) continue;
        const header = (req.headers || []).find((h) => h.key === clear.key);
        if (header) return header.value;
        const body = (req.body || []).find(
          (b) => b.path === clear.key || b.path.endsWith(`.${clear.key}`),
        );
        if (body) return body.value;
      }
    }
  }
  if (bundle) {
    if (clear.where.startsWith('collection:')) {
      const name = clear.where.slice('collection:'.length).trim().toLowerCase();
      const col = bundle.collections.find((c) => c.name.trim().toLowerCase() === name);
      return col?.variables?.[clear.key];
    }
    if (clear.where.startsWith('environment:')) {
      const name = clear.where.slice('environment:'.length).trim().toLowerCase();
      const env = bundle.environments.find((e) => e.name.trim().toLowerCase() === name);
      return env?.variables?.[clear.key];
    }
  }
  return undefined;
}

const BASENAME_MATCH_TIP =
  'No global proto at this exact path, so the file with the same name was used.';

/** Collapse lists only when ≥3 items would be hidden (show all ≤10). */
const LIST_COLLAPSE_AT = 11;
const LIST_COLLAPSE_VISIBLE = 8;
const MORE_LIST_BTN_CLASS = 'text-xs text-accent hover:underline py-0.5 text-left';

/** Fixed slot matching GrpcMethodTypeIcon size={18}. */
const REQUEST_ICON_SLOT_CLASS = 'size-[18px] shrink-0';

/** Shared base strip row used by both export and import. */
function CollectionStripRow({
  name,
  counts,
}: {
  name: string;
  counts?: string;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <Folder className="size-4 text-muted shrink-0" aria-hidden />
      <span className="text-sm font-medium text-fg truncate grow min-w-0">{name}</span>
      {counts && <span className="text-xs text-muted shrink-0">{counts}</span>}
    </div>
  );
}

function ProtoFileList({
  paths,
  emptyLabel,
  basenameMatched,
}: {
  paths: string[];
  emptyLabel: string;
  basenameMatched?: Set<string>;
}) {
  const [expanded, setExpanded] = useState(false);
  if (paths.length === 0) {
    return <span className="text-xs text-muted">{emptyLabel}</span>;
  }
  const shouldCollapse = paths.length >= LIST_COLLAPSE_AT;
  const visible =
    expanded || !shouldCollapse ? paths : paths.slice(0, LIST_COLLAPSE_VISIBLE);
  const hidden = paths.length - visible.length;

  return (
    <div className="space-y-0.5 min-w-0">
      {visible.map((p) => {
        const matched = basenameMatched?.has(p);
        return (
          <div key={p} className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-xs text-fg truncate min-w-0" title={p}>
              {p}
            </span>
            {matched && (
              <span
                className="inline-flex items-center shrink-0 rounded px-1.5 py-px text-[11px] font-semibold bg-warning/15 text-warning-fg"
                title={BASENAME_MATCH_TIP}
              >
                matched by file name
              </span>
            )}
          </div>
        );
      })}
      {shouldCollapse && !expanded && hidden > 0 && (
        <button
          type="button"
          data-testid="share-proto-more"
          className={MORE_LIST_BTN_CLASS}
          onClick={() => setExpanded(true)}
        >
          + {hidden} more
        </button>
      )}
      {shouldCollapse && expanded && (
        <button
          type="button"
          data-testid="share-proto-less"
          className={MORE_LIST_BTN_CLASS}
          onClick={() => setExpanded(false)}
        >
          Show less
        </button>
      )}
    </div>
  );
}

function formatIncludedCounts(grpcCount: number, httpCount: number, protoCount: number): string {
  const parts: string[] = [];
  if (grpcCount > 0) {
    parts.push(`${grpcCount} gRPC method${grpcCount === 1 ? '' : 's'}`);
  }
  if (httpCount > 0) {
    parts.push(`${httpCount} HTTP request${httpCount === 1 ? '' : 's'}`);
  }
  if (protoCount > 0) {
    parts.push(`${protoCount} proto file${protoCount === 1 ? '' : 's'}`);
  }
  return parts.join(' \u00b7 ');
}

const WONT_APPEAR_TIP =
  "Its proto comes from your local proto folder, which isn\u2019t included in the export.";
const SAVED_TIP = 'Saved headers and body are included';
const REQUESTS_GROUP_TIP =
  'Methods come from the proto files. Saved requests also keep their headers and body.';

function GroupHeading({
  title,
  count,
  tip,
}: {
  title: string;
  count?: number | string;
  tip?: string;
}) {
  const label = (
    <h4 className="text-xs font-medium text-fg/80 m-0">{title}</h4>
  );
  const showCount =
    count != null && count !== '' && count !== 0 && String(count) !== '0';
  return (
    <div className="flex items-baseline justify-between gap-2 mb-1.5">
      {tip ? (
        <Tooltip content={tip}>
          <span className="cursor-help">{label}</span>
        </Tooltip>
      ) : (
        label
      )}
      {showCount && (
        <span className="text-xs text-muted tabular-nums" data-testid="share-group-count">
          {count}
        </span>
      )}
    </div>
  );
}

function RequestRows({
  sourceCollection,
  shareCol,
  rpcMethods,
}: {
  sourceCollection: Collection;
  shareCol: ShareCollection;
  rpcMethods: RPCMethod[];
}) {
  const [showAll, setShowAll] = useState(false);
  const items = buildCollectionDisplayItems(sourceCollection, rpcMethods);
  const exportedPaths = new Set([
    ...Object.keys(shareCol.collectionProtos || {}),
    ...(shareCol.usedGlobalProtoPaths || []),
  ]);
  const missingCount = items.filter(
    (item) =>
      item.kind === 'rpc' && !isSourceProtoExported(item.rpc.sourceProto, exportedPaths),
  ).length;

  if (items.length === 0) {
    return <p className="text-xs text-muted">No requests</p>;
  }

  const shouldCollapse = items.length >= LIST_COLLAPSE_AT;
  const visible =
    showAll || !shouldCollapse ? items : items.slice(0, LIST_COLLAPSE_VISIBLE);
  const hidden = items.length - visible.length;

  return (
    <div className="space-y-0.5">
      {visible.map((item) => {
        if (item.kind === 'rpc') {
          const rpc = item.rpc;
          const saved = findSavedGrpcRequest(sourceCollection, rpc.fullMethod);
          const wontAppear = !isSourceProtoExported(rpc.sourceProto, exportedPaths);
          return (
            <div
              key={`rpc:${rpc.fullMethod}`}
              data-testid="share-included-row"
              data-kind="rpc"
              className="flex items-center gap-2 text-xs text-fg py-0.5 min-w-0"
            >
              <span className={REQUEST_ICON_SLOT_CLASS} data-testid="share-row-icon-slot">
                <GrpcMethodTypeIcon methodType={rpc.methodType} size={18} />
              </span>
              <span
                className={`inline-flex items-center justify-center min-w-[46px] px-1.5 py-px rounded border text-[11px] font-semibold ${methodPillClass('gRPC')}`}
              >
                gRPC
              </span>
              <span className="min-w-0 flex items-center truncate grow">
                <span className="truncate">{rpc.methodName}</span>
                {saved && (
                  <span
                    data-testid="share-saved-request-tag"
                    className="ml-2 shrink-0 border border-border text-muted text-[10px] px-1.5 rounded"
                    title={SAVED_TIP}
                  >
                    saved request
                  </span>
                )}
              </span>
              {wontAppear && (
                <span
                  className="inline-flex items-center shrink-0 rounded px-1.5 py-px text-[11px] font-semibold bg-warning/15 text-warning-fg"
                  title={WONT_APPEAR_TIP}
                >
                  won&apos;t appear
                </span>
              )}
            </div>
          );
        }
        const req = item.request as Request;
        const label = requestMethodLabel(req as unknown as ShareRequest);
        return (
          <div
            key={`req:${req.id || req.name}`}
            data-testid="share-included-row"
            data-kind="http"
            className="flex items-center gap-2 text-xs text-fg py-0.5 min-w-0"
          >
            <span
              className={REQUEST_ICON_SLOT_CLASS}
              data-testid="share-row-icon-slot"
              aria-hidden
            />
            <span
              className={`inline-flex items-center justify-center min-w-[46px] px-1.5 py-px rounded border text-[11px] font-semibold ${methodPillClass(label)}`}
            >
              {label}
            </span>
            <span className="truncate">{req.name}</span>
          </div>
        );
      })}
      {shouldCollapse && !showAll && hidden > 0 && (
        <button
          type="button"
          data-testid="share-requests-more"
          className={MORE_LIST_BTN_CLASS}
          onClick={() => setShowAll(true)}
        >
          + {hidden} more
        </button>
      )}
      {shouldCollapse && showAll && (
        <button
          type="button"
          data-testid="share-requests-less"
          className={MORE_LIST_BTN_CLASS}
          onClick={() => setShowAll(false)}
        >
          Show less
        </button>
      )}
      {missingCount > 0 && (
        <p className="text-xs text-warning-fg pt-1">
          {missingCount} method{missingCount === 1 ? '' : 's'} won&apos;t appear for the recipient
        </p>
      )}
    </div>
  );
}

/** Three content groups for one collection (requests / proto files / shared protos). */
function ExportCollectionGroups({
  shareCol,
  sourceCollection,
  rpcMethods,
  basenameMatched,
}: {
  shareCol: ShareCollection;
  sourceCollection?: Collection;
  rpcMethods: RPCMethod[];
  basenameMatched: Set<string>;
}) {
  const protoNames = Object.keys(shareCol.collectionProtos || {});
  const globalNames = shareCol.usedGlobalProtoPaths || [];
  const items = sourceCollection
    ? buildCollectionDisplayItems(sourceCollection, rpcMethods)
    : shareCol.requests.map((r) => ({
        kind: 'request' as const,
        request: r as unknown as Request,
      }));
  const requestCount = items.length;

  return (
    <div className="space-y-4">
      <section>
        <GroupHeading title="Requests" count={requestCount} tip={REQUESTS_GROUP_TIP} />
        {sourceCollection ? (
          <RequestRows
            sourceCollection={sourceCollection}
            shareCol={shareCol}
            rpcMethods={rpcMethods}
          />
        ) : shareCol.requests.length === 0 ? (
          <p className="text-xs text-muted">No requests</p>
        ) : (
          <div className="space-y-0.5">
            {shareCol.requests.map((req) => {
              const label = requestMethodLabel(req);
              return (
                <div
                  key={`${shareCol.sourceId}:${req.name}`}
                  data-testid="share-included-row"
                  className="flex items-center gap-2 text-xs text-fg py-0.5 min-w-0"
                >
                  <span
                    className={REQUEST_ICON_SLOT_CLASS}
                    data-testid="share-row-icon-slot"
                    aria-hidden
                  />
                  <span
                    className={`inline-flex items-center justify-center min-w-[46px] px-1.5 py-px rounded border text-[11px] font-semibold ${methodPillClass(label)}`}
                  >
                    {label}
                  </span>
                  <span className="truncate">{req.name}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section>
        <GroupHeading title="Proto files" count={protoNames.length} />
        <ProtoFileList paths={protoNames} emptyLabel="None" />
      </section>

      <section>
        <GroupHeading title="Shared proto files" count={globalNames.length} />
        <ProtoFileList
          paths={globalNames}
          emptyLabel="None needed"
          basenameMatched={basenameMatched}
        />
      </section>
    </div>
  );
}

function ExportIncludedBody({
  shareCollections,
  sourceCollections,
  methodsByCollectionId,
  matchedByBasenameByCollection,
  exportAll,
}: {
  shareCollections: ShareCollection[];
  sourceCollections: Collection[];
  methodsByCollectionId: Record<string, RPCMethod[]>;
  matchedByBasenameByCollection?: Record<string, string[]>;
  exportAll: boolean;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    shareCollections.forEach((c, i) => {
      init[c.sourceId || c.name] = !exportAll || i === 0;
    });
    return init;
  });

  const sourceById = useMemo(() => {
    const map: Record<string, Collection> = {};
    for (const c of sourceCollections) map[c.id] = c;
    return map;
  }, [sourceCollections]);

  if (!exportAll && shareCollections[0]) {
    const col = shareCollections[0];
    const id = col.sourceId || col.name;
    const source = sourceById[col.sourceId] || sourceById[id];
    const rpcMethods = methodsByCollectionId[col.sourceId] || methodsByCollectionId[id] || [];
    const basenameMatched = new Set(
      matchedByBasenameByCollection?.[col.sourceId] ||
        matchedByBasenameByCollection?.[id] ||
        [],
    );
    return (
      <ExportCollectionGroups
        shareCol={col}
        sourceCollection={source}
        rpcMethods={rpcMethods}
        basenameMatched={basenameMatched}
      />
    );
  }

  return (
    <div className="space-y-3">
      {shareCollections.map((col) => {
        const id = col.sourceId || col.name;
        const open = !!expanded[id];
        const source = sourceById[col.sourceId] || sourceById[id];
        const rpcMethods = methodsByCollectionId[col.sourceId] || methodsByCollectionId[id] || [];
        const basenameMatched = new Set(
          matchedByBasenameByCollection?.[col.sourceId] ||
            matchedByBasenameByCollection?.[id] ||
            [],
        );
        const items = source
          ? buildCollectionDisplayItems(source, rpcMethods)
          : [];
        const { grpcCount, httpCount } = summarizeDisplayItems(items);
        const protoCount =
          Object.keys(col.collectionProtos || {}).length +
          (col.usedGlobalProtoPaths || []).length;
        const summary = formatIncludedCounts(grpcCount, httpCount, protoCount);
        return (
          <div key={id} className="border border-border rounded-md overflow-hidden">
            <button
              type="button"
              className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm text-fg bg-card/40"
              aria-expanded={open}
              onClick={() => setExpanded((p) => ({ ...p, [id]: !open }))}
            >
              <ChevronRight
                className={`h-3.5 w-3.5 text-muted shrink-0 transition-transform ${open ? 'rotate-90' : ''}`}
              />
              <span className="font-medium truncate grow min-w-0">{col.name}</span>
              {summary && <span className="text-xs text-muted shrink-0">{summary}</span>}
            </button>
            {open && (
              <div className="px-3 py-3 border-t border-border">
                <ExportCollectionGroups
                  shareCol={col}
                  sourceCollection={source}
                  rpcMethods={rpcMethods}
                  basenameMatched={basenameMatched}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

type EnvListItem = {
  name: string;
  variables?: Record<string, string>;
  secretKeys?: string[];
  variableMeta?: Environment['variableMeta'];
};

function envVarRemoved(env: EnvListItem, key: string, value: string): boolean {
  return isSensitiveForExport(key, value ?? '', env.variableMeta);
}

function EnvVarPreviewRows({
  env,
  dimmed,
}: {
  env: EnvListItem;
  dimmed?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  const entries = Object.entries(env.variables || {});
  const visible = showAll || entries.length <= 5 ? entries : entries.slice(0, 5);
  const hidden = entries.length - visible.length;

  if (entries.length === 0) {
    return (
      <p
        data-testid="share-env-vars"
        className={`text-xs text-muted pl-6 ${dimmed ? 'opacity-50' : ''}`}
      >
        No variables
      </p>
    );
  }

  return (
    <div
      data-testid="share-env-vars"
      className={`pl-6 space-y-0.5 ${dimmed ? 'opacity-50' : ''}`}
    >
      {visible.map(([key, value]) => {
        const removed = envVarRemoved(env, key, value ?? '');
        return (
          <div key={key} className="flex items-center gap-2 min-w-0 py-0.5">
            <span className="font-mono text-xs text-fg truncate grow min-w-0">{key}</span>
            {removed ? (
              <span
                data-testid="share-env-var-removed"
                className="shrink-0 text-[10px] px-1.5 rounded border border-warning/40 text-warning-fg"
              >
                removed
              </span>
            ) : (
              <span
                data-testid="share-env-var-value"
                className="text-xs text-muted truncate shrink-0 max-w-[55%]"
                title={value ?? ''}
              >
                {shortenPlainValue(value ?? '')}
              </span>
            )}
          </div>
        );
      })}
      {hidden > 0 && (
        <button
          type="button"
          className="text-xs text-muted hover:text-fg py-0.5"
          onClick={() => setShowAll(true)}
        >
          + {hidden} more
        </button>
      )}
    </div>
  );
}

function ExportEnvironmentsSection({
  envs,
  includeMode,
  onIncludeModeChange,
  checkedMap,
  onToggleEnv,
}: {
  envs: EnvListItem[];
  includeMode: EnvIncludeMode;
  onIncludeModeChange: (mode: EnvIncludeMode) => void;
  checkedMap: Record<string, boolean>;
  onToggleEnv: (name: string, checked: boolean) => void;
}) {
  const selectedCount = Object.values(checkedMap).filter(Boolean).length;
  const single = envs.length === 1 ? envs[0] : null;
  const multi = envs.length > 1;

  if (envs.length === 0) {
    return (
      <section>
        <p className="text-sm text-muted" data-testid="share-env-empty">
          No environments in your workspace.
        </p>
      </section>
    );
  }

  return (
    <section>
      <div
        role="radiogroup"
        aria-label="Environments"
        data-testid="share-env-radios"
        className="space-y-3"
      >
        <label className="flex items-start gap-2.5 cursor-pointer min-w-0">
          <input
            type="radio"
            name="share-env-include-mode"
            className={`${RADIO_CLASS} mt-0.5`}
            data-testid="share-env-omit"
            checked={includeMode === 'omit'}
            onChange={() => onIncludeModeChange('omit')}
          />
          <span className="min-w-0">
            <span className="block text-sm text-fg">Don&apos;t include environments</span>
            <span className="block text-xs text-muted">Others set up their own values.</span>
          </span>
        </label>

        <div>
          <label className="flex items-start gap-2.5 cursor-pointer min-w-0">
            <input
              type="radio"
              name="share-env-include-mode"
              className={`${RADIO_CLASS} mt-0.5`}
              data-testid="share-env-include"
              checked={includeMode === 'include'}
              onChange={() => onIncludeModeChange('include')}
            />
            <span className="min-w-0 grow">
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-sm text-fg">
                  {single ? `Include ${single.name}` : 'Include environments'}
                </span>
                {multi && includeMode === 'include' && (
                  <span
                    className="text-xs text-muted tabular-nums shrink-0"
                    data-testid="share-env-count"
                  >
                    {selectedCount} of {envs.length}
                  </span>
                )}
              </span>
              {multi && (
                <span className="block text-xs text-muted">
                  Pick which environments to add.
                </span>
              )}
            </span>
          </label>

          {single && (
            <div className="mt-1.5">
              <EnvVarPreviewRows env={single} dimmed={includeMode === 'omit'} />
            </div>
          )}

          {multi && includeMode === 'include' && (
            <div className="pl-6 mt-1.5" data-testid="share-env-checklist">
              {envs.map((env) => (
                <label
                  key={env.name}
                  className="flex items-center gap-2.5 py-1.5 text-sm text-fg cursor-pointer min-w-0"
                >
                  <input
                    type="checkbox"
                    className={CHECKBOX_CLASS}
                    data-testid="share-env-checkbox"
                    checked={!!checkedMap[env.name]}
                    onChange={(e) => onToggleEnv(env.name, e.target.checked)}
                  />
                  <span className="truncate min-w-0">{env.name}</span>
                </label>
              ))}
              {selectedCount === 0 && (
                <p className="text-xs text-muted mt-1" data-testid="share-env-pick-warning">
                  Pick at least one environment, or choose Don&apos;t include.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/** Import: plain checkbox list of environments from the bundle. */
function ImportEnvironmentList({
  envs,
  checkedMap,
  disabledSet,
  onChange,
  metaLabel,
}: {
  envs: EnvListItem[];
  checkedMap: Record<string, boolean>;
  disabledSet?: Set<string>;
  onChange: (name: string, checked: boolean) => void;
  metaLabel: (env: EnvListItem) => React.ReactNode;
}) {
  const checkedCount = Object.values(checkedMap).filter(Boolean).length;
  return (
    <section>
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <h4 className="text-xs font-medium text-fg/80 m-0">Environments</h4>
        <span className="text-xs text-muted">
          {checkedCount} of {envs.length}
        </span>
      </div>
      {envs.length === 0 ? (
        <p className="text-sm text-muted">No environments.</p>
      ) : (
        <div>
          {envs.map((env) => {
            const disabled = disabledSet?.has(env.name) ?? false;
            return (
              <label
                key={env.name}
                className={`flex items-center gap-2.5 py-2 text-sm border-t border-border/60 first:border-t-0 min-w-0 ${disabled ? 'cursor-default opacity-60' : 'cursor-pointer text-fg'}`}
              >
                <input
                  type="checkbox"
                  className={CHECKBOX_CLASS}
                  checked={!!checkedMap[env.name]}
                  disabled={disabled}
                  onChange={(e) => !disabled && onChange(env.name, e.target.checked)}
                />
                <span className="grow truncate min-w-0">{env.name}</span>
                <span className="text-xs shrink-0 text-right text-muted">{metaLabel(env)}</span>
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ClearedValuesSection({
  clears,
  keepKeys,
  onToggleKeep,
  gather,
  bundle,
  emptyMessage,
  readOnly = false,
  importMode = false,
}: {
  clears: ShareClear[];
  keepKeys: Set<string>;
  onToggleKeep: (key: string, checked: boolean) => void;
  gather: Awaited<ReturnType<typeof gatherExportData>> | null;
  bundle: ShareBundle | null;
  emptyMessage: string;
  /** Export: show lock/keep rows; Import readOnly: simpler display. */
  readOnly?: boolean;
  /** Import mode: different heading, simpler row layout, no lock icons. */
  importMode?: boolean;
}) {
  const heading = importMode ? 'Fill these in after import' : 'Removed from the file';
  const keepable = readOnly || importMode ? [] : clears.filter((c) => c.keepable);
  const forced = readOnly || importMode ? clears : clears.filter((c) => !c.keepable);

  return (
    <section>
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <h4 className="text-xs font-medium text-fg/80 m-0">{heading}</h4>
        {clears.length > 0 && (
          <span className="text-xs text-muted" data-testid="share-cleared-count">
            {clears.length}
          </span>
        )}
      </div>
      {clears.length === 0 ? (
        <p className="text-sm text-muted" data-testid="share-cleared-empty">
          {emptyMessage}
        </p>
      ) : (
        <div>
          {keepable.length > 0 && (
            <p className="text-[13px] text-muted mb-1">Keep if not secret.</p>
          )}
          {keepable.map((c) => {
            const raw = lookupClearValue(c, gather, bundle);
            return (
              <label
                key={`${c.where}:${c.key}:keep`}
                className="flex items-center gap-2.5 py-2 text-sm cursor-pointer border-t border-border/60 first:border-t-0 min-w-0"
              >
                <input
                  type="checkbox"
                  className={CHECKBOX_CLASS}
                  checked={keepKeys.has(c.key)}
                  onChange={(e) => onToggleKeep(c.key, e.target.checked)}
                />
                <span className="text-xs text-muted w-8 shrink-0">Keep</span>
                <span className="font-mono text-xs grow truncate min-w-0">{c.key}</span>
                {raw != null && raw !== '' && (
                  <span
                    className="font-mono text-xs text-muted truncate max-w-24 shrink-0"
                    title={raw}
                  >
                    {shortenValue(raw)}
                  </span>
                )}
                <span className="text-xs text-muted truncate max-w-28 shrink-0">
                  {formatWhere(c.where)}
                </span>
              </label>
            );
          })}
          {forced.map((c) => {
            if (importMode) {
              // Import: simple row, no lock icon, no "Always cleared" text
              return (
                <div
                  key={`${c.where}:${c.key}:import`}
                  className="flex items-center gap-2 py-2 text-sm border-t border-border/60 min-w-0"
                >
                  <span className="font-mono text-xs grow truncate min-w-0">{c.key}</span>
                  <span className="text-xs text-muted truncate max-w-28 shrink-0">
                    {formatWhere(c.where, { importMode: true })}
                  </span>
                </div>
              );
            }
            return (
              <div
                key={`${c.where}:${c.key}:lock`}
                data-testid="share-cleared-locked"
                className="flex items-center gap-2.5 py-2 text-sm border-t border-border/60 min-w-0"
              >
                <span
                  className="size-4 shrink-0 flex items-center justify-center"
                  title="Always cleared"
                  aria-label="Always cleared"
                >
                  <Lock className="size-3.5 text-muted" aria-hidden />
                </span>
                {!readOnly && <span className="w-8 shrink-0" aria-hidden />}
                <span className="font-mono text-xs grow truncate min-w-0">{c.key}</span>
                <span className="text-xs text-muted shrink-0">Always cleared</span>
                <span className="text-xs text-muted truncate max-w-28 shrink-0">
                  {formatWhere(c.where)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export const ShareModal: React.FC<Props> = ({ open, mode, collectionId, onClose, onDone }) => {
  useScrollLock(open, 'ShareModal');
  const { user } = useAuth0();
  const ownerSub = user?.sub || '';
  const isDesktop = typeof window !== 'undefined' && Boolean(window.dh?.saveShareBundle);
  const dialogRef = useRef<HTMLDivElement>(null);
  const exportBtnRef = useRef<HTMLButtonElement>(null);

  // Import-specific refs
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chooseFileBtnRef = useRef<HTMLButtonElement>(null);
  const importBtnRef = useRef<HTMLButtonElement>(null);
  const retryBtnRef = useRef<HTMLButtonElement>(null);
  const doneBtnRef = useRef<HTMLButtonElement>(null);

  // Export state
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<ShareBundle | null>(null);
  const [clears, setClears] = useState<ShareClear[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [envChecked, setEnvChecked] = useState<Record<string, boolean>>({});
  const [envIncludeMode, setEnvIncludeMode] = useState<EnvIncludeMode>('omit');
  const [keepKeys, setKeepKeys] = useState<Set<string>>(new Set());
  const [gather, setGather] = useState<Awaited<ReturnType<typeof gatherExportData>> | null>(null);
  const [exportPhase, setExportPhase] = useState<ExportPhase>('idle');
  const [savedPath, setSavedPath] = useState<string | null>(null);

  // Import state
  const [importPhase, setImportPhase] = useState<ImportPhase>('pick');
  const [importFileName, setImportFileName] = useState<string>('');
  const [importReading, setImportReading] = useState(false);
  const [importSelectedEnvs, setImportSelectedEnvs] = useState<Record<string, boolean>>({});
  const [importDisabledEnvs, setImportDisabledEnvs] = useState<Set<string>>(new Set());
  const [importedCollections, setImportedCollections] = useState<Collection[]>([]);
  const [environmentErrors, setEnvironmentErrors] = useState<{ name: string; error: string }[]>([]);
  const [pickWarning, setPickWarning] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [liveAnnounce, setLiveAnnounce] = useState('');
  const [retryStillFailing, setRetryStillFailing] = useState(false);
  const [retryLoading, setRetryLoading] = useState(false);
  const [existingEnvironments, setExistingEnvironments] = useState<Environment[]>([]);
  const [existingCollections, setExistingCollections] = useState<Collection[]>([]);
  const [importBundleMeta, setImportBundleMeta] = useState<{
    requestCount: number;
    someFilesUnparsed: boolean;
    methodsBySourceId: Record<string, RPCMethod[]>;
  } | null>(null);

  const rpcCollectionIds = useMemo(
    () => (gather?.collections || []).map((c) => c.id).filter(Boolean),
    [gather],
  );
  const { methodsByCollectionId } = useCollectionsRPCMethods(
    mode === 'import' ? [] : rpcCollectionIds,
  );

  const exportFileName = useMemo(() => {
    if (mode === 'export-all') return 'Owlpost collections.owlpost.zip';
    const name = bundle?.collections[0]?.name || gather?.collections[0]?.name || 'collection';
    return `${name}.owlpost.zip`;
  }, [mode, bundle, gather]);

  const title = useMemo(() => {
    if (mode === 'import') return 'Import collection';
    if (mode === 'export-all') return 'Export all collections';
    return 'Export collection';
  }, [mode]);

  const stripName = useMemo(() => {
    if (mode === 'export-all') return 'All collections';
    return (
      gather?.collections[0]?.name ||
      bundle?.collections[0]?.name ||
      'Collection'
    );
  }, [mode, gather, bundle]);

  const reset = useCallback(() => {
    setLoading(false);
    setError(null);
    setBundle(null);
    setClears([]);
    setWarnings([]);
    setEnvChecked({});
    setEnvIncludeMode('omit');
    setKeepKeys(new Set());
    setGather(null);
    setImportSelectedEnvs({});
    setExportPhase('idle');
    setSavedPath(null);
    // Import-specific resets
    setImportPhase('pick');
    setImportFileName('');
    setImportReading(false);
    setImportDisabledEnvs(new Set());
    setImportedCollections([]);
    setEnvironmentErrors([]);
    setPickWarning(null);
    setDragOver(false);
    setLiveAnnounce('');
    setRetryStillFailing(false);
    setRetryLoading(false);
    setExistingEnvironments([]);
    setExistingCollections([]);
    setImportBundleMeta(null);
  }, []);

  useEffect(() => {
    if (!open) {
      reset();
      return;
    }
    if (mode === 'import') return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const data = await gatherExportData(
          mode === 'export-all' ? 'all' : [collectionId || ''],
        );
        if (cancelled) return;
        setGather(data);
        setWarnings(data.warnings);
        setEnvIncludeMode('omit');
        const checked: Record<string, boolean> = {};
        for (const env of data.environments) checked[env.name] = false;
        setEnvChecked(checked);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, mode, collectionId, reset]);

  // Prevent browser from opening files while import modal is open
  useEffect(() => {
    if (!open || mode !== 'import') return;
    const prevent = (e: DragEvent) => { e.preventDefault(); };
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, [open, mode]);

  const setExportEnvIncludeMode = useCallback(
    (next: EnvIncludeMode) => {
      setEnvIncludeMode(next);
      if (!gather) return;
      if (next === 'omit') {
        const cleared: Record<string, boolean> = {};
        for (const env of gather.environments) cleared[env.name] = false;
        setEnvChecked(cleared);
        return;
      }
      if (gather.environments.length === 1) {
        setEnvChecked({ [gather.environments[0].name]: true });
        return;
      }
      const cleared: Record<string, boolean> = {};
      for (const env of gather.environments) cleared[env.name] = false;
      setEnvChecked(cleared);
    },
    [gather],
  );

  const previewExport = useCallback(() => {
    if (!gather) return;
    const selected =
      envIncludeMode === 'include'
        ? Object.entries(envChecked)
            .filter(([, v]) => v)
            .map(([k]) => k)
        : [];
    const built = buildShareBundle({
      collections: gather.collections,
      environments: gather.environments,
      selectedEnvironmentNames: selected,
      scope: mode === 'export-all' ? 'all' : 'collection',
      collectionProtos: gather.collectionProtos,
      globalProtos: gather.globalProtos,
      usedGlobalsByCollection: gather.usedGlobalsByCollection,
      protoFolderHintsByCollection: gather.protoFolderHintsByCollection,
      keepKeys,
    });
    setBundle(built);
    setClears(built.clears);
    setWarnings([...gather.warnings, ...built.warnings.map((w) => w.message)]);
  }, [gather, envChecked, envIncludeMode, keepKeys, mode]);

  useEffect(() => {
    if (gather && mode !== 'import') previewExport();
  }, [gather, envChecked, envIncludeMode, keepKeys, mode, previewExport]);

  const includedMeta = useMemo(() => {
    if (!bundle || !gather) return null;
    let grpc = 0;
    let http = 0;
    let protos = Object.keys(bundle.globalProtos).length;
    for (const shareCol of bundle.collections) {
      const source =
        gather.collections.find((c) => c.id === shareCol.sourceId) ||
        gather.collections.find((c) => c.name === shareCol.name);
      const rpc = source ? methodsByCollectionId[source.id] || [] : [];
      const items = source
        ? buildCollectionDisplayItems(source, rpc)
        : [];
      const counts = summarizeDisplayItems(items);
      grpc += counts.grpcCount;
      http += counts.httpCount;
      protos += Object.keys(shareCol.collectionProtos || {}).length;
    }
    return {
      collections: bundle.collections.length,
      grpc,
      http,
      protos,
    };
  }, [bundle, gather, methodsByCollectionId]);

  const protoReadFailed = warnings.includes(PROTO_FAIL_MSG);
  const stripCounts = includedMeta
    ? formatIncludedCounts(includedMeta.grpc, includedMeta.http, includedMeta.protos)
    : '';

  // Compute import collection preview names (accounting for each prior in bundle)
  const importCollectionNames = useMemo(() => {
    if (!bundle || mode !== 'import') return [];
    const result: string[] = [];
    const existingNames = existingCollections.map((c) => c.name);
    for (const col of bundle.collections) {
      const name = withImportedSuffix(col.name, [...existingNames, ...result]);
      result.push(name);
    }
    return result;
  }, [bundle, existingCollections, mode]);

  // Compute import env metadata for metaLabel / disabled
  const importEnvMeta = useMemo(() => {
    if (!bundle || mode !== 'import') return {};
    const meta: Record<string, { kind: 'new' | 'add' | 'none'; varCount: number; missingCount: number }> = {};
    for (const env of bundle.environments) {
      const existing = findEnvCaseInsensitive(existingEnvironments, env.name);
      const varCount = Object.keys(env.variables || {}).length;
      if (!existing) {
        meta[env.name] = { kind: 'new', varCount, missingCount: 0 };
      } else {
        const existingKeys = new Set(
          Object.keys(existing.variables || {}).map((k) => k.toLowerCase()),
        );
        const missingCount = Object.keys(env.variables || {}).filter(
          (k) => !existingKeys.has(k.toLowerCase()),
        ).length;
        if (missingCount === 0) {
          meta[env.name] = { kind: 'none', varCount, missingCount: 0 };
        } else {
          meta[env.name] = { kind: 'add', varCount, missingCount };
        }
      }
    }
    return meta;
  }, [bundle, existingEnvironments, mode]);

  // Visible clears for import preview (filtered by env ticked state)
  const importVisibleClears = useMemo(() => {
    if (mode !== 'import' || !bundle) return clears;
    return clears.filter((c) => {
      if (c.where.startsWith('environment:')) {
        const envName = c.where.slice('environment:'.length).trim();
        const envKey = Object.keys(importSelectedEnvs).find(
          (k) => k.toLowerCase() === envName.toLowerCase(),
        );
        if (!envKey || !importSelectedEnvs[envKey]) return false;
        // Omit keys the existing env already has
        const existing = findEnvCaseInsensitive(existingEnvironments, envName);
        if (existing) {
          const existingKeySet = new Set(
            Object.keys(existing.variables || {}).map((k) => k.toLowerCase()),
          );
          if (existingKeySet.has(c.key.toLowerCase())) return false;
        }
        return true;
      }
      return true;
    });
  }, [mode, bundle, clears, importSelectedEnvs, existingEnvironments]);

  /** Close after a successful import, calling onDone with created collection ids. */
  const closeAfterImport = useCallback(
    (collections?: Collection[]) => {
      // Only trust an explicit Collection[] — onClick handlers must not pass the MouseEvent.
      const source = Array.isArray(collections) ? collections : importedCollections;
      const ids = source.map((c) => c.id);
      onDone?.({ importedCollectionIds: ids });
      onClose();
    },
    [importedCollections, onDone, onClose],
  );

  /** Load bytes from a picked or dropped file into import preview state. */
  const loadImportBytes = useCallback(
    async (bytes: Uint8Array, fileName: string, opts: { replacing: boolean }) => {
      try {
        const parsed = await readShareBundle(bytes);
        const [freshEnvs, backend] = await Promise.all([
          environmentsApi.list().catch(() => [] as Environment[]),
          Promise.resolve(resolveWorkspaceBackend()),
        ]);
        const freshCols = await backend.listCollections().catch(() => [] as Collection[]);

        // Compute importSelectedEnvs
        const selected: Record<string, boolean> = {};
        const disabled = new Set<string>();

        for (const env of parsed.environments) {
          const existing = findEnvCaseInsensitive(freshEnvs, env.name);
          if (!existing) {
            selected[env.name] = true; // new → ticked
          } else {
            const existingKeys = new Set(
              Object.keys(existing.variables || {}).map((k) => k.toLowerCase()),
            );
            const hasMissingKeys = Object.keys(env.variables || {}).some(
              (k) => !existingKeys.has(k.toLowerCase()),
            );
            if (hasMissingKeys) {
              selected[env.name] = false; // colliding with missing keys → unticked (enabled)
            } else {
              selected[env.name] = false; // colliding, nothing new → disabled
              disabled.add(env.name);
            }
          }
        }

        const { requestCount, someFilesUnparsed, methodsBySourceId } =
          countBundleRequests(parsed);

        const repeatImport = parsed.collections.some((pc) =>
          pc.sourceId
            ? freshCols.some((c) => c.importedFrom?.sourceId === pc.sourceId)
            : false,
        );

        const announcement = formatLoadAnnouncement({
          bundle: parsed,
          requestCount,
          repeatImport,
        });

        setBundle(parsed);
        setClears(parsed.clears);
        setWarnings(parsed.warnings.map((w) => w.message));
        setImportSelectedEnvs(selected);
        setImportDisabledEnvs(disabled);
        setImportFileName(fileName);
        setExistingEnvironments(freshEnvs);
        setExistingCollections(freshCols);
        setPickWarning(null);
        setImportPhase('preview');
        setLiveAnnounce(announcement);
        setImportBundleMeta({ requestCount, someFilesUnparsed, methodsBySourceId });
      } catch (e) {
        const currentName = importFileName;
        const currentBundle = bundle;
        if (opts.replacing && currentBundle && currentName) {
          setPickWarning(`That file couldn\u2019t be read. Still showing ${currentName}.`);
        } else {
          if (e instanceof ShareBundleError) {
            const msg = e.message;
            if (msg.includes('no collections')) {
              setPickWarning('This export has no collections.');
            } else if (msg.includes('too large')) {
              setPickWarning('File is too large (max 20\u00a0MB).');
            } else {
              setPickWarning(msg);
            }
          } else {
            setPickWarning(e instanceof Error ? e.message : String(e));
          }
        }
      }
    },
    [bundle, importFileName],
  );

  /** Handle a File object (from input or drop). */
  const handleFileSelected = useCallback(
    async (file: File) => {
      const isReplacing = importPhase === 'preview' && !!bundle;
      if (file.size > SHARE_MAX_COMPRESSED_BYTES) {
        const msg = 'File is too large (max 20\u00a0MB).';
        if (isReplacing) {
          setPickWarning(`That file couldn\u2019t be read. Still showing ${importFileName}.`);
        } else {
          setPickWarning(msg);
        }
        return;
      }
      setImportReading(true);
      if (!isReplacing) {
        setPickWarning(null);
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await loadImportBytes(bytes, file.name, { replacing: isReplacing });
      } finally {
        setImportReading(false);
      }
    },
    [importPhase, bundle, importFileName, loadImportBytes],
  );

  const handlePickImport = useCallback(async () => {
    if (window.dh?.openShareBundle) {
      setImportReading(true);
      setPickWarning(null);
      try {
        const file = await window.dh.openShareBundle();
        if (!file) return;
        const fileName = (file as { name?: string }).name || 'bundle.owlpost.zip';
        const bytes = new Uint8Array((file as { data: ArrayBuffer | Uint8Array | number[] }).data);
        const isReplacing = importPhase === 'preview' && !!bundle;
        await loadImportBytes(bytes, fileName, { replacing: isReplacing });
      } finally {
        setImportReading(false);
      }
    } else {
      fileInputRef.current?.click();
    }
  }, [importPhase, bundle, loadImportBytes]);

  const handleConfirmImport = useCallback(async () => {
    if (!bundle || importPhase !== 'preview') return;
    setLoading(true);
    setError(null);
    try {
      const selected = Object.entries(importSelectedEnvs)
        .filter(([, v]) => v)
        .map(([k]) => k);
      const result = await writeImportedBundle({
        bundle,
        selectedEnvironmentNames: selected,
        existingCollections,
        existingEnvironments,
        ownerSub,
      });
      setImportedCollections(result.collections);
      if (result.environmentErrors.length) {
        setEnvironmentErrors(result.environmentErrors);
        setImportPhase('partial');
        // Focus retry button after state update
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            retryBtnRef.current?.focus({ preventScroll: true });
          });
        });
      } else {
        // Pass ids directly — setState has not flushed yet, so closeAfterImport()
        // would still see the previous empty importedCollections.
        closeAfterImport(result.collections);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [
    bundle,
    importPhase,
    importSelectedEnvs,
    existingCollections,
    existingEnvironments,
    ownerSub,
    closeAfterImport,
  ]);

  const handleRetryEnvironments = useCallback(async () => {
    if (!bundle) return;
    setRetryLoading(true);
    setRetryStillFailing(false);
    try {
      const freshEnvs = await environmentsApi.list().catch(() => [] as Environment[]);
      const stillFailingNames = environmentErrors.map((e) => e.name);
      const result = await writeImportedBundle({
        bundle,
        selectedEnvironmentNames: stillFailingNames,
        existingCollections: [],
        existingEnvironments: freshEnvs,
        ownerSub,
        environmentsOnly: true,
      });
      if (result.environmentErrors.length === 0) {
        const name =
          bundle.collections.length === 1
            ? bundle.collections[0].name
            : plural(bundle.collections.length, 'collection');
        setLiveAnnounce(`Imported ${name} and its environments`);
        closeAfterImport(importedCollections);
      } else if (result.environmentErrors.length < environmentErrors.length) {
        setEnvironmentErrors(result.environmentErrors);
      } else {
        setRetryStillFailing(true);
      }
    } catch {
      setRetryStillFailing(true);
    } finally {
      setRetryLoading(false);
    }
  }, [bundle, environmentErrors, ownerSub, closeAfterImport, importedCollections]);

  const handleExport = useCallback(async () => {
    if (!bundle || exportPhase === 'saved') {
      if (exportPhase === 'saved') {
        onDone?.();
        onClose();
      }
      return;
    }
    setLoading(true);
    setError(null);
    setExportPhase('building');
    try {
      const bytes = zipShareBundle(bundle);
      const name = exportFileName;
      if (isDesktop && window.dh?.saveShareBundle) {
        const result = await window.dh.saveShareBundle({
          defaultName: name,
          data: Array.from(bytes),
        });
        if (result?.canceled) {
          setExportPhase('idle');
          return;
        }
        if (result?.path) setSavedPath(result.path);
        else setSavedPath(name);
        setExportPhase('saved');
      } else {
        const blob = new Blob([Uint8Array.from(bytes)], { type: 'application/zip' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        a.click();
        URL.revokeObjectURL(url);
        setSavedPath(name);
        setExportPhase('saved');
      }
    } catch (e) {
      setExportPhase('idle');
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [bundle, exportPhase, exportFileName, isDesktop, onClose, onDone]);

  const handleShowInFolder = useCallback(() => {
    if (!savedPath || !window.dh?.showItemInFolder) return;
    if (!savedPath.includes('/') && !savedPath.includes('\\')) return;
    void window.dh.showItemInFolder(savedPath);
  }, [savedPath]);

  const toggleKeep = useCallback((key: string, checked: boolean) => {
    setKeepKeys((prev) => {
      const next = new Set(prev);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  useInitialFocus(
    exportBtnRef,
    open && mode !== 'import' && !!bundle && exportPhase === 'idle',
  );
  useInitialFocus(chooseFileBtnRef, open && mode === 'import' && importPhase === 'pick');
  useInitialFocus(importBtnRef, open && mode === 'import' && importPhase === 'preview');

  // Keyboard handler
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Disable Esc while retry is loading
        if (retryLoading) return;
        if (loading && exportPhase === 'building') return;
        // Disable Esc during active import (no Cancel button)
        if (mode === 'import' && loading) return;
        e.preventDefault();
        if (importPhase === 'partial') {
          closeAfterImport();
          return;
        }
        onClose();
        return;
      }
      if (e.key === 'Enter') {
        const target = e.target as HTMLElement | null;
        if (target?.closest('input[type="checkbox"]')) return;
        if (target?.tagName === 'TEXTAREA' || target?.tagName === 'BUTTON') return;
        if (mode === 'import') return; // Enter shortcut off for import
        if (!bundle || loading || exportPhase === 'building') return;
        e.preventDefault();
        void handleExport();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, loading, exportPhase, mode, bundle, handleExport, importPhase, retryLoading, closeAfterImport]);

  // Must run every render (including open=false) — keep above the early return.
  const importStrip = useMemo(() => {
    if (!bundle || importPhase !== 'preview') return null;
    const multi = bundle.collections.length > 1;
    let grpcTotal = 0;
    let httpTotal = 0;
    for (const col of bundle.collections) {
      const methods = importBundleMeta?.methodsBySourceId[col.sourceId || col.name] || [];
      const items = buildCollectionDisplayItems(shareColAsCollection(col), methods);
      const sums = summarizeDisplayItems(items);
      grpcTotal += sums.grpcCount;
      httpTotal += sums.httpCount;
    }
    const counts = formatStripCounts(grpcTotal, httpTotal);
    const dateRaw = bundle.collections[0]?.exportedAt || bundle.manifest.exportedAt;
    const dateStr = dateRaw
      ? (() => {
          const d = new Date(dateRaw);
          return Number.isNaN(d.getTime())
            ? null
            : d.toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              });
        })()
      : null;
    const priors = bundle.collections
      .map((col) => {
        if (!col.sourceId) return null;
        const prior = existingCollections.find(
          (c) => c.importedFrom?.sourceId === col.sourceId,
        );
        return prior ? { sourceName: col.name, existingName: prior.name } : null;
      })
      .filter(Boolean) as { sourceName: string; existingName: string }[];
    return {
      multi,
      counts,
      dateStr,
      priors,
      name: multi
        ? plural(bundle.collections.length, 'collection')
        : bundle.collections[0]?.name || '',
      importedName: importCollectionNames[0] || bundle.collections[0]?.name || '',
    };
  }, [
    bundle,
    importPhase,
    importBundleMeta,
    existingCollections,
    importCollectionNames,
  ]);

  if (!open) return null;

  const exportReady = mode !== 'import' && !!gather && !!bundle;
  const checkingProtos = mode !== 'import' && loading && !gather;
  const busy = (loading && exportPhase === 'building') || exportPhase === 'building';
  const exportAllEmpty = mode === 'export-all' && gather !== null && gather.collections.length === 0;
  const envPickRequired =
    mode !== 'import' &&
    envIncludeMode === 'include' &&
    (gather?.environments.length || 0) > 1 &&
    !Object.values(envChecked).some(Boolean);
  const exportBlocked = warnings.some((w) => w.startsWith('Cannot share:'));
  const exportDisabled =
    busy ||
    !bundle ||
    checkingProtos ||
    (mode !== 'import' && loading && !bundle) ||
    envPickRequired ||
    exportAllEmpty ||
    exportBlocked;

  const footerStatus = (() => {
    if (mode === 'import') return null; // handled separately
    if (exportPhase === 'building') return 'Building file\u2026';
    if (exportPhase === 'saved') {
      return savedPath?.includes('/') || savedPath?.includes('\\')
        ? `Saved to ${savedPath}`
        : `Saved ${savedPath || exportFileName}`;
    }
    return exportFileName;
  })();

  const canShowInFolder =
    exportPhase === 'saved' &&
    isDesktop &&
    !!savedPath &&
    (savedPath.includes('/') || savedPath.includes('\\')) &&
    !!window.dh?.showItemInFolder;
  const showInFolderLabel =
    typeof navigator !== 'undefined' && /Win/i.test(navigator.platform)
      ? 'Show in Explorer'
      : typeof navigator !== 'undefined' && /Linux/i.test(navigator.platform)
        ? 'Show in folder'
        : 'Show in Finder';

  // Import CTA label
  const importCtaLabel = (() => {
    if (!bundle) return 'Import';
    const n = bundle.collections.length;
    if (loading) return n > 1 ? `Importing ${n} collections\u2026` : 'Importing\u2026';
    return n > 1 ? `Import ${n} collections` : 'Import';
  })();

  const importCanClose = !retryLoading && !(mode === 'import' && loading);

  return (
    <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-xs flex items-center justify-center z-50">
      {/* Hidden file input for web import */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".zip,application/zip"
        className="sr-only"
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          // Reset so the same file can be re-picked
          e.target.value = '';
          void handleFileSelected(file);
        }}
      />
      {/* Always mounted so polite announcements are heard (region must exist before the message). */}
      <div role="status" aria-live="polite" className="sr-only">
        {liveAnnounce}
      </div>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-modal-title"
        className="dh-modal-shell grid grid-rows-[auto_1fr_auto]"
      >
        <div className="dh-modal-header !items-start">
          <div className="min-w-0 pr-3">
            <h2 id="share-modal-title" className="text-lg font-semibold text-fg">
              {title}
            </h2>
            <p className="text-[13px] text-muted mt-1">
              {mode === 'import'
                ? 'Add a shared collection as a new copy. Secrets come in empty for you to fill in.'
                : 'Save a collection as a file you can share. Secrets are removed.'}
            </p>
          </div>
          <button
            type="button"
            onClick={importPhase === 'partial' ? () => closeAfterImport() : onClose}
            disabled={busy || !importCanClose}
            className="text-muted hover:text-fg transition-colors disabled:opacity-50"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 overflow-hidden flex flex-col">
          {error && (
            <div className="mx-5 mt-3 rounded-md border border-danger/40 bg-danger/10 text-danger-fg text-sm px-3 py-2 shrink-0">
              {error}
            </div>
          )}

          {/* ── EXPORT MODE ─────────────────────────────────────── */}
          {mode !== 'import' && (
            <>
              {/* Collection strip */}
              <div className="px-5 pt-4 shrink-0">
                <div className="rounded-md bg-card px-3 py-2.5">
                  <CollectionStripRow name={stripName} counts={stripCounts || undefined} />
                </div>
              </div>

              <div className="min-h-0 flex-1 grid grid-cols-1 sm:grid-cols-12 overflow-hidden mt-3">
                <div className="min-h-0 overflow-y-auto custom-scrollbar px-5 py-4 border-b sm:border-b-0 sm:border-r border-border sm:col-span-8">
                  <div className="min-h-10">
                    <h3 className="text-[13px] font-semibold text-fg m-0">What&apos;s in the file</h3>
                    <p className="text-xs text-muted mt-0.5">Always included</p>
                  </div>
                  <div className="mt-4">
                    {checkingProtos && (
                      <p className="text-sm text-muted inline-flex items-center gap-2">
                        <Loader2 className="size-3.5 animate-spin shrink-0" aria-hidden />
                        Checking protos…
                      </p>
                    )}
                    {exportAllEmpty && (
                      <p className="text-sm text-muted">No collections to export.</p>
                    )}
                    {exportReady && !exportAllEmpty && (
                      <>
                        {protoReadFailed && (
                          <p className="text-xs text-warning-fg mb-3">{PROTO_FAIL_MSG}</p>
                        )}
                        <ExportIncludedBody
                          shareCollections={bundle!.collections}
                          sourceCollections={gather!.collections}
                          methodsByCollectionId={methodsByCollectionId}
                          matchedByBasenameByCollection={gather!.matchedByBasenameByCollection}
                          exportAll={mode === 'export-all'}
                        />
                        {warnings
                          .filter((w) => w !== PROTO_FAIL_MSG)
                          .slice(0, 3)
                          .map((w) => (
                            <p key={w} className="text-xs text-muted mt-3 truncate" title={w}>
                              {w}
                            </p>
                          ))}
                      </>
                    )}
                  </div>
                </div>

                <div className="min-h-0 overflow-y-auto custom-scrollbar px-5 py-4 sm:col-span-4">
                  <div className="min-h-10">
                    <h3 className="text-[13px] font-semibold text-fg m-0">Environments &amp; secrets</h3>
                  </div>
                  <div className="mt-4 space-y-5">
                    {checkingProtos ? (
                      <p className="text-sm text-muted">Preparing…</p>
                    ) : exportReady ? (
                      <>
                        <ExportEnvironmentsSection
                          envs={gather!.environments}
                          includeMode={envIncludeMode}
                          onIncludeModeChange={setExportEnvIncludeMode}
                          checkedMap={envChecked}
                          onToggleEnv={(name, checked) =>
                            setEnvChecked((prev) => ({ ...prev, [name]: checked }))
                          }
                        />
                        <ClearedValuesSection
                          clears={clears}
                          keepKeys={keepKeys}
                          onToggleKeep={toggleKeep}
                          gather={gather}
                          bundle={bundle}
                          emptyMessage="No secrets found."
                        />
                      </>
                    ) : null}
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ── IMPORT MODE ─────────────────────────────────────── */}
          {mode === 'import' && (
            <div className="min-h-0 flex-1 overflow-hidden flex flex-col">

              {/* PICK phase */}
              {importPhase === 'pick' && (
                <div
                  className={`m-5 flex-1 min-h-0 border-2 border-dashed rounded-lg flex flex-col items-center justify-center gap-3 px-6 py-10 text-center transition-colors ${
                    dragOver ? 'border-accent bg-accent/5' : 'border-border'
                  }`}
                  onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragOver(true); }}
                  onDragEnter={(e) => { e.preventDefault(); e.stopPropagation(); setDragOver(true); }}
                  onDragLeave={(e) => {
                    e.stopPropagation();
                    // Ignore leave events that stay inside the zone (e.g. over Choose file…).
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                    setDragOver(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDragOver(false);
                    const files = Array.from(e.dataTransfer.files || []);
                    const zip =
                      files.find((f) => /\.zip$/i.test(f.name)) || files[0];
                    if (zip) void handleFileSelected(zip);
                  }}
                >
                  {importReading ? (
                    <>
                      <Loader2 className="h-8 w-8 text-muted animate-spin" aria-hidden />
                      <p className="text-sm text-muted">Reading file…</p>
                    </>
                  ) : (
                    <>
                      <Upload className="h-8 w-8 text-muted" aria-hidden />
                      <p className="text-sm text-fg font-medium">Drop an .owlpost.zip here</p>
                      <p className="text-xs text-muted">or</p>
                      <button
                        ref={chooseFileBtnRef}
                        type="button"
                        className={`${appSecondaryButtonClass} focus:ring-0 focus-visible:ring-2 focus-visible:ring-accent/50`}
                        onClick={handlePickImport}
                      >
                        Choose file…
                      </button>
                      <p className="text-xs text-muted">Made with Export collection in Owlpost.</p>
                    </>
                  )}
                  {pickWarning && (
                    <p className="text-sm text-warning-fg max-w-sm">
                      {pickWarning}
                    </p>
                  )}
                </div>
              )}

              {/* PREVIEW phase */}
              {importPhase === 'preview' && bundle && (
                <>
                  {/* Collection strip */}
                  <div className="px-5 pt-4 shrink-0 space-y-2">
                    {importStrip && (
                      <div className="rounded-md bg-card px-3 py-2.5">
                        <CollectionStripRow
                          name={importStrip.name}
                          counts={importStrip.counts || undefined}
                        />
                        {importStrip.multi ? (
                          <div className="pl-6 mt-1 text-xs text-muted">
                            Each is added as a new copy with (imported) in its name
                            {importStrip.dateStr ? ` · Exported ${importStrip.dateStr}` : ''}
                          </div>
                        ) : (
                          <div className="pl-6 mt-1 text-xs text-muted flex flex-wrap items-center gap-x-2">
                            <span>
                              Will be added as{' '}
                              <span className="text-fg">{importStrip.importedName}</span>
                            </span>
                            {importStrip.dateStr && (
                              <span>· Exported {importStrip.dateStr}</span>
                            )}
                          </div>
                        )}
                        {importStrip.priors.map((p) => (
                          <p key={p.sourceName} className="pl-6 mt-1 text-xs text-warning-fg">
                            {importStrip.multi
                              ? `You already imported ${p.sourceName} as ${p.existingName}. Importing again adds another copy.`
                              : `You already imported this as ${p.existingName}. Importing again adds another copy.`}
                          </p>
                        ))}
                      </div>
                    )}
                    {pickWarning && (
                      <p className="text-sm text-warning-fg">{pickWarning}</p>
                    )}
                  </div>

                  {/* Two-column body */}
                  <div className="min-h-0 flex-1 grid grid-cols-1 sm:grid-cols-12 overflow-hidden mt-3">
                    {/* Left: what's in the file */}
                    <div className="min-h-0 overflow-y-auto custom-scrollbar px-5 py-4 border-b sm:border-b-0 sm:border-r border-border sm:col-span-8">
                      <div className="mt-0">
                        <ExportIncludedBody
                          shareCollections={bundle.collections}
                          sourceCollections={
                            importBundleMeta
                              ? bundle.collections.map((c) => shareColAsCollection(c))
                              : []
                          }
                          methodsByCollectionId={
                            importBundleMeta?.methodsBySourceId ?? {}
                          }
                          exportAll={bundle.collections.length > 1}
                        />
                        {importBundleMeta?.someFilesUnparsed && (
                          <p className="text-xs text-muted mt-3">
                            Some methods will show after import.
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Right: environments & secrets */}
                    <div className="min-h-0 overflow-y-auto custom-scrollbar px-5 py-4 sm:col-span-4">
                      <div className="min-h-10 mb-4">
                        <h3 className="text-[13px] font-semibold text-fg m-0">
                          Environments &amp; secrets
                        </h3>
                      </div>
                      <div className="space-y-5">
                        <ImportEnvironmentList
                          envs={bundle.environments}
                          checkedMap={importSelectedEnvs}
                          disabledSet={importDisabledEnvs}
                          onChange={(name, checked) =>
                            setImportSelectedEnvs((prev) => ({ ...prev, [name]: checked }))
                          }
                          metaLabel={(env) => {
                            const meta = importEnvMeta[env.name];
                            if (!meta) return null;
                            if (meta.kind === 'new') {
                              return <>{plural(meta.varCount, 'variable')}</>;
                            }
                            if (meta.kind === 'add') {
                              return (
                                <>
                                  You have this · adds {plural(meta.missingCount, 'missing variable')}
                                </>
                              );
                            }
                            // none
                            return <>You have this · nothing to add</>;
                          }}
                        />
                        <ClearedValuesSection
                          clears={importVisibleClears}
                          keepKeys={new Set()}
                          onToggleKeep={() => {}}
                          gather={null}
                          bundle={bundle}
                          emptyMessage="Nothing to fill in."
                          readOnly
                          importMode
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* PARTIAL phase */}
              {importPhase === 'partial' && (
                <div className="min-h-0 flex-1 grid grid-cols-1 sm:grid-cols-12 overflow-hidden">
                  {/* Left: imported collections */}
                  <div className="min-h-0 overflow-y-auto custom-scrollbar px-5 py-4 border-b sm:border-b-0 sm:border-r border-border sm:col-span-8">
                    <h3 className="text-[13px] font-semibold text-fg mb-3">Imported</h3>
                    <div className="space-y-1.5">
                      {importedCollections.map((col) => (
                        <div
                          key={col.id}
                          className="rounded-md bg-card px-3 py-2.5"
                        >
                          <CollectionStripRow name={col.name} />
                        </div>
                      ))}
                    </div>
                  </div>
                  {/* Right: failed environments */}
                  <div className="min-h-0 overflow-y-auto custom-scrollbar px-5 py-4 sm:col-span-4">
                    <h3 className="text-[13px] font-semibold text-warning-fg mb-1">
                      Environments not added
                    </h3>
                    <p className="text-xs text-muted mb-3">
                      These weren&apos;t added. Retry now, or create them in Environments.
                    </p>
                    <div className="space-y-2">
                      {environmentErrors.map(({ name, error: errMsg }) => (
                        <div key={name} className="rounded-md bg-warning/5 border border-warning/20 px-3 py-2">
                          <p className="text-sm font-medium text-warning-fg">{name}</p>
                          <p className="text-xs text-muted mt-0.5">{errMsg}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── FOOTER ───────────────────────────────────────────── */}
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-border shrink-0">
          {/* Footer left */}
          {mode !== 'import' ? (
            <span
              data-testid="share-footer-status"
              className={`text-sm truncate min-w-0 inline-flex items-center gap-2 ${
                exportPhase === 'saved' ? 'text-success-fg' : 'text-muted'
              }`}
            >
              {exportPhase === 'idle' && footerStatus && (
                <FileArchive className="size-3.5 shrink-0" aria-hidden />
              )}
              {exportPhase === 'idle' && footerStatus ? (
                <TruncatedFileName fileName={footerStatus} className="text-sm" />
              ) : (
                <span className="truncate">{footerStatus}</span>
              )}
            </span>
          ) : importPhase === 'partial' ? (
            <span className="text-sm text-warning-fg shrink-0">Imported with problems</span>
          ) : importPhase === 'preview' ? (
            <span className="text-sm text-muted min-w-0 inline-flex items-center gap-2 truncate">
              {importReading ? (
                <>
                  <FileArchive className="size-3.5 shrink-0" aria-hidden />
                  {pickWarning ? (
                    <span className="truncate text-warning-fg">{pickWarning}</span>
                  ) : (
                    <>
                      <TruncatedFileName fileName={importFileName} className="text-sm truncate" />
                      <span className="shrink-0 text-muted">· Reading file…</span>
                    </>
                  )}
                </>
              ) : (
                <>
                  <FileArchive className="size-3.5 shrink-0" aria-hidden />
                  <TruncatedFileName fileName={importFileName} className="text-sm" />
                  {!loading && (
                    <button
                      type="button"
                      className="text-xs text-accent hover:underline shrink-0 ml-1"
                      onClick={handlePickImport}
                    >
                      Choose another file
                    </button>
                  )}
                </>
              )}
            </span>
          ) : (
            /* pick phase footer left: empty */
            <span />
          )}

          {/* Footer right */}
          <div className="flex items-center gap-2 shrink-0">
            {mode !== 'import' && (
              <>
                {canShowInFolder && (
                  <button
                    type="button"
                    data-testid="share-show-in-folder"
                    className={appSecondaryButtonClass}
                    onClick={handleShowInFolder}
                  >
                    {showInFolderLabel}
                  </button>
                )}
                {exportPhase !== 'saved' && (
                  <button
                    type="button"
                    data-testid="share-cancel-btn"
                    onClick={onClose}
                    disabled={busy}
                    className={appSecondaryButtonClass}
                  >
                    Cancel
                  </button>
                )}
                <button
                  ref={exportBtnRef}
                  type="button"
                  data-testid="share-export-btn"
                  className={`${appPrimaryButtonClass} focus:ring-0 focus-visible:ring-2 focus-visible:ring-accent/50`}
                  disabled={exportDisabled && exportPhase !== 'saved'}
                  onClick={handleExport}
                >
                  {exportPhase === 'building'
                    ? 'Export\u2026'
                    : exportPhase === 'saved'
                      ? 'Done'
                      : isDesktop
                        ? 'Export\u2026'
                        : 'Download'}
                </button>
              </>
            )}

            {mode === 'import' && importPhase === 'partial' && (
              <>
                <div className="flex items-center gap-2">
                  {retryStillFailing && (
                    <span className="text-xs text-muted">Still failing</span>
                  )}
                  <button
                    ref={retryBtnRef}
                    type="button"
                    className={`${appSecondaryButtonClass} focus:ring-0 focus-visible:ring-2 focus-visible:ring-accent/50`}
                    disabled={retryLoading}
                    onClick={handleRetryEnvironments}
                  >
                    {retryLoading ? (
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                        Retrying…
                      </span>
                    ) : (
                      'Retry environments'
                    )}
                  </button>
                  <button
                    ref={doneBtnRef}
                    type="button"
                    className={`${appPrimaryButtonClass} focus:ring-0 focus-visible:ring-2 focus-visible:ring-accent/50`}
                    disabled={retryLoading}
                    onClick={() => closeAfterImport()}
                  >
                    Done
                  </button>
                </div>
              </>
            )}

            {mode === 'import' && importPhase !== 'partial' && (
              <>
                {!loading && (
                  <button
                    type="button"
                    data-testid="share-cancel-btn"
                    onClick={onClose}
                    disabled={importReading}
                    className={appSecondaryButtonClass}
                  >
                    Cancel
                  </button>
                )}
                <button
                  ref={importBtnRef}
                  type="button"
                  data-testid="share-import-btn"
                  className={`${appPrimaryButtonClass} focus:ring-0 focus-visible:ring-2 focus-visible:ring-accent/50`}
                  disabled={!bundle || importPhase !== 'preview' || loading || importReading}
                  onClick={handleConfirmImport}
                >
                  {importCtaLabel}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShareModal;
