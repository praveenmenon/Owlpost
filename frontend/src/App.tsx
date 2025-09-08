import { useEffect, useState } from 'react';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { RequestEditor } from './components/RequestEditor';
import { VariablesPreview } from './components/VariablesPreview';
import { useCollections, useEnvironments, useMessageTypes } from './lib/useData';
import { preferencesApi } from './lib/api';
import { Collection } from './lib/types';
import { Archive } from 'lucide-react';

function App() {
  const [session, setSession] = useState<{ authenticated: boolean; user?: any } | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const resp = await fetch('/me', { credentials: 'include' });
        const data = await resp.json();
        setSession(data);
      } catch {
        setSession({ authenticated: false });
      }
    };
    load();
  }, []);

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
    return (
      <div className="min-h-screen bg-bg text-fg flex items-center justify-center">
        <div className="text-center space-y-4">
          <h1 className="text-2xl font-semibold">Welcome to DataHopper</h1>
          <p className="text-muted">Sign in to continue</p>
          <button
            type="button"
            className="px-4 py-2 rounded bg-accent text-accent-contrast focus-visible:ring-2 focus-visible:ring-accent/50"
            onClick={async () => {
              try {
                const resp = await fetch('/login?returnTo=' + encodeURIComponent(window.location.origin + '/#/app'), {
                  redirect: 'manual',
                  credentials: 'include',
                });
                const loc = resp.headers.get('Location');
                if (resp.status === 302 && loc) {
                  window.location.href = loc;
                } else {
                  window.location.href = '/login?returnTo=' + encodeURIComponent(window.location.origin);
                }
              } catch {
                window.location.href = '/login?returnTo=' + encodeURIComponent(window.location.origin + '/#/app');
              }
            }}
          >
            Log in with Auth0
          </button>
        </div>
      </div>
    );
  }

  return <MainArea />;
}

function MainArea() {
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

  // Data fetching (always enabled here; we are past auth gate)
  const { data: collections = [], isLoading: collectionsLoading } = useCollections(true);
  const { data: environments = [], isLoading: environmentsLoading } = useEnvironments(true);
  const { data: messageTypes = [], isLoading: messageTypesLoading } = useMessageTypes(true);

  const currentEnvironment = environments.find(env => env.name === activeEnvironment);

  // Restore previously selected environment on first load (backend pref first, then local)
  useEffect(() => {
    if (environmentsLoading) return; // wait until envs are loaded to avoid defaulting early
    (async () => {
      let candidate = '';
      try {
        const pref = await preferencesApi.get();
        const fromBackend = pref?.activeEnvironment as string | undefined;
        candidate = fromBackend || localStorage.getItem('activeEnvironment') || '';
      } catch {
        candidate = localStorage.getItem('activeEnvironment') || '';
      }
              if (candidate && environments.length > 0 && environments.find(env => env.name === candidate)) {
        setActiveEnvironment(candidate);
      }
      // Mark restore complete only after we have considered preferences/local and envs are available
      setHasRestoredEnv(true);
    })();
  }, [environmentsLoading, environments]);

  // Persist active environment selection (only after initial restore completes)
  useEffect(() => {
    if (!hasRestoredEnv) return;
    if (activeEnvironment) {
      localStorage.setItem('activeEnvironment', activeEnvironment);
      // Best-effort sync to backend
      try { preferencesApi.update({ activeEnvironment }); } catch {}
    } else {
      localStorage.removeItem('activeEnvironment');
      try { preferencesApi.update({ activeEnvironment: '' }); } catch {}
    }
  }, [activeEnvironment, hasRestoredEnv]);

  // If the stored/active environment no longer exists, clear it.
  // After restore finishes, if nothing is set, default to first environment.
  useEffect(() => {
    if (environmentsLoading) return;
            if (activeEnvironment && !environments.find(env => env.name === activeEnvironment)) {
      setActiveEnvironment('');
    }
    // If nothing restored and nothing in localStorage, default to first env
    if (hasRestoredEnv && !activeEnvironment && environments.length > 0 && !localStorage.getItem('activeEnvironment')) {
      const first = environments[0].name;
      setActiveEnvironment(first);
      try { preferencesApi.update({ activeEnvironment: first }); } catch {}
    }
  }, [environmentsLoading, environments, activeEnvironment, hasRestoredEnv]);

  // Keep selected collection reference in sync with refreshed query data
  useEffect(() => {
    if (selectedCollection) {
      const updated = collections.find(c => c.id === selectedCollection.id);
      if (updated && updated !== selectedCollection) {
        setSelectedCollection(updated);
      }
    }
  }, [collections, selectedCollection]);

  const handleRequestSelect = (collectionId: string, requestId: string) => {
    const collection = collections.find(c => c.id === collectionId);
    if (collection) {
      setSelectedCollection(collection);
      setSelectedRequest(requestId);
    }
  };

  const handleRequestRun = () => {
    // Response handling can be added here in the future
  };

  if (collectionsLoading || environmentsLoading || messageTypesLoading) {
    return (
      <div className="min-h-screen bg-bg text-fg flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto"></div>
          <p className="mt-4 text-muted">Loading DataHopper...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen bg-bg text-fg flex flex-col overflow-hidden">
      <TopBar 
        environments={environments}
        activeEnvironment={activeEnvironment}
        onEnvironmentChange={(name) => {
          setActiveEnvironment(name);
          if (name) localStorage.setItem('activeEnvironment', name);
          try { preferencesApi.update({ activeEnvironment: name }); } catch {}
        }}
        showEnvironmentSelector={hasRestoredEnv}
      />
      
      <div className={`flex flex-1 pt-16 pb-8 overflow-hidden ${isResizing || isResizingVariables ? 'select-none cursor-col-resize' : ''}`}>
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
              onEnvironmentCreated={(name) => { setActiveEnvironment(name); localStorage.setItem('activeEnvironment', name); }}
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
        
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          <RequestEditor 
            collection={selectedCollection}
            requestId={selectedRequest}
            environment={currentEnvironment || null}
            messageTypes={messageTypes}
            onRequestRun={handleRequestRun}
            onRequestDataChange={setCurrentRequestData}
          />
        </div>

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
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <footer className="fixed bottom-0 left-0 right-0 px-4 py-2 text-xs text-muted border-t border-border bg-bg z-30">
        DataHopper — Ready
      </footer>
    </div>
  );
}

export default App;
