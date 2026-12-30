import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Folder, Loader2, X } from 'lucide-react';
import { convertGuestFixture } from '../lib/guestSidecar';
import { STANDALONE_CLI_DOWNLOAD_URL } from '../lib/constants';
import { metadataConflict } from '../lib/fixtureExport/conflicts';
import { knownSecretsFromWorkspace } from '../lib/fixtureExport/knownSecrets';
import { fixturePayloadFileName, isValidPayloadFileName } from '../lib/fixtureExport/payloadName';
import {
  fixtureClearId,
  redactFixtureExport,
  type FixtureClear,
  type FixtureRedactWarning,
} from '../lib/fixtureExport/redact';
import type { BodyField, Environment, HeaderKV } from '../lib/types';
import { useScrollLock } from '../lib/useScrollLock';
import { useInitialFocus } from '../lib/useInitialFocus';
import { useConfirm } from './confirmDialogContext';
import { appPrimaryButtonClass, appSecondaryButtonClass } from './requestActionButton';

const CHECKBOX_CLASS =
  'size-4 shrink-0 rounded-sm border-border focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50';

type InspectResult = {
  dir: string;
  hasManifest: boolean;
  manifestText: string;
  metadata: Record<string, string>;
  protoPaths: string[];
  payloads: string[];
  payloadExists: boolean;
  protoPathsProvideRpc: boolean | null;
  parseError?: string;
};

type Phase =
  | 'converting'
  | 'preview'
  | 'need-proto'
  | 'metadata-conflict'
  | 'proto-conflict'
  | 'saving'
  | 'saved'
  | 'error';

export type ExportFixtureModalProps = {
  open: boolean;
  onClose: () => void;
  collectionId: string;
  rpc: string;
  methodName: string;
  requestName: string;
  fields: BodyField[];
  headers: HeaderKV[];
  protoRoots: string[];
  environment: Environment | null;
  collectionVariables?: Record<string, string>;
};

function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err && typeof (err as Error).message === 'string') {
    return (err as Error).message;
  }
  return 'Export failed';
}

async function openStandaloneCliDownload(): Promise<void> {
  try {
    if (window.dh?.openExternal) {
      await window.dh.openExternal(STANDALONE_CLI_DOWNLOAD_URL);
      return;
    }
  } catch {
    // fall through
  }
  window.open(STANDALONE_CLI_DOWNLOAD_URL, '_blank', 'noopener,noreferrer');
}

