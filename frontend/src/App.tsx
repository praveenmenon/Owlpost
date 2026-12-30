import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { RequestEditor } from './components/RequestEditor';
import { VariablesPreview } from './components/VariablesPreview';
import { PanelChrome } from './components/PanelChrome';
import { useCollections, useEnvironments, useMessageTypes, useCollectionProtobufs, useGlobalProtobufsCount, useCollectionRPCMethods, refreshCollectionRPCMethods, refreshCollections, useMigrateEnvironmentSecrets } from './lib/useData';
import { mergeEnvironmentVariables, resolveEnvironmentMeta } from './lib/secretVariables';
import { getLocalEnvironmentSecrets } from './lib/environmentSecrets';
import { useSyncMcpEnvBridge } from './lib/useSyncMcpEnvBridge';
import { preferencesApi, collectionsApi } from './lib/api';
import { getApiBase, setGuestLocalMode, refreshSidecarBase, isGuestLocalMode } from './lib/config';
import { reloadGuestSidecarProtos, loadGuestSidecarProtosForCollection, getDeviceUserKey } from './lib/guestSidecar';
import {
  requestSelectionIdForRequest,
  resolveCollectionRequestSelection,
  syncCollectionGrpcAfterProtoChange,
} from './lib/collectionGrpcSync';
import { Collection, Environment } from './lib/types';
import { Archive } from 'lucide-react';
import { UpdateNotification } from './components/UpdateNotification';
import { ReleaseNotesModal } from './components/ReleaseNotesModal';
import { loginViaBackend } from './lib/auth';
import { getAuthMode, type AuthMode } from './lib/authMode';
import { crossFetch } from './platform/transport';
import { trackCollectionSelection, trackEnvironmentSelection, trackSignInCompleted, setAnalyticsUserProperties, trackProtobufManagement, trackProtoLoaded, trackRpcMethodSelected, bootstrapGuestDesktopAnalytics, bootstrapSignedInDesktopAnalytics, trackWebAppOpened } from './analytics';
import { ProfileModal } from './components/ProfileModal';
import { SettingsModal } from './components/SettingsModal';
import { RegisterProtoWorkspace } from './components/RegisterProtoWorkspace';
import { OnboardingProvider } from './components/onboarding/OnboardingProvider';
import { ConfirmDialogProvider } from './components/ConfirmDialogProvider';
import { X } from 'lucide-react';
import { useQueryClient } from 'react-query';

const EMPTY_COLLECTIONS: Collection[] = [];
const EMPTY_ENVIRONMENTS: Environment[] = [];

const EMPTY_SECRETS: Record<string, string> = {};

