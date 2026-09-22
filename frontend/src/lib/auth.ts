// frontend/src/lib/auth.ts

import { trackSignInStarted } from '../analytics';

// Always redirect the browser to the API's /login so the session cookie
// is set on the very same host the /callback will use.
export function onLogin(): void {
  loginViaBackend("/app");
}

export function onSignUp(): void {
  signupViaBackend("/app");
}

export function loginViaBackend(returnTo = "/app") {
  loginInternal(returnTo, undefined);
}

export function signupViaBackend(returnTo = "/app") {
  loginInternal(returnTo, 'signup');
}

function loginInternal(returnTo: string, screenHint?: 'signup') {
  const isDesktop = !!(window as any).dh && (window as any).dh.platform === 'desktop';
  
  // Track sign-in attempt
  trackSignInStarted(isDesktop ? 'desktop' : 'web', screenHint);

  // Flag for sign-in completion tracking: we initiated login, so when we return
  // with session.authenticated, we should track (avoids counting refresh as sign-in)
  try {
    sessionStorage.setItem('dh:login_pending', '1');
  } catch { /* sessionStorage may throw in private mode */ }

  if (isDesktop) {
    const base = String((window as any).dh?.apiBase || '').replace(/\/+$/, '');
    // Use deep-link protocol for callback
    const scheme = String((window as any).dh?.oauthCallbackScheme || 'datahopper');
    const deepLinkReturn = `${scheme}://callback`;
    const url = `${base}/login?returnTo=${encodeURIComponent(deepLinkReturn)}&source=desktop${screenHint ? `&screen_hint=${encodeURIComponent(screenHint)}` : ''}`;

    if ((window as any).dh?.openAuthWindow) {
      void (window as any).dh.openAuthWindow(url).then((result: { ok: boolean; blocked?: boolean }) => {
        if (result && !result.ok) {
          console.warn('[AUTH] System browser handoff failed; main process should have shown an error dialog');
        }
      }).catch((err: unknown) => {
        console.error('[AUTH] Failed to open auth window:', err);
      });
      return;
    }
    window.location.href = url;
  } else {
    // Normal web flow
    const rt = new URL(returnTo, window.location.origin).toString();
    window.location.assign(`/login?returnTo=${encodeURIComponent(rt)}${screenHint ? `&screen_hint=${encodeURIComponent(screenHint)}` : ''}`);
  }
}

export function logoutViaBackend(returnTo = "/app") {
  const isDesktop = !!(window as any).dh && (window as any).dh.platform === 'desktop';

  if (isDesktop) {
    // Desktop: signing out is explicit, so land on the welcome screen rather
    // than dropping the user straight into the guest workspace.
    const base = String((window as any).dh?.apiBase || '').replace(/\/+$/, '');
    const landingPath = '/home';
    const rt = `app://index.html${landingPath}`;
    const url = `${base}/logout?returnTo=${encodeURIComponent(rt)}&source=desktop`;
    window.location.href = url;
  } else {
    // Web: hit same-origin /logout which proxies to the API.
    const rt = new URL(returnTo, window.location.origin).toString();
    window.location.assign(`/logout?returnTo=${encodeURIComponent(rt)}`);
  }
}