export const ExportFixtureModal: React.FC<ExportFixtureModalProps> = ({
  open,
  onClose,
  collectionId,
  rpc,
  methodName,
  requestName,
  fields,
  headers,
  protoRoots,
  environment,
  collectionVariables,
}) => {
  useScrollLock(open, 'ExportFixtureModal');
  const confirm = useConfirm();
  const exportBtnRef = useRef<HTMLButtonElement | null>(null);
  const [phase, setPhase] = useState<Phase>('converting');
  const [error, setError] = useState<string | null>(null);
  const [rawJson, setRawJson] = useState('');
  const [payloadName, setPayloadName] = useState(() => fixturePayloadFileName(requestName, methodName));
  const [keepKeys, setKeepKeys] = useState<Set<string>>(new Set());
  const [inspect, setInspect] = useState<InspectResult | null>(null);
  const [savedDir, setSavedDir] = useState<string | null>(null);
  const [conflictMessage, setConflictMessage] = useState('');
  const [snapshot, setSnapshot] = useState<{ fields: BodyField[]; headers: HeaderKV[] }>({
    fields,
    headers,
  });

  const knownSecrets = useMemo(
    () => knownSecretsFromWorkspace(environment, collectionVariables),
    [environment, collectionVariables],
  );

  const redacted = useMemo(
    () => redactFixtureExport(rawJson, snapshot.headers, knownSecrets, keepKeys),
    [rawJson, snapshot.headers, knownSecrets, keepKeys],
  );

  const keepable = redacted.clears.filter((c) => c.keepable);
  const forced = redacted.clears.filter((c) => !c.keepable);

  useInitialFocus(exportBtnRef, open && phase === 'preview');

  useEffect(() => {
    if (!open) {
      setPhase('converting');
      setError(null);
      setRawJson('');
      setInspect(null);
      setSavedDir(null);
      setKeepKeys(new Set());
      setConflictMessage('');
      return;
    }
    let cancelled = false;
    setPhase('converting');
    setError(null);
    setInspect(null);
    setSavedDir(null);
    setKeepKeys(new Set());
    setSnapshot({ fields, headers });
    const payload = fixturePayloadFileName(requestName, methodName);
    setPayloadName(payload);
    const fieldsToConvert = fields;
    void (async () => {
      try {
        const converted = await convertGuestFixture(collectionId, {
          rpc,
          payload,
          fields: fieldsToConvert,
        });
        if (cancelled) return;
        setRawJson(converted.json);
        setPhase('preview');
      } catch (err) {
        if (cancelled) return;
        setError(errorMessage(err));
        setPhase('error');
      }
    })();
    return () => {
      cancelled = true;
    };
    // Convert once when the dialog opens from the unresolved editor state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const busy = phase === 'converting' || phase === 'saving';

  const finishWrite = useCallback(
    async (opts: {
      dir: string;
      manifestText?: string;
      protoPaths?: string[];
      metadata: Record<string, string>;
    }) => {
      const dh = window.dh;
      if (!dh?.writeFixtureExport) {
        throw new Error('Fixture export is only available in the desktop app');
      }
      if (!isValidPayloadFileName(payloadName)) {
        throw new Error('Payload file name must be a simple .json file in this folder');
      }
      const converted = await convertGuestFixture(collectionId, {
        rpc,
        payload: payloadName,
        fields: snapshot.fields,
        metadata: opts.metadata,
        protoPaths: opts.protoPaths,
        manifestText: opts.manifestText,
      });
      const files = [
        { relativePath: payloadName, content: redacted.json },
        { relativePath: 'owlpost.yaml', content: converted.manifestText },
      ];
      const written = await dh.writeFixtureExport({ dir: opts.dir, files });
      setSavedDir(written.dir);
      setPhase('saved');
    },
    [collectionId, payloadName, redacted.json, rpc, snapshot.fields],
  );

  const exportToDirectory = useCallback(
    async (
      dir: string,
      opts?: {
        acceptExistingMetadata?: boolean;
        skipReplaceConfirm?: boolean;
        protoPathsOverride?: string[];
      },
    ) => {
      const acceptExistingMetadata = opts?.acceptExistingMetadata ?? false;
      const dh = window.dh;
      if (!dh?.inspectFixtureDirectory) {
        throw new Error('Fixture export is only available in the desktop app');
      }
      if (!isValidPayloadFileName(payloadName)) {
        setError('Payload file name must be a simple .json file in this folder');
        setPhase('preview');
        return;
      }

      const info = await dh.inspectFixtureDirectory({ dir, rpc, payload: payloadName });
      setInspect(info);
      if (info.parseError) {
        setError(`Could not read owlpost.yaml: ${info.parseError}`);
        setPhase('preview');
        return;
      }

      if (info.payloadExists && !opts?.skipReplaceConfirm) {
        const ok = await confirm({
          title: 'Replace fixture?',
          description: `${payloadName} already exists in this folder. Replacing it updates that fixture entry and leaves other entries unchanged.`,
          confirmLabel: 'Replace',
          cancelLabel: 'Cancel',
          variant: 'warning',
          focusTarget: 'cancel',
        });
        if (!ok) {
          setPhase('preview');
          return;
        }
      }

      if (info.hasManifest) {
        if (!acceptExistingMetadata) {
          const conflict = metadataConflict(redacted.metadata, info.metadata);
          if (conflict.conflict) {
            setConflictMessage(conflict.message);
            setPhase('metadata-conflict');
            return;
          }
        }
        if (info.protoPathsProvideRpc === false) {
          setConflictMessage(
            `The existing protoPaths in owlpost.yaml do not provide ${rpc}. Pick another directory.`,
          );
          setPhase('proto-conflict');
          return;
        }
        await finishWrite({
          dir: info.dir,
          manifestText: info.manifestText,
          metadata: acceptExistingMetadata ? info.metadata : redacted.metadata,
        });
        return;
      }

      let protoPaths = opts?.protoPathsOverride;
      if (!protoPaths) {
        if (!dh.resolveFixtureProtoPaths) {
          throw new Error('Fixture export is only available in the desktop app');
        }
        const resolved = await dh.resolveFixtureProtoPaths({
          fixtureDir: info.dir,
          protoFolders: protoRoots || [],
          sameRepoOnly: true,
        });
        protoPaths = resolved.protoPaths;
      }
      if (!protoPaths.length) {
        setInspect(info);
        setPhase('need-proto');
        return;
      }
      await finishWrite({
        dir: info.dir,
        protoPaths,
        metadata: redacted.metadata,
      });
    },
    [confirm, finishWrite, payloadName, protoRoots, redacted.metadata, rpc],
  );

  const handleExport = async () => {
    const dh = window.dh;
    if (!dh?.pickFixtureDirectory) {
      setError('Fixture export is only available in the desktop app');
      setPhase('error');
      return;
    }
    setError(null);
    const picked = await dh.pickFixtureDirectory();
    if (picked.canceled) return;
    setPhase('saving');
    try {
      await exportToDirectory(picked.dir);
    } catch (err) {
      setError(errorMessage(err));
      setPhase('preview');
    }
  };

  const handlePickProtoFolder = async () => {
    const dh = window.dh;
    if (!dh?.openProtoFolder || !inspect) return;
    const folder = await dh.openProtoFolder();
    if (!folder) return;
    setPhase('saving');
    try {
      const resolved = await dh.resolveFixtureProtoPaths?.({
        fixtureDir: inspect.dir,
        protoFolders: [folder],
      });
      const protoPaths = resolved?.protoPaths || [];
      if (!protoPaths.length) {
        throw new Error('Choose a proto folder that can be reached with a relative path from the fixture directory');
      }
      await exportToDirectory(inspect.dir, { protoPathsOverride: protoPaths });
    } catch (err) {
      setError(errorMessage(err));
      setPhase('need-proto');
    }
  };

  const handleAcceptManifestMetadata = async () => {
    if (!inspect) return;
    setPhase('saving');
    try {
      await exportToDirectory(inspect.dir, {
        acceptExistingMetadata: true,
        skipReplaceConfirm: true,
      });
    } catch (err) {
      setError(errorMessage(err));
      setPhase('metadata-conflict');
    }
  };

  const handleChooseAnotherFolder = () => {
    setPhase('preview');
    setInspect(null);
    setConflictMessage('');
    void handleExport();
  };

  const handleClose = () => {
    if (busy) return;
    onClose();
  };

  const toggleKeep = (clear: FixtureClear, checked: boolean) => {
    setKeepKeys((prev) => {
      const next = new Set(prev);
      const id = fixtureClearId(clear);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  if (!open) return null;

  const showInFolderLabel =
    typeof navigator !== 'undefined' && /Win/i.test(navigator.platform)
      ? 'Show in Explorer'
      : typeof navigator !== 'undefined' && /Linux/i.test(navigator.platform)
        ? 'Show in folder'
        : 'Show in Finder';

  return (
    <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-xs flex items-center justify-center z-50">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-fixture-title"
        className="dh-modal-shell grid grid-rows-[auto_1fr_auto] max-w-3xl min-h-[40vh]"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            handleClose();
          }
        }}
      >
        <div className="dh-modal-header !items-start">
          <div className="min-w-0 pr-3">
            <h2 id="export-fixture-title" className="text-lg font-semibold text-fg">
              Export fixture
            </h2>
            <p className="text-[13px] text-muted mt-1">
              Save this unary request as Protobuf JSON and an owlpost.yaml next to your proto. The
              request URL is never exported. This format is beta.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={busy}
            className="text-muted hover:text-fg transition-colors disabled:opacity-50"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="dh-modal-body space-y-4">
          {error && (
            <div className="rounded-md border border-danger/40 bg-danger/10 text-danger-fg text-sm px-3 py-2">
              {error}
            </div>
          )}

          {phase === 'converting' && (
            <p className="text-sm text-muted inline-flex items-center gap-2">
              <Loader2 className="size-3.5 animate-spin shrink-0" aria-hidden />
              Converting request…
            </p>
          )}

          {(phase === 'preview' ||
            phase === 'need-proto' ||
            phase === 'metadata-conflict' ||
            phase === 'proto-conflict' ||
            phase === 'saving' ||
            phase === 'saved') &&
            rawJson && (
              <>
                <label className="block">
                  <span className="text-xs font-medium text-fg/80">Payload file</span>
                  <input
                    type="text"
                    value={payloadName}
                    onChange={(e) => setPayloadName(e.target.value.trim())}
                    disabled={busy || phase === 'saved'}
                    className="mt-1 w-full rounded-md px-3 py-2 bg-card border border-border text-fg font-mono text-sm"
                  />
                </label>

                <div>
                  <h3 className="text-[13px] font-semibold text-fg m-0">Preview</h3>
                  <p className="text-xs text-muted mt-0.5">
                    Payloads that contain {'{{VAR}}'} need substitution before{' '}
                    <span className="font-mono">owlpost validate</span> or{' '}
                    <span className="font-mono">owlpost run</span>. Use{' '}
                    <span className="font-mono">--env-file</span> or{' '}
                    <span className="font-mono">OWLPOST_VAR_*</span>.
                  </p>
                  <pre className="mt-2 max-h-48 overflow-auto rounded-md border border-border bg-card p-3 text-xs font-mono text-fg custom-scrollbar">
                    {redacted.json}
                  </pre>
                </div>

                <div>
                  <h3 className="text-[13px] font-semibold text-fg m-0">Metadata</h3>
                  {Object.keys(redacted.metadata).length === 0 ? (
                    <p className="text-sm text-muted mt-1">No request metadata will be written.</p>
                  ) : (
                    <ul className="mt-1 text-xs font-mono text-fg space-y-1">
                      {Object.entries(redacted.metadata).map(([key, value]) => (
                        <li key={key} className="truncate">
                          {key}: {value}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {(forced.length > 0 || keepable.length > 0) && (
                  <section>
                    <h4 className="text-xs font-medium text-fg/80 m-0">Replaced with placeholders</h4>
                    {keepable.length > 0 && (
                      <p className="text-[13px] text-muted mt-1">
                        Name-only body fields can be kept if they are not secrets.
                      </p>
                    )}
                    {keepable.map((c) => (
                      <label
                        key={fixtureClearId(c)}
                        className="flex items-center gap-2.5 py-2 text-sm cursor-pointer border-t border-border/60 min-w-0"
                      >
                        <input
                          type="checkbox"
                          className={CHECKBOX_CLASS}
                          checked={keepKeys.has(fixtureClearId(c))}
                          onChange={(e) => toggleKeep(c, e.target.checked)}
                          disabled={busy || phase === 'saved'}
                        />
                        <span className="text-xs text-muted w-8 shrink-0">Keep</span>
                        <span className="font-mono text-xs grow truncate min-w-0">{c.key}</span>
                      </label>
                    ))}
                    {forced.map((c) => (
                      <div
                        key={fixtureClearId(c)}
                        className="flex items-center gap-2.5 py-2 text-sm border-t border-border/60 min-w-0"
                      >
                        <span className="font-mono text-xs grow truncate min-w-0">{c.key}</span>
                        <span className="font-mono text-xs text-muted truncate max-w-40 shrink-0">
                          {c.placeholder}
                        </span>
                      </div>
                    ))}
                  </section>
                )}

                {redacted.warnings.map((w: FixtureRedactWarning) => (
                  <p key={w.message} className="text-xs text-warning-fg">
                    {w.message}
                  </p>
                ))}
              </>
            )}

          {phase === 'need-proto' && (
            <div className="rounded-md border border-border bg-card px-3 py-2 text-sm text-fg">
              The collection proto folder is not in the same repository as this directory. Choose the
              proto folder so owlpost.yaml can record a relative protoPaths entry.
            </div>
          )}

          {(phase === 'metadata-conflict' || phase === 'proto-conflict') && (
            <div className="rounded-md border border-warning/40 bg-warning/10 text-warning-fg text-sm px-3 py-2">
              {conflictMessage}
            </div>
          )}

          {phase === 'saved' && savedDir && (
            <div className="rounded-md border border-success/30 bg-success/10 text-success-fg text-sm px-3 py-2">
              Saved {payloadName} and owlpost.yaml to {savedDir}
            </div>
          )}

          <p className="text-xs text-muted">
            Until the <span className="font-mono">owlpost</span> command is bundled with the app,{' '}
            <button
              type="button"
              className="underline hover:text-fg"
              onClick={() => void openStandaloneCliDownload()}
            >
              download the standalone CLI
            </button>
            .
          </p>
        </div>

        <div className="dh-modal-footer">
          {phase === 'saved' ? (
            <>
              {savedDir && window.dh?.showItemInFolder && (
                <button
                  type="button"
                  className={appSecondaryButtonClass}
                  onClick={() => void window.dh?.showItemInFolder?.(savedDir)}
                >
                  <Folder className="h-4 w-4" /> {showInFolderLabel}
                </button>
              )}
              <button type="button" className={appPrimaryButtonClass} onClick={handleClose}>
                Done
              </button>
            </>
          ) : phase === 'metadata-conflict' ? (
            <>
              <button type="button" className={appSecondaryButtonClass} onClick={handleChooseAnotherFolder}>
                Choose another folder
              </button>
              <button
                type="button"
                className={appPrimaryButtonClass}
                onClick={() => void handleAcceptManifestMetadata()}
              >
                Use manifest metadata
              </button>
            </>
          ) : phase === 'proto-conflict' ? (
            <button type="button" className={appPrimaryButtonClass} onClick={handleChooseAnotherFolder}>
              Choose another folder
            </button>
          ) : phase === 'need-proto' ? (
            <>
              <button type="button" className={appSecondaryButtonClass} onClick={handleChooseAnotherFolder}>
                Choose another folder
              </button>
              <button
                type="button"
                className={appPrimaryButtonClass}
                onClick={() => void handlePickProtoFolder()}
              >
                Choose proto folder
              </button>
            </>
          ) : (
            <>
              <button type="button" className={appSecondaryButtonClass} onClick={handleClose} disabled={busy}>
                Cancel
              </button>
              <button
                ref={exportBtnRef}
                type="button"
                data-testid="export-fixture-btn"
                className={appPrimaryButtonClass}
                onClick={() => void handleExport()}
                disabled={busy || phase !== 'preview' || !isValidPayloadFileName(payloadName)}
              >
                {phase === 'saving' ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Saving…
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" /> Export…
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
