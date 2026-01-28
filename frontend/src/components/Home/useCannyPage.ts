import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getCannyBoardToken } from '../../lib/config';
import { getCannySSOToken } from '../../lib/api';
import { getStoredTheme } from '../../lib/theme';
import { crossFetch } from '../../platform/transport';

export type CannyTabType = 'bug' | 'feature' | 'contact';

const CANNY_TABS: Array<{ id: CannyTabType; label: string }> = [
  { id: 'bug', label: 'Report Bug' },
  { id: 'feature', label: 'Feature Request' },
  { id: 'contact', label: 'General Contact' },
];

export type CannyPageBasePath = '/contact' | '/support';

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
  // Effect runs once on mount so the interval is not cleared when ssoToken state updates.
  useEffect(() => {
    let mounted = true;
    let interval: ReturnType<typeof setInterval> | null = null;

    const checkAuth = async () => {
      try {
        const { getApiBase } = await import('../../lib/config');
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
                const { getApiBase: getApiBaseCheck } = await import('../../lib/config');
                const baseCheck = getApiBaseCheck();
                const respCheck = await crossFetch(`${baseCheck}/me`, { credentials: 'include' });
                const dataCheck = await respCheck.json() as { authenticated: boolean; user?: { sub?: string } };
                const userIdCheck = dataCheck.authenticated && dataCheck.user?.sub ? dataCheck.user.sub : null;
                if (userIdCheck === userId) {
                  setSsoToken(token);
                  ssoTokenRef.current = token;
                  currentUserIdRef.current = userId;
                }
              }
            } catch (error) {
              console.error('Failed to fetch Canny SSO token:', error);
            }
          }
          if (mounted && !interval) {
            interval = setInterval(checkAuth, 10000);
          }
        } else if (!data.authenticated && mounted) {
          if (interval) {
            clearInterval(interval);
            interval = null;
          }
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
    return () => {
      mounted = false;
      if (interval) clearInterval(interval);
    };
  }, []);

  // Determine theme for Canny widget
  useEffect(() => {
    const updateTheme = () => {
      const stored = getStoredTheme();
      const theme = stored ?? 'dark';
      const isDark =
        theme === 'dark' ||
        theme === 'sky-ember' ||
        (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      setWidgetTheme(isDark ? 'dark' : 'light');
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
