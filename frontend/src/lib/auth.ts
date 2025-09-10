//delegate to the API-based flow (NO relative /login)
export function onLogin(): void {
  loginViaBackend('/app');
}

export function onSignUp(): void {
  // If you later want a signup screen: add &screen_hint=signup on the backend.
  loginViaBackend('/app');
}

// Auth0 integration stubs used by the landing page CTAs.
// Always redirect to the API /login on the API origin so it can set the session cookie.

function resolveApiBase(): string | null {
  let apiBase =
    (import.meta as any).env?.VITE_API_BASE ??
    (import.meta as any).env?.VITE_API_URL ?? null;

  // Local dev fallback
  if (!apiBase && (location.hostname === 'localhost' || location.hostname.startsWith('127.'))) {
    apiBase = 'http://localhost:8080';
  }
  return apiBase ? apiBase.replace(/\/+$/, '') : null; // trim trailing slash
}

export function loginViaBackend(returnTo: string = '/app') {
  const apiBase = resolveApiBase();
  const appReturnTo = new URL(returnTo, window.location.origin).toString();

  if (!apiBase) {
    console.error('[Auth] API base not set (VITE_API_BASE / VITE_API_URL).');
    return;
  }

  const loginPath = (import.meta as any).env?.VITE_LOGIN_PATH || '/login';
  window.location.assign(`${apiBase}${loginPath}?returnTo=${encodeURIComponent(appReturnTo)}`);
}
