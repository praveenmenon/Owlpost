import React, { useMemo, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Settings, Pencil, Trash2, User, HelpCircle, LogOut, LogIn } from 'lucide-react';
import { Environment } from '../lib/types';
import { type ThemeMode, getStoredTheme, applyTheme } from '../lib/theme';
import { EnvironmentModal } from './EnvironmentModal';
import { loadEnvironmentForEditor } from '../lib/persistEnvironment';
import { saveEnvironmentFromModal } from '../lib/saveEnvironmentFromModal';
import { useCreateEnvironment, useDeleteEnvironment, useUpdateEnvironment } from '../lib/useData';
import { useQueryClient } from 'react-query';
import { logoutViaBackend, loginViaBackend } from '../lib/auth';
import { isGuestLocalMode } from '../lib/config';
import { cn } from '../lib/cn';
import { requestPrimaryActionButtonClass } from './requestActionButton';
import { LOGO_SRC, LOGO_SRCSET } from '../lib/logo';
import { 
  trackEnvironmentSelection,
  trackEnvironmentCreation,
  trackEnvironmentEdit,
  trackEnvironmentDeletion,
  trackEnvironmentSwitching,
  trackLogout,
  trackActivationMilestone
} from '../analytics';

interface UserProfile {
  name?: string;
  picture?: string;
}

