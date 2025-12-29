import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Navigate } from 'react-router-dom';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { RequestEditor } from './components/RequestEditor';
import { VariablesPreview } from './components/VariablesPreview';
import { useCollections, useEnvironments, useMessageTypes, useCollectionProtobufs, useGlobalProtobufsCount } from './lib/useData';
import { useQueryClient } from 'react-query';
import { preferencesApi } from './lib/api';
import { Collection } from './lib/types';
import { Archive } from 'lucide-react';
import { FirstRunChecklist } from './components/FirstRunChecklist';
import { UpdateNotification } from './components/UpdateNotification';
import { ReleaseNotesModal } from './components/ReleaseNotesModal';
import { loginViaBackend } from './lib/auth';
import { crossFetch } from './platform/transport';
import { trackCollectionSelection, trackEnvironmentSelection } from './analytics';
import { ProfileModal } from './components/ProfileModal';

function App() {
  const [session, setSession] = useState<{ authenticated: boolean; user?: any } | null>(null);

  // Handle desktop logout redirect
  useEffect(() => {
    if (window.dh?.platform === 'desktop') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('desktop_logout') === '1') {
        // Auth0 logout completed, redirect back to app://
        window.location.href = 'app://index.html/';
      }
    }
  }, []);

  useEffect(() => {
    // Listen for logs from main process
    if (window.dh?.platform === 'desktop') {
      const handleLog = (logData: { level: string; message: string; data?: any }) => {
        const level = logData?.level || 'info';
        const message = logData?.message || '';
        const data = logData?.data;
        
        if (level === 'error') {
          console.error('[Main]', message, data);
        } else if (level === 'warn') {
          console.warn('[Main]', message, data);
        } else {
          console.log('[Main]', message, data);
        }
      };
      
      // @ts-ignore - electron IPC exposed via preload
      if (window.electron?.ipcRenderer) {
        // @ts-ignore
        window.electron.ipcRenderer.on('log', handleLog);
        // Notify main process that renderer is ready to receive logs
        // @ts-ignore
        window.electron.ipcRenderer.send('dh:renderer-ready');
      }
      
      return () => {
        // @ts-ignore
        if (window.electron?.ipcRenderer) {
          // @ts-ignore
          window.electron.ipcRenderer.removeAllListeners('log');
        }
      };
    }
  }, []);
  
  const refreshSession = useCallback(async () => {
    console.log('[App] 🔄 Refreshing authentication state...');
    try {
      const { getApiBase } = await import('./lib/config');
      const base = getApiBase();
      console.log('[App] 🔍 Checking authentication status at:', `${base}/me`);
      console.log('[App] Making request with credentials: include');
      
      const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
      const data = await resp.json() as { authenticated: boolean; user?: any };
      
      console.log('[App] ✅ Authentication check result:', data);
      if (data.authenticated) {
        console.log('[App] ✅ User is authenticated:', data.user?.email || data.user?.name || 'Unknown');
      } else {
        console.log('[App] ❌ User is NOT authenticated');
      }
      
      setSession(data);
    } catch (err) {
      console.error('[App] ❌ Authentication check failed:', err);
      setSession({ authenticated: false });
    }
  }, []);

  useEffect(() => {
    refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    if (window.dh?.platform !== 'desktop') {
      return;
    }
    const handleSessionChanged = (payload?: { authenticated?: boolean }) => {
      console.log('[App] 🔁 Received session change from main process:', payload);
      refreshSession();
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
        console.log('[App] 🔁 Window focused; session not authenticated, re-checking…');
        refreshSession();
      }
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && !session?.authenticated) {
        console.log('[App] 🔁 Document visible; session not authenticated, re-checking…');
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

  useEffect(() => {
    if (window.dh?.platform !== 'desktop') {
      return;
    }
    if (session?.authenticated) {
      return;
    }
    const interval = window.setInterval(() => {
      console.log('[App] 🔁 Polling /me while awaiting authentication…');
      refreshSession();
    }, 4000);
    return () => window.clearInterval(interval);
  }, [refreshSession, session?.authenticated]);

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
    // Desktop UX: always show the DesktopHome login screen ("/home") when signed out.
    // This prevents a brief flash of the /app "Log in with Auth0" screen before the app redirects.
    if (isDesktop) {
      return <Navigate to="/home" replace />;
    }
    return (
      <div className="min-h-screen bg-bg text-fg flex items-center justify-center">
        <div className="text-center space-y-4">
          <h1 className="text-2xl font-semibold">Welcome to DataHopper</h1>
          <p className="text-muted">Sign in to continue</p>
          <button
            type="button"
            className="px-4 py-2 rounded bg-accent text-accent-contrast focus-visible:ring-2 focus-visible:ring-accent/50"
            onClick={() => loginViaBackend('/app')} // <-- changed
          >
            Log in with Auth0
          </button>
        </div>
      </div>
    );
  }

  const userKey = (session.user && typeof session.user.sub === 'string' ? session.user.sub : 'anon');
  return <MainArea userKey={userKey} />;
}

