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

function resolveApiBase(): string | null {
  const anyImportMeta: any = import.meta as any;

  // Debug logging to see what's available
  console.log('Environment check:', {
    VITE_API_BASE: anyImportMeta?.env?.VITE_API_BASE,
    VITE_API_URL: anyImportMeta?.env?.VITE_API_URL,
    hostname: location.hostname,
    allEnvVars: anyImportMeta?.env
  });

  // Only use environment variables - no hardcoded fallbacks
  const apiBase =
    anyImportMeta?.env?.VITE_API_BASE ??
    anyImportMeta?.env?.VITE_API_URL ??
    null;

  if (apiBase) {
    console.log('Using API base from environment variables:', apiBase);
    return apiBase.replace(/\/+$/, "");
  }

  console.error('No API base found in environment variables. Check VITE_API_BASE or VITE_API_URL.');
  return null;
}

export function loginViaBackend(returnTo: string = "/app") {
  const apiBase = resolveApiBase();
  console.log("API Base:", apiBase);
  
  const appReturnTo = new URL(returnTo, window.location.origin).toString();
  console.log("Return To:", appReturnTo);

  if (!apiBase) {
    console.error("[Auth] API base not set (VITE_API_BASE / VITE_API_URL).");
    return;
  }
  
  const loginUrl = `${apiBase}/login?returnTo=${encodeURIComponent(appReturnTo)}`;
  console.log("Login URL:", loginUrl);
  
  window.location.assign(loginUrl);
}

export function logoutViaBackend(returnTo: string = "/app") {
  const apiBase = resolveApiBase();
  const appReturnTo = new URL(returnTo, window.location.origin).toString();

  if (!apiBase) {
    console.error("[Auth] API base not set (VITE_API_BASE / VITE_API_URL).");
    return;
  }
  window.location.assign(
    `${apiBase}/logout?returnTo=${encodeURIComponent(appReturnTo)}`
  );
}