// DESKTOP_API_URL is injected at build time by scripts/inject-env.js
export function getBackendBase(): string {
  const envUrl = (process.env.DESKTOP_API_URL || '').trim();
  return (envUrl || 'http://localhost:8080').replace(/\/+$/, '');
}