function App() {
  const [session, setSession] = useState<{ authenticated: boolean; user?: any } | null>(null);
  const [showCloudSwitchBanner, setShowCloudSwitchBanner] = useState(false);
  // undefined while loading; null once we know the user has never chosen.
  const [desktopAuthMode, setDesktopAuthMode] = useState<AuthMode | null | undefined>(undefined);
  const appNavigate = useNavigate();

  // Handle desktop logout redirect (after Auth0 redirects to web URL with ?desktop_logout=1)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('desktop_logout') !== '1') return;
    if ((window as any).dh?.platform !== 'desktop') return;

    const returnTo = params.get('returnTo');
    const pathSuffix = returnTo && returnTo.startsWith('/') ? returnTo : '/home';

    if ((window as any).dh?.completeLogout) {
      void (window as any).dh.completeLogout(pathSuffix);
    } else {
      window.location.href = pathSuffix === '/' ? 'app://index.html/' : `app://index.html${pathSuffix}`;
    }
  }, []);

  useEffect(() => {
    if (window.dh?.platform === 'desktop' && window.electron?.ipcRenderer) {
      window.electron.ipcRenderer.send('dh:renderer-ready');
      return () => {
        window.electron?.ipcRenderer?.removeAllListeners('log');
      };
    }
  }, []);

  const refreshSession = useCallback(async (opts?: { forceCloudProbe?: boolean }) => {
    try {
      const { getApiBase, setGuestLocalMode } = await import('./lib/config');
      const base = getApiBase();
      const isDesktop = (window as any).dh?.platform === 'desktop';

      // Guest desktop sessions don't need cloud auth probes unless OAuth just completed.
      if (isDesktop && isGuestLocalMode() && !opts?.forceCloudProbe) {
        setSession({ authenticated: false });
        return;
      }

      // Cold-start desktop with no backend cookie: skip /me. Only a deliberate
      // local choice is the guest workspace. Cloud and unset users are sent to
      // /home and never mount DesktopGuestApp, so leaving the flag set would
      // make the next /app mount skip /me after they sign in.
      if (isDesktop && !opts?.forceCloudProbe) {
        const hasBackendSession = await (window as any).dh?.hasBackendSession?.();
        if (hasBackendSession === false) {
          const mode = await getAuthMode();
          setGuestLocalMode(mode === 'local');
          setSession({ authenticated: false });
          return;
        }
      }

      const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
      if (resp.status === 429) return;
      const data = await resp.json() as { authenticated: boolean; user?: any };
      setSession(data);
    } catch (_err) {
      setSession({ authenticated: false });
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  // Web has no local-only workspace to skip into, so it never needs the prompt.
  useEffect(() => {
    if ((window as any).dh?.platform !== 'desktop') {
      setDesktopAuthMode('cloud');
      return;
    }
    let cancelled = false;
    void getAuthMode().then((mode) => {
      if (!cancelled) setDesktopAuthMode(mode);
    });
    return () => { cancelled = true; };
  }, []);

  // Only a deliberate "skip" earns a silent drop into the guest workspace.
  // Everyone else without a session — never asked, or a cloud session that
  // expired — gets the welcome screen so they can sign in again.
  useEffect(() => {
    if ((window as any).dh?.platform !== 'desktop') return;
    if (!session || session.authenticated) return;
    if (desktopAuthMode === undefined || desktopAuthMode === 'local') return;
    // DesktopGuestApp never mounted on this path, so its cleanup cannot clear
    // a flag set while probing for a cookie.
    setGuestLocalMode(false);
    appNavigate('/home', { replace: true });
  }, [session, desktopAuthMode, appNavigate]);

  useEffect(() => {
    if (window.dh?.platform !== 'desktop') {
      return;
    }
    const handleSessionChanged = (_event: unknown, payload?: { authenticated?: boolean }) => {
      if (payload?.authenticated && isGuestLocalMode()) {
        setShowCloudSwitchBanner(true);
      }
      if (payload?.authenticated && (window as any).dh?.platform === 'desktop') {
        void reloadGuestSidecarProtos().catch(() => {});
      }
      refreshSession({ forceCloudProbe: !!payload?.authenticated });
    };
    // @ts-ignore - electron IPC exposed via preload
    const ipc = window.electron?.ipcRenderer;
    if (!ipc) {
      return;
    }
    // @ts-ignore
    ipc.on('dh:session-changed', handleSessionChanged);
    return () => {
      // @ts-ignore
      ipc.removeAllListeners?.('dh:session-changed');
    };
  }, [refreshSession]);

  useEffect(() => {
    if (window.dh?.platform !== 'desktop') {
      return;
    }
    const handleFocus = () => {
      if (!session?.authenticated) {
        refreshSession();
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && !session?.authenticated) {
        refreshSession();
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshSession, session?.authenticated]);

  // Track sign-in completion when session transitions to authenticated
  const prevAuthRef = useRef<boolean | null>(null);
  useEffect(() => {
    // Only track when we actually completed a login flow, not on refresh/return with
    // persisted session. Use login_pending flag (set when we redirect to Auth0) to
    // distinguish: false->true = in-page transition; null->true with flag = post-redirect.
    let hadLoginPending = false;
    try {
      hadLoginPending = sessionStorage.getItem('dh:login_pending') === '1';
    } catch { /* sessionStorage may throw */ }

    const isRealSignIn =
      session?.authenticated &&
      (prevAuthRef.current === false || hadLoginPending);

    if (isRealSignIn) {
      if (isGuestLocalMode()) {
        setShowCloudSwitchBanner(true);
      }
      const user = session.user;
      const authMethod = user?.sub?.split('|')[0] || 'unknown'; // e.g. 'google-oauth2', 'auth0'
      let isFirstSignIn = true;
      try {
        isFirstSignIn = !localStorage.getItem('dh:has_signed_in');
      } catch { /* localStorage unavailable (e.g. Safari private mode) */ }
      trackSignInCompleted(authMethod, isFirstSignIn);
      if (isFirstSignIn) {
        try { localStorage.setItem('dh:has_signed_in', 'true'); } catch {}
      }
      try {
        sessionStorage.removeItem('dh:login_pending');
      } catch { /* ignore */ }
    }
    prevAuthRef.current = session?.authenticated ?? null;
  }, [session?.authenticated, session?.user]);

  // Auth gate for homepage (App itself must not call data hooks)
  if (!session) {
    return (
      <div className="min-h-screen bg-bg text-fg flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto"></div>
          <p className="mt-4 text-muted">Loading…</p>
        </div>
      </div>
    );
  }
  if (!session.authenticated) {
    const isDesktop = Boolean((window as any).dh?.platform === 'desktop');
    if (isDesktop) {
      // Hold the spinner while we load the stored choice, and while the effect
      // above redirects, so the guest workspace never flashes behind it.
      if (desktopAuthMode !== 'local') {
        return (
          <div className="min-h-screen bg-bg text-fg flex items-center justify-center">
            <div className="text-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto"></div>
              <p className="mt-4 text-muted">Loading…</p>
            </div>
          </div>
        );
      }
      return <DesktopGuestApp />;
    }
    return (
      <div className="min-h-screen bg-bg text-fg flex items-center justify-center">
        <div className="text-center space-y-4">
          <h1 className="text-2xl font-semibold">Welcome to Owlpost</h1>
          <p className="text-muted">Sign in to continue</p>
          <button
            type="button"
            className="px-4 py-2 rounded-sm bg-accent text-accent-contrast focus-visible:ring-2 focus-visible:ring-accent/50"
            onClick={() => loginViaBackend('/app')} // <-- changed
          >
            Log in with Auth0
          </button>
        </div>
      </div>
    );
  }

  const userKey = (session.user && typeof session.user.sub === 'string' ? session.user.sub : 'anon');
  return (
    <DesktopSignedInApp
      userKey={userKey}
      showCloudSwitchBanner={showCloudSwitchBanner}
      onDismissCloudSwitchBanner={() => setShowCloudSwitchBanner(false)}
    />
  );
}

function DesktopSignedInApp({
  userKey: cloudUserKey,
  showCloudSwitchBanner,
  onDismissCloudSwitchBanner,
}: {
  userKey: string;
  showCloudSwitchBanner: boolean;
  onDismissCloudSwitchBanner: () => void;
}) {
  const isDesktop = Boolean((window as any).dh?.platform === 'desktop');
  const [deviceUserKey, setDeviceUserKey] = useState<string | null>(isDesktop ? null : cloudUserKey);

  useEffect(() => {
    if (!isDesktop) {
      setDeviceUserKey(cloudUserKey);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        // Signed-in desktop skips guest bootstrap; demo gRPC mocks still need sidecar protos.
        await refreshSidecarBase();
        await reloadGuestSidecarProtos();
        const key = await getDeviceUserKey();
        if (!cancelled) {
          setDeviceUserKey(key);
          if (key && key !== 'anon') {
            await bootstrapSignedInDesktopAnalytics(key);
          }
        }
      } catch {
        if (!cancelled) setDeviceUserKey(cloudUserKey);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isDesktop, cloudUserKey]);

  useEffect(() => {
    if (isDesktop) return;
    trackWebAppOpened();
  }, [isDesktop]);

  if (isDesktop && !deviceUserKey) {
    return (
      <div className="min-h-screen bg-bg text-fg flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto"></div>
          <p className="mt-4 text-muted">Loading…</p>
        </div>
      </div>
    );
  }

  return (
    <MainArea
      userKey={deviceUserKey || cloudUserKey}
      ownerSub={cloudUserKey}
      guestMode={false}
      showCloudSwitchBanner={showCloudSwitchBanner}
      onDismissCloudSwitchBanner={onDismissCloudSwitchBanner}
    />
  );
}

function DesktopGuestApp() {
  const [installId, setInstallId] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    setGuestLocalMode(true);
    return () => setGuestLocalMode(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const dh = (window as any).dh;
        if (!dh?.ensureGuestWorkspace) {
          throw new Error('Guest workspace is unavailable in this build');
        }
        await refreshSidecarBase();
        const boot = await dh.ensureGuestWorkspace();
        if (cancelled) return;
        if (boot?.protos) {
          await reloadGuestSidecarProtos(boot.protos);
          trackProtoLoaded(boot.installId, Object.keys(boot.protos || {}).length);
        }
        setInstallId(boot.installId);
        let appVersion: string | undefined;
        if (dh?.getAppVersion) {
          try {
            appVersion = await dh.getAppVersion();
          } catch {
            appVersion = undefined;
          }
        }
        await bootstrapGuestDesktopAnalytics(boot.installId, appVersion);
      } catch (err) {
        if (!cancelled) {
          setBootError(err instanceof Error ? err.message : 'Failed to start guest workspace');
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (bootError) {
    return (
      <div className="min-h-screen bg-bg text-fg flex items-center justify-center">
        <div className="text-center space-y-3 max-w-md px-6">
          <h1 className="text-xl font-semibold">Could not start local workspace</h1>
          <p className="text-muted text-sm">{bootError}</p>
        </div>
      </div>
    );
  }

  if (!installId) {
    return (
      <div className="min-h-screen bg-bg text-fg flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto"></div>
          <p className="mt-4 text-muted">Preparing local workspace…</p>
        </div>
      </div>
    );
  }

  return <MainArea userKey={installId} ownerSub={`guest:${installId}`} guestMode />;
}

function MainArea({
  userKey,
  ownerSub = '',
  guestMode: _guestMode = false,
  showCloudSwitchBanner = false,
  onDismissCloudSwitchBanner,
}: {
  userKey: string;
  ownerSub?: string;
  guestMode?: boolean;
  showCloudSwitchBanner?: boolean;
  onDismissCloudSwitchBanner?: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selectedCollection, setSelectedCollection] = useState<Collection | null>(null);
  const [selectedRequest, setSelectedRequest] = useState<string | null>(null);
  const [activeEnvironment, setActiveEnvironment] = useState<string>('');
  const [hasRestoredEnv, setHasRestoredEnv] = useState<boolean>(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [sidebarWidth, setSidebarWidth] = useState<number>(320); // px
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const [variablesPanelCollapsed, setVariablesPanelCollapsed] = useState<boolean>(false);
  const variablesPanelMigratedRef = useRef(false);
  const [variablesPanelWidth, setVariablesPanelWidth] = useState<number>(320);
  const [isResizingVariables, setIsResizingVariables] = useState<boolean>(false);
  const [currentRequestData, setCurrentRequestData] = useState<{ url: string; headers: any[]; body: any[] }>({ url: '', headers: [], body: [] });
  const hasRestoredFromStorageRef = useRef(false);
  const collectionRestoreAttemptedRef = useRef(false);
  const [hasAttemptedRestore, setHasAttemptedRestore] = useState(false);

  // Data fetching (always enabled here; we are past auth gate)
  const collectionsQuery = useCollections(true);
  const collections = collectionsQuery.data ?? EMPTY_COLLECTIONS;
  const collectionsLoading = collectionsQuery.isLoading;
  const environmentsQuery = useEnvironments(true);
  const environments = environmentsQuery.data ?? EMPTY_ENVIRONMENTS;
  const environmentsLoading = environmentsQuery.isLoading;
  useMigrateEnvironmentSecrets(ownerSub, environments);
  const { data: messageTypes = [], isLoading: messageTypesLoading } = useMessageTypes(true);
  const { data: collectionProtoLists } = useCollectionProtobufs(selectedCollection ? selectedCollection.id : null);
  const { data: globalProtoCount = 0 } = useGlobalProtobufsCount();

  const [activeEnvSecrets, setActiveEnvSecrets] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!ownerSub?.trim() || !activeEnvironment) {
      setActiveEnvSecrets((prev) => (Object.keys(prev).length === 0 ? prev : EMPTY_SECRETS));
      return;
    }
    let cancelled = false;
    getLocalEnvironmentSecrets(ownerSub, activeEnvironment).then((secrets) => {
      if (!cancelled) setActiveEnvSecrets(secrets);
    });
    return () => {
      cancelled = true;
    };
  }, [ownerSub, activeEnvironment]);

  const currentEnvironment = useMemo(() => {
    const env = environments.find((e) => e.name === activeEnvironment);
    if (!env) return undefined;
    const mergedVars = mergeEnvironmentVariables({
      cloudEnv: env,
      localSecrets: activeEnvSecrets,
      variableMeta: resolveEnvironmentMeta(env),
    });
    return { ...env, variables: mergedVars };
  }, [environments, activeEnvironment, activeEnvSecrets]);

  useSyncMcpEnvBridge(ownerSub, activeEnvironment, currentEnvironment);

  // Calculate count of user-created (non-sample) collections for onboarding
  const userCollectionsCount = useMemo(() => 
    collections.filter(c => !c.isSample).length, 
    [collections]
  );

  const isDesktopApp = Boolean((window as any).dh?.platform === 'desktop');
  const isLocalDevBackend = useMemo(() => {
    const base = getApiBase();
    return /localhost|127\.0\.0\.1/.test(base);
  }, []);
  const showLocalDevDataNotice =
    isDesktopApp &&
    isLocalDevBackend &&
    userCollectionsCount === 0 &&
    collections.some((c) => c.isSample);
  const [localDevNoticeDismissed, setLocalDevNoticeDismissed] = useState(() => {
    try {
      return sessionStorage.getItem('dh:localDevDataNoticeDismissed') === '1';
    } catch {
      return false;
    }
  });
  const showLocalDevNotice = showLocalDevDataNotice && !localDevNoticeDismissed;
  const showCloudNotice = isDesktopApp && showCloudSwitchBanner;
  const topNoticeCount = (showLocalDevNotice ? 1 : 0) + (showCloudNotice ? 1 : 0);
  const mainRowTopMargin = topNoticeCount === 2 ? 'mt-20' : topNoticeCount === 1 ? 'mt-10' : '';
  const userPropsSetRef = useRef(false);
  useEffect(() => {
    if (collectionsLoading || environmentsLoading || userPropsSetRef.current) return;
    userPropsSetRef.current = true;
    (async () => {
      try {
        const appVersion = window.dh?.getAppVersion ? await window.dh.getAppVersion() : undefined;
        setAnalyticsUserProperties({
          app_version: appVersion,
          total_collections: collections.length,
          total_environments: environments.length,
          total_protos: globalProtoCount,
        });
      } catch (error) {
        console.error('Failed to set analytics user properties:', error);
      }
    })();
  }, [collectionsLoading, environmentsLoading, collections.length, environments.length, globalProtoCount]);

  // First-run completion rules
  const collectionsDone = useMemo(() => (collections?.length || 0) > 0, [collections]);
  const protosDone = useMemo(() => {
    // Only check for protos if collections are already done (sequential flow)
    if (!collectionsDone) return false;
    
    // Consider user-scoped protos only: global protos for this user or any collection-scoped protos
    const colCount = selectedCollection ? (((collectionProtoLists?.collection?.length) || 0) + ((collectionProtoLists?.global?.length) || 0)) : 0;
    const hasUserProtos = (globalProtoCount > 0) || (colCount > 0);
    return hasUserProtos;
  }, [collectionsDone, selectedCollection, collectionProtoLists, globalProtoCount]);
  const isProfileOpen = location.pathname === '/profile';
  const [showSettings, setShowSettings] = useState(false);
  const [protoRegistryOpen, setProtoRegistryOpen] = useState(false);
  const [protoRegistryCollectionId, setProtoRegistryCollectionId] = useState<string | null>(null);

  const handleOpenProtoRegistry = useCallback((collectionId?: string) => {
    setProtoRegistryCollectionId(collectionId ?? null);
    setProtoRegistryOpen(true);
  }, []);

  const handleCloseProtoRegistry = useCallback(() => {
    const scope = protoRegistryCollectionId ? 'collection' : 'global';
    const collectionId = protoRegistryCollectionId;
    trackProtobufManagement('close_workspace', scope, collectionId ?? undefined);
    setProtoRegistryOpen(false);
    setProtoRegistryCollectionId(null);
    void (async () => {
      // Refresh discovery only. Do not prune saved gRPC rows on dismiss —
      // an empty compile (imported collection, protos not attached yet)
      // would delete every imported stub.
      if (collectionId) {
        await syncCollectionGrpcAfterProtoChange(collectionId, { trigger: 'registry-close' }).catch(() => {});
      }
      await refreshCollectionRPCMethods(queryClient);
      await refreshCollections(queryClient);
    })();
    try { window.dispatchEvent(new CustomEvent('dh:firstRun:protos:closed')); } catch {}
  }, [protoRegistryCollectionId, queryClient]);

  // Listen for settings modal open event
  useEffect(() => {
    const handleOpenSettings = () => {
      setShowSettings(true);
    };
    window.addEventListener('dh:open:settings', handleOpenSettings);
    return () => window.removeEventListener('dh:open:settings', handleOpenSettings);
  }, []);

  // File → Open Proto Folder: attach the folder as protoRoots on the selected
  // collection (stored in ~/OwlPost). Nothing is written into that folder.
  useEffect(() => {
    const handleOpenProtoFolder = async () => {
      const open = window.dh?.openProtoFolder;
      // Local paths must never reach the cloud API: only attach proto folders
      // in guest/local mode, where they are stored on disk in ~/OwlPost.
      if (!open || !selectedCollection?.id || !isGuestLocalMode()) return;
      const folder = await open();
      if (!folder) return;
      const bundled = selectedCollection.bundledProtos || [];
      let nextBundled = bundled;
      if (bundled.length > 0) {
        const remove = window.confirm(
          `Remove the ${bundled.length} imported proto copies so your folder is used?`,
        );
        if (remove !== false) {
          const dh = window.dh as
            | { deleteGuestProto?: (p: { scope: 'collection'; collectionId: string; name: string }) => Promise<unknown> }
            | undefined;
          const failed: string[] = [];
          if (!dh?.deleteGuestProto) {
            failed.push(...bundled);
          } else {
            for (const name of bundled) {
              try {
                await dh.deleteGuestProto({
                  scope: 'collection',
                  collectionId: selectedCollection.id,
                  name,
                });
              } catch {
                failed.push(name);
              }
            }
          }
          nextBundled = failed;
          if (failed.length > 0) {
            window.alert(
              `Could not remove ${failed.length} imported proto file${failed.length === 1 ? '' : 's'}. They stay listed so you can try again.`,
            );
          }
        }
      }
      const roots = Array.from(new Set([...(selectedCollection.protoRoots || []), folder]));
      await collectionsApi.update(selectedCollection.id, {
        protoRoots: roots,
        bundledProtos: nextBundled,
      } as Parameters<typeof collectionsApi.update>[1]);
      await refreshCollections(queryClient);
      try {
        await loadGuestSidecarProtosForCollection(selectedCollection.id);
      } catch {
        // Sidecar compile errors surface in the registry / RPC query.
      }
      await syncCollectionGrpcAfterProtoChange(selectedCollection.id, { trigger: 'proto-change' }).catch(() => {});
      // The attached folder changes what the collection compiles to:
      // refresh RPC discovery and message types, not just the list.
      await refreshCollectionRPCMethods(queryClient);
      void queryClient.invalidateQueries('messageTypes');
      await refreshCollections(queryClient);
    };
    window.addEventListener('dh:open:proto-folder', handleOpenProtoFolder);
    return () => window.removeEventListener('dh:open:proto-folder', handleOpenProtoFolder);
  }, [selectedCollection?.id, selectedCollection?.protoRoots, selectedCollection?.bundledProtos, queryClient]);

  // Refresh sidebar RPC methods when protos change elsewhere (e.g. onboarding, registry uploads).
  useEffect(() => {
    const onProtosUpdated = () => {
      const collectionId = selectedCollection?.id;
      void (async () => {
        if (collectionId) {
          const previousMethods = queryClient.getQueryData(['collectionRPCMethods', collectionId]) as
            | { fullMethod: string }[]
            | undefined;
          await syncCollectionGrpcAfterProtoChange(collectionId, {
            trigger: 'protos-updated',
            previousMethods,
          }).catch(() => {});
        }
        await refreshCollectionRPCMethods(queryClient);
        await refreshCollections(queryClient);
      })();
    };
    window.addEventListener('dh:firstRun:protos:updated', onProtosUpdated);
    return () => window.removeEventListener('dh:firstRun:protos:updated', onProtosUpdated);
  }, [queryClient, selectedCollection?.id]);

  // Guest mode: load merged protos for the active collection before encode/run/RPC discovery.
  // After a successful compile with methods, drop saved imported stubs that
  // are not in that list (restart / collection select — not Open Proto Folder).
  useEffect(() => {
    if (!isGuestLocalMode() || !selectedCollection?.id) return;
    const collectionId = selectedCollection.id;
    let cancelled = false;
    void (async () => {
      try {
        await loadGuestSidecarProtosForCollection(collectionId);
      } catch {
        return;
      }
      if (cancelled) return;
      await syncCollectionGrpcAfterProtoChange(collectionId, { trigger: 'collection-load' }).catch(() => {});
      if (cancelled) return;
      await refreshCollectionRPCMethods(queryClient);
      await refreshCollections(queryClient);
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedCollection?.id, queryClient]);

  // Restore previously selected environment: local first, one-time seed from cloud pref.
  useEffect(() => {
    if (environmentsLoading) return;
    (async () => {
      let candidate = '';
      try {
        candidate = localStorage.getItem(`activeEnvironment:${userKey}`) || '';
      } catch {}
      if (!candidate) {
        try {
          const pref = await preferencesApi.get();
          const fromBackend = pref?.activeEnvironment as string | undefined;
          if (fromBackend) {
            candidate = fromBackend;
            localStorage.setItem(`activeEnvironment:${userKey}`, fromBackend);
          }
        } catch {}
      }
      if (candidate && environments.length > 0 && environments.find(env => env.name === candidate)) {
        setActiveEnvironment(candidate);
        trackEnvironmentSelection(candidate, 'restore');
      }
      setHasRestoredEnv(true);
    })();
  }, [environmentsLoading, environments, userKey]);

  // Persist active environment selection locally only (device context).
  useEffect(() => {
    if (!hasRestoredEnv) return;
    if (activeEnvironment) {
      localStorage.setItem(`activeEnvironment:${userKey}`, activeEnvironment);
    } else {
      localStorage.removeItem(`activeEnvironment:${userKey}`);
    }
  }, [activeEnvironment, hasRestoredEnv, userKey]);

  // If the stored/active environment no longer exists, clear it.
  // After restore finishes, if nothing is set locally or in cloud pref, default to first environment.
  useEffect(() => {
    if (environmentsLoading) return;
    if (activeEnvironment && !environments.find(env => env.name === activeEnvironment)) {
      setActiveEnvironment('');
    }
    if (hasRestoredEnv && !activeEnvironment && environments.length > 0) {
      let hasStored = false;
      try {
        hasStored = !!localStorage.getItem(`activeEnvironment:${userKey}`);
      } catch {}
      if (!hasStored) {
        (async () => {
          let cloudPref = '';
          try {
            const pref = await preferencesApi.get();
            cloudPref = pref?.activeEnvironment || '';
          } catch {}
          if (!cloudPref) {
            const first = environments[0].name;
            setActiveEnvironment(first);
            trackEnvironmentSelection(first, 'auto_select');
          }
        })();
      }
    }
  }, [environmentsLoading, environments, activeEnvironment, hasRestoredEnv, userKey]);

  // When collection changes, ensure selectedRequest belongs to it; otherwise pick first available row.
  const collectionRequests = selectedCollection?.requests || [];
  const collectionRequestsSignature = collectionRequests.map((r: { id: string }) => r.id).join(',');
  const { data: selectedCollectionRpcMethods } = useCollectionRPCMethods(selectedCollection?.id);
  const selectedRpcMethodsLoaded = selectedCollection?.id
    ? selectedCollectionRpcMethods !== undefined
    : true;
  const selectedRpcMethodsSignature =
    selectedCollectionRpcMethods === undefined
      ? ''
      : selectedCollectionRpcMethods.map((m) => m.fullMethod).join(',');
  useEffect(() => {
    if (!selectedCollection) return;
    const next = resolveCollectionRequestSelection({
      selectedRequest,
      requests: collectionRequests,
      rpcMethods: selectedRpcMethodsLoaded ? selectedCollectionRpcMethods : undefined,
      rpcMethodsLoaded: selectedRpcMethodsLoaded,
    });
    if (next !== selectedRequest) {
      setSelectedRequest(next);
    }
  }, [selectedCollection?.id, collectionRequestsSignature, selectedRequest, selectedRpcMethodsLoaded, selectedRpcMethodsSignature]);

  useEffect(() => {
    if (!selectedRequest?.startsWith('rpc::')) return;
    trackRpcMethodSelected(userKey, selectedRequest.replace(/^rpc::/, ''), selectedCollection?.id);
  }, [selectedRequest, userKey, selectedCollection?.id]);

  // Keep selected collection reference in sync with refreshed query data
  const selectedCollectionId = selectedCollection?.id;
  useEffect(() => {
    if (!selectedCollectionId) return;
    const updated = collections.find((c) => c.id === selectedCollectionId);
    if (!updated) {
      setSelectedCollection(null);
      setSelectedRequest(null);
      try {
        localStorage.removeItem(`lastCollectionId:${userKey}`);
        localStorage.removeItem(`lastRequestId:${userKey}`);
      } catch {}
      return;
    }
    setSelectedCollection((prev) => {
      if (!prev || prev.id !== selectedCollectionId) return prev;
      const stats = updated.stats;
      const prevStats = prev.stats;
      const needsSync =
        updated.updatedAt !== prev.updatedAt ||
        updated.name !== prev.name ||
        (updated.requests?.length ?? 0) !== (prev.requests?.length ?? 0) ||
        stats?.itemCount !== prevStats?.itemCount ||
        stats?.rpcMethodCount !== prevStats?.rpcMethodCount ||
        stats?.protosReady !== prevStats?.protosReady ||
        (updated.importedFrom?.trustedHosts || []).join('\0') !==
          (prev.importedFrom?.trustedHosts || []).join('\0');
      return needsSync ? updated : prev;
    });
    // Check if selected request still exists in updated collection (RPC ids are always valid per collection)
    // Only clear when we have a non-empty request list and the selection is not in it; when requests are empty (e.g. not loaded yet), leave selectedRequest so restore can keep it
    if (selectedRequest && updated.requests && updated.requests.length > 0) {
      const isRpcSelection = String(selectedRequest).startsWith('rpc::');
      const requestExists = isRpcSelection || updated.requests.some((r) => r.id === selectedRequest);
      if (!requestExists) {
        setSelectedRequest(null);
        try { localStorage.removeItem(`lastRequestId:${userKey}`); } catch {}
      }
    }
  }, [collections, selectedCollectionId, selectedRequest, userKey]);

  // Persist last-opened collection id
  useEffect(() => {
    if (selectedCollection && selectedCollection.id) {
      try { localStorage.setItem(`lastCollectionId:${userKey}`, selectedCollection.id); } catch {}
    }
  }, [selectedCollection?.id, userKey]);

  // Persist last-opened request id
  useEffect(() => {
    if (selectedCollection && selectedRequest) {
      try { localStorage.setItem(`lastRequestId:${userKey}`, selectedRequest); } catch {}
    } else if (selectedCollection && !selectedRequest) {
      // Clear only when we have a collection but no request (user cleared selection). Do not clear when both are null (initial load before restore).
      try { localStorage.removeItem(`lastRequestId:${userKey}`); } catch {}
    }
  }, [selectedCollection?.id, selectedRequest, userKey]);

  // Persist variables panel collapsed state (desktop: settings.json; web: localStorage).
  const variablesPanelMountedRef = useRef(false);
  useEffect(() => {
    if (!variablesPanelMountedRef.current) {
      variablesPanelMountedRef.current = true;
      return;
    }
    if ((window as any).dh?.saveVariablesPanelCollapsed) {
      (window as any).dh.saveVariablesPanelCollapsed(variablesPanelCollapsed, userKey).catch(() => {});
      return;
    }
    try {
      localStorage.setItem(`variablesPanelCollapsed:${userKey}`, String(variablesPanelCollapsed));
    } catch {}
  }, [variablesPanelCollapsed, userKey]);

  // Restore variables panel: desktop settings first; one-time legacy localStorage migration.
  useEffect(() => {
    if ((window as any).dh?.getVariablesPanelCollapsed) {
      (async () => {
        try {
          let collapsed = await (window as any).dh.getVariablesPanelCollapsed(userKey);
          if (!variablesPanelMigratedRef.current) {
            variablesPanelMigratedRef.current = true;
            const legacy = localStorage.getItem(`variablesPanelCollapsed:${userKey}`);
            if (legacy === 'true' && !collapsed) {
              collapsed = true;
              await (window as any).dh.saveVariablesPanelCollapsed(true, userKey);
            }
          }
          setVariablesPanelCollapsed((prev) => (prev !== collapsed ? collapsed : prev));
        } catch {}
      })();
      return;
    }
    try {
      const stored = localStorage.getItem(`variablesPanelCollapsed:${userKey}`);
      if (stored === 'true') setVariablesPanelCollapsed(true);
    } catch {}
  }, [userKey]);

  // Persist sidebar collapsed/width to main process (desktop) so it survives quit.
  // Separate effects avoid firing saveSidebarCollapsed continuously during drag.
  const sidebarCollapsedMountedRef = useRef(false);
  const sidebarWidthMountedRef = useRef(false);
  const sidebarWidthSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!sidebarCollapsedMountedRef.current) {
      sidebarCollapsedMountedRef.current = true;
      return;
    }
    if ((window as any).dh?.saveSidebarCollapsed) {
      (window as any).dh.saveSidebarCollapsed(sidebarCollapsed).catch(() => {});
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    if (!sidebarWidthMountedRef.current) {
      sidebarWidthMountedRef.current = true;
      return;
    }
    if ((window as any).dh?.saveSidebarWidth && !sidebarCollapsed) {
      // Debounce width persistence during drag-resize to reduce IPC traffic.
      if (sidebarWidthSaveTimeoutRef.current !== null) {
        window.clearTimeout(sidebarWidthSaveTimeoutRef.current);
      }
      const widthToSave = sidebarWidth;
      sidebarWidthSaveTimeoutRef.current = window.setTimeout(() => {
        (window as any).dh.saveSidebarWidth(widthToSave).catch(() => {});
        sidebarWidthSaveTimeoutRef.current = null;
      }, 300);
    }
    return () => {
      if (sidebarWidthSaveTimeoutRef.current !== null) {
        window.clearTimeout(sidebarWidthSaveTimeoutRef.current);
        sidebarWidthSaveTimeoutRef.current = null;
      }
    };
  }, [sidebarWidth, sidebarCollapsed]);

  // Desktop: restore sidebar state from main process on load (survives full quit)
  useEffect(() => {
    if (!(window as any).dh?.getSidebarCollapsed) return;
    Promise.all([
      (window as any).dh.getSidebarCollapsed(),
      (window as any).dh.getSidebarWidth(),
    ]).then(([mainCollapsed, mainWidth]: [boolean, number]) => {
      setSidebarCollapsed((prev) => (prev !== mainCollapsed ? mainCollapsed : prev));
      if (typeof mainWidth === 'number' && mainWidth >= 200 && mainWidth <= 600) {
        setSidebarWidth((prev) => (prev !== mainWidth ? mainWidth : prev));
      }
    }).catch(() => {});
  }, []);

  // Restore last-opened collection and request once when collections first become available
  useEffect(() => {
    if (collectionsLoading || collectionRestoreAttemptedRef.current) return;
    if (collections.length === 0) return;

    collectionRestoreAttemptedRef.current = true;

    let lastCollectionId = '';
    try { lastCollectionId = localStorage.getItem(`lastCollectionId:${userKey}`) || ''; } catch {}
    const fromLast = lastCollectionId ? collections.find((c) => c.id === lastCollectionId) : null;

    if (fromLast) {
      hasRestoredFromStorageRef.current = true;
      let lastRequestId = '';
      try { lastRequestId = localStorage.getItem(`lastRequestId:${userKey}`) || ''; } catch {}
      setSelectedCollection(fromLast);
      trackCollectionSelection(
        fromLast.id,
        fromLast.name,
        fromLast.requests?.length || 0,
        'restore'
      );
      if (lastRequestId) {
        const isRpcId = String(lastRequestId).startsWith('rpc::');
        if (isRpcId) {
          setSelectedRequest(lastRequestId);
        } else if (fromLast.requests && fromLast.requests.length > 0) {
          const restoredRequest = fromLast.requests.find((r) => r.id === lastRequestId);
          if (restoredRequest) {
            setSelectedRequest(requestSelectionIdForRequest(restoredRequest as { id: string; grpcFullMethod?: string }));
          } else {
            const firstReq = fromLast.requests[0] as { id: string; grpcFullMethod?: string };
            setSelectedRequest(requestSelectionIdForRequest(firstReq));
          }
        }
      } else if (fromLast.requests && fromLast.requests.length > 0) {
        const firstReq = fromLast.requests[0] as { id: string; grpcFullMethod?: string };
        setSelectedRequest(requestSelectionIdForRequest(firstReq));
      }
      setHasAttemptedRestore(true);
      return;
    }

    if (collections.length === 1) {
      setSelectedCollection(collections[0]);
      trackCollectionSelection(
        collections[0].id,
        collections[0].name,
        collections[0].requests?.length || 0,
        'auto_select'
      );
      if (collections[0].requests && collections[0].requests.length > 0) {
        setSelectedRequest(requestSelectionIdForRequest(collections[0].requests[0] as { id: string; grpcFullMethod?: string }));
      }
    } else if (collections.length > 0) {
      setSelectedCollection(collections[0]);
      if (collections[0].requests && collections[0].requests.length > 0) {
        setSelectedRequest(requestSelectionIdForRequest(collections[0].requests[0] as { id: string; grpcFullMethod?: string }));
      }
    }
    setHasAttemptedRestore(true);
  }, [collectionsLoading, collections, userKey]);

  const handleRequestSelect = (collectionId: string, requestId: string) => {
    const collection = collections.find(c => c.id === collectionId);
    if (collection) {
      setSelectedCollection(collection);
      setSelectedRequest(requestId);
      // Track collection selection via request selection
      trackCollectionSelection(
        collection.id,
        collection.name,
        collection.requests?.length || 0,
        'request_select'
      );
    }
  };

  const handleRequestRun = () => {
    // Response handling can be added here in the future
  };

  // Listen to checklist events to update visual statuses
  // (First-run checklist banner removed in favor of the onboarding tour.)

  if (collectionsLoading || environmentsLoading || messageTypesLoading || !hasAttemptedRestore) {
    return (
      <div className="h-screen bg-bg text-fg flex items-center justify-center overflow-hidden">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto"></div>
          <p className="mt-4 text-muted">Loading Owlpost...</p>
        </div>
      </div>
    );
  }

  return (
    <ConfirmDialogProvider>
      <OnboardingProvider
        userKey={userKey}
        collectionsCount={userCollectionsCount}
        hasProtos={protosDone}
        environmentsCount={environments.length}
      >
      <div className="h-screen bg-bg text-fg flex flex-col overflow-hidden">
        <TopBar 
          ownerSub={ownerSub}
          environments={environments}
          activeEnvironment={activeEnvironment}
          onEnvironmentChange={(name) => {
            setActiveEnvironment(name);
            if (name) localStorage.setItem(`activeEnvironment:${userKey}`, name);
          }}
          showEnvironmentSelector={hasRestoredEnv}
          hasProtos={protosDone}
          onOpenProtoRegistry={() => handleOpenProtoRegistry()}
        />
        {showLocalDevNotice && (
          <div className="fixed top-(--header-h) left-0 right-0 z-40 flex items-center justify-center gap-3 px-4 py-2 bg-accent/15 border-b border-accent/30 text-sm text-fg">
            <span>
              Local dev mode: this app uses your <strong>local database</strong> (localhost). Collections from owlpostapp.com are not shown here.
            </span>
            <button
              type="button"
              className="shrink-0 p-1 rounded-sm hover:bg-accent/20"
              aria-label="Dismiss"
              onClick={() => {
                setLocalDevNoticeDismissed(true);
                try {
                  sessionStorage.setItem('dh:localDevDataNoticeDismissed', '1');
                } catch {}
              }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {showCloudNotice && (
          <div
            className={`fixed left-0 right-0 z-40 flex items-center justify-center gap-3 px-4 py-2 bg-accent/15 border-b border-accent/30 text-sm text-fg ${
              showLocalDevNotice ? 'top-[calc(var(--header-h)+2.5rem)]' : 'top-(--header-h)'
            }`}
          >
            <span>
              You&apos;re now in your cloud workspace. Your local work is still saved on this device at ~/OwlPost/ — syncing is coming in a future update.
            </span>
            <button
              type="button"
              className="shrink-0 p-1 rounded-sm hover:bg-accent/20"
              aria-label="Dismiss"
              onClick={() => onDismissCloudSwitchBanner?.()}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      
      {/* Main row; reserve space for fixed footer to prevent overlap */}
      <div className={`flex flex-1 min-h-0 pt-(--header-h) pb-(--footer-h) overflow-hidden ${isResizing || isResizingVariables ? 'select-none cursor-col-resize' : ''} ${mainRowTopMargin}`}>
        <div
          className={`relative transition-[width] duration-150 h-full bg-card border-r border-border`}
          id="sidebar-width-wrapper"
          style={{ width: sidebarCollapsed ? 48 : sidebarWidth, minWidth: sidebarCollapsed ? 48 : 200, maxWidth: 600 }}
        >
          {sidebarCollapsed ? (
            <div className="h-full flex items-start justify-center py-3">
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                className="p-2 rounded-sm hover:bg-accent/10"
                title="Expand sidebar"
              >
                <Archive className="h-5 w-5 text-muted" />
              </button>
            </div>
          ) : (
            <Sidebar 
              userKey={userKey}
              ownerSub={ownerSub}
              collections={collections}
              selectedCollection={selectedCollection}
              selectedRequest={selectedRequest}
              onRequestSelect={handleRequestSelect}
              onCollectionSelect={setSelectedCollection}
              environments={environments}
              onEnvironmentCreated={(name) => {
                setActiveEnvironment(name);
                localStorage.setItem(`activeEnvironment:${userKey}`, name);
              }}
              onCollapse={() => setSidebarCollapsed(true)}
              onOpenProtoRegistry={handleOpenProtoRegistry}
            />
          )}
        </div>
        {/* Full-height vertical divider with drag handle */}
        <div
          className="relative w-px bg-border hover:bg-accent transition-colors"
          onMouseDown={() => {
            setIsResizing(true);
            const onMove = (ev: MouseEvent) => {
              const newW = Math.max(48, Math.min(600, ev.clientX));
              setSidebarWidth(newW);
              if (newW <= 48) setSidebarCollapsed(true); else setSidebarCollapsed(false);
            };
            const onUp = () => {
              setIsResizing(false);
              document.removeEventListener('mousemove', onMove);
              document.removeEventListener('mouseup', onUp);
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
          }}
          title="Drag to resize sidebar"
        >
          <div className="absolute inset-y-0 right-[-3px] w-2 cursor-col-resize" />
        </div>
        
        <div className="flex-1 min-h-0 flex flex-col min-w-0 overflow-hidden">
          {/* Center canvas must fill height so collapsed Response can push to footer */}
          <div className="flex-1 min-h-0 flex flex-col">
            <RequestEditor 
              userKey={userKey}
              ownerSub={ownerSub}
              collections={collections}
              collection={selectedCollection}
              requestId={selectedRequest}
              environment={currentEnvironment || null}
              messageTypes={messageTypes}
              onRequestRun={handleRequestRun}
              onRequestSelect={handleRequestSelect}
              onRequestDataChange={setCurrentRequestData}
              onSaved={(colId, reqId) => {
                const col = collections.find(c => c.id === colId) || null;
                if (col) setSelectedCollection(col);
                const savedReq = col?.requests?.find((r) => r.id === reqId);
                setSelectedRequest(
                  savedReq
                    ? requestSelectionIdForRequest(savedReq as { id: string; grpcFullMethod?: string })
                    : reqId
                );
              }}
            />
          </div>
        </div>

        {/* Variables Preview Right Sidebar Resize Handle */}
        <div
          className="relative w-px bg-border hover:bg-accent transition-colors"
          onMouseDown={() => {
            setIsResizingVariables(true);
            const onMove = (ev: MouseEvent) => {
              const containerWidth = window.innerWidth;
              const newW = Math.max(200, Math.min(500, containerWidth - ev.clientX));
              setVariablesPanelWidth(newW);
              if (newW <= 200) setVariablesPanelCollapsed(true); else setVariablesPanelCollapsed(false);
            };
            const onUp = () => {
              setIsResizingVariables(false);
              document.removeEventListener('mousemove', onMove);
              document.removeEventListener('mouseup', onUp);
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
          }}
          title="Drag to resize variables panel"
        >
          <div className="absolute inset-y-0 left-[-3px] w-2 cursor-col-resize" />
        </div>

        {/* Variables Preview Right Sidebar */}
        <div
          className={`relative transition-[width] duration-150 h-full border-l border-border bg-card`}
          style={{ width: variablesPanelCollapsed ? 48 : variablesPanelWidth, minWidth: variablesPanelCollapsed ? 48 : 200, maxWidth: 500 }}
        >
          {variablesPanelCollapsed ? (
            <div className="h-full flex items-start justify-center py-3">
              <button
                type="button"
                onClick={() => setVariablesPanelCollapsed(false)}
                className="p-2 rounded-sm hover:bg-accent/10"
                title="Expand variables panel"
              >
                <span className="font-mono text-lg text-muted">{`{}`}</span>
              </button>
            </div>
          ) : (
            <PanelChrome className="h-full">
              <PanelChrome.TitleBar>
                <h3 className="text-lg font-semibold text-fg">Variables Preview</h3>
                <button
                  type="button"
                  onClick={() => setVariablesPanelCollapsed(true)}
                  className="inline-flex items-center p-2 rounded-md transition-colors text-muted hover:text-accent hover:bg-accent/10 focus:outline-hidden focus:ring-2 focus:ring-ring"
                  title="Collapse variables panel"
                  aria-label="Collapse variables panel"
                >
                  <X className="h-4 w-4" />
                </button>
              </PanelChrome.TitleBar>

              <PanelChrome.Body className="overflow-y-auto min-h-0">
                {selectedCollection && (
                  <VariablesPreview
                    collection={selectedCollection}
                    environment={currentEnvironment || null}
                    url={currentRequestData.url}
                    headers={currentRequestData.headers}
                    body={currentRequestData.body}
                    showResolvedBody={false}
                    variablesOverride={(currentEnvironment?.variables || selectedCollection?.variables) ? { ...(selectedCollection?.variables || {}), ...(currentEnvironment?.variables || {}) } : undefined}
                    onCreateEnvironment={() => {
                      window.dispatchEvent(new CustomEvent('dh:open:create-environment'));
                    }}
                  />
                )}
              </PanelChrome.Body>
            </PanelChrome>
          )}
        </div>
      </div>

      {/* Update Notification - positioned above everything */}
      <UpdateNotification />
      
      {/* Release Notes Modal - shown after auto-update */}
      <ReleaseNotesModal />

      {/* Fixed footer at the viewport bottom; content reserves space via pb-(--footer-h) */}
      <footer className="fixed bottom-0 left-0 right-0 h-(--footer-h) flex items-center px-4 text-xs text-muted border-t border-border bg-card z-30">
        Owlpost — Ready
      </footer>
      
      {/* Profile Modal - rendered after TopBar to ensure proper z-index stacking */}
      <ProfileModal
        isOpen={isProfileOpen}
        onClose={() => navigate('/app')}
      />
      
      {/* Settings Modal - rendered after TopBar to ensure proper z-index stacking */}
      <SettingsModal
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
      />

      {/* Protobuf Registry Modal - single instance for both TopBar and Sidebar */}
      <RegisterProtoWorkspace
        isOpen={protoRegistryOpen}
        onClose={handleCloseProtoRegistry}
        currentCollectionId={protoRegistryCollectionId ?? selectedCollection?.id}
      />
      </div>
      </OnboardingProvider>
    </ConfirmDialogProvider>
  );
}

export default App;
