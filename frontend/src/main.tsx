import React, { useEffect, useState } from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from 'react-query'
import App from './App.tsx'
import './index.css'
import { initThemeEarly } from './lib/theme'
import { ProfilePage } from './components/ProfilePage'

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

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* Always render the app; conditionally overlay ProfilePage as a modal via hash listener */}
      <App />
      {(() => {
        const HashModals: React.FC = () => {
          const [hash, setHash] = useState<string>(() => (typeof window !== 'undefined' ? window.location.hash : ''))
          useEffect(() => {
            const onHash = () => setHash(typeof window !== 'undefined' ? window.location.hash : '')
            window.addEventListener('hashchange', onHash)
            return () => window.removeEventListener('hashchange', onHash)
          }, [])
          return hash === '#/profile' ? <ProfilePage /> : null
        }
        return <HashModals />
      })()}
    </QueryClientProvider>
  </React.StrictMode>,
)
