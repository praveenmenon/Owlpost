import React from 'react';
import { X, FileText, FolderOpen, Upload } from 'lucide-react';
import { useQueryClient } from 'react-query';
import { collectionProtobufApi, protoApi } from '../lib/api';
import { useCollections, useCollectionRPCMethods, refreshCollectionRPCMethods, refreshCollections } from '../lib/useData';
import { loadGuestSidecarProtosForCollection } from '../lib/guestSidecar';
import { syncCollectionGrpcAfterProtoChange } from '../lib/collectionGrpcSync';
import { isGuestLocalMode } from '../lib/config';
import { useScrollLock } from '../lib/useScrollLock';
import { ConfirmDialog } from './ConfirmDialog';
import { ProtoDependencyWarning } from './ProtoDependencyWarning';
import { matchProtoIssueToFile } from '../lib/protoIssueUtils';
import { cleanProtoErrorMessage, missingDependencyBanner, missingProtoDependencies } from '../lib/protoCompileError';
import { 
  trackProtobufRegistration, 
  trackProtobufValidation, 
  trackProtobufDependencyCheck,
  trackProtobufError,
  trackProtobufManagement,
  trackActivationMilestone
} from '../analytics';

function normalizeProtoEntry(p: {
  id?: string;
  name: string;
  version?: string;
  updatedAt?: string;
  updated_at?: string;
}) {
  return {
    id: p.id ?? p.name,
    name: p.name,
    version: p.version,
    updatedAt: p.updatedAt || p.updated_at,
  };
}

interface RegisterProtoWorkspaceProps {
  isOpen: boolean;
  onClose: () => void;
  currentCollectionId?: string; // Auto-select this collection when opening
  fixedScope?: { type: 'collection'; id: string };
  showScopeSidebar?: boolean; // default true
  readOnlyGlobalRows?: boolean; // reserved for future; referenced globals already read-only
  allowUploads?: boolean; // default true
}

