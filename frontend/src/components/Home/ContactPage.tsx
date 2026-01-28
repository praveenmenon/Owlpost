import React, { useEffect, useMemo, useState, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CannyWidget } from './ContactPage/CannyWidget';
import { getCannyBoardToken, getCannyBasePath } from '../../lib/config';
import { getCannySSOToken } from '../../lib/api';
import { getStoredTheme } from '../../lib/theme';
import { cn } from '../../lib/cn';
import { crossFetch } from '../../platform/transport';

type TabType = 'bug' | 'feature' | 'contact';

export const ContactPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<TabType>('bug');
  const [ssoToken, setSsoToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [widgetTheme, setWidgetTheme] = useState<'light' | 'dark'>('light');
  const currentUserIdRef = useRef<string | null>(null);

  // Check authentication status and track user changes
  useEffect(() => {
    let mounted = true;
    const checkAuth = async () => {
      try {
        const { getApiBase } = await import('../../lib/config');
        const base = getApiBase();
        const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
        const data = await resp.json() as { authenticated: boolean; user?: any };
        
        if (!mounted) return;
        
        // Extract user ID to detect user changes
        const userId = data.authenticated && data.user?.sub ? data.user.sub : null;
        const userEmail = data.authenticated && data.user?.email ? data.user.email : null;
        const userName = data.authenticated && data.user?.name ? data.user.name : null;
        
        // Check if user changed
        const userChanged = userId !== currentUserIdRef.current;
        
        // If user changed, clear old SSO token
        if (userChanged && mounted) {
          setSsoToken(undefined);
          currentUserIdRef.current = userId;
        }
        
        // If authenticated, fetch SSO token (only if no token exists or user changed)
        if (data.authenticated && userId && mounted) {
          if (!ssoToken || userChanged) {
            try {
              const token = await getCannySSOToken();
              if (mounted) {
                // Verify user hasn't changed during async fetch
                const { getApiBase: getApiBaseCheck } = await import('../../lib/config');
                const baseCheck = getApiBaseCheck();
                const respCheck = await crossFetch(`${baseCheck}/me`, { credentials: 'include' });
                const dataCheck = await respCheck.json() as { authenticated: boolean; user?: any };
                const userIdCheck = dataCheck.authenticated && dataCheck.user?.sub ? dataCheck.user.sub : null;
                
                if (userIdCheck === userId) {
                  setSsoToken(token);
                  currentUserIdRef.current = userId;
                }
              }
            } catch (error) {
              console.error('Failed to fetch Canny SSO token:', error);
              // Continue without SSO token - widget should still work if board is public
            }
          }
        } else if (!data.authenticated && mounted) {
          // User logged out
          setSsoToken(undefined);
          currentUserIdRef.current = null;
        }
      } catch (error) {
        // Continue without authentication
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };
    
    checkAuth();
    
    // Re-check authentication periodically to detect user changes (only if authenticated)
    let interval: NodeJS.Timeout | null = null;
    if (currentUserIdRef.current !== null) {
      interval = setInterval(checkAuth, 10000); // Check every 10 seconds if user is logged in
    }
    
    return () => {
      mounted = false;
      if (interval) {
        clearInterval(interval);
      }
    };
  }, [ssoToken]); // Re-run when token changes (to refresh if needed)

  // Determine theme for Canny widget
  useEffect(() => {
    const updateTheme = () => {
      const stored = getStoredTheme();
      const theme = stored ?? 'dark';
      
      // Check if theme is dark-like
      const isDark = theme === 'dark' || theme === 'sky-ember' || 
                     (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      
      setWidgetTheme(isDark ? 'dark' : 'light');
    };
    
    updateTheme();
    
    // Listen for theme changes
    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class']
    });
    
    // Also listen for system theme changes if using system theme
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

  // Get board token for active tab
  const boardToken = useMemo(() => {
    switch (activeTab) {
      case 'bug':
        return getCannyBoardToken('bugs');
      case 'feature':
        return getCannyBoardToken('features');
      case 'contact':
        return getCannyBoardToken('contact') || getCannyBoardToken('bugs'); // Fallback to bugs if contact not configured
      default:
        return getCannyBoardToken('bugs');
    }
  }, [activeTab]);

  const handleTabChange = (tab: TabType) => {
    setActiveTab(tab);
    // Update URL without navigation
    const newSearchParams = new URLSearchParams(searchParams);
    newSearchParams.set('type', tab);
    navigate(`/contact?${newSearchParams.toString()}`, { replace: true });
  };

  const tabs: Array<{ id: TabType; label: string }> = [
    { id: 'bug', label: 'Report Bug' },
    { id: 'feature', label: 'Feature Request' },
    { id: 'contact', label: 'General Contact' },
  ];

  return (
    <div className="h-screen min-h-0 bg-bg text-fg flex flex-col">
      <header className="border-b border-border bg-bg flex-shrink-0">
        <div className="mx-auto max-w-[1200px] px-8 py-4 flex items-center justify-between">
          <Link
            to="/home"
            onClick={(e) => {
              if (window.dh?.platform === 'desktop') {
                e.preventDefault();
                navigate('/app');
              }
            }}
            aria-label="Owlpost"
            className="flex items-center"
          >
            <img
              src="/assets/datahopper_logo/owlpost_logo_256x256.png"
              srcSet={[
                '/assets/datahopper_logo/owlpost_logo_128x128.png 128w',
                '/assets/datahopper_logo/owlpost_logo_256x256.png 256w',
                '/assets/datahopper_logo/owlpost_logo_512x512.png 512w',
                '/assets/datahopper_logo/owlpost_logo_1024x1024.png 1024w',
              ].join(', ')}
              sizes="48px"
              alt=""
              className="h-12 w-12"
            />
          </Link>

          {window.dh?.platform === 'desktop' && (
            <button
              type="button"
              onClick={() => {
                navigate('/app');
              }}
              className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-md bg-accent text-accent-contrast hover:bg-accent/90 transition-colors"
            >
              Back to app
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto max-w-[1200px] px-8 py-12">
          {/* Hero Section */}
          <div className="mb-8">
            <h1 className="text-3xl md:text-5xl font-bold mb-3">Contact & Feedback</h1>
            <p className="text-base md:text-lg text-muted mb-6">
              Share your feedback, report bugs, or request new features. Your input helps us make OwlPost better.
            </p>
          </div>

          {/* Tab Navigation */}
          <div className="mb-6 flex flex-wrap gap-2 border-b border-border">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabChange(tab.id)}
                className={cn(
                  'px-4 py-2 text-sm font-medium rounded-t-md transition-colors focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none',
                  activeTab === tab.id
                    ? 'bg-card text-fg border-b-2 border-accent'
                    : 'text-muted hover:text-fg hover:bg-card/50'
                )}
                aria-selected={activeTab === tab.id}
                role="tab"
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Canny Widget Container */}
          <div className="card p-0 overflow-hidden min-h-[600px]">
            {loading ? (
              <div className="flex items-center justify-center min-h-[600px]">
                <div className="text-center">
                  <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-accent mx-auto mb-4"></div>
                  <p className="text-muted">Loading feedback board...</p>
                </div>
              </div>
            ) : boardToken ? (
              <div className="pt-6" style={{ backgroundColor: widgetTheme === 'dark' ? '#121212' : '#ffffff' }}>
                <CannyWidget
                  boardToken={boardToken}
                  basePath={null}
                  theme={widgetTheme}
                  ssoToken={ssoToken}
                />
              </div>
            ) : (
              <div className="flex items-center justify-center min-h-[600px] p-8">
                <div className="text-center">
                  <p className="text-muted mb-4">
                    Feedback board is not configured. Please contact support.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      <footer className="border-t border-border bg-bg flex-shrink-0">
        <div className="mx-auto max-w-[1200px] px-8 py-6 text-xs text-muted">Contact • Owlpost</div>
      </footer>
    </div>
  );
};
