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
  const rt = new URL(returnTo, window.location.origin).toString();
  window.location.assign(`/login?returnTo=${encodeURIComponent(rt)}`);
}

export function logoutViaBackend(returnTo = "/app") {
  const rt = new URL(returnTo, window.location.origin).toString();
  window.location.assign(`/logout?returnTo=${encodeURIComponent(rt)}`);
}