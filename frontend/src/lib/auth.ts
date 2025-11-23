// frontend/src/lib/auth.ts

// Always redirect the browser to the API's /login so the session cookie
// is set on the very same host the /callback will use.
export function onLogin(): void {
  loginViaBackend("/app");
}

export function onSignUp(): void {
  // (If you want signup UI later, add &screen_hint=signup on the backend.)
  loginViaBackend("/app");
}

export function loginViaBackend(returnTo = "/app") {
  const isDesktop = !!(window as any).dh && (window as any).dh.platform === 'desktop';
  
  if (isDesktop) {
    const base = String((window as any).dh?.apiBase || '').replace(/\/+$/, '');
    // Use deep-link protocol for callback
    const deepLinkReturn = 'datahopper://callback';
    const url = `${base}/login?returnTo=${encodeURIComponent(deepLinkReturn)}&source=desktop`;
    
    if ((window as any).dh?.openAuthWindow) {
      (window as any).dh.openAuthWindow(url).catch((err: any) => {
        console.error('[AUTH] Failed to open auth window:', err);
        // Fallback to direct navigation
        window.location.href = url;
      });
      return;
    }
    window.location.href = url;
  } else {
    // Normal web flow
    const rt = new URL(returnTo, window.location.origin).toString();
    window.location.assign(`/login?returnTo=${encodeURIComponent(rt)}`);
  }
}

export function logoutViaBackend(returnTo = "/app") {
  const isDesktop = !!(window as any).dh && (window as any).dh.platform === 'desktop';

  if (isDesktop) {
    // Desktop: call API directly and use an app:// returnTo so backend treats
    // this as a desktop flow and clears Auth0 SSO before bouncing back.
    const base = String((window as any).dh?.apiBase || '').replace(/\/+$/, '');
    const rt = `app://index.html${returnTo}`;
    const url = `${base}/logout?returnTo=${encodeURIComponent(rt)}&source=desktop`;
    window.location.href = url;
  } else {
    // Web: hit same-origin /logout which proxies to the API.
    const rt = new URL(returnTo, window.location.origin).toString();
    window.location.assign(`/logout?returnTo=${encodeURIComponent(rt)}`);
  }
}