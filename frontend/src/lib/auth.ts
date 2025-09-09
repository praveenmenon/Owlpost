// Auth0 integration stubs used by the landing page CTAs
// For now we just redirect to the backend /login endpoint which handles Universal Login

export function onLogin(): void {
  try {
    const returnTo = typeof window !== 'undefined' ? `${window.location.origin}/app` : '';
    window.location.href = '/login?returnTo=' + encodeURIComponent(returnTo);
  } catch {
    // no-op stub
  }
}

export function onSignUp(): void {
  // In Auth0, sign up is typically the same authorize call with screen_hint=signup
  try {
    const returnTo = typeof window !== 'undefined' ? `${window.location.origin}/app` : '';
    const url = '/login?returnTo=' + encodeURIComponent(returnTo) + '&screen_hint=signup';
    window.location.href = url;
  } catch {
    // no-op stub
  }
}

export function loginViaBackend(returnTo: string = '/app') {
  let apiBase =
    (import.meta as any).env?.VITE_API_BASE ??
    (import.meta as any).env?.VITE_API_URL;
  
    if (!apiBase && (location.hostname === 'localhost' || location.hostname.startsWith('127.'))) {
      apiBase = 'http://localhost:8080'; // dev-only safe default
    }
  const appReturnTo = new URL(returnTo, window.location.origin).toString();

  if (!apiBase) {
    console.error('[Auth] API base not set (VITE_API_BASE / VITE_API_URL).');
    return; // prevent infinite /login reloads on Hosting
  }

  const loginPath =
    (import.meta as any).env?.VITE_LOGIN_PATH || '/login';

  window.location.assign(
    `${apiBase}${loginPath}?returnTo=${encodeURIComponent(appReturnTo)}`
  );
}