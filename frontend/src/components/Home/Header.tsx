import React from 'react';
import { onLogin } from '../../lib/auth';
import { Moon, Sun } from 'lucide-react';
import { type ThemeMode, getStoredTheme, setTheme } from '../../lib/theme';

export const Header: React.FC = () => {
  const [mode, setMode] = React.useState<ThemeMode>(() => getStoredTheme() ?? 'dark');
  const isDark = mode === 'dark' || (mode === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const handleToggleTheme = () => {
    const next: ThemeMode = isDark ? 'light' : 'dark';
    setMode(next);
    setTheme(next);
    try { localStorage.setItem('heroPreviewTheme', next); } catch {}
  };
  return (
    <header className="bg-bg text-fg border-b border-border">
      <div className="mx-auto max-w-7xl px-6 py-4 flex items-center justify-between">
        <a href="#/home" className="flex items-center gap-2">
          <img src="/assets/datahopper_logo/datahopper_logo_32x32.png" alt="DataHopper" className="h-8 w-8" />
          <span className="text-lg font-semibold">DataHopper</span>
        </a>
        {/* Nav removed per request */}
        <div className="flex items-center gap-3">
          <button
            className="p-2 rounded border border-border hover:bg-accent/10"
            aria-label="Toggle theme"
            title={isDark ? 'Switch to light' : 'Switch to dark'}
            onClick={handleToggleTheme}
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <a href="#/docs" className="px-3 py-2 text-sm rounded border border-border hover:bg-accent/10">
            Docs
          </a>
          <button className="px-3 py-2 text-sm rounded border border-border hover:bg-accent/10" onClick={onLogin}>
            Log in
          </button>
          <button className="px-3 py-2 text-sm rounded bg-accent text-accent-contrast focus-visible:ring-2 focus-visible:ring-accent/50" onClick={onLogin}>
            Get Started
          </button>
        </div>
      </div>
    </header>
  );
};


