import React, { useState } from 'react';
import { Zap, Settings, Plus, Pencil, Trash2 } from 'lucide-react';
import { Environment, MessageType } from '../lib/types';
import { useRegisterProto } from '../lib/useData';
import { RegisterProtoModal } from './RegisterProtoModal';
import { SettingsModal } from './SettingsModal';
import { type ThemeMode, setTheme as persistTheme, getStoredTheme } from '../lib/theme';
import { EnvironmentModal } from './EnvironmentModal';

interface TopBarProps {
  environments: Environment[];
  activeEnvironment: string;
  onEnvironmentChange: (env: string) => void;
  messageTypes: MessageType[];
  showEnvironmentSelector?: boolean;
  activeCollectionId?: string; // Current active collection for protobuf registration
}

export const TopBar: React.FC<TopBarProps> = ({
  environments,
  activeEnvironment,
  onEnvironmentChange,
  messageTypes,
  showEnvironmentSelector = true,
  activeCollectionId,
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
      <header className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-6 py-4 fixed top-0 left-0 right-0 z-50 text-gray-900 dark:text-white">
        <div className="flex items-center justify-between">
          {/* Brand */}
          <div className="flex items-center space-x-3">
            <div className="flex items-center space-x-2">
              <Zap className="h-8 w-8 text-primary-600" />
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">DataHopper</h1>
            </div>
            <span className="text-sm text-gray-500 dark:text-gray-300 font-medium">
              Hop between APIs with protobuf speed
            </span>
          </div>

          {/* Environment Selector */}
          <div className="flex items-center space-x-4">
            {showEnvironmentSelector && (
              <div className="flex items-center space-x-2">
                <label htmlFor="environment" className="text-sm font-medium text-gray-700 dark:text-gray-200">
                  Environment:
                </label>
                <div className="w-56 relative environment-dropdown">
                  <button
                    type="button"
                    onClick={() => setShowEnvDropdown(!showEnvDropdown)}
                    className="w-full border border-gray-300 dark:border-gray-700 rounded-md px-3 py-2 text-left text-sm bg-white dark:bg-gray-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                  >
                    <span className={!activeEnvironment ? 'text-gray-400' : ''}>
                      {activeEnvironment || 'Select environment'}
                    </span>
                    <span className="absolute inset-y-0 right-0 flex items-center pr-2 pointer-events-none">
                      <svg className="h-4 w-4 text-gray-400" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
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
                    <div className="absolute top-full left-0 right-0 mt-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-md shadow-lg z-50">
                      <div className="p-2 border-b border-gray-200 dark:border-gray-700">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Environments</span>
                          <button
                            type="button"
                            className="px-2 py-1 text-xs rounded bg-primary-600 text-white hover:bg-primary-700"
                            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setShowEnvModal(true); setShowEnvDropdown(false); }}
                          >
                            New
                          </button>
                        </div>
                      </div>
                      <div className="max-h-48 overflow-y-auto">
                        {environments.map((env) => (
                          <div key={env.name} className="flex items-center justify-between px-3 py-2 hover:bg-gray-50 dark:hover:bg-gray-700/40">
                            <button
                              type="button"
                              className="text-left flex-1 text-sm text-gray-700 dark:text-gray-200"
                              onClick={() => { onEnvironmentChange(env.name); setShowEnvDropdown(false); }}
                            >
                              {env.name}
                            </button>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                className="p-1 text-gray-400 hover:text-primary-600 dark:hover:text-primary-300 hover:bg-primary-50 dark:hover:text-primary-900/30 rounded"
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
                                className="p-1 text-gray-400 hover:text-red-600 dark:hover:text-red-300 hover:bg-red-50 dark:hover:text-primary-900/30 rounded"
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
              className="inline-flex items-center px-4 py-2 border border-transparent text-sm font-medium rounded-md text-white bg-primary-600 hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary-500 transition-colors"
            >
              <Plus className="h-4 w-4 mr-2" />
              Register .proto
            </button>

            {/* Settings Button */}
            <button className="p-2 text-gray-400 hover:text-gray-600 transition-colors" onClick={() => setShowSettings(true)}>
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
        messageTypes={messageTypes}
        collectionId={activeCollectionId}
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