interface TopBarProps {
  ownerSub?: string;
  environments: Environment[];
  activeEnvironment: string;
  onEnvironmentChange: (env: string) => void;
  showEnvironmentSelector?: boolean;
  hasProtos?: boolean;
  onOpenProtoRegistry?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  ownerSub = '',
  environments,
  activeEnvironment,
  onEnvironmentChange,
  showEnvironmentSelector = true,
  hasProtos = false,
  onOpenProtoRegistry,
}) => {
  const navigate = useNavigate();
  const isDesktop = typeof window !== 'undefined' && window.dh?.platform === 'desktop';
  const isMacDesktop = typeof window !== 'undefined' && window.dh?.platform === 'desktop' && window.dh?.os === 'darwin';
  // Listen for theme changes from SettingsModal
  useEffect(() => {
    const handleThemeChanged = (e: CustomEvent) => {
      const newTheme = e.detail?.theme;
      if (newTheme) {
        setThemeState(newTheme);
        applyTheme(newTheme);
      }
    };
    window.addEventListener('dh:theme:changed', handleThemeChanged as EventListener);
    return () => window.removeEventListener('dh:theme:changed', handleThemeChanged as EventListener);
  }, []);
  const [showEnvModal, setShowEnvModal] = useState(false);
  const [editingEnvironment, setEditingEnvironment] = useState<Environment | null>(null);
  const [showEnvDropdown, setShowEnvDropdown] = useState(false);
  const envButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const [, setThemeState] = useState<ThemeMode>(() => getStoredTheme() ?? 'system');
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

  const deleteEnvironment = useDeleteEnvironment();
  const createEnvironment = useCreateEnvironment();
  const updateEnvironment = useUpdateEnvironment();
  const queryClient = useQueryClient();
  const [hydratedEditingEnvironment, setHydratedEditingEnvironment] = useState<Environment | null>(null);

  useEffect(() => {
    if (!editingEnvironment) {
      setHydratedEditingEnvironment(null);
      return;
    }
    if (!ownerSub?.trim()) {
      setHydratedEditingEnvironment(editingEnvironment);
      return;
    }
    loadEnvironmentForEditor(ownerSub, editingEnvironment).then(setHydratedEditingEnvironment).catch(() => {
      setHydratedEditingEnvironment(editingEnvironment);
    });
  }, [editingEnvironment, ownerSub]);

  // Listen for menu commands from desktop app (macOS native menu)
  React.useEffect(() => {
    if (!window.dh?.onMenuCommand) return;
    
    const handleMenuCommand = (command: string) => {
      switch (command) {
        case 'open-settings':
          window.dispatchEvent(new CustomEvent('dh:open:settings'));
          break;
        case 'open-proto-folder':
          window.dispatchEvent(new CustomEvent('dh:open:proto-folder'));
          break;
        case 'export-all-collections':
          window.dispatchEvent(new CustomEvent('dh:export:all'));
          break;
        case 'import-owlpost-bundle':
          window.dispatchEvent(new CustomEvent('dh:import:owlpost'));
          break;
        case 'open-help-guide':
          // Could trigger help guide modal or navigate
          break;
        default:
          // Unknown menu command
          break;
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

  // Listen for modal close event to close TopBar's modal
  React.useEffect(() => {
    const handleModalClosed = () => {
      setShowEnvModal(false);
      setEditingEnvironment(null);
    };
    window.addEventListener('dh:modal:environment:closed', handleModalClosed as any);
    return () => window.removeEventListener('dh:modal:environment:closed', handleModalClosed as any);
  }, []);

  const headerClassName = useMemo(() => cn(
    "dh-titlebar-drag bg-card border-b border-border fixed top-0 left-0 right-0 z-50 text-fg h-(--header-h)",
    "pr-6",
    // macOS traffic lights sit in the top-left; pad content to avoid overlap.
    // Important: do not include both pl-* classes at once; Tailwind CSS order can override unexpectedly.
    isMacDesktop ? "pl-36" : "pl-6",
  ), [isMacDesktop]);
  

  return (
    <>
      <header
        className={headerClassName}
      >
        <div className="flex h-full items-center justify-between">
          {/* Brand */}
          {isDesktop ? (
            <div className="flex-1" />
          ) : (
            <div className="flex items-center space-x-3">
              <div className="flex items-center space-x-2">
                <img
                  src={LOGO_SRC}
                  srcSet={LOGO_SRCSET}
                  sizes="36px"
                  alt="Owlpost"
                  className="h-9 w-9"
                />
              </div>
            </div>
          )}

          {/* Environment Selector */}
          <div className="dh-titlebar-no-drag flex items-center space-x-4">
            {showEnvironmentSelector && (
              <div className="flex items-center space-x-2">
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
                    className="relative w-full border border-border rounded-md px-3 py-2 text-left text-sm bg-card text-fg focus:outline-hidden focus:ring-2 focus:ring-ring focus:border-transparent"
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
                            className="px-2 py-1 text-sm rounded-sm bg-accent text-accent-contrast hover:bg-accent/90"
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
                                className="p-1 text-muted hover:text-accent hover:bg-accent/10 rounded-sm"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setShowEnvDropdown(false);
                                  // Don't dispatch create-environment event - that opens Sidebar's modal in create mode
                                  // TopBar manages its own modal state for editing
                                  setEditingEnvironment(env);
                                  setShowEnvModal(true);
                                }}
                                title="Edit environment"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                className="p-1 text-muted hover:text-danger hover:bg-danger/10 rounded-sm"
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
                try { window.dispatchEvent(new CustomEvent('dh:open:register-protos')); } catch {}
                onOpenProtoRegistry?.();
              }}
              data-tour="register-protos-btn"
              data-dh-register-protos
              title={hasProtos ? undefined : 'Register protos'}
              className={requestPrimaryActionButtonClass}
            >
              {hasProtos ? 'Manage protos' : 'Register'}
            </button>

            {/* Profile Menu */}
            <div className="relative profile-menu flex items-center">
              <button
                className="flex items-center justify-center h-9 w-9 shrink-0 self-center text-muted hover:text-fg transition-colors rounded-full hover:ring-2 hover:ring-accent/50 hover:bg-accent/10"
                onClick={() => setShowProfileMenu(v => !v)}
                title={userProfile?.name || 'Profile'}
              >
                {userProfile?.picture ? (
                  <img
                    src={userProfile.picture}
                    alt={userProfile.name || 'Profile'}
                    className="block h-9 w-9 rounded-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <User className="h-6 w-6" />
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
                      onClick={() => { 
                        window.dispatchEvent(new CustomEvent('dh:open:settings')); 
                        setShowProfileMenu(false); 
                      }}
                    >
                      <Settings className="h-4 w-4" />
                      <span>Settings</span>
                    </button>
                    <div className="my-2 border-t border-border" />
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
                    {isGuestLocalMode() ? (
                      <button
                        className="w-full flex items-center gap-3 px-3 py-2 text-left text-sm hover:bg-accent/10"
                        onClick={() => {
                          setShowProfileMenu(false);
                          loginViaBackend('/app');
                        }}
                      >
                        <LogIn className="h-4 w-4" />
                        <span>Sign in</span>
                      </button>
                    ) : (
                      <button
                        className="w-full flex items-center gap-3 px-3 py-2 text-left text-sm text-danger-fg hover:bg-danger/15"
                        onClick={async () => {
                          trackLogout('topbar');
                          await logoutViaBackend();
                        }}
                      >
                        <LogOut className="h-4 w-4" />
                        <span>Sign Out</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <EnvironmentModal
        isOpen={showEnvModal}
        mode={editingEnvironment ? "edit" : "create"}
        initial={hydratedEditingEnvironment ?? editingEnvironment}
        onClose={() => {
          setShowEnvModal(false);
          setEditingEnvironment(null);
        }}
        onSave={async (env) => {
          try {
            if (editingEnvironment) {
              if (env.name !== editingEnvironment.name) {
                trackEnvironmentDeletion(editingEnvironment.name, Object.keys(editingEnvironment.variables || {}).length);
              } else {
                const changes = [];
                if (JSON.stringify(editingEnvironment.variables) !== JSON.stringify(env.variables)) {
                  changes.push('variables');
                }
                trackEnvironmentEdit(env.name, changes, Object.keys(env.variables || {}).length);
              }
            } else {
              trackEnvironmentCreation(env.name, Object.keys(env.variables || {}).length, 'modal');
            }
            await saveEnvironmentFromModal(ownerSub, env, editingEnvironment?.name ?? null, {
              create: createEnvironment,
              update: updateEnvironment,
              delete: deleteEnvironment,
            });
            if (!editingEnvironment) {
              onEnvironmentChange(env.name);
              trackActivationMilestone('first_environment');
            } else if (env.name !== editingEnvironment.name) {
              trackEnvironmentCreation(env.name, Object.keys(env.variables || {}).length, 'modal');
              onEnvironmentChange(env.name);
            }
            await queryClient.invalidateQueries('environments');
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
