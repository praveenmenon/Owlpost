let cachedBase: string | null = null;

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

// Desktop-only preference: execute requests locally for private hosts
export function getLocalExecPrivateHosts(): boolean {
  try {
    if (typeof window === 'undefined' || !(window as any).dh) return false;
    const v = localStorage.getItem('dh.localExecPrivateHosts');
    return v == null ? true : v === '1' || v === 'true';
  } catch {
    return true;
  }
}

export function setLocalExecPrivateHosts(enabled: boolean): void {
  try {
    localStorage.setItem('dh.localExecPrivateHosts', enabled ? '1' : '0');
  } catch {}
}
