import React from 'react';
import { Link } from 'react-router-dom';
import { loginViaBackend, signupViaBackend } from '../../lib/auth';
import { Moon, Sun } from 'lucide-react';
import { type ThemeMode, getStoredTheme, setTheme } from '../../lib/theme';
import { Button } from './Button';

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
        <Link to="/home" className="flex items-center gap-2">
          <img src="/assets/datahopper_logo/datahopper_logo_32x32.png" alt="DataHopper" className="h-8 w-8" />
          <span className="text-lg font-semibold">DataHopper</span>
        </Link>
        <div className="flex items-center gap-3">
          <button
            className="p-2 rounded border border-border hover:bg-accent/10"
            aria-label="Toggle theme"
            title={isDark ? 'Switch to light' : 'Switch to dark'}
            onClick={handleToggleTheme}
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <Button as={Link} to="/docs" variant="secondary">Docs</Button>
          <Button variant="secondary" onClick={() => loginViaBackend('/app')}>Log in</Button>
          <Button variant="primary" onClick={() => signupViaBackend('/app')}>Get Started</Button>
        </div>
      </div>
    </header>
  );
};