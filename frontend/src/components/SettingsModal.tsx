import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { X, Palette, Download, RefreshCw, Check, AlertCircle, Info, ExternalLink, ChevronDown, Bot, Copy, Terminal } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import { useScrollLock } from '../lib/useScrollLock';
import { trackSettingsInteraction, trackThemeChange, trackUpdateCheck, isAnalyticsOptedOut, setAnalyticsOptOut, initializeGA4 } from '../analytics';
import {
  pendingUpdateMarkdownComponents,
  releaseNotesMarkdownComponents,
} from '../lib/releaseNotesMarkdownComponents';

import { type ThemeMode, getStoredTheme, setTheme as persistTheme } from '../lib/theme';
type SettingsTab = 'theme' | 'update' | 'mcp' | 'cli' | 'about';

interface CliInstallStatus {
  state: 'not_installed' | 'installed' | 'needs_repair' | 'outdated' | 'conflict' | 'unavailable' | 'unstable_location';
  installedPath: string | null;
  conflictPath: string | null;
  pathHint: string | null;
  message: string;
  canInstall: boolean;
  canRepair: boolean;
  canUninstall: boolean;
  method: 'symlink' | 'copy' | null;
}

type McpClientId =
  | 'cursor'
  | 'claude_desktop'
  | 'vscode'
  | 'claude_code'
  | 'codex'
  | 'kiro'
  | 'copilot_cli';

interface McpClientSetup {
  id: McpClientId;
  label: string;
  configPath: string;
  copyKind: 'json' | 'shell';
  copyText: string;
  mergeObjectKey: 'mcpServers' | 'servers' | null;
  reloadHint: string;
}

const MCP_COPY_ANALYTICS: Record<McpClientId, Parameters<typeof trackSettingsInteraction>[0]> = {
  cursor: 'mcp_copy_cursor',
  claude_desktop: 'mcp_copy_claude',
  vscode: 'mcp_copy_vscode',
  claude_code: 'mcp_copy_claude_code',
  codex: 'mcp_copy_codex',
  kiro: 'mcp_copy_kiro',
  copilot_cli: 'mcp_copy_copilot_cli',
};

interface McpSetupResult {
  sidecarPath: string | null;
  sidecarAvailable: boolean;
  owlPostHome: string;
  clients: McpClientSetup[];
  errorMessage?: string;
}

interface UpdateInfo {
  version: string;
  releaseNotes?: string;
  releaseDate?: string;
}

