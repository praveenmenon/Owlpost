import React from 'react';
import { trackMarketingThemeChange } from '../../analytics';
import type { MarketingThemeMode } from '../../lib/marketingTheme';
import { isLocalhost } from '../../lib/marketingTheme';
import { useMarketingTheme } from './useMarketingTheme';

const picks: { id: MarketingThemeMode; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'sand', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

export const MarketingThemeToggle: React.FC = () => {
  const { mode, setMode } = useMarketingTheme();

  if (!isLocalhost()) return null;

  return (
    <div className="mkt-theme-toggle hidden lg:inline-flex" role="group" aria-label="Theme">
      {picks.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          className={mode === id ? 'on' : undefined}
          aria-pressed={mode === id}
          onClick={() => {
            setMode(id);
            trackMarketingThemeChange(id, 'header');
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
};
