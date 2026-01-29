export type ThemeMode = 'light' | 'dark' | 'system' | 'sky-sand' | 'sky-ember';

const STORAGE_KEY = 'themeMode';

export function getStoredTheme(): ThemeMode | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY) as ThemeMode | null;
    if (v === 'light' || v === 'dark' || v === 'system' || v === 'sky-sand' || v === 'sky-ember') return v;
  } catch {}
  return null;
}

export function getSystemPrefersDark(): boolean {
  return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export type ResolvedTheme = 'light' | 'dark' | 'sky-sand' | 'sky-ember';

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'system') return getSystemPrefersDark() ? 'dark' : 'light';
  return mode;
}

export function isDarkLikeTheme(resolved: ResolvedTheme): boolean {
  return resolved === 'dark' || resolved === 'sky-ember';
}

export function applyTheme(mode: ThemeMode) {
  const root = document.documentElement;
  const resolved = resolveTheme(mode);
  root.dataset.theme = resolved;

  if (isDarkLikeTheme(resolved)) root.classList.add('dark');
  else root.classList.remove('dark');
}

export function setTheme(mode: ThemeMode) {
  try { localStorage.setItem(STORAGE_KEY, mode); } catch {}
  applyTheme(mode);
  
  // On desktop, also persist to the main process for smooth window startup
  // This ensures the next launch uses the correct background color
  if (typeof window !== 'undefined' && (window as any).dh?.saveThemePreference) {
    (window as any).dh.saveThemePreference(mode).catch(() => {
      // Silently ignore errors - localStorage is the primary source
    });
  }
}

export function initThemeEarly() {
  let stored = getStoredTheme();
  if (!stored) {
    // Migrate from legacy key 'theme'
    try {
      const legacy = localStorage.getItem('theme');
      if (legacy === 'dark' || legacy === 'light') {
        stored = legacy as ThemeMode;
        localStorage.setItem('themeMode', stored);
      }
    } catch {}
  }
  // Default to dark for developer-facing landing
  applyTheme(stored ?? 'dark');
}


