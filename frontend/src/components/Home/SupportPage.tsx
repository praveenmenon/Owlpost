import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CannyWidget } from './ContactPage/CannyWidget';
import { getCannyBoardToken } from '../../lib/config';
import { getCannySSOToken } from '../../lib/api';
import { getStoredTheme } from '../../lib/theme';
import { cn } from '../../lib/cn';
import { crossFetch } from '../../platform/transport';

type TabType = 'bug' | 'feature' | 'contact';

export const SupportPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const mainRef = useRef<HTMLElement | null>(null);
  const [activeTab, setActiveTab] = useState<TabType>('bug');
  const [ssoToken, setSsoToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [widgetTheme, setWidgetTheme] = useState<'light' | 'dark'>('light');
  const currentUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  }, []);


  // Check authentication status and track user changes for Canny SSO
  useEffect(() => {
    let mounted = true;
    const checkAuth = async () => {
      try {
        const { getApiBase } = await import('../../lib/config');
        const base = getApiBase();
        const resp = await crossFetch(`${base}/me`, { credentials: 'include' });
        const data = await resp.json() as { authenticated: boolean; user?: any };
        
        if (!mounted) return;
        
        const userId = data.authenticated && data.user?.sub ? data.user.sub : null;
        const userChanged = userId !== currentUserIdRef.current;
        
        if (userChanged && mounted) {
          setSsoToken(undefined);
          currentUserIdRef.current = userId;
        }
        
        if (data.authenticated && userId && mounted) {
          if (!ssoToken || userChanged) {
            try {
              const token = await getCannySSOToken();
              if (mounted) {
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
            }
          }
        } else if (!data.authenticated && mounted) {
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
    
    let interval: ReturnType<typeof setInterval> | null = null;
    if (currentUserIdRef.current !== null) {
      interval = setInterval(checkAuth, 10000);
    }
    
    return () => {
      mounted = false;
      if (interval) {
        clearInterval(interval);
      }
    };
  }, [ssoToken]);

  // Determine theme for Canny widget
  useEffect(() => {
    const updateTheme = () => {
      const stored = getStoredTheme();
      const theme = stored ?? 'dark';
      
      const isDark = theme === 'dark' || theme === 'sky-ember' || 
                     (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      
      setWidgetTheme(isDark ? 'dark' : 'light');
    };
    
    updateTheme();
    
    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class']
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

  // Get board token for active tab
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

  const handleTabChange = (tab: TabType) => {
    setActiveTab(tab);
    const newSearchParams = new URLSearchParams(searchParams);
    newSearchParams.set('type', tab);
    navigate(`/support?${newSearchParams.toString()}`, { replace: true });
  };

  const tabs: Array<{ id: TabType; label: string }> = [
    { id: 'bug', label: 'Report Bug' },
    { id: 'feature', label: 'Feature Request' },
    { id: 'contact', label: 'General Contact' },
  ];

  const faqs = useMemo(
    () =>
      [
        {
          q: "I can't log in / I'm stuck on the login screen.",
          a: 'Try restarting the app. If you are on Desktop, ensure you are online and your system clock is correct. If the problem persists, report an issue and include what you see on the login screen.',
        },
        {
          q: 'My .proto upload fails or imports are missing.',
          a: 'Make sure you upload all dependent .proto files together (or register them globally first). Use the dependency check panel in the Proto Registry to see missing imports.',
        },
        {
          q: "I don't see message types in dropdowns.",
          a: 'Confirm your protos are registered in the correct scope (Global vs Collection). Then reopen the request or reselect the collection to refresh message types.',
        },
        {
          q: 'Why does GET/HEAD clear my request body?',
          a: 'GET and HEAD requests typically do not have bodies. Owlpost keeps behavior consistent with common HTTP clients.',
        },
        {
          q: 'My variables are not resolving.',
          a: 'Check the Variables Preview panel. Variables resolve in this order: Environment variables, then Collection variables, then fallbacks.',
        },
        {
          q: 'The desktop app says it is up to date, but I expected an update.',
          a: 'Updates can take a few minutes to propagate. Try again later. If it continues, report an issue and include your current version.',
        },
      ] as const,
    []
  );

  return (
    <div className="h-screen min-h-0 bg-bg text-fg flex flex-col">
      <header data-support-header="1" className="border-b border-border bg-bg flex-shrink-0">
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

      <main ref={mainRef} className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto max-w-[1200px] px-8 py-12">
          <h1 className="text-3xl md:text-5xl font-bold mb-3">Support</h1>
          <p className="text-base md:text-lg text-muted mb-10">
            Quick answers, troubleshooting tips, and a fast path to report issues.
          </p>

          <section className="mb-14">
            <h2 className="text-2xl font-semibold mb-4">FAQ</h2>
            <div className="space-y-3">
              {faqs.map((f) => (
                <details key={f.q} className="card p-4">
                  <summary className="cursor-pointer font-medium text-fg">{f.q}</summary>
                  <div className="pt-2 text-sm text-muted">{f.a}</div>
                </details>
              ))}
            </div>
          </section>

          <section className="mb-14">
            <h2 className="text-2xl font-semibold mb-4">Contact & Feedback</h2>
            <p className="text-base md:text-lg text-muted mb-6">
              Share your feedback, report bugs, or request new features. Your input helps us make OwlPost better.
            </p>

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
                    basePath={null as any}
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
          </section>
        </div>
      </main>

      <footer className="border-t border-border bg-bg flex-shrink-0">
        <div className="mx-auto max-w-[1200px] px-8 py-6 text-xs text-muted">Support • Owlpost</div>
      </footer>
    </div>
  );
};


