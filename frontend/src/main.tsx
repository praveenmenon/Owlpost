import React, { useEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from 'react-query'
import App from './App.tsx'
import './index.css'
import { initThemeEarly, setTheme } from './lib/theme'
import { ProfilePage } from './components/ProfilePage'
import { Home } from './components/Home/Home'
import { DemoPage } from './components/Home/DemoPage'
import { DocsPage } from './components/Home/DocsPage'
import { PrivacyPage } from './components/Home/PrivacyPage'
import { TermsPage } from './components/Home/TermsPage'
import { RoadmapPage } from './components/Home/RoadmapPage'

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

// (reserved) hash hook removed for now

const RootRouter: React.FC = () => {
  const [hash, setHash] = useState<string>(() => (typeof window !== 'undefined' ? window.location.hash : ''))
  useEffect(() => {
    // Default to landing page when visiting localhost:3000 with no hash
    if (typeof window !== 'undefined' && (!window.location.hash || window.location.hash === '#')) {
      window.location.replace('#/home')
      return
    }
    const onHash = () => setHash(typeof window !== 'undefined' ? window.location.hash : '')
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const isHome = hash === '#/home' || hash === '#/' || hash === '' || hash === '#'
  const isApp = hash === '#/app'
  const isDemo = hash === '#/demo'
  const isDocs = hash === '#/docs'
  const isPrivacy = hash === '#/privacy'
  const isTerms = hash === '#/terms'
  const isRoadmap = hash === '#/roadmap'
  const isProfile = hash === '#/profile'

  useEffect(() => {
    if (isHome || isDemo) {
      setTheme('dark')
    }
  }, [isHome, isDemo])

  return (
    <>
      {isHome ? <Home /> : isPrivacy ? <PrivacyPage /> : isTerms ? <TermsPage /> : isRoadmap ? <RoadmapPage /> : isDocs ? <DocsPage /> : isDemo ? <DemoPage /> : isApp ? <App /> : <App />}
      {isProfile && <ProfilePage />}
    </>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RootRouter />
    </QueryClientProvider>
  </React.StrictMode>,
)