interface ReleaseItem {
  tag: string;
  version: string;
  publishedAt: string;
}

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ 
  isOpen, 
  onClose
}) => {
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    try {
      return getStoredTheme() ?? 'system';
    } catch {
      return 'system';
    }
  });
  
  // Listen for theme changes from other components
  useEffect(() => {
    const stored = getStoredTheme();
    if (stored) setThemeState(stored);
  }, [isOpen]);

  const handleThemeChange = (t: ThemeMode) => {
    const previousTheme = theme;
    setThemeState(t);
    persistTheme(t);
    
    // Track theme change
    trackThemeChange(t, previousTheme);
    
    // Dispatch event so TopBar can update its state
    window.dispatchEvent(new CustomEvent('dh:theme:changed', { detail: { theme: t } }));
  };
  
  useScrollLock(isOpen, 'SettingsModal');
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<SettingsTab>('theme');
  const [currentVersion, setCurrentVersion] = useState<string>('');
  const [currentReleaseNotes, setCurrentReleaseNotes] = useState<string>('');
  const [pendingUpdate, setPendingUpdate] = useState<UpdateInfo | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [updateCheckResult, setUpdateCheckResult] = useState<'none' | 'available' | 'error' | 'initializing' | null>(null);
  const [updateErrorMessage, setUpdateErrorMessage] = useState<string | null>(null);
  const [autoDownloadEnabled, setAutoDownloadEnabled] = useState(true);
  const [appUrlBase, setAppUrlBase] = useState<string>('');
  const [allowBackdropClose, setAllowBackdropClose] = useState(false);

  // Previous releases (desktop only, channel-filtered)
  const [releases, setReleases] = useState<ReleaseItem[]>([]);
  const [releasesPage, setReleasesPage] = useState(1);
  const [releasesHasMore, setReleasesHasMore] = useState(false);
  const [releasesLoading, setReleasesLoading] = useState(false);
  const [releasesError, setReleasesError] = useState<string | null>(null);
  const [expandedTag, setExpandedTag] = useState<string | null>(null);
  const expandedTagRef = useRef<string | null>(null);
  const releasesCancelledRef = useRef(false);
  const [releaseNotesByTag, setReleaseNotesByTag] = useState<Record<string, string>>({});
  const [releaseNotesLoadingTag, setReleaseNotesLoadingTag] = useState<string | null>(null);
  const checkForUpdatesTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingUpdateRef = useRef<UpdateInfo | null>(pendingUpdate);
  pendingUpdateRef.current = pendingUpdate;
  const mainRef = useRef<HTMLElement>(null);

  const [analyticsOptOut, setAnalyticsOptOutState] = useState<boolean>(() => isAnalyticsOptedOut());

  const [mcpSetup, setMcpSetup] = useState<McpSetupResult | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpPreviewTarget, setMcpPreviewTarget] = useState<McpClientId>('claude_desktop');
  const [copiedMcpPreview, setCopiedMcpPreview] = useState(false);

  const [cliStatus, setCliStatus] = useState<CliInstallStatus | null>(null);
  const [cliLoading, setCliLoading] = useState(false);
  const [cliBusy, setCliBusy] = useState(false);
  const [cliError, setCliError] = useState<string | null>(null);

  const handleAnalyticsOptOutChange = (optOut: boolean) => {
    setAnalyticsOptOutState(optOut);
    setAnalyticsOptOut(optOut);
    if (!optOut) {
      // Re-initialize GA4 if user opted back in (gtag may never have been set up)
      initializeGA4();
      trackSettingsInteraction('analytics_opted_in');
    }
  };

  expandedTagRef.current = expandedTag;

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [activeTab]);

  // Track settings modal open/close
  useEffect(() => {
    if (isOpen) {
      trackSettingsInteraction('open');
    } else {
      trackSettingsInteraction('close');
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'mcp' || !window.dh?.getMcpSetup) {
      return;
    }
    let cancelled = false;
    setMcpLoading(true);
    void window.dh.getMcpSetup()
      .then((setup) => {
        if (!cancelled) setMcpSetup(setup);
      })
      .catch(() => {
        if (!cancelled) {
          setMcpSetup({
            sidecarPath: null,
            sidecarAvailable: false,
            owlPostHome: '',
            clients: [],
            errorMessage: 'Could not load MCP setup. Try restarting OwlPost.',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setMcpLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTab]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'cli' || !window.dh?.getCliInstallStatus) {
      return;
    }
    let cancelled = false;
    setCliLoading(true);
    setCliError(null);
    void window.dh.getCliInstallStatus()
      .then((status) => {
        if (!cancelled) setCliStatus(status);
      })
      .catch(() => {
        if (!cancelled) {
          setCliStatus(null);
          setCliError('Could not load CLI status. Try restarting OwlPost.');
        }
      })
      .finally(() => {
        if (!cancelled) setCliLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTab]);

  // Reset previous-releases state when modal closes; mark in-flight fetches as cancelled
  useEffect(() => {
    if (!isOpen) {
      releasesCancelledRef.current = true;
      setReleases([]);
      setReleasesPage(1);
      setReleasesHasMore(false);
      setReleasesError(null);
      setExpandedTag(null);
      setReleaseNotesByTag({});
      setReleaseNotesLoadingTag(null);
    } else {
      releasesCancelledRef.current = false;
    }
  }, [isOpen]);

  // Prevent immediate backdrop close from event bubbling
  useEffect(() => {
    if (isOpen) {
      // Allow backdrop close after a short delay to prevent immediate close from click event
      const timer = setTimeout(() => {
        setAllowBackdropClose(true);
      }, 100);
      return () => clearTimeout(timer);
    } else {
      setAllowBackdropClose(false);
    }
  }, [isOpen]);

  // Fetch current version and release notes on mount
  useEffect(() => {
    if (!isOpen) return;
    
    const fetchVersionInfo = async () => {
      try {
        // Resolve environment-specific website base URL (APP_URL)
        const { getAppUrlBase } = await import('../lib/config');
        setAppUrlBase(getAppUrlBase());

        // Get current app version
        if (window.dh?.getAppVersion) {
          const version = await window.dh.getAppVersion();
          setCurrentVersion(version);
          
          // Fetch release notes for current version from backend
          const { getApiBase } = await import('../lib/config');
          const base = getApiBase();
          const channel = version.includes('-dev') ? 'dev' : version.includes('-test') ? 'test' : 'prod';
          const tag = version.startsWith('v') ? version : `v${version}`;
          
          try {
            const resp = await fetch(
              `${base}/api/desktop-updates/${channel}/release-notes?tag=${encodeURIComponent(tag)}`,
              { credentials: 'include' }
            );
            if (resp.ok) {
              const data = await resp.json() as { releaseNotes?: string };
              setCurrentReleaseNotes(data.releaseNotes || '');
            }
          } catch (e) {
            console.error('Failed to fetch current release notes:', e);
          }
        }
      } catch (e) {
        console.error('Failed to fetch version info:', e);
      }
    };
    
    fetchVersionInfo();
  }, [isOpen]);

  // Fetch previous releases when Update tab is open (desktop only).
  // Do not include releasesLoading in deps: when we set it false after fetch, re-running the effect would set it true again and restart fetch (infinite loop).
  useEffect(() => {
    if (!isOpen || activeTab !== 'update' || !window.dh?.getAppVersion || !currentVersion) return;
    if (releases.length > 0) return;

    let cancelled = false;
    setReleasesLoading(true);
    setReleasesError(null);
    (async () => {
      const { getApiBase } = await import('../lib/config');
      const base = getApiBase();
      const channel = currentVersion.includes('-dev') ? 'dev' : currentVersion.includes('-test') ? 'test' : 'prod';
      try {
        const res = await fetch(`${base}/api/desktop-updates/${channel}/releases?page=1&per_page=20`, { credentials: 'include' });
        if (!res.ok) throw new Error(res.statusText || 'Failed to load releases');
        const data = (await res.json()) as { releases?: ReleaseItem[]; hasMore?: boolean };
        if (!cancelled) {
          setReleases(Array.isArray(data.releases) ? data.releases : []);
          setReleasesHasMore(Boolean(data.hasMore));
          setReleasesPage(2);
        }
      } catch (e) {
        if (!cancelled) setReleasesError(e instanceof Error ? e.message : 'Failed to load releases');
      } finally {
        if (!cancelled) setReleasesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTab, currentVersion, releases.length]);

  // Always listen for update-downloaded so startup restore IPC is received while
  // the modal is closed (listeners gated on isOpen would miss the event).
  useEffect(() => {
    if (!window.dh?.onUpdateDownloaded) return;

    const handleUpdateDownloaded = (info: UpdateInfo) => {
      if (checkForUpdatesTimeoutRef.current) {
        clearTimeout(checkForUpdatesTimeoutRef.current);
        checkForUpdatesTimeoutRef.current = null;
      }
      setPendingUpdate(info);
      setUpdateCheckResult('available');
      setUpdateErrorMessage(null);
      setIsCheckingUpdate(false);
    };

    const unsubscribe = window.dh.onUpdateDownloaded(handleUpdateDownloaded);
    return () => {
      unsubscribe?.();
    };
  }, []);

  // Listen for other update events while Settings is open
  useEffect(() => {
    if (!isOpen || !window.dh) return;

    const clearCheckForUpdatesTimeout = () => {
      if (checkForUpdatesTimeoutRef.current) {
        clearTimeout(checkForUpdatesTimeoutRef.current);
        checkForUpdatesTimeoutRef.current = null;
      }
    };
    
    const handleUpdateChecking = () => {
      clearCheckForUpdatesTimeout();
      setIsCheckingUpdate(true);
      setUpdateCheckResult(null);
      setUpdateErrorMessage(null);
    };
    
    const handleUpdateNotAvailable = () => {
      clearCheckForUpdatesTimeout();
      // Don't claim "latest version" when Install Now is already available
      if (pendingUpdateRef.current) {
        setIsCheckingUpdate(false);
        return;
      }
      setUpdateCheckResult('none');
      setUpdateErrorMessage(null);
      setIsCheckingUpdate(false);
    };

    const handleUpdateCheckQueued = () => {
      clearCheckForUpdatesTimeout();
      setUpdateCheckResult('initializing');
      setIsCheckingUpdate(true);
    };
    
    const handleUpdateError = (error: string) => {
      clearCheckForUpdatesTimeout();
      // Don't flip Settings to error when Install Now is already available
      if (pendingUpdateRef.current) {
        setIsCheckingUpdate(false);
        return;
      }
      console.error('Update error:', error);
      setUpdateCheckResult('error');
      setUpdateErrorMessage(
        error || "Couldn't check for updates. Check your connection and try again."
      );
      setIsCheckingUpdate(false);
    };
    
    const unsubscribeUpdateChecking = window.dh.onUpdateChecking?.(handleUpdateChecking);
    const unsubscribeUpdateNotAvailable = window.dh.onUpdateNotAvailable?.(handleUpdateNotAvailable);
    const unsubscribeUpdateCheckQueued = window.dh.onUpdateCheckQueued?.(handleUpdateCheckQueued);
    const unsubscribeUpdateError = window.dh.onUpdateError?.(handleUpdateError);
    
    return () => {
      clearCheckForUpdatesTimeout();
      unsubscribeUpdateChecking?.();
      unsubscribeUpdateNotAvailable?.();
      unsubscribeUpdateCheckQueued?.();
      unsubscribeUpdateError?.();
    };
  }, [isOpen]);

  const handleCheckForUpdates = async () => {
    if (!window.dh?.checkForUpdates) return;

    if (checkForUpdatesTimeoutRef.current) {
      clearTimeout(checkForUpdatesTimeoutRef.current);
      checkForUpdatesTimeoutRef.current = null;
    }
    
    trackUpdateCheck('check');
    setIsCheckingUpdate(true);
    setUpdateCheckResult(null);
    setUpdateErrorMessage(null);
    
    try {
      await window.dh.checkForUpdates();
      // Result will come via event listeners
      // Fallback: stop spinner if no update event arrives in time.
      checkForUpdatesTimeoutRef.current = setTimeout(() => {
        setIsCheckingUpdate(false);
        checkForUpdatesTimeoutRef.current = null;
      }, 10000);
    } catch (e) {
      console.error('Failed to check for updates:', e);
      setUpdateCheckResult('error');
      setUpdateErrorMessage("Couldn't check for updates. Check your connection and try again.");
      setIsCheckingUpdate(false);
    }
  };

  const handleRestartAndInstall = () => {
    if (!window.dh?.restartAndInstall || !pendingUpdate) return;
    window.dh.restartAndInstall({ 
      version: pendingUpdate.version, 
      releaseNotes: pendingUpdate.releaseNotes 
    });
  };

  const openExternal = async (url: string) => {
    try {
      if (window.dh?.openExternal) {
        await window.dh.openExternal(url);
        return;
      }
    } catch {
      // fall back to window.open
    }
    window.open(url, '_blank', 'noreferrer');
  };

  const selectedMcpClient = mcpSetup?.clients.find((c) => c.id === mcpPreviewTarget)
    ?? mcpSetup?.clients.find((c) => c.id === 'claude_desktop')
    ?? mcpSetup?.clients[0];

  const runCliAction = async (action: 'install' | 'repair' | 'uninstall') => {
    const fn =
      action === 'install'
        ? window.dh?.installCliCommand
        : action === 'repair'
          ? window.dh?.repairCliCommand
          : window.dh?.uninstallCliCommand;
    if (!fn) return;
    setCliBusy(true);
    setCliError(null);
    try {
      const result = await fn();
      setCliStatus(result.status);
      if (!result.ok) {
        setCliError(result.error || result.status.message);
      }
    } catch (err) {
      setCliError(err instanceof Error ? err.message : 'CLI action failed.');
    } finally {
      setCliBusy(false);
    }
  };

  const copyMcpConfig = async () => {
    if (!selectedMcpClient?.copyText) return;
    try {
      await navigator.clipboard.writeText(selectedMcpClient.copyText);
      setCopiedMcpPreview(true);
      setTimeout(() => setCopiedMcpPreview(false), 2000);
      trackSettingsInteraction(MCP_COPY_ANALYTICS[selectedMcpClient.id]);
    } catch (err) {
      console.error('Failed to copy MCP config:', err);
    }
  };

  const openMcpDocs = () => {
    const isDesktopApp = Boolean(window.dh?.platform === 'desktop');
    if (isDesktopApp) {
      onClose();
      navigate('/docs#ai-agents-mcp');
      return;
    }
    void openExternal(`${appUrlBase || 'https://owlpostapp.com'}/docs#ai-agents-mcp`);
  };

  // Load more previous releases
  const handleLoadMoreReleases = async () => {
    if (!currentVersion || releasesLoading || !releasesHasMore) return;
    const channel = currentVersion.includes('-dev') ? 'dev' : currentVersion.includes('-test') ? 'test' : 'prod';
    const { getApiBase } = await import('../lib/config');
    const base = getApiBase();
    setReleasesLoading(true);
    try {
      const res = await fetch(
        `${base}/api/desktop-updates/${channel}/releases?page=${releasesPage}&per_page=20`,
        { credentials: 'include' }
      );
      if (!res.ok) throw new Error(res.statusText || 'Failed to load releases');
      const data = (await res.json()) as { releases?: ReleaseItem[]; hasMore?: boolean };
      if (releasesCancelledRef.current) return;
      setReleases((prev) => [...prev, ...(Array.isArray(data.releases) ? data.releases : [])]);
      setReleasesHasMore(Boolean(data.hasMore));
      setReleasesPage((p) => p + 1);
    } catch (e) {
      if (!releasesCancelledRef.current) {
        setReleasesError(e instanceof Error ? e.message : 'Failed to load releases');
      }
    } finally {
      if (!releasesCancelledRef.current) {
        setReleasesLoading(false);
      }
    }
  };

  // Fetch release notes when a row is expanded and notes are not cached.
  useEffect(() => {
    if (!expandedTag || releaseNotesByTag[expandedTag] !== undefined || !currentVersion) return;
    if (releaseNotesLoadingTag === expandedTag) return;

    let cancelled = false;
    const tagToFetch = expandedTag;
    setReleaseNotesLoadingTag(expandedTag);
    (async () => {
      const { getApiBase } = await import('../lib/config');
      const base = getApiBase();
      const channel = currentVersion.includes('-dev') ? 'dev' : currentVersion.includes('-test') ? 'test' : 'prod';
      try {
        const res = await fetch(
          `${base}/api/desktop-updates/${channel}/release-notes?tag=${encodeURIComponent(tagToFetch)}`,
          { credentials: 'include' }
        );
        if (!res.ok) throw new Error('Failed to load release notes');
        const data = (await res.json()) as { releaseNotes?: string };
        if (!cancelled && expandedTagRef.current === tagToFetch) {
          setReleaseNotesByTag((prev) => ({ ...prev, [tagToFetch]: data.releaseNotes ?? '' }));
          setReleaseNotesLoadingTag(null);
        }
      } catch {
        if (!cancelled && expandedTagRef.current === tagToFetch) {
          setReleaseNotesByTag((prev) => ({ ...prev, [tagToFetch]: '' }));
          setReleaseNotesLoadingTag(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [expandedTag, currentVersion, releaseNotesByTag, releaseNotesLoadingTag]);

  if (!isOpen) return null;

  const isDesktop = !!window.dh?.platform;

  return (
    <div 
      data-settings-modal-backdrop 
      className="fixed inset-0 bg-modal-backdrop-blur backdrop-blur-xs flex items-center justify-center z-100"
      onClick={(e) => {
        if (allowBackdropClose && e.target === e.currentTarget) {
          onClose();
        }
      }}
      role="presentation"
    >
      <div 
        data-settings-modal-inner 
        className="bg-(--modal-bg) border border-border text-fg rounded-lg shadow-(--modal-shadow) max-w-5xl w-full mx-4 h-[72vh] max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-border flex-shrink-0">
          <h2 className="text-lg font-semibold text-fg">Settings</h2>
          <button onClick={onClose} className="text-muted hover:text-fg transition-colors">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 min-h-0 grid grid-cols-12">
          {/* Sidebar */}
          <aside className="col-span-3 border-r border-border min-h-0">
            <nav className="p-2">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('theme');
                  trackSettingsInteraction('tab_change', 'theme');
                }}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm text-left transition-colors ${
                  activeTab === 'theme' 
                    ? 'bg-accent/10 text-accent border-l-2 border-accent' 
                    : 'text-fg hover:bg-accent/5'
                }`}
              >
                <Palette className="h-4 w-4" />
                <span>Theme</span>
              </button>
              {isDesktop && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('update');
                    trackSettingsInteraction('tab_change', 'update');
                  }}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm text-left transition-colors ${
                    activeTab === 'update' 
                      ? 'bg-accent/10 text-accent border-l-2 border-accent' 
                      : 'text-fg hover:bg-accent/5'
                  }`}
                >
                  <Download className="h-4 w-4" />
                  <span>Update</span>
                  {pendingUpdate && (
                    <span className="ml-auto flex h-2 w-2 rounded-full bg-accent" />
                  )}
                </button>
              )}
              {isDesktop && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('mcp');
                    trackSettingsInteraction('tab_change', 'mcp');
                  }}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm text-left transition-colors ${
                    activeTab === 'mcp'
                      ? 'bg-accent/10 text-accent border-l-2 border-accent'
                      : 'text-fg hover:bg-accent/5'
                  }`}
                >
                  <Bot className="h-4 w-4" />
                  <span>AI agent</span>
                </button>
              )}
              {isDesktop && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('cli');
                    trackSettingsInteraction('tab_change', 'cli');
                  }}
                  className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm text-left transition-colors ${
                    activeTab === 'cli'
                      ? 'bg-accent/10 text-accent border-l-2 border-accent'
                      : 'text-fg hover:bg-accent/5'
                  }`}
                >
                  <Terminal className="h-4 w-4" />
                  <span>CLI</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveTab('about');
                  trackSettingsInteraction('tab_change', 'about');
                }}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-md text-sm text-left transition-colors ${
                  activeTab === 'about' 
                    ? 'bg-accent/10 text-accent border-l-2 border-accent' 
                    : 'text-fg hover:bg-accent/5'
                }`}
              >
                <Info className="h-4 w-4" />
                <span>About</span>
              </button>
            </nav>
          </aside>

          {/* Main Content */}
          <main ref={mainRef} className="col-span-9 min-h-0 overflow-y-auto custom-scrollbar p-6">
            {activeTab === 'theme' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-base font-medium text-fg mb-1">Appearance</h3>
                  <p className="text-sm text-muted mb-4">
                    Choose how Owlpost looks to you. Select a theme or use your system settings.
                  </p>
                </div>
                
                <div className="grid grid-cols-3 gap-4">
                  {/* System Theme */}
                  <button
                    type="button"
                    onClick={() => handleThemeChange('system')}
                    className={`relative p-4 rounded-lg border-2 transition-all ${
                      theme === 'system'
                        ? 'border-accent bg-accent/5'
                        : 'border-border hover:border-accent/50'
                    }`}
                  >
                    <div className="mb-3 h-20 rounded-md overflow-hidden flex border border-border">
                      <div className="w-1/2 bg-bg border-r border-border" data-theme="light" />
                      <div className="w-1/2 bg-bg" data-theme="dark" />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-fg">Auto</span>
                      {theme === 'system' && (
                        <Check className="h-4 w-4 text-accent" />
                      )}
                    </div>
                    <p className="text-xs text-muted mt-1">Follows system preference</p>
                  </button>

                  {/* Light Theme */}
                  <button
                    type="button"
                    onClick={() => handleThemeChange('light')}
                    className={`relative p-4 rounded-lg border-2 transition-all ${
                      theme === 'light'
                        ? 'border-accent bg-accent/5'
                        : 'border-border hover:border-accent/50'
                    }`}
                  >
                    <div className="mb-3 h-20 rounded-md overflow-hidden border border-border bg-bg" data-theme="light">
                      <div className="h-4 bg-card border-b border-border" />
                      <div className="p-2">
                        <div className="h-2 w-3/4 bg-border rounded-sm mb-1" />
                        <div className="h-2 w-1/2 bg-border/70 rounded-sm" />
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-fg">Light</span>
                      {theme === 'light' && (
                        <Check className="h-4 w-4 text-accent" />
                      )}
                    </div>
                    <p className="text-xs text-muted mt-1">Bright and clean</p>
                  </button>

                  {/* Dark Theme */}
                  <button
                    type="button"
                    onClick={() => handleThemeChange('dark')}
                    className={`relative p-4 rounded-lg border-2 transition-all ${
                      theme === 'dark'
                        ? 'border-accent bg-accent/5'
                        : 'border-border hover:border-accent/50'
                    }`}
                  >
                    <div className="mb-3 h-20 rounded-md overflow-hidden border border-border bg-bg" data-theme="dark">
                      <div className="h-4 bg-card border-b border-border" />
                      <div className="p-2">
                        <div className="h-2 w-3/4 bg-border rounded-sm mb-1" />
                        <div className="h-2 w-1/2 bg-border/70 rounded-sm" />
                      </div>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-fg">Dark</span>
                      {theme === 'dark' && (
                        <Check className="h-4 w-4 text-accent" />
                      )}
                    </div>
                    <p className="text-xs text-muted mt-1">Easy on the eyes</p>
                  </button>
                </div>

                <div className="pt-4 border-t border-border">
                  <h4 className="text-sm font-medium text-fg mb-3">Sky themes</h4>
                  <div className="grid grid-cols-3 gap-4">
                    {/* Sky Sand */}
                    <button
                      type="button"
                      onClick={() => handleThemeChange('sky-sand')}
                      className={`relative p-4 rounded-lg border-2 transition-all ${
                        theme === 'sky-sand'
                          ? 'border-accent bg-accent/5'
                          : 'border-border hover:border-accent/50'
                      }`}
                    >
                      <div className="mb-3 h-20 rounded-md overflow-hidden border border-border bg-bg" data-theme="sky-sand">
                        <div className="h-4 bg-card border-b border-border flex items-center px-2">
                          <div className="h-2 w-10 rounded-sm bg-accent/80" />
                        </div>
                        <div className="p-2">
                          <div className="h-2 w-3/4 bg-border rounded-sm mb-1" />
                          <div className="h-2 w-1/2 bg-border/70 rounded-sm" />
                        </div>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-fg">Sky Sand</span>
                        {theme === 'sky-sand' && (
                          <Check className="h-4 w-4 text-accent" />
                        )}
                      </div>
                      <p className="text-xs text-muted mt-1">Warm, paper-like light</p>
                    </button>

                    {/* Sky Ember */}
                    <button
                      type="button"
                      onClick={() => handleThemeChange('sky-ember')}
                      className={`relative p-4 rounded-lg border-2 transition-all ${
                        theme === 'sky-ember'
                          ? 'border-accent bg-accent/5'
                          : 'border-border hover:border-accent/50'
                      }`}
                    >
                      <div className="mb-3 h-20 rounded-md overflow-hidden border border-border bg-bg" data-theme="sky-ember">
                        <div className="h-4 bg-card border-b border-border flex items-center px-2">
                          <div className="h-2 w-10 rounded-sm bg-accent/80" />
                        </div>
                        <div className="p-2">
                          <div className="h-2 w-3/4 bg-border rounded-sm mb-1" />
                          <div className="h-2 w-1/2 bg-border/70 rounded-sm" />
                        </div>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-fg">Sky Ember</span>
                        {theme === 'sky-ember' && (
                          <Check className="h-4 w-4 text-accent" />
                        )}
                      </div>
                      <p className="text-xs text-muted mt-1">Cozy warm dark</p>
                    </button>
                  </div>
                </div>

                {/* Analytics opt-out */}
                <div className="pt-4 border-t border-border">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-medium text-fg">Usage analytics</h4>
                      <p className="text-xs text-muted mt-0.5">
                        Help improve Owlpost by sending anonymous usage data. No personal information is collected.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={!analyticsOptOut}
                      onClick={() => handleAnalyticsOptOutChange(!analyticsOptOut)}
                      className={`relative w-11 h-6 rounded-full transition-colors ${
                        !analyticsOptOut ? 'bg-accent' : 'bg-border'
                      }`}
                      aria-label={analyticsOptOut ? 'Enable usage analytics' : 'Disable usage analytics'}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${
                          !analyticsOptOut ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'update' && isDesktop && (
              <div className="space-y-6">
                {/* Auto-download toggle */}
                <div className="flex items-center justify-between pb-4 border-b border-border">
                  <div>
                    <h3 className="text-sm font-medium text-fg">Automatically download updates</h3>
                    <p className="text-xs text-muted mt-0.5">
                      Owlpost automatically downloads minor updates and bug fixes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAutoDownloadEnabled(!autoDownloadEnabled)}
                    className={`relative w-11 h-6 rounded-full transition-colors ${
                      autoDownloadEnabled ? 'bg-accent' : 'bg-border'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${
                        autoDownloadEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Pending Update */}
                {pendingUpdate && (
                  <div className="p-4 rounded-lg border border-accent/30 bg-accent/5">
                    <div className="flex items-start justify-between mb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-fg">Update Downloaded</span>
                          <span className="px-2 py-0.5 text-xs rounded-full bg-accent/20 text-accent">
                            Ready to install
                          </span>
                        </div>
                        <p className="text-xs text-muted mt-1">
                          Version {pendingUpdate.version} is ready to install
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleRestartAndInstall}
                        className="px-panel py-row text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
                      >
                        Restart to Install Update
                      </button>
                    </div>
                    
                    {pendingUpdate.releaseNotes && (
                      <div className="mt-4 pt-4 border-t border-border">
                        <h4 className="text-sm font-medium text-fg mb-2">What's New</h4>
                        <div className="prose prose-sm prose-invert max-w-none text-muted">
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            rehypePlugins={[rehypeSanitize]}
                            skipHtml
                            components={pendingUpdateMarkdownComponents}
                          >
                            {pendingUpdate.releaseNotes}
                          </ReactMarkdown>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Current Version */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-medium text-fg">Current Version</h3>
                    <button
                      type="button"
                      onClick={handleCheckForUpdates}
                      disabled={isCheckingUpdate}
                      className="flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md border border-border hover:bg-accent/5 disabled:opacity-50 transition-colors"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isCheckingUpdate ? 'animate-spin' : ''}`} />
                      {isCheckingUpdate ? 'Checking…' : 'Check for Updates'}
                    </button>
                  </div>

                  {updateCheckResult === 'none' && (
                    <div className="flex items-center gap-2 text-sm text-success-fg">
                      <Check className="h-4 w-4" />
                      <span>You're on the latest version</span>
                    </div>
                  )}

                  {updateCheckResult === 'initializing' && (
                    <div className="flex items-center gap-2 text-sm text-muted">
                      <Info className="h-4 w-4" />
                      <span>Update service is starting. We'll check automatically in a few seconds.</span>
                    </div>
                  )}

                  {updateCheckResult === 'error' && (
                    <div className="flex items-center gap-2 text-sm text-danger-fg">
                      <AlertCircle className="h-4 w-4" />
                      <span>
                        {updateErrorMessage ||
                          "Couldn't check for updates. Check your connection and try again."}
                      </span>
                    </div>
                  )}

                  <div className="p-4 rounded-lg border border-border bg-card">
                    <div className="flex items-baseline gap-3 mb-2">
                      <span className="text-lg font-semibold text-fg">
                        Owlpost {currentVersion}
                      </span>
                      <span className="text-xs text-muted">Installed</span>
                    </div>
                    
                    {currentReleaseNotes ? (
                      <div className="mt-3 pt-3 border-t border-border">
                        <h4 className="text-xs font-medium text-muted uppercase tracking-wide mb-2">
                          Release Notes
                        </h4>
                        <div className="prose prose-sm prose-invert max-w-none">
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            rehypePlugins={[rehypeSanitize]}
                            skipHtml
                            components={releaseNotesMarkdownComponents}
                          >
                            {currentReleaseNotes}
                          </ReactMarkdown>
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-muted">
                        No release notes available for this version.
                      </p>
                    )}
                  </div>
                </div>

                {/* Previous releases (desktop only) */}
                {window.dh?.getAppVersion && (
                  <div className="space-y-3">
                    <h3 className="text-sm font-medium text-fg">Previous releases</h3>
                    {releasesError && (
                      <p className="text-xs text-danger-fg">{releasesError}</p>
                    )}
                    {releasesLoading && releases.length === 0 && (
                      <p className="text-xs text-muted">Loading releases…</p>
                    )}
                    {!releasesLoading && releases.length === 0 && !releasesError && (
                      <p className="text-xs text-muted">No other releases for this channel.</p>
                    )}
                    {releases.length > 0 && (
                      <div className="rounded-lg border border-border bg-card divide-y divide-border">
                        {releases.map((r) => {
                          const isExpanded = expandedTag === r.tag;
                          const notes = releaseNotesByTag[r.tag];
                          const notesLoading = releaseNotesLoadingTag === r.tag;
                          const published = r.publishedAt
                            ? new Date(r.publishedAt).toLocaleDateString(undefined, {
                                year: 'numeric',
                                month: 'short',
                                day: 'numeric',
                              })
                            : '—';
                          return (
                            <div key={r.tag} className="min-w-0">
                              <button
                                type="button"
                                onClick={() => setExpandedTag(isExpanded ? null : r.tag)}
                                className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-accent/5 transition-colors"
                                aria-expanded={isExpanded}
                              >
                                <ChevronDown
                                  className={`h-4 w-4 shrink-0 text-muted transition-transform ${isExpanded ? 'rotate-0' : '-rotate-90'}`}
                                  aria-hidden
                                />
                                <span className="text-sm font-medium text-fg truncate">
                                  {r.version || r.tag}
                                </span>
                                <span className="text-xs text-muted shrink-0 ml-auto">{published}</span>
                              </button>
                              {isExpanded && (
                                <div className="px-3 pb-3 pt-0 border-t border-border">
                                  {notesLoading && (
                                    <p className="text-xs text-muted py-2">Loading release notes…</p>
                                  )}
                                  {!notesLoading && notes !== undefined && notes.trim() === '' && (
                                    <p className="text-xs text-muted py-2">No release notes for this version.</p>
                                  )}
                                  {!notesLoading && notes !== undefined && notes.trim() !== '' && (
                                    <div className="prose prose-sm prose-invert max-w-none pt-2">
                                      <ReactMarkdown
                                        remarkPlugins={[remarkGfm]}
                                        rehypePlugins={[rehypeSanitize]}
                                        skipHtml
                                        components={releaseNotesMarkdownComponents}
                                      >
                                        {notes}
                                      </ReactMarkdown>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {releasesHasMore && (
                      <button
                        type="button"
                        onClick={handleLoadMoreReleases}
                        disabled={releasesLoading}
                        className="text-sm text-accent hover:underline disabled:opacity-50"
                      >
                        {releasesLoading ? 'Loading…' : 'Load more'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'mcp' && isDesktop && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-base font-medium text-fg mb-1">Connect an AI agent (MCP)</h3>
                  <p className="text-sm text-muted">
                    Copy a ready-to-paste config or command for your AI agent. No API key needed — keep OwlPost
                    open so the env bridge can supply environment values.
                  </p>
                </div>

                {mcpLoading && (
                  <div className="text-sm text-muted">Loading MCP setup…</div>
                )}

                {!mcpLoading && mcpSetup && !mcpSetup.sidecarAvailable && (
                  <div className="flex gap-3 p-4 rounded-lg border border-warning/30 bg-warning/10 text-sm text-fg">
                    <AlertCircle className="h-5 w-5 text-warning-fg flex-shrink-0 mt-0.5" />
                    <div>
                      <p className="font-medium">Sidecar unavailable</p>
                      <p className="text-muted mt-1">{mcpSetup.errorMessage}</p>
                    </div>
                  </div>
                )}

                {!mcpLoading && mcpSetup?.sidecarAvailable && selectedMcpClient && (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <label htmlFor="mcp-client-select" className="text-sm font-medium text-fg">
                        Agent
                      </label>
                      <select
                        id="mcp-client-select"
                        value={mcpPreviewTarget}
                        onChange={(e) => {
                          setMcpPreviewTarget(e.target.value as McpClientId);
                          setCopiedMcpPreview(false);
                        }}
                        className="flex-1 max-w-md text-sm rounded-md border border-border bg-card text-fg px-3 py-2"
                      >
                        {mcpSetup.clients.map((client) => (
                          <option key={client.id} value={client.id}>
                            {client.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <ol className="list-decimal list-inside space-y-2 text-sm text-muted">
                      <li>
                        {selectedMcpClient.copyKind === 'shell'
                          ? 'Copy the command below.'
                          : 'Copy the config below.'}
                      </li>
                      <li>
                        {selectedMcpClient.copyKind === 'shell' ? (
                          <>
                            Run it in your terminal (writes to{' '}
                            <span className="font-mono text-xs text-fg">{selectedMcpClient.configPath}</span>
                            ).
                          </>
                        ) : (
                          <>
                            Paste into{' '}
                            <span className="font-mono text-xs text-fg">{selectedMcpClient.configPath}</span>
                            {' '}({selectedMcpClient.label}).
                          </>
                        )}
                      </li>
                      <li>{selectedMcpClient.reloadHint}.</li>
                    </ol>

                    <div>
                      {selectedMcpClient.mergeObjectKey && (
                        <div className="flex gap-3 p-3 rounded-lg border border-warning/30 bg-warning/10 text-sm text-fg mb-2">
                          <AlertCircle className="h-4 w-4 text-warning-fg flex-shrink-0 mt-0.5" />
                          <p>
                            Already have other MCP servers? Merge the{' '}
                            <span className="font-mono text-xs">owlpost</span> entry into your existing{' '}
                            <span className="font-mono text-xs">{selectedMcpClient.mergeObjectKey}</span> object — don&apos;t replace the whole
                            file.
                          </p>
                        </div>
                      )}
                      <div className="relative rounded-lg border border-border bg-card">
                        <button
                          type="button"
                          onClick={() => void copyMcpConfig()}
                          className="absolute top-2 right-2 z-10 p-1.5 rounded-md border border-border bg-bg/90 text-muted hover:text-fg hover:bg-accent/10 transition-colors"
                          aria-label={selectedMcpClient.copyKind === 'shell' ? 'Copy MCP command' : 'Copy MCP config'}
                          title={copiedMcpPreview ? 'Copied!' : selectedMcpClient.copyKind === 'shell' ? 'Copy command' : 'Copy config'}
                        >
                          {copiedMcpPreview ? (
                            <Check className="h-3.5 w-3.5 text-success-fg" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <pre className="p-4 pr-10 text-xs text-fg overflow-x-auto max-h-64 overflow-y-auto whitespace-pre-wrap break-all">
                          {selectedMcpClient.copyText}
                        </pre>
                      </div>
                    </div>

                    <div className="text-xs text-muted space-y-1">
                      <p>
                        Workspace: <span className="font-mono text-fg">{mcpSetup.owlPostHome}</span>
                      </p>
                      {mcpSetup.sidecarPath && (
                        <p>
                          Sidecar: <span className="font-mono text-fg break-all">{mcpSetup.sidecarPath}</span>
                        </p>
                      )}
                    </div>
                  </>
                )}

                <div>
                  <button
                    type="button"
                    onClick={openMcpDocs}
                    className="inline-flex items-center gap-2 text-sm text-accent hover:underline"
                  >
                    MCP documentation
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'cli' && isDesktop && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-base font-medium text-fg mb-1">Install the owlpost command</h3>
                  <p className="text-sm text-muted">
                    Optionally add <span className="font-mono text-xs text-fg">owlpost</span> to your
                    PATH so you can validate and replay fixtures from a terminal, even when this app
                    is closed.
                  </p>
                </div>

                {cliLoading && (
                  <div className="text-sm text-muted">Loading CLI status…</div>
                )}

                {!cliLoading && cliError && (
                  <div className="flex gap-3 p-4 rounded-lg border border-danger/30 bg-danger/10 text-sm text-fg">
                    <AlertCircle className="h-5 w-5 text-danger-fg flex-shrink-0 mt-0.5" />
                    <p>{cliError}</p>
                  </div>
                )}

                {!cliLoading && cliStatus && (
                  <>
                    <div className="p-4 rounded-lg border border-border bg-card space-y-2">
                      <div className="flex items-center gap-2">
                        {cliStatus.state === 'installed' && (
                          <Check className="h-4 w-4 text-success-fg" />
                        )}
                        {(cliStatus.state === 'conflict' ||
                          cliStatus.state === 'unavailable' ||
                          cliStatus.state === 'unstable_location') && (
                          <AlertCircle className="h-4 w-4 text-danger-fg" />
                        )}
                        {(cliStatus.state === 'needs_repair' || cliStatus.state === 'outdated') && (
                          <AlertCircle className="h-4 w-4 text-warning-fg" />
                        )}
                        <span className="text-sm font-medium text-fg">
                          {cliStatus.state === 'not_installed' && 'Not installed'}
                          {cliStatus.state === 'installed' && 'Installed'}
                          {cliStatus.state === 'needs_repair' && 'Needs repair'}
                          {cliStatus.state === 'outdated' && 'Update available'}
                          {cliStatus.state === 'conflict' && 'Another owlpost is in the way'}
                          {cliStatus.state === 'unavailable' && 'Bundled CLI missing'}
                          {cliStatus.state === 'unstable_location' && 'Copy OwlPost to Applications first'}
                        </span>
                      </div>
                      <p className="text-sm text-muted">{cliStatus.message}</p>
                      {cliStatus.installedPath && (
                        <p className="text-xs text-muted">
                          Path: <span className="font-mono text-fg break-all">{cliStatus.installedPath}</span>
                        </p>
                      )}
                      {cliStatus.conflictPath && (
                        <p className="text-xs text-muted">
                          Conflict: <span className="font-mono text-fg break-all">{cliStatus.conflictPath}</span>
                        </p>
                      )}
                      {cliStatus.pathHint && (
                        <pre className="mt-2 p-3 rounded-md border border-border bg-bg text-xs text-fg overflow-x-auto">
                          {cliStatus.pathHint}
                        </pre>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {cliStatus.canInstall && (
                        <button
                          type="button"
                          disabled={cliBusy}
                          onClick={() => void runCliAction('install')}
                          className="px-panel py-row text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 disabled:opacity-50 transition-colors"
                        >
                          {cliBusy ? 'Installing…' : 'Install owlpost command'}
                        </button>
                      )}
                      {cliStatus.canRepair && (
                        <button
                          type="button"
                          disabled={cliBusy}
                          onClick={() => void runCliAction('repair')}
                          className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium rounded-md border border-border hover:bg-accent/5 disabled:opacity-50 transition-colors"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${cliBusy ? 'animate-spin' : ''}`} />
                          Repair
                        </button>
                      )}
                      {cliStatus.canUninstall && (
                        <button
                          type="button"
                          disabled={cliBusy}
                          onClick={() => void runCliAction('uninstall')}
                          className="px-3 py-1.5 text-sm font-medium rounded-md border border-border hover:bg-accent/5 disabled:opacity-50 transition-colors"
                        >
                          Uninstall
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {activeTab === 'about' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-base font-medium text-fg mb-1">About Owlpost</h3>
                  <p className="text-sm text-muted mb-6">
                    Owlpost is a powerful Protobuf API client that makes it easy to test and interact with your APIs.
                  </p>
                </div>

                {/* App Information */}
                <div className="space-y-4">
                  {currentVersion && (
                    <div className="p-4 rounded-lg border border-border bg-card">
                      <div className="flex items-baseline gap-3">
                        <span className="text-lg font-semibold text-fg">
                          Owlpost {currentVersion}
                        </span>
                        <span className="text-xs text-muted">Desktop App</span>
                      </div>
                    </div>
                  )}

                  {/* Links Section */}
                  <div className="space-y-3">
                    <h4 className="text-sm font-medium text-fg">Resources</h4>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => openExternal(`${appUrlBase || 'https://owlpostapp.com'}/`)}
                        className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border hover:bg-accent/5 hover:border-accent/50 transition-colors group"
                      >
                        <span className="text-sm text-fg">Website</span>
                        <ExternalLink className="h-4 w-4 text-muted group-hover:text-accent" />
                      </button>

                      <button
                        type="button"
                        onClick={() => openExternal(`${appUrlBase || 'https://owlpostapp.com'}/docs`)}
                        className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border hover:bg-accent/5 hover:border-accent/50 transition-colors group"
                      >
                        <span className="text-sm text-fg">Documentation</span>
                        <ExternalLink className="h-4 w-4 text-muted group-hover:text-accent" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          navigate('/support');
                        }}
                        className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border hover:bg-accent/5 hover:border-accent/50 transition-colors group"
                      >
                        <span className="text-sm text-fg">Help Center</span>
                        <ExternalLink className="h-4 w-4 text-muted group-hover:text-accent" />
                      </button>
                    </div>
                  </div>

                  {/* Legal Links */}
                  <div className="pt-4 border-t border-border space-y-3">
                    <h4 className="text-sm font-medium text-fg">Legal</h4>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => openExternal(`${appUrlBase || 'https://owlpostapp.com'}/privacy`)}
                        className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border hover:bg-accent/5 hover:border-accent/50 transition-colors group"
                      >
                        <span className="text-sm text-fg">Privacy Policy</span>
                        <ExternalLink className="h-4 w-4 text-muted group-hover:text-accent" />
                      </button>

                      <button
                        type="button"
                        onClick={() => openExternal(`${appUrlBase || 'https://owlpostapp.com'}/terms`)}
                        className="flex items-center gap-2 px-3 py-2 rounded-lg border border-border hover:bg-accent/5 hover:border-accent/50 transition-colors group"
                      >
                        <span className="text-sm text-fg">Terms & Conditions</span>
                        <ExternalLink className="h-4 w-4 text-muted group-hover:text-accent" />
                      </button>
                    </div>
                  </div>

                  {/* Support Contact */}
                  <div className="pt-4 border-t border-border">
                    <h4 className="text-sm font-medium text-fg mb-2">Support</h4>
                    <p className="text-xs text-muted mb-3">
                      Need help? Have questions or feedback?
                    </p>
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => openExternal('mailto:owlpostapp@gmail.com')}
                        className="flex items-center gap-2 text-sm text-accent hover:underline"
                      >
                        <span>owlpostapp@gmail.com</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </main>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-border flex-shrink-0 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-panel py-row text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
