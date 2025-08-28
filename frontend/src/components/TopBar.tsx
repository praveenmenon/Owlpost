import React, { useState } from 'react';
import { Zap, Settings, Plus, Pencil, Trash2 } from 'lucide-react';
import { Environment } from '../lib/types';
import { useRegisterProto } from '../lib/useData';
import { RegisterProtoModal } from './RegisterProtoModal';
import { SettingsModal } from './SettingsModal';
import { type ThemeMode, setTheme as persistTheme, getStoredTheme } from '../lib/theme';
import { EnvironmentModal } from './EnvironmentModal';

interface TopBarProps {
  environments: Environment[];
  activeEnvironment: string;
  onEnvironmentChange: (env: string) => void;
  showEnvironmentSelector?: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  environments,
  activeEnvironment,
  onEnvironmentChange,
  showEnvironmentSelector = true,
}) => {
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showEnvModal, setShowEnvModal] = useState(false);
  const [editingEnvironment, setEditingEnvironment] = useState<Environment | null>(null);
  const [showEnvDropdown, setShowEnvDropdown] = useState(false);
  const [theme, setThemeState] = useState<ThemeMode>(() => getStoredTheme() ?? 'system');

  // Close dropdown when clicking outside
  React.useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Element;
      if (!target.closest('.environment-dropdown')) {
        setShowEnvDropdown(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const applyTheme = (t: ThemeMode) => {
    setThemeState(t);
    persistTheme(t);
  };
  const registerProto = useRegisterProto();

  return (
    <>
      <header className="bg-bg border-b border-border px-6 py-4 fixed top-0 left-0 right-0 z-50 text-fg">
        <div className="flex items-center justify-between">
          {/* Brand */}
          <div className="flex items-center space-x-3">
            <div className="flex items-center space-x-2">
              <Zap className="h-8 w-8 text-accent" />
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
                    onClick={() => setShowEnvDropdown(!showEnvDropdown)}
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
                  
                  {/* Custom Environment Dropdown */}
                  {showEnvDropdown && (
                    <div className="absolute top-full left-0 right-0 mt-1 bg-card border border-border rounded-md shadow-lg z-50">
                      <div className="p-2 border-b border-border">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-fg">Environments</span>
                                                      <button
                              type="button"
                              className="px-2 py-1 text-xs rounded bg-accent text-accent-contrast hover:bg-accent/90"
                              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setShowEnvModal(true); setShowEnvDropdown(false); }}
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
                              onClick={() => { onEnvironmentChange(env.name); setShowEnvDropdown(false); }}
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
                                  setEditingEnvironment(env);
                                  setShowEnvModal(true);
                                  setShowEnvDropdown(false);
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

            {/* Register .proto Button */}
            <button
              onClick={() => setShowRegisterModal(true)}
              className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-accent-contrast bg-accent hover:bg-accent/90 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-ring transition-colors shadow-sm"
            >
              <Plus className="h-4 w-4 mr-2" />
              Register .proto
            </button>

            {/* Settings Button */}
            <button className="p-2 text-muted hover:text-fg transition-colors" onClick={() => setShowSettings(true)}>
              <Settings className="h-5 w-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Register Proto Modal */}
      <RegisterProtoModal
        isOpen={showRegisterModal}
        onClose={() => setShowRegisterModal(false)}
        onRegister={registerProto.mutate}
        isLoading={registerProto.isLoading}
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
        onSave={async () => {
          setShowEnvModal(false);
          setEditingEnvironment(null);
        }}
      />
    </>
  );
};
