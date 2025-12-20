 import React, { useEffect } from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from 'react-query'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import App from './App.tsx'
import './index.css'
import { initThemeEarly, setTheme } from './lib/theme'
import { ProfilePage } from './components/ProfilePage'
import { Home } from './components/Home/Home'
import { DesktopHome } from './components/DesktopHome'
import { DemoPage } from './components/Home/DemoPage'
import { DocsPage } from './components/Home/DocsPage'
import { PrivacyPage } from './components/Home/PrivacyPage'
import { TermsPage } from './components/Home/TermsPage'
import { RoadmapPage } from './components/Home/RoadmapPage'
import { DownloadPage } from './components/Home/DownloadPage'
import LoginRedirect from './components/LoginRedirect'
import { createRoot as createRootBadge } from "react-dom/client";
import TransportBadge from "./components/TransportBadge";
import { RouteChangeTracker } from './RouteChangeTracker';
import { initializeGA4 } from './analytics';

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
  // Detect if running in Electron desktop app
  const isDesktop = window.navigator.userAgent.includes('Electron');

  useEffect(() => {
    // Force dark theme for landing pages
    setTheme('dark')
    
    // Initialize Google Analytics 4
    initializeGA4()
  }, [])

  return (
    <BrowserRouter>
      <RouteChangeTracker />
      <Routes>
        <Route path="/" element={<Navigate to="/home" replace />} />
        <Route path="/home" element={isDesktop ? <DesktopHome /> : <Home />} />
        <Route path="/demo" element={<DemoPage />} />
        <Route path="/docs" element={<DocsPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/roadmap" element={<RoadmapPage />} />
        <Route path="/download" element={<DownloadPage />} />
        <Route path="/download/:platform" element={<DownloadPage />} />
        <Route path="/app" element={<App />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/login" element={<LoginRedirect />} />
        {/* Fallback to app for any unmatched routes */}
        <Route path="*" element={<App />} />
      </Routes>
    </BrowserRouter>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RootRouter />
    </QueryClientProvider>
  </React.StrictMode>,
)

// Mount transport badge in its own root (non-invasive)
const dhBadgeEl = document.createElement("div");
document.body.appendChild(dhBadgeEl);
createRootBadge(dhBadgeEl).render(<TransportBadge />);