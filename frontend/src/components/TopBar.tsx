import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Settings, Pencil, Trash2, User, Book, HelpCircle, LogOut } from 'lucide-react';
import { Environment } from '../lib/types';
import { RegisterProtoWorkspace } from './RegisterProtoWorkspace';
import { SettingsModal } from './SettingsModal';
import { type ThemeMode, setTheme as persistTheme, getStoredTheme } from '../lib/theme';
import { EnvironmentModal } from './EnvironmentModal';
import { useCreateEnvironment, useUpdateEnvironment, useDeleteEnvironment } from '../lib/useData';
import { logoutViaBackend } from '../lib/auth';
import { 
  trackEnvironmentSelection, 
  trackEnvironmentCreation, 
  trackEnvironmentEdit, 
  trackEnvironmentDeletion,
  trackEnvironmentSwitching 
} from '../analytics';

interface UserProfile {
  name?: string;
  picture?: string;
}

interface TopBarProps {
  environments: Environment[];
  activeEnvironment: string;
  onEnvironmentChange: (env: string) => void;
  showEnvironmentSelector?: boolean;
  hasProtos?: boolean;
  currentCollectionId?: string; // Pass current collection context
}

export const TopBar: React.FC<TopBarProps> = ({
  environments,
  activeEnvironment,
  onEnvironmentChange,
  showEnvironmentSelector = true,
  hasProtos = false,
  currentCollectionId,
}) => {
  const navigate = useNavigate();
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showEnvModal, setShowEnvModal] = useState(false);
  const [editingEnvironment, setEditingEnvironment] = useState<Environment | null>(null);
  const [showEnvDropdown, setShowEnvDropdown] = useState(false);
  const envButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const [theme, setThemeState] = useState<ThemeMode>(() => getStoredTheme() ?? 'system');
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);

  // Fetch user profile for avatar display
  useEffect(() => {
    (async () => {
      try {
        const { crossFetch } = await import('../platform/transport');
        const { getApiBase } = await import('../lib/config');
        const base = getApiBase();
        const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
        if (resp.ok) {
          const data = await resp.json() as { authenticated?: boolean; user?: UserProfile };
          if (data.authenticated && data.user) {
            setUserProfile({
              name: data.user.name,
              picture: data.user.picture,
            });
          }
        }
      } catch {
        // Silently fail - will show default icon
      }
    })();
  }, []);

  // Environment mutations (wire TopBar modal to backend)
  const createEnvironment = useCreateEnvironment();
  const updateEnvironment = useUpdateEnvironment();
  const deleteEnvironment = useDeleteEnvironment();

  // Listen for menu commands from desktop app (macOS native menu)
  React.useEffect(() => {
    if (!window.dh?.onMenuCommand) return;
    
    const handleMenuCommand = (command: string) => {
      console.log('[TopBar] Menu command received:', command);
      switch (command) {
        case 'open-settings':
          setShowSettings(true);
          break;
        case 'open-help-guide':
          // Could trigger help guide modal or navigate
          console.log('[TopBar] Help guide requested from menu');
          break;
        default:
          console.log('[TopBar] Unknown menu command:', command);
      }
    };
    
    window.dh.onMenuCommand(handleMenuCommand);
    
    return () => {
      window.dh?.removeMenuCommandListener?.();
    };
  }, []);
  
  // Close dropdown when clicking outside
  React.useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Element;
      if (!target.closest('.environment-dropdown')) {
        // Just close the dropdown; don't dispatch resume event here
        // Resume is handled by: selecting an env, or modal close buttons
        setShowEnvDropdown(false);
      }
      if (!target.closest('.profile-menu')) {
        setShowProfileMenu(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Open environment dropdown on global manage event from FirstRunChecklist
  React.useEffect(() => {
    const openManageEnvs = () => {
      setShowEnvDropdown(true);
      try { envButtonRef.current?.focus(); } catch {}
    };
    window.addEventListener('dh:open:manage-environments', openManageEnvs as any);
    return () => window.removeEventListener('dh:open:manage-environments', openManageEnvs as any);
  }, []);

  const applyTheme = (t: ThemeMode) => {
    setThemeState(t);
    persistTheme(t);
  };
  

  return (
    <>
      <header className="bg-bg border-b border-border px-6 py-4 fixed top-0 left-0 right-0 z-50 text-fg">
        <div className="flex items-center justify-between">
          {/* Brand */}
          <div className="flex items-center space-x-3">
            <div className="flex items-center space-x-2">
              <img src="/assets/datahopper_logo/datahopper_logo_32x32.png" alt="DataHopper" className="h-8 w-8" />
              <h1 className="text-2xl font-bold text-fg">DataHopper</h1>
            </div>
            <span className="text-sm text-muted font-medium">
              Hop between APIs with protobuf speed
            </span>
          </div>

          {/* Environment Selector */}
          <div className="flex items-center space-x-4">
            {showEnvironmentSelector && (
              <div className="flex items-center space-x-2">
                <label htmlFor="environment" className="text-sm font-medium text-fg">
                  Environment:
                </label>
                <div className="w-56 relative environment-dropdown">
                  <button
                    type="button"
                    data-tour="environment-selector"
                    onClick={() => {
                      // If no environments exist, open Create Environment modal directly
                      if (environments.length === 0) {
                        setShowEnvDropdown(false); // Ensure dropdown is closed
                        try { window.dispatchEvent(new CustomEvent('dh:open:create-environment')); } catch {}
                        setShowEnvModal(true);
                        return;
                      }
                      
                      // Otherwise, toggle dropdown as normal
                      if (!showEnvDropdown) {
                        // Pause tour overlay when dropdown opens (different event from modal open)
                        try { window.dispatchEvent(new CustomEvent('dh:env-dropdown:opened')); } catch {}
                      } else {
                        // Resume tour overlay when dropdown closes via toggle
                        try { window.dispatchEvent(new CustomEvent('dh:env-dropdown:closed')); } catch {}
                      }
                      setShowEnvDropdown(!showEnvDropdown);
                    }}
                    ref={envButtonRef}
                    className="w-full border border-border rounded-md px-3 py-2 text-left text-sm bg-card text-fg focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent"
                  >
                    <span className={!activeEnvironment ? 'text-muted' : ''}>
                      {activeEnvironment || 'Select environment'}
                    </span>
                    <span className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
                      <svg className="h-4 w-4 text-muted" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                        <path
                          fillRule="evenodd"
                          d="M5.23 7.21a.75.75 0 011.06.02L10 10.94l3.71-3.71a.75.75 0 111.06 1.06l-4.24 4.24a.75.75 0 01-1.06 0L5.25 8.29a.75.75 0 01-.02-1.08z"
                          clipRule="evenodd"
                        />
                      </svg>
                    </span>
                  </button>
                  {showEnvDropdown && (
                    <div className="absolute top-full left-0 right-0 mt-1 bg-card border border-border rounded-md shadow-lg z-50">
                      <div className="p-2 border-b border-border">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-fg">Environments</span>
                          <button
                            type="button"
                            className="px-2 py-1 text-sm rounded bg-accent text-accent-contrast hover:bg-accent/90"
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setShowEnvDropdown(false); try { window.dispatchEvent(new CustomEvent('dh:open:create-environment')); } catch {} setShowEnvModal(true); }}
                          >
                            New
                          </button>
                        </div>
                      </div>
                      <div className="max-h-48 overflow-y-auto custom-scrollbar">
                        {environments.map((env) => (
                          <div key={env.name} className="flex items-center justify-between px-3 py-2 hover:bg-accent/10">
                            <button
                              type="button"
                              className="text-left flex-1 text-sm text-fg"
                              onClick={() => { 
                                // Track environment switching
                                trackEnvironmentSwitching(activeEnvironment, env.name);
                                trackEnvironmentSelection(env.name, 'dropdown');
                                onEnvironmentChange(env.name); 
                                // Resume tour when dropdown closes
                                try { window.dispatchEvent(new CustomEvent('dh:env-dropdown:closed')); } catch {}
                                setShowEnvDropdown(false); 
                              }}
                            >
                              {env.name}
                            </button>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                className="p-1 text-muted hover:text-accent hover:bg-accent/10 rounded"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setShowEnvDropdown(false);
                                  try { window.dispatchEvent(new CustomEvent('dh:open:create-environment')); } catch {}
                                  setEditingEnvironment(env);
                                  setShowEnvModal(true);
                                }}
                                title="Edit environment"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                className="p-1 text-muted hover:text-danger hover:bg-danger/10 rounded"
                                onClick={(e) => { e.preventDefault(); e.stopPropagation(); alert(`Delete env '${env.name}' (wire to API)`); }}
                                title="Delete environment"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Register/Manage protos Button (style can be downgraded by app when checklist is expanded) */}
            <button
              onClick={() => {
                // Notify tour overlay to pause when modal opens
                try { window.dispatchEvent(new CustomEvent('dh:open:register-protos')); } catch {}
                setShowRegisterModal(true);
              }}
              data-tour="register-protos-btn"
              data-dh-register-protos
              className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-ring transition-colors shadow-sm"
            >
              {hasProtos ? 'Manage protos' : 'Register protos'}
            </button>

            {/* Profile Menu */}
            <div className="relative profile-menu flex items-center">
              <button
                className="flex items-center justify-center h-9 w-9 text-muted hover:text-fg transition-colors rounded-full hover:ring-2 hover:ring-accent/50 hover:bg-accent/10"
                onClick={() => setShowProfileMenu(v => !v)}
                title={userProfile?.name || 'Profile'}
              >
                {userProfile?.picture ? (
                  <img
                    src={userProfile.picture}
                    alt={userProfile.name || 'Profile'}
                    className="h-8 w-8 rounded-full object-cover"
                  />
                ) : (
                  <User className="h-5 w-5" />
                )}
              </button>
              {showProfileMenu && (
                <div className="absolute top-full right-0 mt-2 w-72 bg-card border border-border rounded-md shadow-lg z-50 overflow-hidden">
                  <div className="py-2">
                    <button
                      className="w-full flex items-center gap-3 px-3 py-2 text-left text-sm hover:bg-accent/10"
                      onClick={() => { navigate('/profile'); setShowProfileMenu(false); }}
                    >
                      <User className="h-4 w-4" />
                      <span>Account</span>
                    </button>
                    <button
                      className="w-full flex items-center gap-3 px-3 py-2 text-left text-sm hover:bg-accent/10"
                      onClick={() => { setShowSettings(true); setShowProfileMenu(false); }}
                    >
                      <Settings className="h-4 w-4" />
                      <span>Settings</span>
                    </button>
                    <div className="my-2 border-t border-border" />
                    <button
                      className="w-full flex items-center gap-3 px-3 py-2 text-left text-sm hover:bg-accent/10"
                      onClick={async () => {
                        const url = 'https://docs.datahopper.app';
                        setShowProfileMenu(false);
                        try {
                          if (window.dh?.openExternal) {
                            await window.dh.openExternal(url);
                            return;
                          }
                          window.open(url, '_blank', 'noreferrer');
                        } catch {
                          // ignore
                        }
                      }}
                    >
                      <Book className="h-4 w-4" />
                      <span>Help Guide</span>
                    </button>
                    <button
                      className="w-full flex items-center gap-3 px-3 py-2 text-left text-sm hover:bg-accent/10"
                      onClick={() => {
                        setShowProfileMenu(false);
                        navigate('/support');
                      }}
                    >
                      <HelpCircle className="h-4 w-4" />
                      <span>Help Center</span>
                    </button>
                    <div className="my-2 border-t border-border" />
                    <button
                      className="w-full flex items-center gap-3 px-3 py-2 text-left text-sm text-danger-fg hover:bg-danger/15"
                      onClick={async () => await logoutViaBackend('/')}
                    >
                      <LogOut className="h-4 w-4" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Register Proto Workspace */}
      <RegisterProtoWorkspace
        isOpen={showRegisterModal}
        onClose={() => setShowRegisterModal(false)}
        currentCollectionId={currentCollectionId}
      />
      <SettingsModal
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
        theme={theme}
        onThemeChange={applyTheme}
      />
      <EnvironmentModal
        isOpen={showEnvModal}
        mode={editingEnvironment ? "edit" : "create"}
        initial={editingEnvironment}
        onClose={() => {
          setShowEnvModal(false);
          setEditingEnvironment(null);
        }}
        onSave={async (env) => {
          try {
            if (editingEnvironment) {
              if (env.name !== editingEnvironment.name) {
                // Track environment deletion and creation (rename)
                trackEnvironmentDeletion(editingEnvironment.name, Object.keys(editingEnvironment.variables || {}).length);
                await deleteEnvironment.mutateAsync(editingEnvironment.name);
                await createEnvironment.mutateAsync(env as any);
                trackEnvironmentCreation(env.name, Object.keys(env.variables || {}).length, 'modal');
                onEnvironmentChange(env.name);
              } else {
                // Track environment edit
                const changes = [];
                if (JSON.stringify(editingEnvironment.variables) !== JSON.stringify(env.variables)) {
                  changes.push('variables');
                }
                trackEnvironmentEdit(env.name, changes, Object.keys(env.variables || {}).length);
                await updateEnvironment.mutateAsync({ name: editingEnvironment.name, data: { variables: env.variables } });
              }
            } else {
              // Track environment creation
              trackEnvironmentCreation(env.name, Object.keys(env.variables || {}).length, 'modal');
              await createEnvironment.mutateAsync(env as any);
              onEnvironmentChange(env.name);
            }
            try { window.dispatchEvent(new CustomEvent('dh:firstRun:environment:saved')); } catch {}
          } finally {
            setShowEnvModal(false);
            setEditingEnvironment(null);
          }
        }}
      />
    </>
  );
};
