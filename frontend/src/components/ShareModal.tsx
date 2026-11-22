import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, FileArchive, Folder, Loader2, Lock, Upload, X } from 'lucide-react';
import { useAuth0 } from '@auth0/auth0-react';
import { buildShareBundle, zipShareBundle } from '../lib/share/buildBundle';
import { gatherExportData } from '../lib/share/exportGather';
import { readShareBundle, ShareBundleError, SHARE_MAX_COMPRESSED_BYTES } from '../lib/share';
import { writeImportedBundle } from '../lib/share/writeImport';
import { isSensitiveForExport } from '../lib/share/sensitive';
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
import { useScrollLock } from '../lib/useScrollLock';
import { appPrimaryButtonClass, appSecondaryButtonClass } from './requestActionButton';
import { GrpcMethodTypeIcon } from './GrpcMethodTypeIcon';
import { Tooltip } from './Tooltip';

type Mode = 'export-one' | 'export-all' | 'import';

type Props = {
  open: boolean;
  mode: Mode;
  collectionId?: string;
  onClose: () => void;
  onDone?: () => void;
};

type ExportPhase = 'idle' | 'building' | 'saved';

const PROTO_FAIL_MSG = 'Protos couldn’t be read and won’t be included';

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

function formatWhere(where: string): string {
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
  return `${shown.slice(0, 12)}…`;
}

/** Shorten without surrounding quotes (for env var preview). */
function shortenPlainValue(value: string): string {
  if (value.length <= 14) return value;
  return `${value.slice(0, 12)}…`;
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
  return parts.join(' · ');
}