export const RegisterProtoWorkspace: React.FC<RegisterProtoWorkspaceProps> = ({
  isOpen,
  onClose,
  currentCollectionId,
  fixedScope,
  showScopeSidebar = true,
  allowUploads = true
}) => {
  useScrollLock(isOpen, 'RegisterProtoWorkspace');
  const queryClient = useQueryClient();
  const { data: collections = [] } = useCollections();

  // Ensure onboarding/tour can reliably pause/resume around this modal regardless of how it's opened/closed.
  const onboardingModalOpenRef = React.useRef(false);
  React.useEffect(() => {
    if (isOpen && !onboardingModalOpenRef.current) {
      onboardingModalOpenRef.current = true;
      try { window.dispatchEvent(new CustomEvent('dh:open:register-protos')); } catch {}
      return;
    }

    if (!isOpen && onboardingModalOpenRef.current) {
      onboardingModalOpenRef.current = false;
      try { window.dispatchEvent(new CustomEvent('dh:modal:register-protos:closed')); } catch {}
    }
  }, [isOpen]);

  React.useEffect(() => {
    return () => {
      if (!onboardingModalOpenRef.current) return;
      onboardingModalOpenRef.current = false;
      try { window.dispatchEvent(new CustomEvent('dh:modal:register-protos:closed')); } catch {}
    };
  }, []);

  const [scope, setScope] = React.useState<'global' | 'collection'>('global');
  const [selectedCollectionId, setSelectedCollectionId] = React.useState<string>('');

  // Determine if the selected collection is a sample collection (demo.proto is protected)
  const isSampleCollection = React.useMemo(
    () => scope === 'collection' && !!selectedCollectionId && collections.some(c => c.id === selectedCollectionId && c.isSample),
    [scope, selectedCollectionId, collections]
  );

  // RPC methods for the selected collection (used to show method counts per proto file)
  const { data: rpcMethodsForCollection } = useCollectionRPCMethods(
    scope === 'collection' && selectedCollectionId ? selectedCollectionId : null
  );
  // Build a map of proto filename -> number of RPC methods
  const rpcCountByProto = React.useMemo(() => {
    const map: Record<string, number> = {};
    if (rpcMethodsForCollection) {
      for (const m of rpcMethodsForCollection) {
        map[m.sourceProto] = (map[m.sourceProto] || 0) + 1;
      }
    }
    return map;
  }, [rpcMethodsForCollection]);
  const collectionDropdownRef = React.useRef<HTMLDivElement>(null);
  const didAutoSelectOnOpenRef = React.useRef(false);
  const modalContentRef = React.useRef<HTMLDivElement>(null);
  const tabBarWrapperRef = React.useRef<HTMLDivElement>(null);
  const workspaceGridRef = React.useRef<HTMLDivElement>(null);

  const [registeredProtos, setRegisteredProtos] = React.useState<
    Array<{ id: number; name: string; version?: string; updated_at?: string; updatedAt?: string }>
  >([]);
  const [registeredLoading, setRegisteredLoading] = React.useState<boolean>(false);
  const [searchTerm, setSearchTerm] = React.useState('');
  const [cursor, setCursor] = React.useState<string | null>(null);
  const [hasMore, setHasMore] = React.useState<boolean>(true);
  const sentinelRef = React.useRef<HTMLDivElement | null>(null);
  const [depStatus, setDepStatus] = React.useState<{
    ok: boolean;
    missing?: string[];
    issues?: Array<{ File?: string; Type: string; Message?: string; Missing?: string; Location?: string; ConflictWith?: string }>;
    referencedGlobals?: Array<{ name: string; importPath?: string; version?: string; updatedAt?: string; updated_at?: string }>;
  } | null>(null);
  const [globalProtoMetaByName, setGlobalProtoMetaByName] = React.useState<
    Record<string, { updatedAt?: string; version?: string }>
  >({});
  const [expandedIssueRows, setExpandedIssueRows] = React.useState<Record<string, boolean>>({});

  // Track workspace opening
  React.useEffect(() => {
    if (isOpen) {
      trackProtobufManagement('open_workspace', scope, selectedCollectionId);
    }
  }, [isOpen, scope, selectedCollectionId]);

  const [isActivityOpen, setIsActivityOpen] = React.useState(false);
  const [runningMessage, setRunningMessage] = React.useState<string | null>(null);
  const [activity, setActivity] = React.useState<
    Array<{ id: number; ts: number; type: 'info' | 'success' | 'error'; message: string; scope: 'global' | 'collection'; collectionName?: string }>
  >([]);
  const activityIdRef = React.useRef(0);
  const [banner, setBanner] = React.useState<{ type: 'success' | 'error' | 'warning' | 'info'; message: string } | null>(null);

  const [confirmDelete, setConfirmDelete] = React.useState<{ open: boolean; scope: 'collection' | 'global'; target?: { id?: number; name: string } }>({
    open: false,
    scope: 'collection'
  });

  React.useEffect(() => {
    setRegisteredProtos([]);
    if (scope === 'global') setDepStatus(null);
  }, [scope]);

  React.useEffect(() => {
    if (!fixedScope) return;
    setScope('collection');
    setSelectedCollectionId(fixedScope.id || '');
  }, [fixedScope?.id]);

  // Auto-select current collection when opening modal (unless fixedScope is set)
  React.useEffect(() => {
    if (!isOpen || fixedScope) return;
    if (didAutoSelectOnOpenRef.current) return;
    // If the modal opens before collections load, wait — otherwise we mark this as "done"
    // and auto-selection will never run again for this open.
    if (collections.length === 0) return;
    didAutoSelectOnOpenRef.current = true;

    if (currentCollectionId && collections.some(c => c.id === currentCollectionId)) {
      setScope('collection');
      setSelectedCollectionId(currentCollectionId);
    } else if (selectedCollectionId && collections.some(c => c.id === selectedCollectionId)) {
      // Preserve the user's last selection when re-opening (if it's still present).
      setScope('collection');
    } else if (collections.length > 0) {
      setScope('collection');
      setSelectedCollectionId(collections[0].id);
    }
  }, [isOpen, currentCollectionId, collections, fixedScope, selectedCollectionId]);

  React.useEffect(() => {
    if (!isOpen) {
      didAutoSelectOnOpenRef.current = false;
    }
  }, [isOpen]);

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const directoryInputRef = React.useRef<HTMLInputElement>(null);

  const pushActivity = (type: 'info' | 'success' | 'error', message: string) => {
    const collectionName = selectedCollectionId ? collections.find(c => c.id === selectedCollectionId)?.name || undefined : undefined;
    setActivity(prev => [{ id: ++activityIdRef.current, ts: Date.now(), type, message, scope, collectionName }, ...prev].slice(0, 300));
  };

  const bannerTimerRef = React.useRef<number | null>(null);
  const showBanner = (type: 'success' | 'error' | 'warning' | 'info', message: string, timeoutMs = 5000) => {
    // A replaced banner must cancel the previous banner's auto-dismiss:
    // otherwise an earlier timed banner (e.g. the 8s dependency warning)
    // clears a later persistent (timeoutMs 0) missing-dependency warning.
    if (bannerTimerRef.current !== null) {
      window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    setBanner({ type, message });
    if (timeoutMs > 0) {
      bannerTimerRef.current = window.setTimeout(() => {
        bannerTimerRef.current = null;
        setBanner(null);
      }, timeoutMs);
    }
  };

  React.useEffect(
    () => () => {
      if (bannerTimerRef.current !== null) window.clearTimeout(bannerTimerRef.current);
    },
    [],
  );

  const fromNow = (iso?: string | number) => {
    if (!iso) return '-';
    const d = new Date(iso);
    const diff = Date.now() - d.getTime();
    const s = Math.floor(diff / 1000);
    if (s < 60) return `${s}s ago`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    const days = Math.floor(h / 24);
    return `${days}d ago`;
  };

  const fetchSeqRef = React.useRef(0);
  const refreshRegisteredProtos = React.useCallback(
    async (overrideCollectionId?: string) => {
      try {
        setRegisteredLoading(true);
        const seq = ++fetchSeqRef.current;
        if (scope === 'global') {
          const res = await collectionProtobufApi.listGlobal({ limit: 50 });
          if (seq === fetchSeqRef.current) {
            const protos = (res.global || []).map((p: any) => normalizeProtoEntry(p));
            setRegisteredProtos(protos);
            setCursor(res.nextCursor || null);
            setHasMore(!!res.nextCursor);
          }
        } else if (scope === 'collection') {
          const id = overrideCollectionId || selectedCollectionId;
          if (id) {
            const res = await collectionProtobufApi.listForCollection(id, { limit: 50 });
            if (seq === fetchSeqRef.current) {
              const protos = (res.collection || []).map((p: any) => normalizeProtoEntry(p));
              setRegisteredProtos(protos);
              setCursor(res.nextCursor || null);
              setHasMore(!!res.nextCursor);
            }
          } else {
            setRegisteredProtos([]);
            setCursor(null);
            setHasMore(false);
          }
        } else {
          setRegisteredProtos([]);
          setCursor(null);
          setHasMore(false);
        }
      } finally {
        setRegisteredLoading(false);
      }
    },
    [scope, selectedCollectionId]
  );

  const loadMore = React.useCallback(
    async () => {
      if (registeredLoading || !hasMore) return;
      const seq = ++fetchSeqRef.current;
      try {
        if (scope === 'global') {
          const res = await collectionProtobufApi.listGlobal({ limit: 50, cursor: cursor || undefined });
          if (seq !== fetchSeqRef.current) return;
          const more = (res.global || []).map((p: any) => normalizeProtoEntry(p));
          setRegisteredProtos(prev => [...prev, ...more]);
          setCursor(res.nextCursor || null);
          setHasMore(!!res.nextCursor);
        } else if (scope === 'collection' && selectedCollectionId) {
          const res = await collectionProtobufApi.listForCollection(selectedCollectionId, { limit: 50, cursor: cursor || undefined });
          if (seq !== fetchSeqRef.current) return;
          const more = (res.collection || []).map((p: any) => normalizeProtoEntry(p));
          setRegisteredProtos(prev => [...prev, ...more]);
          setCursor(res.nextCursor || null);
          setHasMore(!!res.nextCursor);
        }
      } catch {
        /* ignore */
      }
    },
    [scope, selectedCollectionId, cursor, hasMore, registeredLoading]
  );

  React.useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      entries => {
        const entry = entries[0];
        if (entry.isIntersecting) {
          loadMore();
        }
      },
      { root: null, rootMargin: '200px', threshold: 0 }
    );
    obs.observe(el);
    return () => {
      obs.disconnect();
    };
  }, [loadMore, sentinelRef.current]);

  React.useEffect(() => {
    if (!isOpen) return;
    if (scope === 'global') {
      refreshRegisteredProtos();
      setDepStatus(null);
    } else {
      refreshRegisteredProtos(selectedCollectionId);
    }
  }, [isOpen, scope, selectedCollectionId, refreshRegisteredProtos]);

  React.useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!isOpen || scope !== 'collection' || !selectedCollectionId) {
        return;
      }
      try {
        const res: any = await collectionProtobufApi.checkForCollection(selectedCollectionId);
        if (!cancelled) {
          setDepStatus(res && typeof res.ok === 'boolean' ? { ok: !!res.ok, missing: res.missing, issues: res.issues, referencedGlobals: res.referencedGlobals } : null);
        }
      } catch {
        if (!cancelled) setDepStatus(null);
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [isOpen, scope, selectedCollectionId]);

  React.useEffect(() => {
    if (!isOpen || scope !== 'collection') {
      setGlobalProtoMetaByName({});
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await collectionProtobufApi.listGlobal({ limit: 500 });
        if (cancelled) return;
        const map: Record<string, { updatedAt?: string; version?: string }> = {};
        for (const p of res.global || []) {
          const entry = normalizeProtoEntry(p);
          map[entry.name] = { updatedAt: entry.updatedAt, version: entry.version };
          const base = entry.name.split(/[\\/]/).pop();
          if (base && base !== entry.name) {
            map[base] = { updatedAt: entry.updatedAt, version: entry.version };
          }
        }
        setGlobalProtoMetaByName(map);
      } catch {
        if (!cancelled) setGlobalProtoMetaByName({});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, scope, registeredProtos.length]);

  // No dropdown now; collection list is always visible

  const openFilePicker = async () => {
    // Use hidden input to keep UX consistent and avoid browser permission popups
    if (fileInputRef.current) fileInputRef.current.click();
  };

  const openDirectoryPicker = async () => {
    // Use hidden input with webkitdirectory to avoid native permission prompt
    if (directoryInputRef.current) directoryInputRef.current.click();
  };

  const handleRegisterFiles = async (files: File[]) => {
    if (files.length === 0) return;
    if (scope === 'collection' && !selectedCollectionId) {
      pushActivity('error', 'Select a collection before adding files');
      showBanner('error', 'Select a collection before adding files');
      return;
    }
    setRunningMessage(`Uploading ${files.length} file${files.length !== 1 ? 's' : ''}…`);
    pushActivity('info', `Uploading ${files.length} file${files.length !== 1 ? 's' : ''}…`);
    try {
      const extra: Record<string, string> | undefined = scope === 'collection' && selectedCollectionId ? { collectionId: selectedCollectionId } : undefined;
      const validation = await protoApi.validateFiles(files, extra);
      const anyErrors = (validation.fileValidations || []).some((fv: any) => (fv.issues || []).some((i: any) => i.type === 'error'));
      
      // Track protobuf validation
      const validCount = (validation.fileValidations || []).filter((fv: any) => !fv.issues || !fv.issues.some((i: any) => i.type === 'error')).length;
      const errorCount = (validation.fileValidations || []).filter((fv: any) => (fv.issues || []).some((i: any) => i.type === 'error')).length;
      const warningCount = (validation.fileValidations || []).filter((fv: any) => (fv.issues || []).some((i: any) => i.type === 'warning')).length;
      
      trackProtobufValidation(
        files.length,
        validCount,
        errorCount,
        warningCount,
        scope
      );
      
      if (anyErrors) {
        // Separate blocking errors (syntax/parse/etc.) from dependency errors (missing imports)
        const blockingErrors: string[] = [];
        const dependencyErrors: string[] = [];
        (validation.fileValidations || []).forEach((fv: any) => {
          if (fv.issues && fv.issues.some((i: any) => i.type === 'error')) {
            const fileName = fv.fileName || 'Unknown file';
            fv.issues.forEach((issue: any) => {
              if (issue.type !== 'error') return;
              const msg = String(issue.message || '').toLowerCase();
              const location = issue.location ? ` (${issue.location})` : '';
              const entry = `${fileName}: ${issue.message || 'Error'}${location}`;
              const isDependency =
                msg.includes('not found') ||
                msg.includes('no such file') ||
                msg.includes('import') ||
                msg.includes('undefined') ||
                msg.includes('not defined') ||
                msg.includes('unknown type') ||
                msg.includes('type not found') ||
                msg.includes('symbol not found') ||
                msg.includes('cannot resolve') ||
                msg.includes('could not resolve') ||
                issue.action === 'Add missing import file';
              if (isDependency) {
                dependencyErrors.push(entry);
              } else {
                blockingErrors.push(entry);
              }
            });
          }
        });

        // Log all errors to activity for user visibility
        [...blockingErrors, ...dependencyErrors].forEach(err => pushActivity('error', err));

        if (blockingErrors.length > 0) {
          const preview = blockingErrors.slice(0, 2).join('; ');
          const more = blockingErrors.length - Math.min(blockingErrors.length, 2);
          const bannerMsg = more > 0 ? `${preview} (+${more} more - see Activity)` : preview;
          showBanner('error', `Syntax errors must be fixed: ${bannerMsg}`, 10000);
          setRunningMessage(null);
          // Abort registration when there are blocking/syntax errors
          return;
        }

        if (dependencyErrors.length > 0) {
          const preview = dependencyErrors.slice(0, 2).join('; ');
          const more = dependencyErrors.length - Math.min(dependencyErrors.length, 2);
          const bannerMsg = more > 0 ? `${preview} (+${more} more - see Activity)` : preview;
          // Allow registration to proceed, but inform the user
          showBanner('warning', `Missing dependencies detected. Upload them next: ${bannerMsg}`, 8000);
        }
      }

      let registeredCount = 0;
      let compileMissing: string[] = [];
      let compileErrorMsg = '';
      if (scope === 'global') {
        const res = await protoApi.registerFromFiles(files);
        compileMissing = res?.missing || [];
        compileErrorMsg = res?.compileError || '';
        registeredCount = files.length;
      } else if (scope === 'collection' && selectedCollectionId) {
        // Allow files that only have dependency errors to register; block files with other errors (syntax, duplicates, etc.)
        const okList: string[] = (validation.fileValidations || [])
          .filter((fv: any) => {
            if (!fv.issues) return true;
            const blocking = (fv.issues || []).some((i: any) => {
              if (i.type !== 'error') return false;
              const msg = String(i.message || '').toLowerCase();
              const isDependency =
                msg.includes('not found') ||
                msg.includes('no such file') ||
                msg.includes('import') ||
                msg.includes('undefined') ||
                msg.includes('not defined') ||
                msg.includes('unknown type') ||
                msg.includes('type not found') ||
                msg.includes('symbol not found') ||
                msg.includes('cannot resolve') ||
                msg.includes('could not resolve') ||
                i.action === 'Add missing import file';
              return !isDependency; // treat as blocking if it's an error but not dependency-related
            });
            return !blocking;
          })
          .map((fv: any) => fv.fileName || '');
        const okNames = new Set(okList);
        const okBases = new Set(okList.map((n: string) => (n.split('/')?.pop() || n).split('\\')?.pop() || n));
        const toRegister = files.filter(f => {
          const rel = (f as any)._relativePath as string | undefined;
          if (okNames.size === 0) return true;
          if (rel && okNames.has(rel)) return true;
          if (okNames.has(f.name)) return true;
          if (rel) {
            const base = (rel.split('/')?.pop() || rel).split('\\')?.pop() || rel;
            if (okBases.has(base)) return true;
          }
          return okBases.has(f.name);
        });
        if (isGuestLocalMode()) {
          const dh = (window as any).dh;
          if (!dh?.writeGuestProtos) {
            throw new Error('Guest proto registration is unavailable');
          }
          const fileMap: Record<string, string> = {};
          for (const f of toRegister) {
            const content = await f.text();
            const nameForStorage = ((f as any)._relativePath as string) || f.name;
            fileMap[nameForStorage.replace(/\\/g, '/')] = content;
          }
          const writeRes = await dh.writeGuestProtos({
            scope: 'collection',
            collectionId: selectedCollectionId,
            files: fileMap,
          });
          compileMissing = writeRes?.missing || [];
          compileErrorMsg = writeRes?.compileError || '';
          registeredCount = Object.keys(fileMap).length;
        } else {
          for (const f of toRegister) {
            const content = await f.text();
            const nameForStorage = ((f as any)._relativePath as string) || f.name;
            await collectionProtobufApi.register({ name: nameForStorage, content, scope: 'collection', collectionId: selectedCollectionId });
            registeredCount++;
          }
        }
      }

      // Track protobuf registration
      trackProtobufRegistration(
        scope,
        files.length,
        registeredCount,
        'upload',
        selectedCollectionId
      );
      // Track activation milestone for first proto upload
      if (registeredCount > 0) {
        trackActivationMilestone('first_proto');
      }

      if (compileMissing.length > 0) {
        // Genuine, persistent error: name the missing import and what to do.
        // timeoutMs 0 = stays until dismissed; files are saved on disk.
        pushActivity('error', `Missing dependency: ${compileMissing.join(', ')}${compileErrorMsg ? ` — ${compileErrorMsg}` : ''}`);
        showBanner('warning', missingDependencyBanner(compileMissing), 0);
      } else if (compileErrorMsg) {
        // Compilation failed for a reason with no parseable missing file
        // (duplicate symbol, unresolved type, …): never report success.
        pushActivity('error', `Proto compile failed: ${compileErrorMsg}`);
        showBanner('warning', `Files saved, but proto compilation failed: ${compileErrorMsg}`, 0);
      } else {
        pushActivity('success', `Registered ${registeredCount} file${registeredCount !== 1 ? 's' : ''}`);
        showBanner('success', `Registered ${registeredCount} file${registeredCount !== 1 ? 's' : ''}`);
      }
      setRunningMessage(null);
      // Ensure all dependent queries refresh so UI updates without a full reload
      queryClient.invalidateQueries('messageTypes');
      queryClient.refetchQueries('messageTypes');
      if (scope === 'collection' && selectedCollectionId) {
        queryClient.invalidateQueries(['collectionMessageTypes', selectedCollectionId]);
        queryClient.refetchQueries(['collectionMessageTypes', selectedCollectionId]);
        queryClient.invalidateQueries(['collectionProtobufs', selectedCollectionId]);
      } else if (scope === 'global') {
        queryClient.invalidateQueries('globalProtosCount');
        queryClient.refetchQueries('globalProtosCount');
      }
      // Load into the sidecar FIRST, then refresh: RPC method queries read the
      // sidecar registry, so refetching before the load returns the old set
      // and the sidebar stays empty until some later invalidation.
      if (isGuestLocalMode()) {
        const reloadId =
          scope === 'collection' && selectedCollectionId
            ? selectedCollectionId
            : currentCollectionId || selectedCollectionId || 'sample';
        await loadGuestSidecarProtosForCollection(reloadId).catch(() => {});
      }
      const syncId = scope === 'collection' ? selectedCollectionId : currentCollectionId;
      if (syncId) {
        await syncCollectionGrpcAfterProtoChange(syncId, { trigger: 'proto-change' }).catch(() => {});
      }
      // Global protos affect every collection's compile graph — refresh all sidebar RPC state.
      await refreshCollectionRPCMethods(queryClient);
      await refreshCollections(queryClient);
      try { window.dispatchEvent(new CustomEvent('dh:firstRun:protos:updated')); } catch {}

      if (scope === 'collection' && selectedCollectionId) {
        pushActivity('info', 'Checking dependencies…');
        try {
          const res: any = await collectionProtobufApi.checkForCollection(selectedCollectionId);
          setDepStatus(res && typeof res.ok === 'boolean' ? { ok: !!res.ok, missing: res.missing, issues: res.issues, referencedGlobals: res.referencedGlobals } : null);
          
          // Track dependency check
          trackProtobufDependencyCheck(
            selectedCollectionId,
            res?.ok || false,
            res?.missing || [],
            res?.referencedGlobals || [],
            res?.issues || []
          );
          
          if (res?.ok) {
            pushActivity('success', 'All dependencies resolved');
          } else if (res?.missing?.length) {
            pushActivity('error', `Still missing: ${res.missing.join(', ')}`);
          }
        } catch (_error) {
          pushActivity('error', 'Dependency check failed');
          trackProtobufError('dependency', 'Dependency check failed', 'collection', selectedCollectionId);
        }
      }
    } catch (e: any) {
      const cleaned = cleanProtoErrorMessage(e?.message || String(e) || 'Registration failed');
      const missing = missingProtoDependencies(cleaned);
      const errMsg = missing.length > 0 ? missingDependencyBanner(missing) : cleaned;
      pushActivity('error', errMsg);
      showBanner(missing.length > 0 ? 'warning' : 'error', errMsg, missing.length > 0 ? 0 : 5000);
      setRunningMessage(null);
      
      // Track registration error
      trackProtobufError('registration', errMsg, scope, selectedCollectionId);
    } finally {
      // Refresh even after partial failure so files already written appear in the list
      await refreshRegisteredProtos().catch(() => {});
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-backdrop-blur backdrop-blur-xs flex items-center justify-center z-50">
      <div
        ref={modalContentRef}
        className="dh-modal-shell grid grid-cols-1 grid-rows-[auto_1fr]"
      >
        {/* Header */}
        <div className="dh-modal-header w-full min-w-0">
          <h2 className="text-lg font-semibold text-fg">Protobuf Registry</h2>
          <button
            onClick={() => {
              // Close is emitted by the isOpen effect / unmount handler so we don't double-dispatch.
              onClose();
            }}
            className="text-muted hover:text-fg transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Workspace grid: when sidebar shown, row 1 = tabs | panel header; row 2 = sidebar content | panel body */}
        <div
          ref={workspaceGridRef}
          className={`min-h-0 min-w-0 grid grid-cols-12 overflow-hidden ${showScopeSidebar && !fixedScope ? 'grid-rows-[auto_1fr]' : ''}`}
        >
          {/* Row 1 left: Tab bar outside container, no padding (only when sidebar shown) */}
          {showScopeSidebar && !fixedScope && (
            <div className="col-span-4 lg:col-span-3 border-r border-border flex flex-col min-w-0">
              <div
                ref={tabBarWrapperRef}
                className="flex flex-shrink-0 border-b border-border bg-card/80"
                role="tablist"
                aria-label="Registry scope"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === 'global'}
                  aria-controls="protobuf-registry-panel"
                  id="protobuf-tab-global"
                  onClick={() => {
                    setScope('global');
                    setDepStatus(null);
                  }}
                  className={`flex-1 min-w-0 px-3 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset ${
                    scope === 'global'
                      ? 'text-accent border-accent bg-accent/10'
                      : 'text-muted border-transparent hover:text-fg'
                  }`}
                >
                  Global
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === 'collection'}
                  aria-controls="protobuf-registry-panel"
                  id="protobuf-tab-collections"
                  onClick={() => setScope('collection')}
                  className={`flex-1 min-w-0 px-3 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset ${
                    scope === 'collection'
                      ? 'text-accent border-accent bg-accent/10'
                      : 'text-muted border-transparent hover:text-fg'
                  }`}
                >
                  Collections
                </button>
              </div>
            </div>
          )}

          {/* Row 1 right: Panel header (only when sidebar shown) */}
          {showScopeSidebar && !fixedScope && (
            <div className="col-span-8 lg:col-span-9 border-b border-border p-4 flex items-center justify-between flex-shrink-0 min-w-0">
              <div className="flex items-center space-x-3 min-w-0 flex-1">
                <span
                  className={`flex-shrink-0 px-2 py-0.5 rounded-full text-xs font-medium border ${
                    scope === 'global' ? 'bg-accent/10 text-accent border-accent/20' : 'bg-success/15 text-success-fg border-success/30'
                  }`}
                >
                  {scope === 'global' ? '🌐 Global' : `📁 Collection`}
                </span>
                {scope === 'collection' && selectedCollectionId && (() => {
                  const name = collections.find(c => c.id === selectedCollectionId)?.name ?? '';
                  return (
                    <span className="text-sm text-muted truncate block min-w-0" title={name}>
                      {name}
                    </span>
                  );
                })()}
              </div>
              <div className="flex items-center space-x-2 flex-shrink-0">
                <input
                  type="text"
                  placeholder="Search files…"
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  className="px-2 py-1 text-sm border border-border rounded-sm bg-card text-fg placeholder:text-muted focus:ring-2 focus:ring-accent/50 focus:border-accent"
                />
                {allowUploads && (
                  <>
                    <button
                      type="button"
                      onClick={openFilePicker}
                      className="flex items-center space-x-2 px-3 py-1.5 bg-accent hover:bg-accent/90 text-accent-contrast rounded-md focus:outline-hidden focus:ring-2 focus:ring-accent/50"
                    >
                      <FileText className="h-4 w-4" />
                      <span className="text-sm">Add files</span>
                    </button>
                    <button
                      type="button"
                      onClick={openDirectoryPicker}
                      className="flex items-center space-x-2 px-3 py-1.5 border border-border text-fg rounded-md hover:bg-accent/10 focus:outline-hidden focus:ring-2 focus:ring-accent/50"
                    >
                      <FolderOpen className="h-4 w-4" />
                      <span className="text-sm">Add directory</span>
                    </button>
                  </>
                )}
                {allowUploads && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".proto"
                      onChange={async e => {
                        const rawFiles = Array.from(e.target.files || []).filter(f => f.name.endsWith('.proto'));
                        await handleRegisterFiles(rawFiles);
                      }}
                      style={{ position: 'absolute', left: '-9999px', opacity: 0 }}
                    />
                    <input
                      ref={directoryInputRef}
                      type="file"
                      multiple
                      onChange={async e => {
                        const rawFiles = Array.from(e.target.files || [])
                          .filter(f => f.name.endsWith('.proto'))
                          .map(f => {
                            if ((f as any).webkitRelativePath) {
                              (f as any)._relativePath = (f as any).webkitRelativePath;
                            }
                            return f;
                          });
                        await handleRegisterFiles(rawFiles);
                      }}
                      style={{ position: 'absolute', left: '-9999px', opacity: 0 }}
                      {...({ webkitdirectory: '', directory: '' } as any)}
                    />
                  </>
                )}
              </div>
            </div>
          )}

          {/* Row 2 left: Sidebar content only (no tabs) */}
          {showScopeSidebar && !fixedScope && (
            <aside className="col-span-4 lg:col-span-3 border-r border-border p-4 flex flex-col min-h-0 min-w-0">
              <div className="flex-1 min-h-0 overflow-auto space-y-4">
              {scope === 'global' ? (
                <div className="bg-card border border-border rounded-lg p-3">
                  <div className="text-sm font-medium text-fg mb-1">Global Registry</div>
                  <div className="text-xs text-muted">
                    {registeredProtos.length} files · {registeredLoading ? 'Loading…' : 'Ready'}
                  </div>
                </div>
              ) : (
                <div className="space-y-0.5" ref={collectionDropdownRef}>
                  {collections.map(collection => (
                    <button
                      key={collection.id}
                      type="button"
                      className={`w-full text-left px-3 py-2 text-sm rounded transition-colors flex items-center justify-between gap-2 ${
                        selectedCollectionId === collection.id
                          ? 'bg-accent/15 text-accent font-medium'
                          : 'text-fg hover:bg-accent/10'
                      }`}
                      onClick={async () => {
                        if (selectedCollectionId === collection.id) return;
                        setSelectedCollectionId(collection.id);
                        await refreshRegisteredProtos(collection.id);
                        try {
                          pushActivity('info', 'Checking dependencies…');
                          const res: any = await collectionProtobufApi.checkForCollection(collection.id);
                          setDepStatus(
                            res && typeof res.ok === 'boolean'
                              ? { ok: !!res.ok, missing: res.missing, issues: res.issues, referencedGlobals: res.referencedGlobals }
                              : null
                          );
                          if (res && res.ok === false && res.missing && res.missing.length) {
                            pushActivity('error', `Missing: ${res.missing.join(', ')}`);
                          }
                        } catch {
                          setDepStatus(null);
                        }
                      }}
                    >
                      <span className="truncate min-w-0 flex-1" title={collection.name}>{collection.name}</span>
                      {selectedCollectionId === collection.id && (
                        <span className="flex-shrink-0 text-xs text-muted ml-2">{registeredProtos.length} files</span>
                      )}
                    </button>
                  ))}
                  {collections.length === 0 && <div className="text-sm text-muted">No collections available. Create a collection first.</div>}
                </div>
              )}
              </div>
            </aside>
          )}

          {/* Right Pane */}
          <section
            id="protobuf-registry-panel"
            role="tabpanel"
            aria-labelledby={scope === 'global' ? 'protobuf-tab-global' : 'protobuf-tab-collections'}
            className={`${showScopeSidebar && !fixedScope ? 'col-span-8 lg:col-span-9' : 'col-span-12'} flex flex-col min-h-0 overflow-hidden`}
            onDragOver={e => {
              e.preventDefault();
            }}
            onDrop={async e => {
              e.preventDefault();
              const dt = e.dataTransfer;
              if (!dt) return;
              const fileList: File[] = [];
              if (dt.items) {
                for (const item of Array.from(dt.items)) {
                  if (item.kind === 'file') {
                    const file = item.getAsFile();
                    if (file && file.name.endsWith('.proto')) fileList.push(file);
                  }
                }
              } else {
                for (const f of Array.from(dt.files)) {
                  if (f.name.endsWith('.proto')) fileList.push(f);
                }
              }
              if (fileList.length > 0) {
                await handleRegisterFiles(fileList);
              }
            }}
          >
            {/* Section Header: only when sidebar hidden (when shown, header is in grid row 1) */}
            {(!showScopeSidebar || fixedScope) && (
            <div className="p-4 border-b border-border flex items-center justify-between flex-shrink-0 relative">
              <div className="flex items-center space-x-3 min-w-0 flex-1">
                <span
                  className={`flex-shrink-0 px-2 py-0.5 rounded-full text-xs font-medium border ${
                    scope === 'global' ? 'bg-accent/10 text-accent border-accent/20' : 'bg-success/15 text-success-fg border-success/30'
                  }`}
                >
                  {scope === 'global' ? '🌐 Global' : `📁 Collection`}
                </span>
                {scope === 'collection' && selectedCollectionId && (() => {
                  const name = collections.find(c => c.id === selectedCollectionId)?.name ?? '';
                  return (
                    <span className="text-sm text-muted truncate block min-w-0" title={name}>
                      {name}
                    </span>
                  );
                })()}
              </div>
              <div className="flex items-center space-x-2 flex-shrink-0">
                <input
                  type="text"
                  placeholder="Search files…"
                  value={searchTerm}
                  onChange={e => {
                    setSearchTerm(e.target.value);
                  }}
                  className="px-2 py-1 text-sm border border-border rounded-sm bg-card text-fg placeholder:text-muted focus:ring-2 focus:ring-accent/50 focus:border-accent"
                />
                {allowUploads && (
                  <button
                    type="button"
                    onClick={openFilePicker}
                    className="flex items-center space-x-2 px-3 py-1.5 bg-accent hover:bg-accent/90 text-accent-contrast rounded-md focus:outline-hidden focus:ring-2 focus:ring-accent/50"
                  >
                    <FileText className="h-4 w-4" />
                    <span className="text-sm">Add files</span>
                  </button>
                )}
                {allowUploads && (
                  <button
                    type="button"
                    onClick={openDirectoryPicker}
                    className="flex items-center space-x-2 px-3 py-1.5 border border-border text-fg rounded-md hover:bg-accent/10 focus:outline-hidden focus:ring-2 focus:ring-accent/50"
                  >
                    <FolderOpen className="h-4 w-4" />
                    <span className="text-sm">Add directory</span>
                  </button>
                )}
                {/* Hidden inputs for fallback */}
                {allowUploads && (
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".proto"
                    onChange={async e => {
                      const rawFiles = Array.from(e.target.files || []).filter(f => f.name.endsWith('.proto'));
                      await handleRegisterFiles(rawFiles);
                    }}
                    style={{ position: 'absolute', left: '-9999px', opacity: 0 }}
                  />
                )}
                {allowUploads && (
                  <input
                    ref={directoryInputRef}
                    type="file"
                    multiple
                    onChange={async e => {
                      const rawFiles = Array.from(e.target.files || [])
                        .filter(f => f.name.endsWith('.proto'))
                        .map(f => {
                          // Map webkitRelativePath to _relativePath for consistency with handleRegisterFiles
                          if ((f as any).webkitRelativePath) {
                            (f as any)._relativePath = (f as any).webkitRelativePath;
                          }
                          return f;
                        });
                      await handleRegisterFiles(rawFiles);
                    }}
                    style={{ position: 'absolute', left: '-9999px', opacity: 0 }}
                    {...({ webkitdirectory: '', directory: '' } as any)}
                  />
                )}
              </div>
            </div>
            )}

            {/* ===== BANNER (moved under section header; no absolute positioning) ===== */}
            {banner && (
              <div className="px-4 pt-2">
                <div
                  className={`rounded-md border text-[12px] px-3 py-2 ${
                    banner.type === 'success'
                      ? 'bg-success/15 border-success/30 text-success-fg'
                      : banner.type === 'error'
                      ? 'bg-danger/15 border-danger/30 text-danger-fg'
                      : banner.type === 'warning'
                      ? 'bg-warning/15 border-warning/30 text-warning-fg'
                      : 'bg-accent/10 border-accent/30 text-accent'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate">{banner.message}</span>
                    <button type="button" className="underline text-[11px]" onClick={() => setBanner(null)}>
                      Dismiss
                    </button>
                  </div>
                </div>
              </div>
            )}
            {/* ===== END BANNER ===== */}

            {/* Table */}
            <div className="flex-1 overflow-auto p-4">
              {scope === 'collection' && selectedCollectionId && depStatus && depStatus.ok === false && registeredProtos.length > 0 && (
                <div className="mb-3 p-3 border border-warning bg-warning/15 rounded-sm text-warning-fg text-sm">
                  <div className="font-medium">Dependency issues detected</div>
                  {depStatus.missing && depStatus.missing.length > 0 && (
                    <div className="mt-1 text-xs">
                      Missing global imports: {depStatus.missing.map((m) => m.split(/[\\/]/).pop() || m).join(', ')}
                    </div>
                  )}
                </div>
              )}
              {scope === 'collection' && !selectedCollectionId ? (
                <div className="text-sm text-muted">Select a collection to view and manage its protos.</div>
              ) : registeredLoading ? (
                <div className="text-sm text-muted">Loading…</div>
              ) : registeredProtos.length === 0 ? (
                <div className="border-2 border-dashed border-border rounded-lg p-12 text-center">
                  <Upload className="w-12 h-12 text-muted mx-auto mb-3" />
                  <div className="text-fg font-medium mb-1">No files yet</div>
                  <div className="text-sm text-muted">Add files or drop a folder here. We resolve imports automatically.</div>
                </div>
              ) : (
                <div className="overflow-auto">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="text-left">
                        <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-muted">Filename</th>
                        <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-muted">Status</th>
                        {scope === 'global' && (
                          <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-muted">Version</th>
                        )}
                        <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-muted">Updated</th>
                        <th className="py-2 pr-4 text-[11px] uppercase tracking-wide text-muted">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(() => {
                        const shortFile = (s?: string) => {
                          if (!s) return '';
                          const parts = s.split(/[\\/]/);
                          return parts[parts.length - 1] || s;
                        };
                        const shortVersion = (s?: string) => {
                          if (!s) return '—';
                          return s.length > 12 ? `${s.slice(0, 10)}…` : s;
                        };
                        const hasIssue = (name: string) => !!depStatus?.issues?.some(i => matchProtoIssueToFile(i, name));
                        const filtered = registeredProtos.filter(p => !searchTerm || p.name.toLowerCase().includes(searchTerm.toLowerCase()));
                        filtered.sort((a, b) => (hasIssue(b.name) ? 1 : 0) - (hasIssue(a.name) ? 1 : 0));
                        const paged = filtered;
                        const tableColSpan = scope === 'global' ? 5 : 4;
                        const rows: React.ReactNode[] = paged.map(p => (
                          <React.Fragment key={p.id || p.name}>
                            <tr className="border-t border-border hover:bg-accent/10">
                              <td
                                className={`py-2 pr-4 max-w-[420px] truncate text-fg ${
                                  hasIssue(p.name) ? 'cursor-pointer' : ''
                                }`}
                                title={hasIssue(p.name) ? undefined : p.name}
                                onClick={() => {
                                  if (hasIssue(p.name)) {
                                    setExpandedIssueRows(prev => ({ ...prev, [p.name]: !prev[p.name] }));
                                  }
                                }}
                                role={hasIssue(p.name) ? 'button' : undefined}
                                aria-expanded={!!expandedIssueRows[p.name]}
                              >
                                {p.name}
                                {scope === 'collection' && rpcCountByProto[p.name] > 0 && (
                                  <span className="ml-2 text-[10px] text-muted">
                                    ({rpcCountByProto[p.name]} method{rpcCountByProto[p.name] !== 1 ? 's' : ''})
                                  </span>
                                )}
                                {hasIssue(p.name) && (
                                  <ProtoDependencyWarning
                                    issue={depStatus!.issues!.find(i => matchProtoIssueToFile(i, p.name))}
                                    size="sm"
                                    tooltipPosition="bottom"
                                    className="ml-2"
                                  />
                                )}
                              </td>
                              <td className="py-2 pr-4">
                                {hasIssue(p.name) ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-warning/20 text-warning-fg border border-warning/30 text-xs font-medium">
                                    Needs deps
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-success/20 text-success-fg border border-success/30 text-xs font-medium">
                                    Active
                                  </span>
                                )}
                              </td>
                              {scope === 'global' && (
                                <td className="py-2 pr-4">
                                  <span className="px-2 py-0.5 rounded-sm bg-card text-fg text-xs">{p.version || '—'}</span>
                                </td>
                              )}
                              <td className="py-2 pr-4 text-fg">{fromNow(p.updatedAt || p.updated_at)}</td>
                              <td className="py-2 pr-4">
                                <div className="flex items-center gap-2">
                                  {isSampleCollection && p.name === 'demo.proto' ? (
                                    <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-accent/10 text-accent border border-accent/30 text-xs font-medium" title="Required for sample requests">
                                      Required
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      className="text-xs px-2 py-1 border border-border rounded-sm hover:bg-danger/10 text-danger"
                                      onClick={async () => {
                                        if (scope === 'collection') {
                                          if (!selectedCollectionId) return;
                                          setConfirmDelete({ open: true, scope: 'collection', target: { id: p.id, name: p.name } });
                                        } else {
                                          setConfirmDelete({ open: true, scope: 'global', target: { name: p.name } });
                                        }
                                      }}
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                            {expandedIssueRows[p.name] && hasIssue(p.name) && (
                              <tr className="bg-card/50">
                                <td colSpan={tableColSpan} className="px-4 py-3">
                                  <div className="space-y-2">
                                    {(depStatus!.issues || [])
                                      .filter(i => matchProtoIssueToFile(i, p.name))
                                      .map((iss, idx) => (
                                        <div
                                          key={idx}
                                          className={`text-xs ${
                                            iss.Type === 'error' ? 'text-danger-fg' : iss.Type === 'warning' ? 'text-warning-fg' : 'text-muted'
                                          }`}
                                        >
                                          {iss.Missing ? `Missing import: ${shortFile(iss.Missing)}` : iss.Message || 'Issue'}
                                          {iss.Location ? ` (${iss.Location})` : ''}
                                          {iss.ConflictWith ? ` — conflicts with ${shortFile(iss.ConflictWith)}` : ''}
                                        </div>
                                      ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        ));

                        const refs = (depStatus?.referencedGlobals || []).filter(g => !searchTerm || g.name.toLowerCase().includes(searchTerm.toLowerCase()));
                        if (scope === 'collection' && refs.length > 0) {
                          rows.push(
                            <tr key="ref-header" className="bg-card/30">
                              <td colSpan={tableColSpan} className="py-2 px-4 text-xs text-muted">
                                Referenced from Global ({refs.length})
                              </td>
                            </tr>
                          );
                          refs.forEach((g, idx) => {
                            const refUpdatedAt =
                              g.updatedAt || g.updated_at || globalProtoMetaByName[g.name]?.updatedAt;
                            rows.push(
                              <tr key={`ref-${g.name}-${idx}`} className="border-t border-border opacity-80">
                                <td className="py-2 pr-4 text-fg">
                                  <span title="Managed in Global; shown because this collection imports it." className="inline-flex items-center gap-2 flex-wrap">
                                    {g.name}
                                    <span className="text-[11px] px-1.5 py-0.5 rounded-full border border-border text-muted">Global</span>
                                    {(g.version || globalProtoMetaByName[g.name]?.version) && (
                                      <span
                                        className="text-[11px] px-1.5 py-0.5 rounded-sm bg-card text-muted"
                                        title={g.version || globalProtoMetaByName[g.name]?.version || ''}
                                      >
                                        {shortVersion(g.version || globalProtoMetaByName[g.name]?.version)}
                                      </span>
                                    )}
                                  </span>
                                </td>
                                <td className="py-2 pr-4">
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-card text-muted border border-border text-xs font-medium">
                                    Referenced
                                  </span>
                                </td>
                                <td className="py-2 pr-4 text-fg">{fromNow(refUpdatedAt)}</td>
                                <td className="py-2 pr-4 text-muted">—</td>
                              </tr>
                            );
                          });
                        }
                        return rows;
                      })()}
                    </tbody>
                  </table>
                  <div ref={sentinelRef} className="h-8 flex items-center justify-center text-xs text-muted">
                    {registeredLoading ? 'Loading…' : hasMore ? 'Scroll to load more' : 'End of list'}
                  </div>
                </div>
              )}
            </div>

            {/* Activity */}
            <div className="border-t border-border p-3 flex items-center justify-between flex-shrink-0">
              <div className="text-sm text-muted">{runningMessage ? <span>{runningMessage}</span> : <span>Idle</span>}</div>
              <button type="button" onClick={() => setIsActivityOpen(!isActivityOpen)} className="text-sm text-accent hover:text-accent/90">
                {isActivityOpen ? 'Hide Activity' : 'Show Activity'}
              </button>
            </div>
            {isActivityOpen && (
              <div className="border-t border-border p-3 max-h-40 overflow-auto flex-shrink-0">
                <ul className="space-y-1 text-xs">
                  {activity.map(a => (
                    <li key={a.id} className="flex items-center justify-between">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`inline-flex items-center px-1.5 py-0.5 rounded-sm border border-border ${a.scope === 'global' ? 'text-accent' : 'text-success-fg'}`}>
                          {a.scope === 'global' ? 'Global' : `Collection${a.collectionName ? ` · ${a.collectionName}` : ''}`}
                        </span>
                        <span className={`truncate ${a.type === 'error' ? 'text-danger-fg' : a.type === 'success' ? 'text-success-fg' : 'text-muted'}`}>{a.message}</span>
                      </div>
                      <span className="text-muted" title={new Date(a.ts).toLocaleString()}>
                        {fromNow(a.ts)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <ConfirmDialog
            open={confirmDelete.open}
            title="Delete file?"
            description={`Are you sure you want to delete “${confirmDelete.target?.name}” ${confirmDelete.scope === 'global' ? 'from Global' : 'from this collection'}?`}
            confirmLabel="Delete"
            variant="danger"
            focusTarget="cancel"
            onCancel={() => setConfirmDelete({ open: false, scope: confirmDelete.scope })}
            onConfirm={async () => {
              try {
                if (confirmDelete.scope === 'collection') {
                  if (!selectedCollectionId || !confirmDelete.target?.name) return;
                  const protoRef =
                    confirmDelete.target.id != null
                      ? String(confirmDelete.target.id)
                      : confirmDelete.target.name;
                  const res: any = await collectionProtobufApi.delete(selectedCollectionId, protoRef);
                  if (res && res.dependencyCheck && res.dependencyCheck.ok === false) {
                    const missing =
                      Array.isArray(res.dependencyCheck.missing) && res.dependencyCheck.missing.length > 0
                        ? `Missing: ${res.dependencyCheck.missing.join(', ')}`
                        : 'Dependencies may be broken';
                    pushActivity('error', missing);
                  } else {
                    pushActivity('success', `Deleted ${confirmDelete.target?.name}`);
                  }
                  await refreshRegisteredProtos();
                  await syncCollectionGrpcAfterProtoChange(selectedCollectionId, { trigger: 'proto-change' }).catch(() => {});
                  await refreshCollectionRPCMethods(queryClient);
                  await refreshCollections(queryClient);
                  queryClient.invalidateQueries(['collectionMessageTypes', selectedCollectionId]);
                  try {
                    pushActivity('info', 'Checking dependencies…');
                    const chk: any = await collectionProtobufApi.checkForCollection(selectedCollectionId);
                    setDepStatus(
                      chk && typeof chk.ok === 'boolean'
                        ? { ok: !!chk.ok, missing: chk.missing, issues: chk.issues, referencedGlobals: chk.referencedGlobals }
                        : null
                    );
                    if (chk?.ok) {
                      pushActivity('success', 'All dependencies resolved');
                    } else if (chk?.missing?.length) {
                      pushActivity('error', `Still missing: ${chk.missing.join(', ')}`);
                    }
                  } catch {}
                } else {
                  if (!confirmDelete.target?.name) return;
                  await collectionProtobufApi.deleteGlobal(confirmDelete.target.name);
                  pushActivity('success', `Deleted global ${confirmDelete.target.name}`);
                  await refreshRegisteredProtos();
                  queryClient.invalidateQueries('messageTypes');
                  queryClient.refetchQueries('messageTypes');
                  await refreshCollectionRPCMethods(queryClient);
                  await refreshCollections(queryClient);
                  try { window.dispatchEvent(new CustomEvent('dh:firstRun:protos:updated')); } catch {}
                }
              } catch (e: any) {
                pushActivity('error', e?.message || 'Delete failed');
              } finally {
                setConfirmDelete({ open: false, scope: confirmDelete.scope });
              }
            }}
          />
        </div>
      </div>
    </div>
  );
};
