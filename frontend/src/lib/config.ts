let cachedBase: string | null = null;
let cachedAppUrl: string | null = null;
let cachedSidecarBase: string | null = null;
let guestLocalModeEnabled = false;

export function isGuestLocalMode(): boolean {
  return guestLocalModeEnabled;
}

export function setGuestLocalMode(enabled: boolean): void {
  guestLocalModeEnabled = enabled;
}

export function getSidecarBase(): string {
  if (cachedSidecarBase !== null) return cachedSidecarBase;
  const fromPreload = (window as any).dh?.sidecarBase;
  if (fromPreload) {
    cachedSidecarBase = String(fromPreload).replace(/\/+$/, '');
    return cachedSidecarBase;
  }
  return '';
}

export async function refreshSidecarBase(): Promise<string> {
  if ((window as any).dh?.getSidecarBase) {
    const base = await (window as any).dh.getSidecarBase();
    if (base) {
      cachedSidecarBase = String(base).replace(/\/+$/, '');
      return cachedSidecarBase;
    }
  }
  return getSidecarBase();
}

/** @internal test helper */
export function resetConfigCachesForTests(): void {
  cachedBase = null;
  cachedAppUrl = null;
  cachedSidecarBase = null;
  guestLocalModeEnabled = false;
}

export function getApiBase(): string {
  if (cachedBase !== null) return cachedBase;

  // Packaged desktop (app://): use relative base so app:// protocol handler proxies API
  if (typeof window !== 'undefined' && window.location?.protocol === 'app:') {
    cachedBase = '';
    return cachedBase;
  }

  // If running inside Electron desktop, prefer apiBase exposed by preload
  if (typeof window !== 'undefined' && (window as any).dh?.apiBase) {
    cachedBase = String((window as any).dh.apiBase).replace(/\/+$/, '');
    return cachedBase;
  }

  // All deployed environments use Firebase Hosting rewrites → same origin
  if ((import.meta as any).env.PROD) {
    cachedBase = '';
    return cachedBase;
  }

  // Local dev: prefer explicit base if provided
  const envBase =
    (import.meta as any).env?.VITE_API_BASE ||
    (import.meta as any).env?.VITE_API_URL ||
    '';

  if (envBase) {
    cachedBase = String(envBase).replace(/\/+$/, '');
    return cachedBase;
  }

  // No explicit base → assume same-origin (Firebase Hosting or local proxy)
  cachedBase = '';
  return cachedBase;
}

// Canonical web app URL for the current environment (dev/test/prod).
// Used for opening website/docs/privacy/terms in the system browser from desktop.
export function getAppUrlBase(): string {
  if (cachedAppUrl !== null) return cachedAppUrl;

  const injected = String((import.meta as any).env?.VITE_APP_URL || '').trim();
  if (injected) {
    cachedAppUrl = injected.replace(/\/+$/, '');
    return cachedAppUrl;
  }

  // If we're on the hosted web app (http/https), use same-origin.
  if (typeof window !== 'undefined' && window.location && window.location.protocol !== 'app:') {
    cachedAppUrl = window.location.origin.replace(/\/+$/, '');
    return cachedAppUrl;
  }

  // Fallbacks when running in desktop (app://) and no APP_URL was injected.
  const v = String((import.meta as any).env?.VITE_APP_VERSION || '');
  if (v.includes('-dev')) {
    cachedAppUrl = 'https://dev.owlpostapp.com';
    return cachedAppUrl;
  }
  if (v.includes('-test')) {
    cachedAppUrl = 'https://test.owlpostapp.com';
    return cachedAppUrl;
  }

  // Default prod web URL (used by desktop when no VITE_APP_URL was injected).
  // Keep this aligned with our canonical production origin.
  cachedAppUrl = 'https://www.owlpostapp.com';
  return cachedAppUrl;
}

// Desktop-only preference: execute requests locally from Electron (like Postman)
export function getLocalExecEnabled(): boolean {
  try {
    if (typeof window === 'undefined' || !(window as any).dh) return false;
    const v = localStorage.getItem('dh.localExec') ?? localStorage.getItem('dh.localExecPrivateHosts');
    return v == null ? true : v === '1' || v === 'true';
  } catch {
    return true;
  }
}
/** @deprecated Use getLocalExecEnabled() */
export const getLocalExecPrivateHosts = getLocalExecEnabled;

export function setLocalExecEnabled(enabled: boolean): void {
  try {
    localStorage.setItem('dh.localExec', enabled ? '1' : '0');
    localStorage.removeItem('dh.localExecPrivateHosts');
  } catch {}
  if ((window as any).dh?.saveLocalExec) {
    (window as any).dh.saveLocalExec(enabled).catch(() => {});
  }
}
/** @deprecated Use setLocalExecEnabled() */
export const setLocalExecPrivateHosts = setLocalExecEnabled;

/**
 * On desktop boot, sync the localExec value from main-process settings.json
 * into localStorage so synchronous readers (api.ts) see the persisted value.
 */
export function syncLocalExecFromDesktop(): void {
  if (!(window as any).dh?.getLocalExec) return;
  (window as any).dh.getLocalExec().then((mainEnabled: boolean) => {
    const current = getLocalExecEnabled();
    if (current !== mainEnabled) {
      try {
        localStorage.setItem('dh.localExec', mainEnabled ? '1' : '0');
      } catch {}
    }
  }).catch(() => {});
}

// Canny configuration
export function getCannyBoardToken(type: 'bugs' | 'features' | 'contact'): string {
  const envKey = `VITE_CANNY_BOARD_${type.toUpperCase()}`;
  const token = (import.meta as any).env?.[envKey] || '';
  if (!token) {
    console.warn(`Canny board token for ${type} is not configured. Set ${envKey} environment variable.`);
  }
  return token;
}

/** Web3Forms access key for the contact form (public in frontend bundle). */
export function getWeb3FormsAccessKey(): string {
  const key = String(import.meta.env.VITE_WEB3FORMS_ACCESS_KEY || '').trim();
  if (!key) {
    console.warn('Web3Forms access key is not configured. Set VITE_WEB3FORMS_ACCESS_KEY environment variable.');
  }
  return key;
}
