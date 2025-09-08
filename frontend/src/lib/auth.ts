// Auth0 integration stubs used by the landing page CTAs
// For now we just redirect to the backend /login endpoint which handles Universal Login

export function onLogin(): void {
  try {
    const returnTo = typeof window !== 'undefined' ? `${window.location.origin}/#/app` : '';
    window.location.href = '/login?returnTo=' + encodeURIComponent(returnTo);
  } catch {
    // no-op stub
  }
}

export function onSignUp(): void {
  // In Auth0, sign up is typically the same authorize call with screen_hint=signup
  try {
    const returnTo = typeof window !== 'undefined' ? `${window.location.origin}/#/app` : '';
    const url = '/login?returnTo=' + encodeURIComponent(returnTo) + '&screen_hint=signup';
    window.location.href = url;
  } catch {
    // no-op stub
  }
}


