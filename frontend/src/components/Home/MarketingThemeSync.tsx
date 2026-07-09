import React, { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { applyTheme, getStoredTheme } from '../../lib/theme';
import type { ThemeMode } from '../../lib/theme';
import {
  applyMarketingTheme,
  clearMarketingTheme,
  getMarketingThemeMode,
  initMarketingTheme,
  isMarketingPath,
  subscribeToSystemTheme,
} from '../../lib/marketingTheme';
import { HomeAtmosphere } from './HomeAtmosphere';

function restoreAppTheme() {
  const isDesktop = Boolean(window.dh?.platform === 'desktop');
  if (isDesktop && window.dh?.getThemePreference) {
    void window.dh.getThemePreference().then((mainTheme: string) => {
      const valid: ThemeMode[] = ['light', 'dark', 'system', 'sky-sand', 'sky-ember'];
      if (mainTheme && valid.includes(mainTheme as ThemeMode)) {
        applyTheme(mainTheme as ThemeMode);
        return;
      }
      applyTheme(getStoredTheme() ?? 'dark');
    }).catch(() => {
      applyTheme(getStoredTheme() ?? 'dark');
    });
    return;
  }
  applyTheme(getStoredTheme() ?? 'dark');
}

/** Keeps marketing theme + Tailwind tokens in sync when entering/leaving marketing routes. */
export const MarketingThemeSync: React.FC = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    if (isMarketingPath(pathname)) {
      initMarketingTheme();
      return;
    }
    clearMarketingTheme();
    restoreAppTheme();
  }, [pathname]);

  useEffect(() => {
    if (!isMarketingPath(pathname)) return;
    return subscribeToSystemTheme(() => {
      if (getMarketingThemeMode() === 'auto') applyMarketingTheme('auto');
    });
  }, [pathname]);

  return isMarketingPath(pathname) ? <HomeAtmosphere /> : null;
};
