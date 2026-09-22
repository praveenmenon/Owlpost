 import React, { useEffect } from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from 'react-query'
import { HelmetProvider } from 'react-helmet-async'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import App from './App.tsx'
import './index.css'
import { initThemeEarly, migrateThemeToDesktopSettings, applyTheme, getStoredTheme, setTheme, type ThemeMode } from './lib/theme'
import { isMarketingPath, initMarketingTheme } from './lib/marketingTheme'
import { syncLocalExecFromDesktop } from './lib/config'
import { Home } from './components/Home/Home'
import { HomeWebRedirect } from './components/HomeWebRedirect'
import { DesktopHome } from './components/DesktopHome'
import { DemoPage } from './components/Home/DemoPage'
import { DocsPage } from './components/Home/DocsPage'
import { PrivacyPage } from './components/Home/PrivacyPage'
import { TermsPage } from './components/Home/TermsPage'
import { RoadmapPage } from './components/Home/RoadmapPage'
import { FeaturesPage } from './components/Home/FeaturesPage'
import { DownloadPage } from './components/Home/DownloadPage'
import { SupportPage } from './components/Home/SupportPage'
import { PageErrorBoundary } from './components/PageErrorBoundary'
import { ContactPage } from './components/Home/ContactPage'
import { MarketingThemeSync } from './components/Home/MarketingThemeSync'
import LoginRedirect from './components/LoginRedirect'
import { SEO } from './components/SEO'
import { createRoot as createRootBadge } from "react-dom/client";
import TransportBadge from "./components/TransportBadge";
import { RouteChangeTracker } from './RouteChangeTracker';
import { initializeGA4, trackEvent, bootstrapWebsiteAnalytics } from './analytics';

// Apply theme on startup (system-aware)
initThemeEarly()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

// eslint-disable-next-line react-refresh/only-export-components
const RootRouter: React.FC = () => {
  // Detect if running in Electron desktop app.
  // We cannot rely on userAgent containing "Electron" because the desktop app
  // intentionally sets a Chrome UA for OAuth compatibility.
  const isDesktop = Boolean((window as any).dh?.platform === 'desktop');

  useEffect(() => {
    const onMarketing = isMarketingPath(window.location.pathname);

    if (!isDesktop) {
      if (onMarketing) {
        initMarketingTheme();
      } else {
        applyTheme(getStoredTheme() ?? 'dark');
      }
    } else if (onMarketing) {
      initMarketingTheme();
    } else if (window.dh?.getThemePreference) {
      void migrateThemeToDesktopSettings();
      window.dh.getThemePreference().then((mainTheme: string) => {
        const valid: string[] = ['light', 'dark', 'system', 'sky-sand', 'sky-ember'];
        if (mainTheme && valid.includes(mainTheme)) {
          const stored = getStoredTheme();
          if (stored !== mainTheme) setTheme(mainTheme as ThemeMode);
        }
      }).catch(() => {});
    }
    if (isDesktop) {
      syncLocalExecFromDesktop();
    }
    // Initialize GA4 for both web and desktop (prod only — controlled by
    // measurement ID presence at build time, plus user opt-out check).
    initializeGA4();
    if (!isDesktop) {
      bootstrapWebsiteAnalytics();
    }

    if (isDesktop) {
      // Listen for analytics events pushed from Electron main process via IPC
      if (window.dh?.onTrackEvent) {
        window.dh.onTrackEvent((eventName: string, params: Record<string, any>) => {
          trackEvent(eventName, params);
        });
      }
    }

    return () => {
      if (isDesktop && window.dh?.removeTrackEventListener) {
        window.dh.removeTrackEventListener();
      }
    };
  }, [])

  return (
    <BrowserRouter>
      <RouteChangeTracker />
      <MarketingThemeSync />
      <Routes>
        <Route path="/" element={isDesktop ? <Navigate to="/home" replace /> : <Home />} />
        <Route path="/home" element={isDesktop ? <><SEO title="Sign in - Owlpost" description="Sign in to Owlpost or continue locally without an account." path="/home" noindex /><DesktopHome /></> : <HomeWebRedirect />} />
        <Route path="/features" element={<FeaturesPage />} />
        <Route path="/demo" element={<DemoPage />} />
        <Route path="/docs" element={<DocsPage />} />
        <Route path="/support" element={<PageErrorBoundary backLabel="Back to app" backPath="/app"><SupportPage /></PageErrorBoundary>} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/roadmap" element={<RoadmapPage />} />
        <Route path="/download" element={<DownloadPage />} />
        <Route path="/download/:platform" element={<DownloadPage />} />
        <Route path="/app" element={<><SEO title="Owlpost App" description="Owlpost application." path="/app" noindex /><App /></>} />
        <Route path="/profile" element={<><SEO title="Owlpost App" description="Owlpost application." path="/profile" noindex /><App /></>} />
        <Route path="/login" element={<><SEO title="Owlpost App" description="Owlpost application." path="/login" noindex /><LoginRedirect /></>} />
        {/* Fallback to home for any unmatched routes */}
        <Route path="*" element={<Navigate to={isDesktop ? '/app' : '/'} replace />} />
      </Routes>
    </BrowserRouter>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <RootRouter />
      </QueryClientProvider>
    </HelmetProvider>
  </React.StrictMode>,
)

// Mount transport badge in its own root (non-invasive)
const dhBadgeEl = document.createElement("div");
document.body.appendChild(dhBadgeEl);
createRootBadge(dhBadgeEl).render(<TransportBadge />);