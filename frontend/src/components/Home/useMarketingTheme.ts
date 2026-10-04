import './homeMarketingTheme.css';
import { useEffect, useSyncExternalStore } from 'react';
import {
  applyMarketingTheme,
  getMarketingThemeMode,
  getResolvedMarketingTheme,
  initMarketingTheme,
  setMarketingThemeMode,
  type MarketingTheme,
  type MarketingThemeMode,
  subscribeToSystemTheme,
} from '../../lib/marketingTheme';

function subscribe(onStoreChange: () => void) {
  const onAttr = () => onStoreChange();
  const observer = new MutationObserver(onAttr);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-marketing-theme', 'data-marketing-theme-mode'],
  });
  window.addEventListener('storage', onAttr);
  const unsubscribeSystem = subscribeToSystemTheme(() => {
    if (getMarketingThemeMode() === 'auto') {
      applyMarketingTheme('auto');
      onStoreChange();
    }
  });
  return () => {
    observer.disconnect();
    window.removeEventListener('storage', onAttr);
    unsubscribeSystem();
  };
}

export function useMarketingTheme() {
  const mode = useSyncExternalStore(
    subscribe,
    () => getMarketingThemeMode(),
    () => 'auto' as MarketingThemeMode,
  );
  const theme = useSyncExternalStore(
    subscribe,
    () => getResolvedMarketingTheme(),
    () => 'sand' as MarketingTheme,
  );

  useEffect(() => {
    initMarketingTheme();
  }, []);

  return {
    mode,
    theme,
    setMode: setMarketingThemeMode,
    isDark: theme === 'dark',
  };
}
