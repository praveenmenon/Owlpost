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
  const isDesktop = window.navigator.userAgent.includes('Electron');
  
  if (isDesktop) {
    // Load web app login with source=desktop parameter
    // Backend will redirect to app:// after auth
    // Auth0 callback stays at https://dh-web-dev.web.app/callback (no Auth0 changes!)
    const webLoginUrl = `https://dh-web-dev.web.app/login?returnTo=${encodeURIComponent(returnTo)}&source=desktop`;
    window.location.href = webLoginUrl;
  } else {
    // Normal web flow
    const rt = new URL(returnTo, window.location.origin).toString();
    window.location.assign(`/login?returnTo=${encodeURIComponent(rt)}`);
  }
}

export function logoutViaBackend(returnTo = "/app") {
  const rt = new URL(returnTo, window.location.origin).toString();
  window.location.assign(`/logout?returnTo=${encodeURIComponent(rt)}`);
}