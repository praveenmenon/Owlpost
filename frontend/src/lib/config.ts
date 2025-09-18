let cachedBase: string | null = null;

export function getApiBase(): string {
  if (cachedBase !== null) return cachedBase;

  // Deployed via Firebase Hosting rewrites → same origin
  if ((import.meta as any).env.PROD) {
    cachedBase = '';
    return cachedBase;
  }

  // Local dev fallback (optional)
  const envBase =
    (import.meta as any).env?.VITE_API_BASE ||
    (import.meta as any).env?.VITE_API_URL ||
    '';

  cachedBase = envBase ? String(envBase).replace(/\/+$/, '') : '';
  return cachedBase;
}
