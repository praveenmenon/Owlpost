import { initMarketingTheme, isMarketingPath } from './marketingTheme';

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

type ResolvedTheme = 'light' | 'dark' | 'sky-sand' | 'sky-ember';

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
  applyTheme(mode);
  const isDesktop = typeof window !== 'undefined' && !!(window as any).dh?.saveThemePreference;
  if (isDesktop) {
    (window as any).dh.saveThemePreference(mode).catch(() => {});
    return;
  }
  try { localStorage.setItem(STORAGE_KEY, mode); } catch {}
}

/** One-time migration: copy legacy localStorage theme keys into desktop settings.json. */
export async function migrateThemeToDesktopSettings(): Promise<void> {
  if (!(window as any).dh?.getThemePreference || !(window as any).dh?.saveThemePreference) return;
  try {
    const existing = await (window as any).dh.getThemePreference();
    if (existing && existing !== 'system') return;
    const stored = getStoredTheme();
    let legacy: ThemeMode | null = null;
    if (!stored) {
      const raw = localStorage.getItem('theme');
      if (raw === 'dark' || raw === 'light') legacy = raw;
    }
    const mode = stored ?? legacy;
    if (mode) {
      await (window as any).dh.saveThemePreference(mode);
      applyTheme(mode);
    }
  } catch {}
}

export function initThemeEarly() {
  if (typeof window !== 'undefined' && isMarketingPath(window.location.pathname)) {
    initMarketingTheme();
    return;
  }
  let stored = getStoredTheme();
  if (!stored) {
    try {
      const legacy = localStorage.getItem('theme');
      if (legacy === 'dark' || legacy === 'light') {
        stored = legacy as ThemeMode;
      }
    } catch {}
  }
  applyTheme(stored ?? 'dark');
}


