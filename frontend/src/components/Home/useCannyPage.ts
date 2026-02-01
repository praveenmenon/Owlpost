import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getApiBase, getCannyBoardToken } from '../../lib/config';
import { getCannySSOToken } from '../../lib/api';
import { getStoredTheme, isDarkLikeTheme, resolveTheme } from '../../lib/theme';
import { crossFetch } from '../../platform/transport';

type CannyTabType = 'bug' | 'feature' | 'contact';

const CANNY_TABS: Array<{ id: CannyTabType; label: string }> = [
  { id: 'bug', label: 'Report Bug' },
  { id: 'feature', label: 'Feature Request' },
  { id: 'contact', label: 'General Contact' },
];

type CannyPageBasePath = '/contact' | '/support';

export interface UseCannyPageResult {
  loading: boolean;
  ssoToken: string | undefined;
  widgetTheme: 'light' | 'dark';
  activeTab: CannyTabType;
  handleTabChange: (tab: CannyTabType) => void;
  boardToken: string;
  tabs: typeof CANNY_TABS;
}

/**
 * Shared hook for Canny feedback pages (Contact and Support).
 * Handles auth checking, SSO token fetching, theme detection, tab state, and board token selection.
 */
export function useCannyPage(basePath: CannyPageBasePath): UseCannyPageResult {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<CannyTabType>('bug');
  const [ssoToken, setSsoToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [widgetTheme, setWidgetTheme] = useState<'light' | 'dark'>('light');
  const currentUserIdRef = useRef<string | null>(null);
  const ssoTokenRef = useRef<string | undefined>(undefined);
  ssoTokenRef.current = ssoToken;

  // Check authentication status and track user changes for Canny SSO.
  // Runs once on mount, on dh:session-changed (desktop), and when tab becomes visible (visibilitychange).
  useEffect(() => {
    let mounted = true;

    const checkAuth = async () => {
      try {
        const base = getApiBase();
        const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
        const data = await resp.json() as { authenticated: boolean; user?: { sub?: string } };
        if (!mounted) return;

        const userId = data.authenticated && data.user?.sub ? data.user.sub : null;
        const userChanged = userId !== currentUserIdRef.current;
        const currentToken = ssoTokenRef.current;

        if (userChanged && mounted) {
          setSsoToken(undefined);
          ssoTokenRef.current = undefined;
          currentUserIdRef.current = userId;
        }

        if (data.authenticated && userId && mounted) {
          if (!currentToken || userChanged) {
            try {
              const token = await getCannySSOToken();
              if (mounted) {
                setSsoToken(token);
                ssoTokenRef.current = token;
                currentUserIdRef.current = userId;
              }
            } catch (error) {
              console.error('Failed to fetch Canny SSO token:', error);
            }
          }
        } else if (!data.authenticated && mounted) {
          setSsoToken(undefined);
          ssoTokenRef.current = undefined;
          currentUserIdRef.current = null;
        }
      } catch {
        // Continue without authentication
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };

    checkAuth();

    // Desktop: react to session changes (e.g. OAuth callback or cookie sync)
    const handleSessionChanged = () => {
      checkAuth();
    };
    let didRegisterIpc = false;
    if (typeof window !== 'undefined' && window.dh?.platform === 'desktop' && window.electron?.ipcRenderer) {
      const ipc = window.electron.ipcRenderer;
      // @ts-ignore - electron IPC not in DOM types
      ipc.on('dh:session-changed', handleSessionChanged);
      didRegisterIpc = true;
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkAuth();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      mounted = false;
      if (didRegisterIpc && typeof window !== 'undefined' && window.electron?.ipcRenderer) {
        const ipc = window.electron.ipcRenderer;
        // @ts-ignore - electron IPC not in DOM types
        ipc.removeListener('dh:session-changed', handleSessionChanged);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  // Determine theme for Canny widget using shared theme utilities
  useEffect(() => {
    const updateTheme = () => {
      const stored = getStoredTheme();
      const resolved = resolveTheme(stored ?? 'dark');
      setWidgetTheme(isDarkLikeTheme(resolved) ? 'dark' : 'light');
    };
    updateTheme();
    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemThemeChange = () => updateTheme();
    mediaQuery.addEventListener('change', handleSystemThemeChange);
    return () => {
      observer.disconnect();
      mediaQuery.removeEventListener('change', handleSystemThemeChange);
    };
  }, []);

  // Parse URL parameters to set active tab
  useEffect(() => {
    const typeParam = searchParams.get('type');
    if (typeParam === 'bug' || typeParam === 'feature' || typeParam === 'contact') {
      setActiveTab(typeParam);
    }
  }, [searchParams]);

  const boardToken = useMemo(() => {
    switch (activeTab) {
      case 'bug':
        return getCannyBoardToken('bugs');
      case 'feature':
        return getCannyBoardToken('features');
      case 'contact':
        return getCannyBoardToken('contact') || getCannyBoardToken('bugs');
      default:
        return getCannyBoardToken('bugs');
    }
  }, [activeTab]);

  const handleTabChange = (tab: CannyTabType) => {
    setActiveTab(tab);
    const newSearchParams = new URLSearchParams(searchParams);
    newSearchParams.set('type', tab);
    navigate(`${basePath}?${newSearchParams.toString()}`, { replace: true });
  };

  return {
    loading,
    ssoToken,
    widgetTheme,
    activeTab,
    handleTabChange,
    boardToken,
    tabs: CANNY_TABS,
  };
}
