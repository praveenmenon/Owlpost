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

  let apiBase =
    anyImportMeta?.env?.VITE_API_BASE ??
    anyImportMeta?.env?.VITE_API_URL ??
    null;

  // Local dev fallback
  if (
    !apiBase &&
    (location.hostname === "localhost" || location.hostname.startsWith("127."))
  ) {
    apiBase = "http://localhost:8080";
  }

  return apiBase ? apiBase.replace(/\/+$/, "") : null; // trim trailing slash
}

export function loginViaBackend(returnTo: string = "/app") {
  const apiBase = resolveApiBase();
  const appReturnTo = new URL(returnTo, window.location.origin).toString();

  if (!apiBase) {
    console.error("[Auth] API base not set (VITE_API_BASE / VITE_API_URL).");
    return;
  }
  window.location.assign(
    `${apiBase}/login?returnTo=${encodeURIComponent(appReturnTo)}`
  );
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
