// frontend/src/lib/config.ts

let cachedBase: string | null = null;

export function getApiBase(): string {
  if (cachedBase !== null) return cachedBase;

  // In deployed envs the SPA and API share an origin via Hosting rewrites.
  if ((import.meta as any).env.PROD) {
    cachedBase = '';
    return cachedBase;
  }

  // Local dev: prefer an explicit base if provided.
  const envBase =
    (import.meta as any).env?.VITE_API_BASE ||
    (import.meta as any).env?.VITE_API_URL ||
    '';

  if (envBase) {
    cachedBase = String(envBase).replace(/\/+$/, '');
    return cachedBase;
  }

  // No explicit base → assume a Vite proxy is configured and use same-origin.
  cachedBase = '';
  return cachedBase;
}