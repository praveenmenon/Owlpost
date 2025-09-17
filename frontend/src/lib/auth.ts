// frontend/src/lib/auth.ts

import { getApiBase } from './config';

// Always redirect the browser to the API's /login so the session cookie
// is set on the very same host the /callback will use.
export function onLogin(): void {
  loginViaBackend("/app");
}

export function onSignUp(): void {
  // (If you want signup UI later, add &screen_hint=signup on the backend.)
  loginViaBackend("/app");
}

export async function loginViaBackend(returnTo: string = "/app") {
  const apiBase = await getApiBase();
  console.log("API Base:", apiBase);
  
  if (!apiBase) {
    console.error("[Auth] API base not set.");
    return;
  }
  
  const appReturnTo = new URL(returnTo, window.location.origin).toString();
  console.log("Return To:", appReturnTo);
  
  const loginUrl = `${apiBase}/login?returnTo=${encodeURIComponent(appReturnTo)}`;
  console.log("Login URL:", loginUrl);
  
  window.location.assign(loginUrl);
}

export async function logoutViaBackend(returnTo: string = "/app") {
  const apiBase = await getApiBase();
  
  if (!apiBase) {
    console.error("[Auth] API base not set.");
    return;
  }
  
  const appReturnTo = new URL(returnTo, window.location.origin).toString();
  window.location.assign(
    `${apiBase}/logout?returnTo=${encodeURIComponent(appReturnTo)}`
  );
}