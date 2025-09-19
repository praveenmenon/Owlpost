let cachedBase: string | null = null;

export function getApiBase(): string {
  if (cachedBase !== null) return cachedBase;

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