const WONT_APPEAR_TIP =
  "Its proto comes from your local proto folder, which isn't included in the export.";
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
                  won't appear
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
          {missingCount} method{missingCount === 1 ? '' : 's'} won't appear for the recipient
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
  onChange,
  metaLabel,
}: {
  envs: EnvListItem[];
  checkedMap: Record<string, boolean>;
  onChange: (name: string, checked: boolean) => void;
  metaLabel: (env: EnvListItem) => React.ReactNode;
}) {
  return (
    <section>
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <h4 className="text-xs font-medium text-fg/80 m-0">Environments</h4>
        <span className="text-xs text-muted">
          {Object.values(checkedMap).filter(Boolean).length} of {envs.length}
        </span>
      </div>
      {envs.length === 0 ? (
        <p className="text-sm text-muted">No environments.</p>
      ) : (
        <div>
          {envs.map((env) => (
            <label
              key={env.name}
              className="flex items-center gap-2.5 py-2 text-sm text-fg cursor-pointer border-t border-border/60 first:border-t-0 min-w-0"
            >
              <input
                type="checkbox"
                className={CHECKBOX_CLASS}
                checked={!!checkedMap[env.name]}
                onChange={(e) => onChange(env.name, e.target.checked)}
              />
              <span className="grow truncate min-w-0">{env.name}</span>
              <span className="text-xs shrink-0 text-right text-muted">{metaLabel(env)}</span>
            </label>
          ))}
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
}: {
  clears: ShareClear[];
  keepKeys: Set<string>;
  onToggleKeep: (key: string, checked: boolean) => void;
  gather: Awaited<ReturnType<typeof gatherExportData>> | null;
  bundle: ShareBundle | null;
  emptyMessage: string;
  /** Import: list cleared keys without Keep checkboxes. */
  readOnly?: boolean;
}) {
  const keepable = readOnly ? [] : clears.filter((c) => c.keepable);
  const forced = readOnly ? clears : clears.filter((c) => !c.keepable);

  return (
    <section>
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <h4 className="text-xs font-medium text-fg/80 m-0">Removed from the file</h4>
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
          {forced.map((c) => (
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
          ))}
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
  const focusedOnce = useRef(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<ShareBundle | null>(null);
  const [clears, setClears] = useState<ShareClear[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [envChecked, setEnvChecked] = useState<Record<string, boolean>>({});
  const [envIncludeMode, setEnvIncludeMode] = useState<EnvIncludeMode>('omit');
  const [keepKeys, setKeepKeys] = useState<Set<string>>(new Set());
  const [gather, setGather] = useState<Awaited<ReturnType<typeof gatherExportData>> | null>(null);
  const [importSelectedEnvs, setImportSelectedEnvs] = useState<Record<string, boolean>>({});
  const [exportPhase, setExportPhase] = useState<ExportPhase>('idle');
  const [savedPath, setSavedPath] = useState<string | null>(null);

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
    if (mode === 'import') return 'Import Owlpost Bundle';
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
    focusedOnce.current = false;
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

  const handlePickImport = async () => {
    setLoading(true);
    setError(null);
    try {
      let bytes: Uint8Array;
      if (window.dh?.openShareBundle) {
        const file = await window.dh.openShareBundle();
        if (!file) {
          setLoading(false);
          return;
        }
        if (file.size > SHARE_MAX_COMPRESSED_BYTES) {
          throw new ShareBundleError('Zip is too large (max 20 MB)');
        }
        bytes = new Uint8Array(file.data);
      } else {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.zip,application/zip';
        const file = await new Promise<File | null>((resolve) => {
          input.onchange = () => resolve(input.files?.[0] || null);
          input.click();
        });
        if (!file) {
          setLoading(false);
          return;
        }
        if (file.size > SHARE_MAX_COMPRESSED_BYTES) {
          throw new ShareBundleError('Zip is too large (max 20 MB)');
        }
        bytes = new Uint8Array(await file.arrayBuffer());
      }
      const parsed = await readShareBundle(bytes);
      setBundle(parsed);
      setClears(parsed.clears);
      setWarnings(parsed.warnings.map((w) => w.message));
      const existing = await environmentsApi.list().catch(() => []);
      const existingNames = new Set(existing.map((e) => e.name.trim().toLowerCase()));
      const selected: Record<string, boolean> = {};
      for (const env of parsed.environments) {
        selected[env.name] = !existingNames.has(env.name.trim().toLowerCase());
      }
      setImportSelectedEnvs(selected);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!bundle) return;
    setLoading(true);
    setError(null);
    try {
      const backend = resolveWorkspaceBackend();
      const existingCollections = await backend.listCollections();
      const existingEnvironments = await environmentsApi.list().catch(() => []);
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
      if (result.environmentErrors.length) {
        setError(
          `Collections imported, but some environments failed: ${result.environmentErrors
            .map((e) => `${e.name}: ${e.error}`)
            .join('; ')}`,
        );
      } else {
        onDone?.();
        onClose();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const toggleKeep = useCallback((key: string, checked: boolean) => {
    setKeepKeys((prev) => {
      const next = new Set(prev);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  // Initial focus + Esc / Enter
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (loading && exportPhase === 'building') return;
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Enter') {
        const target = e.target as HTMLElement | null;
        if (target?.closest('input[type="checkbox"]')) return;
        if (target?.tagName === 'TEXTAREA' || target?.tagName === 'BUTTON') return;
        if (mode === 'import') return;
        if (!bundle || loading || exportPhase === 'building') return;
        e.preventDefault();
        void handleExport();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, loading, exportPhase, mode, bundle, handleExport]);

  useEffect(() => {
    if (!open || focusedOnce.current) return;
    // Wait until Export is enabled (gather finished) so focus lands on a usable control.
    if (!bundle) return;
    let cancelled = false;
    const id = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (cancelled) return;
        exportBtnRef.current?.focus({ preventScroll: true });
        focusedOnce.current = true;
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(id);
    };
  }, [open, bundle]);

  if (!open) return null;

  const exportReady = mode !== 'import' && !!gather && !!bundle;
  const checkingProtos = mode !== 'import' && loading && !gather;
  const importReady = mode === 'import' && !!bundle;
  const busy = (loading && exportPhase === 'building') || exportPhase === 'building';
  const envPickRequired =
    mode !== 'import' &&
    envIncludeMode === 'include' &&
    (gather?.environments.length || 0) > 1 &&
    !Object.values(envChecked).some(Boolean);
  const exportDisabled =
    busy ||
    !bundle ||
    checkingProtos ||
    (mode !== 'import' && loading && !bundle) ||
    envPickRequired;

  const footerStatus = (() => {
    if (mode === 'import') {
      return bundle ? 'Import ready' : null;
    }
    if (exportPhase === 'building') return 'Building file…';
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

  return (
    <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-xs flex items-center justify-center z-50">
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
                ? 'Creates new copies. Secret values stay empty for the recipient to fill in.'
                : 'Save a collection as a file you can share. Secrets are removed.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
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

          {mode !== 'import' && (
            <>
              {/* Collection strip */}
              <div className="px-5 pt-4 shrink-0">
                <div className="flex items-center gap-2.5 rounded-md bg-card px-3 py-2.5">
                  <Folder className="size-4 text-muted shrink-0" aria-hidden />
                  <span className="text-sm font-medium text-fg truncate grow min-w-0">
                    {stripName}
                  </span>
                  {stripCounts && (
                    <span className="text-xs text-muted shrink-0">{stripCounts}</span>
                  )}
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
                    {exportReady && (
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

          {mode === 'import' && (
            <div className="min-h-0 flex-1 overflow-hidden flex flex-col">
              {!bundle && (
                <div className="flex-1 flex flex-col items-center justify-center gap-3 px-5 py-10 text-center">
                  <Upload className="h-8 w-8 text-muted" />
                  <p className="text-sm text-muted max-w-sm">
                    Choose an <span className="font-mono text-fg">.owlpost.zip</span> exported from
                    Owlpost.
                  </p>
                  <button
                    type="button"
                    className={appPrimaryButtonClass}
                    disabled={loading}
                    onClick={handlePickImport}
                  >
                    Choose .zip…
                  </button>
                </div>
              )}
              {bundle && (
                <div className="min-h-0 flex-1 grid grid-cols-1 sm:grid-cols-12 overflow-hidden">
                  <div className="min-h-0 overflow-y-auto custom-scrollbar px-5 py-4 border-b sm:border-b-0 sm:border-r border-border sm:col-span-8">
                    <div className="min-h-10">
                      <h3 className="text-[13px] font-semibold text-fg m-0">What&apos;s in the file</h3>
                      <p className="text-xs text-muted mt-0.5">
                        {bundle.collections.length} collection
                        {bundle.collections.length === 1 ? '' : 's'}
                        {' · '}
                        {bundle.collections.reduce((n, c) => n + c.requests.length, 0)} requests
                        {' · '}
                        new copies with an (imported) name
                      </p>
                    </div>
                    <div className="mt-4">
                      <ExportIncludedBody
                        shareCollections={bundle.collections}
                        sourceCollections={[]}
                        methodsByCollectionId={{}}
                        exportAll={bundle.collections.length > 1}
                      />
                    </div>
                  </div>
                  <div className="min-h-0 overflow-y-auto custom-scrollbar px-5 py-4 sm:col-span-4">
                    <div className="min-h-10">
                      <h3 className="text-[13px] font-semibold text-fg m-0">Environments &amp; secrets</h3>
                      <p className="text-xs text-muted mt-0.5">Choose what else to share</p>
                    </div>
                    <div className="mt-4 space-y-5">
                      <ImportEnvironmentList
                        envs={bundle.environments}
                        checkedMap={importSelectedEnvs}
                        onChange={(name, checked) =>
                          setImportSelectedEnvs((prev) => ({ ...prev, [name]: checked }))
                        }
                        metaLabel={(env) => {
                          const vars = Object.keys(env.variables || {}).length;
                          const secrets =
                            env.secretKeys?.length ||
                            Object.values(env.variables || {}).filter((v) => v === '').length;
                          if (secrets > 0) {
                            return (
                              <>
                                {vars} variable{vars === 1 ? '' : 's'} · {secrets} secret
                                {secrets === 1 ? '' : 's'} empty
                              </>
                            );
                          }
                          return (
                            <>
                              {vars} variable{vars === 1 ? '' : 's'}
                            </>
                          );
                        }}
                      />
                      <ClearedValuesSection
                        clears={clears}
                        keepKeys={new Set()}
                        onToggleKeep={() => {}}
                        gather={null}
                        bundle={bundle}
                        emptyMessage="No secrets found."
                        readOnly
                      />
                      <p className="text-xs text-muted">
                        Names you already have are unticked by default. Ticked collisions only add
                        missing keys.
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-border shrink-0">
          <span
            data-testid="share-footer-status"
            className={`text-sm truncate min-w-0 inline-flex items-center gap-2 ${
              exportPhase === 'saved' ? 'text-success-fg' : 'text-muted'
            }`}
          >
            {mode !== 'import' && exportPhase === 'idle' && footerStatus && (
              <FileArchive className="size-3.5 shrink-0" aria-hidden />
            )}
            <span className="truncate">{footerStatus}</span>
          </span>
          <div className="flex items-center gap-2 shrink-0">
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
            {mode !== 'import' ? (
              <button
                ref={exportBtnRef}
                type="button"
                data-testid="share-export-btn"
                className={`${appPrimaryButtonClass} focus:ring-0 focus-visible:ring-2 focus-visible:ring-accent/50`}
                disabled={exportDisabled && exportPhase !== 'saved'}
                onClick={handleExport}
              >
                {exportPhase === 'building'
                  ? 'Export…'
                  : exportPhase === 'saved'
                    ? 'Done'
                    : isDesktop
                      ? 'Export…'
                      : 'Download'}
              </button>
            ) : (
              <button
                ref={exportBtnRef}
                type="button"
                className={appPrimaryButtonClass}
                disabled={loading || !importReady}
                onClick={handleConfirmImport}
              >
                {loading ? 'Importing…' : 'Import'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShareModal;