function MainArea({ userKey }: { userKey: string }) {
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [selectedCollection, setSelectedCollection] = useState<Collection | null>(null);
  const [selectedRequest, setSelectedRequest] = useState<string | null>(null);
  const [activeEnvironment, setActiveEnvironment] = useState<string>('');
  const [hasRestoredEnv, setHasRestoredEnv] = useState<boolean>(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [sidebarWidth, setSidebarWidth] = useState<number>(320); // px
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const [variablesPanelCollapsed, setVariablesPanelCollapsed] = useState<boolean>(false);
  const [variablesPanelWidth, setVariablesPanelWidth] = useState<number>(320);
  const [isResizingVariables, setIsResizingVariables] = useState<boolean>(false);
  const [currentRequestData, setCurrentRequestData] = useState<{ url: string; headers: any[]; body: any[] }>({ url: '', headers: [], body: [] });
  const [showSetupToast, setShowSetupToast] = useState<boolean>(false);
  const [hasShownSetupToast, setHasShownSetupToast] = useState<boolean>(() => {
    try { return localStorage.getItem(`dh:setupToastShown:${userKey}`) === 'true'; } catch { return false; }
  });

  // Data fetching (always enabled here; we are past auth gate)
  const { data: collections = [], isLoading: collectionsLoading } = useCollections(true);
  const { data: environments = [], isLoading: environmentsLoading } = useEnvironments(true);
  const { data: messageTypes = [], isLoading: messageTypesLoading } = useMessageTypes(true);
  const { data: collectionProtoLists } = useCollectionProtobufs(selectedCollection ? selectedCollection.id : null);
  const { data: globalProtoCount = 0 } = useGlobalProtobufsCount();

  const currentEnvironment = environments.find(env => env.name === activeEnvironment);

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
  const environmentDone = useMemo(() => !!currentEnvironment || (environments?.length || 0) > 0, [currentEnvironment, environments]);
  const requiredComplete = protosDone && collectionsDone;

  const [firstRunCollapsed, setFirstRunCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem(`dh:firstRun:collapsed:${userKey}`) === 'true'; } catch { return false; }
  });
  const [envSkipped, setEnvSkipped] = useState<boolean>(() => {
    try { return localStorage.getItem(`dh:firstRun:envSkipped:${userKey}`) === 'true'; } catch { return false; }
  });
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(() => {
    try { return localStorage.getItem(`onboarding_dismissed:${userKey}`) === 'true'; } catch { return false; }
  });
  const [onboardingHydrated, setOnboardingHydrated] = useState<boolean>(() => {
    try { return localStorage.getItem(`onboarding_dismissed:${userKey}`) != null; } catch { return false; }
  });
  const setupDismissed = onboardingDismissed;
  const prevSetupDismissedRef = useRef<boolean>(setupDismissed);

  const bootstrapReady = !collectionsLoading && !environmentsLoading && !messageTypesLoading;
  const shouldShowFirstRunChecklist = onboardingHydrated && !setupDismissed;
  const isProfileOpen = location.pathname === '/profile';


  // Visual statuses for checklist steps
  const [protosStatus, setProtosStatus] = useState<'ready' | 'inprogress' | 'done' | 'error' | 'skipped'>('ready');
  const [collectionStatus, setCollectionStatus] = useState<'ready' | 'inprogress' | 'done' | 'error' | 'skipped'>('ready');
  const [environmentStatus, setEnvironmentStatus] = useState<'ready' | 'inprogress' | 'done' | 'error' | 'skipped'>('ready');

  useEffect(() => {
    // Collapse only after both required steps are done AND environment is done or skipped
    if (setupDismissed && !firstRunCollapsed) {
      setFirstRunCollapsed(true);
      try { localStorage.setItem(`dh:firstRun:collapsed:${userKey}`, 'true'); } catch {}
    }
  }, [setupDismissed, userKey]);

  // When onboarding is dismissed (Close), proactively refresh proto-related queries
  useEffect(() => {
    if (!setupDismissed) return;
    queryClient.refetchQueries('messageTypes');
    queryClient.refetchQueries('globalProtosCount');
    if (selectedCollection?.id) {
      queryClient.invalidateQueries(['collectionMessageTypes', selectedCollection.id]);
      queryClient.invalidateQueries(['collectionProtobufs', selectedCollection.id]);
      queryClient.refetchQueries(['collectionMessageTypes', selectedCollection.id]);
    }
  }, [setupDismissed, selectedCollection?.id, queryClient]);

  // Auto-dismiss when onboarding becomes eligible (rising-edge only)
  const autoCompletePrevRef = useRef<boolean>(false);
  const autoCompleteReady = requiredComplete && (environmentDone || envSkipped);
  useEffect(() => {
    const prev = autoCompletePrevRef.current;
    if (autoCompleteReady && !prev && !setupDismissed) {
      const autoTimeout = setTimeout(async () => {
        try {
          await preferencesApi.update({ onboardingDismissed: true });
        } catch {}
        try { localStorage.setItem(`onboarding_dismissed:${userKey}`, 'true'); } catch {}
        setOnboardingDismissed(true);

        // Brief toast and open a new request to get users started (only once)
        if (!hasShownSetupToast) {
          setShowSetupToast(true);
          setHasShownSetupToast(true);
          try { localStorage.setItem(`dh:setupToastShown:${userKey}`, 'true'); } catch {}
          setTimeout(() => setShowSetupToast(false), 2000);
        }

        if (!selectedCollection && collections.length > 0) {
          setSelectedCollection(collections[0]);
        }
        setTimeout(() => {
          try { window.dispatchEvent(new CustomEvent('dh:open:create-request')); } catch {}
        }, 1500);
      }, 800);
      return () => clearTimeout(autoTimeout);
    }
    autoCompletePrevRef.current = autoCompleteReady;
  }, [autoCompleteReady, setupDismissed, userKey, selectedCollection, collections.length, hasShownSetupToast]);

  // When setup just completed, show a brief toast and open a new request
  useEffect(() => {
    // rising edge detection: previously not dismissed, now dismissed
    if (setupDismissed && !prevSetupDismissedRef.current) {
      if (!hasShownSetupToast) {
        setShowSetupToast(true);
        setHasShownSetupToast(true);
        try { localStorage.setItem(`dh:setupToastShown:${userKey}`, 'true'); } catch {}
      }
      // Ensure a collection is selected
      if (!selectedCollection && collections.length > 0) {
        setSelectedCollection(collections[0]);
      }
      // After a short delay, open a new request (only if one isn't already open)
      const t = window.setTimeout(() => {
        if (!selectedCollection || selectedRequest === null) {
          try { window.dispatchEvent(new CustomEvent('dh:open:create-request')); } catch {}
        }
        setShowSetupToast(false);
      }, 1500);
      return () => window.clearTimeout(t);
    }
    prevSetupDismissedRef.current = setupDismissed;
  }, [setupDismissed, selectedCollection, selectedRequest, collections.length, hasShownSetupToast, userKey]);

  // Ensure banner is open for truly new users (no protos and no collections)
  useEffect(() => {
    // Avoid "flash" during bootstrap: only auto-expand after we know onboarding state + data.
    if (!bootstrapReady || !onboardingHydrated || setupDismissed) return;
    if (!protosDone && !collectionsDone && firstRunCollapsed) {
      setFirstRunCollapsed(false);
      try { localStorage.setItem(`dh:firstRun:collapsed:${userKey}`, 'false'); } catch {}
    }
  }, [bootstrapReady, onboardingHydrated, setupDismissed, protosDone, collectionsDone, firstRunCollapsed, userKey]);

  // Demote TopBar "Register protos" button when checklist expanded
  useEffect(() => {
    const btn = document.querySelector('button[data-dh-register-protos]') as HTMLButtonElement | null;
    if (!btn) return;
    if (!firstRunCollapsed && !requiredComplete) {
      btn.className = 'inline-flex items-center px-0 py-0 border-0 text-sm font-medium rounded-md text-accent hover:text-accent/90 focus:outline-none underline';
    } else {
      btn.className = 'inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-ring transition-colors shadow-sm';
    }
  }, [firstRunCollapsed, requiredComplete]);

  // Promote to done when derived data indicates completion
  useEffect(() => {
    if (protosDone) setProtosStatus('done');
    else if (protosStatus === 'done') setProtosStatus('ready');
  }, [protosDone]);
  useEffect(() => {
    if (collectionsDone) setCollectionStatus('done');
    else if (collectionStatus === 'done') setCollectionStatus('ready');
  }, [collectionsDone]);
  useEffect(() => {
    if (environmentDone) setEnvironmentStatus('done');
    else if (environmentStatus === 'done' && !envSkipped) setEnvironmentStatus('ready');
  }, [environmentDone, envSkipped]);

  const handleToggleFirstRun = () => {
    const next = !firstRunCollapsed;
    setFirstRunCollapsed(next);
    try { localStorage.setItem(`dh:firstRun:collapsed:${userKey}`, next ? 'true' : 'false'); } catch {}
  };

  // Restore previously selected environment on first load (backend pref first, then local)
  useEffect(() => {
    if (environmentsLoading) return; // wait until envs are loaded to avoid defaulting early
    (async () => {
      let candidate = '';
      try {
        const pref = await preferencesApi.get();
        // Load onboarding dismissed state from backend (fallback to local)
        if (typeof pref?.onboardingDismissed === 'boolean') {
          const dismissed = !!pref.onboardingDismissed;
          setOnboardingDismissed(dismissed);
          setOnboardingHydrated(true);
          try { localStorage.setItem(`onboarding_dismissed:${userKey}`, dismissed ? 'true' : 'false'); } catch {}
        } else {
          const localDismissed = localStorage.getItem(`onboarding_dismissed:${userKey}`);
          const dismissed = localDismissed === 'true';
          setOnboardingDismissed(dismissed);
          setOnboardingHydrated(true);
        }
        const fromBackend = pref?.activeEnvironment as string | undefined;
        candidate = fromBackend || localStorage.getItem(`activeEnvironment:${userKey}`) || '';
      } catch {
        candidate = localStorage.getItem(`activeEnvironment:${userKey}`) || '';
        const localDismissed = localStorage.getItem(`onboarding_dismissed:${userKey}`);
        const dismissed = localDismissed === 'true';
        setOnboardingDismissed(dismissed);
        setOnboardingHydrated(true);
      }
      if (candidate && environments.length > 0 && environments.find(env => env.name === candidate)) {
        setActiveEnvironment(candidate);
        // Track environment restoration
        trackEnvironmentSelection(candidate, 'restore');
      }
      // Mark restore complete only after we have considered preferences/local and envs are available
      setHasRestoredEnv(true);
    })();
  }, [environmentsLoading, environments, userKey]);

  // Persist active environment selection (only after initial restore completes)
  useEffect(() => {
    if (!hasRestoredEnv) return;
    if (activeEnvironment) {
      localStorage.setItem(`activeEnvironment:${userKey}`, activeEnvironment);
      // Best-effort sync to backend
      try { preferencesApi.update({ activeEnvironment }); } catch {}
    } else {
      localStorage.removeItem(`activeEnvironment:${userKey}`);
      try { preferencesApi.update({ activeEnvironment: '' }); } catch {}
    }
  }, [activeEnvironment, hasRestoredEnv, userKey]);

  // If the stored/active environment no longer exists, clear it.
  // After restore finishes, if nothing is set, default to first environment.
  useEffect(() => {
    if (environmentsLoading) return;
    if (activeEnvironment && !environments.find(env => env.name === activeEnvironment)) {
      setActiveEnvironment('');
    }
    // If nothing restored and nothing in localStorage, default to first env
    if (hasRestoredEnv && !activeEnvironment && environments.length > 0 && !localStorage.getItem(`activeEnvironment:${userKey}`)) {
      const first = environments[0].name;
      setActiveEnvironment(first);
      try { preferencesApi.update({ activeEnvironment: first }); } catch {}
      // Track auto-selection of first environment
      trackEnvironmentSelection(first, 'auto_select');
    }
  }, [environmentsLoading, environments, activeEnvironment, hasRestoredEnv, userKey]);

  // Keep selected collection reference in sync with refreshed query data
  useEffect(() => {
    if (selectedCollection) {
      const updated = collections.find(c => c.id === selectedCollection.id);
      if (updated && updated !== selectedCollection) {
        setSelectedCollection(updated);
      }
      // If the previously selected collection no longer exists (deleted), clear and allow restore logic to run
      if (!updated) {
        setSelectedCollection(null);
        try { localStorage.removeItem(`lastCollectionId:${userKey}`); } catch {}
      }
    }
  }, [collections, selectedCollection, userKey]);

  // Persist last-opened collection id
  useEffect(() => {
    if (selectedCollection && selectedCollection.id) {
      try { localStorage.setItem(`lastCollectionId:${userKey}`, selectedCollection.id); } catch {}
    }
  }, [selectedCollection?.id, userKey]);

  // Restore last-opened collection, or auto-select when only one exists
  useEffect(() => {
    if (collectionsLoading) return;
    if (!selectedCollection) {
      let lastId = '';
      try { lastId = localStorage.getItem(`lastCollectionId:${userKey}`) || ''; } catch {}
      const fromLast = lastId ? collections.find(c => c.id === lastId) : null;
      if (fromLast) {
        setSelectedCollection(fromLast);
        // Track collection restoration
        trackCollectionSelection(
          fromLast.id,
          fromLast.name,
          fromLast.requests?.length || 0,
          'restore'
        );
        return;
      }
      if (collections.length === 1) {
        setSelectedCollection(collections[0]);
        // Track auto-selection when only one collection exists
        trackCollectionSelection(
          collections[0].id,
          collections[0].name,
          collections[0].requests?.length || 0,
          'auto_select'
        );
      }
    }
  }, [collectionsLoading, collections, selectedCollection, userKey]);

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
  useEffect(() => {
    const onProtosUpdated = () => setProtosStatus('done');
    // If the user opens register protos and then cancels/ closes without uploading,
    // Only reset to ready if it was in progress (user canceled without uploading)
    const onProtosClosed = () => {
      // If it's 'done', keep it as 'done'
      setProtosStatus(current => current === 'inprogress' ? 'ready' : current);
    };
    const onCollectionCreated = () => setCollectionStatus('done');
    const onEnvironmentSaved = () => setEnvironmentStatus('done');
    window.addEventListener('dh:firstRun:protos:updated', onProtosUpdated as any);
    window.addEventListener('dh:firstRun:protos:closed', onProtosClosed as any);
    window.addEventListener('dh:firstRun:collection:created', onCollectionCreated as any);
    window.addEventListener('dh:firstRun:environment:saved', onEnvironmentSaved as any);
    return () => {
      window.removeEventListener('dh:firstRun:protos:updated', onProtosUpdated as any);
      window.removeEventListener('dh:firstRun:protos:closed', onProtosClosed as any);
      window.removeEventListener('dh:firstRun:collection:created', onCollectionCreated as any);
      window.removeEventListener('dh:firstRun:environment:saved', onEnvironmentSaved as any);
    };
  }, []);

  if (collectionsLoading || environmentsLoading || messageTypesLoading) {
    return (
      <div className="h-screen bg-bg text-fg flex items-center justify-center overflow-hidden">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto"></div>
          <p className="mt-4 text-muted">Loading DataHopper...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen bg-bg text-fg flex flex-col overflow-hidden">
      <ProfileModal
        isOpen={isProfileOpen}
        onClose={() => navigate('/app')}
      />
      <TopBar 
        environments={environments}
        activeEnvironment={activeEnvironment}
        onEnvironmentChange={(name) => {
          setActiveEnvironment(name);
          if (name) localStorage.setItem(`activeEnvironment:${userKey}`, name);
          try { preferencesApi.update({ activeEnvironment: name }); } catch {}
        }}
        showEnvironmentSelector={hasRestoredEnv}
        hasProtos={protosDone}
        currentCollectionId={selectedCollection?.id}
      />
      
      {/* Main row; reserve space for fixed footer to prevent overlap */}
      <div className={`flex flex-1 min-h-0 pt-16 pb-[var(--footer-h)] overflow-hidden ${isResizing || isResizingVariables ? 'select-none cursor-col-resize' : ''}`}>
        <div
          className={`relative transition-[width] duration-150 h-full bg-bg border-r border-border`}
          id="sidebar-width-wrapper"
          style={{ width: sidebarCollapsed ? 48 : sidebarWidth, minWidth: sidebarCollapsed ? 48 : 200, maxWidth: 600 }}
        >
          {sidebarCollapsed ? (
            <div className="h-full flex items-start justify-center py-3">
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                className="p-2 rounded hover:bg-accent/10"
                title="Expand sidebar"
              >
                <Archive className="h-5 w-5 text-muted" />
              </button>
            </div>
          ) : (
            <Sidebar 
              collections={collections}
              selectedCollection={selectedCollection}
              selectedRequest={selectedRequest}
              onRequestSelect={handleRequestSelect}
              onCollectionSelect={setSelectedCollection}
              environments={environments}
              onEnvironmentCreated={(name) => { setActiveEnvironment(name); localStorage.setItem(`activeEnvironment:${userKey}`, name); try { preferencesApi.update({ activeEnvironment: name }); } catch {} }}
              onCollapse={() => setSidebarCollapsed(true)}
            />
          )}
        </div>
        {/* Full-height vertical divider with drag handle */}
        <div
          className="relative w-[1px] bg-border hover:bg-accent transition-colors"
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
          {/* First-run Checklist banner */}
          {shouldShowFirstRunChecklist && (
            <FirstRunChecklist
              protosDone={protosDone}
              collectionsDone={collectionsDone}
              environmentDone={environmentDone}
              envSkipped={envSkipped}
              collapsed={firstRunCollapsed}
              onToggleCollapsed={handleToggleFirstRun}
              protosStatus={protosStatus}
              collectionStatus={collectionStatus}
              environmentStatus={environmentStatus}
              onDismiss={async () => {
                try {
                  await preferencesApi.update({ onboardingDismissed: true });
                } catch {}
                try { localStorage.setItem(`onboarding_dismissed:${userKey}`, 'true'); } catch {}
                setOnboardingDismissed(true);
              }}
              onOpenRegisterProtos={() => {
                // Emit a custom event listened by Sidebar to open proto manager for collection if selected, else global
                setProtosStatus('inprogress');
                window.dispatchEvent(new CustomEvent('dh:open:register-protos'));
              }}
              onOpenCreateCollection={() => {
                setCollectionStatus('inprogress');
                window.dispatchEvent(new CustomEvent('dh:open:create-collection'));
              }}
              onOpenCreateEnvironment={() => {
                if (environmentDone) {
                  // If already has environments, open the TopBar dropdown to manage them
                  window.dispatchEvent(new CustomEvent('dh:open:manage-environments'));
                } else {
                  setEnvironmentStatus('inprogress');
                  window.dispatchEvent(new CustomEvent('dh:open:create-environment'));
                }
              }}
              onSkipEnvironment={() => {
                setEnvSkipped(true);
                try { localStorage.setItem(`dh:firstRun:envSkipped:${userKey}`, 'true'); } catch {}
                // Immediately dismiss onboarding instead of just collapsing
                (async () => {
                  try { await preferencesApi.update({ onboardingDismissed: true }); } catch {}
                  try { localStorage.setItem(`onboarding_dismissed:${userKey}`, 'true'); } catch {}
                  setOnboardingDismissed(true);
                })();
                // If no collection selected, select the first available collection
                if (!selectedCollection && collections.length > 0) {
                  setSelectedCollection(collections[0]);
                }
                // Fast-track: open new request only if none is already open
                if (!selectedCollection || selectedRequest === null) {
                  try { window.dispatchEvent(new CustomEvent('dh:open:create-request')); } catch {}
                }
              }}
            />
          )}

          {/* Center canvas must fill height so collapsed Response can push to footer */}
          <div className={(shouldShowFirstRunChecklist && firstRunCollapsed === false && (!requiredComplete) ? 'hidden ' : '') + 'flex-1 min-h-0 flex flex-col'}>
            <RequestEditor 
              collection={selectedCollection}
              requestId={selectedRequest}
              environment={currentEnvironment || null}
              messageTypes={messageTypes}
              onRequestRun={handleRequestRun}
              onRequestDataChange={setCurrentRequestData}
              onSaved={(colId, reqId) => {
                const col = collections.find(c => c.id === colId) || null;
                if (col) setSelectedCollection(col);
                setSelectedRequest(reqId);
              }}
            />
          </div>
        </div>

        {/* Completion Toast */}
        {showSetupToast && (
          <div className="pointer-events-none fixed top-16 left-1/2 -translate-x-1/2 z-50">
            <div className="pointer-events-auto rounded-md border border-border bg-card px-4 py-2 shadow-sm text-sm text-fg">
              You're all set! Opening a new request…
            </div>
          </div>
        )}

        {/* Variables Preview Right Sidebar Resize Handle */}
        <div
          className="relative w-[1px] bg-border hover:bg-accent transition-colors"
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
                className="p-2 rounded hover:bg-accent/10"
                title="Expand variables panel"
              >
                <span className="font-mono text-lg text-muted">{`{}`}</span>
              </button>
            </div>
          ) : (
            <div className="h-full flex flex-col">
              {/* Header */}
              <div className="flex items-center justify-between p-3 border-b border-border">
                <h3 className="text-lg font-semibold text-fg">Variables Preview</h3>
                <button
                  type="button"
                  onClick={() => setVariablesPanelCollapsed(true)}
                  className="p-1 rounded hover:bg-accent/10"
                  title="Collapse variables panel"
                >
                  <span className="text-sm text-muted">×</span>
                </button>
              </div>
              
              {/* Variables Preview Content */}
              <div className="flex-1 overflow-hidden p-4">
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
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Update Notification - positioned above everything */}
      <UpdateNotification />
      
      {/* Release Notes Modal - shown after auto-update */}
      <ReleaseNotesModal />

      {/* Fixed footer at the viewport bottom; content reserves space via pb-[--footer-h] */}
      <footer className="fixed bottom-0 left-0 right-0 h-[var(--footer-h)] flex items-center px-4 text-xs text-muted border-t border-border bg-bg z-30">
        DataHopper — Ready
      </footer>
    </div>
  );
}

export default App;
