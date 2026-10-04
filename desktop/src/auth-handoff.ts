import {
  DATAHOPPER_SCHEME,
  DATAHOPPER_DEV_SCHEME,
  DESKTOP_LOGIN_PATH,
  DESKTOP_WORKSPACE_PATH,
  oauthCallbackPrefix,
} from "./deep-link-utils.js";

export type OpenAuthWindowResult =
  | { ok: true }
  | { ok: false; blocked: true }
  | { ok: false; blocked: false };

export type RendererLogLevel = "info" | "warn" | "error";

export type AuthHandoffDeps = {
  defaultApp: boolean;
  openAuthWindow: (loginUrl: string) => Promise<OpenAuthWindowResult>;
  setSessionCookie: (sessionValue: string) => Promise<void>;
  completeAuthCallback: (callbackUrl: string) => Promise<{ nextLocation?: string }>;
  getBackendBase: () => string;
  clearBackendSessionCookie: (reason: string) => Promise<void>;
  emitSessionChanged: (authenticated: boolean) => void;
  emitRendererLog: (
    level: RendererLogLevel,
    message: string,
    data?: Record<string, unknown>,
  ) => void;
  navigateMainWindow: (pathSuffix: string) => Promise<void>;
  loadCallbackFallback: (callbackUrl: string) => Promise<void>;
  log: {
    info: (...args: unknown[]) => void;
    error: (...args: unknown[]) => void;
    warn: (...args: unknown[]) => void;
  };
};

export function isAuthCallbackUrl(url: string, defaultApp: boolean): boolean {
  const callbackPrefix = oauthCallbackPrefix(defaultApp);
  return (
    url.startsWith(`${callbackPrefix}`) ||
    url.startsWith(`${DATAHOPPER_SCHEME}://callback`) ||
    url.startsWith(`${DATAHOPPER_DEV_SCHEME}://callback`)
  );
}

export function createAuthHandoff(deps: AuthHandoffDeps) {
  async function beginLogin(loginUrl: string): Promise<OpenAuthWindowResult> {
    return deps.openAuthWindow(loginUrl);
  }

  async function completeLogout(returnTo?: string): Promise<void> {
    await deps.clearBackendSessionCookie("desktop-logout");
    deps.emitSessionChanged(false);
    // Signing out is explicit, so land on the welcome screen rather than
    // silently dropping the user into the guest-local workspace.
    const pathSuffix =
      typeof returnTo === "string" && returnTo.startsWith("/") ? returnTo : DESKTOP_LOGIN_PATH;
    await deps.navigateMainWindow(pathSuffix);
  }

  async function onProtocolUrl(url: string): Promise<boolean> {
    if (!isAuthCallbackUrl(url, deps.defaultApp)) {
      return false;
    }

    try {
      const urlObj = new URL(url);
      const hasCodeParam = urlObj.searchParams.has("code");
      const sessionParam = urlObj.searchParams.get("session");
      deps.log.info("[PROTOCOL] Parsed deep-link params:", {
        hasCodeParam,
        hasSessionParam: Boolean(sessionParam),
        rawQuery: urlObj.search,
      });
      deps.emitRendererLog("info", "[PROTOCOL] Parsed deep-link params", {
        hasCodeParam,
        hasSessionParam: Boolean(sessionParam),
        rawQuery: urlObj.search,
      });

      if (sessionParam) {
        try {
          await deps.setSessionCookie(sessionParam);
          deps.emitRendererLog("info", "[PROTOCOL] ✅ Session cookie stored from deep-link");
          deps.emitSessionChanged(true);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          const stack = err instanceof Error ? err.stack : undefined;
          deps.log.error("[PROTOCOL] ❌ Failed to set session cookie:", message, stack);
          deps.emitRendererLog("error", "[PROTOCOL] ❌ Failed to set session cookie", {
            error: message,
          });
        }
      } else {
        deps.log.warn(
          "[PROTOCOL] Deep-link did not include session param; cookie sync will be skipped",
        );
        deps.emitRendererLog(
          "warn",
          "[PROTOCOL] Deep-link missing session param; cookie sync skipped",
        );
      }

      if (!hasCodeParam) {
        deps.log.info(
          "[PROTOCOL] Deep-link callback without code param - user already authenticated",
        );
        deps.emitRendererLog(
          "info",
          "[PROTOCOL] Deep-link without code param; assuming authenticated",
        );
        await deps.navigateMainWindow(DESKTOP_WORKSPACE_PATH);
      } else {
        const callbackUrl = url.replace(
          /^datahopper-dev:\/\/callback|^datahopper:\/\/callback/,
          deps.getBackendBase() + "/callback",
        );
        try {
          const { nextLocation } = await deps.completeAuthCallback(callbackUrl);
          deps.log.info("[PROTOCOL] Auth callback completed", {
            originalNextLocation: nextLocation,
          });
          await deps.navigateMainWindow(DESKTOP_WORKSPACE_PATH);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          deps.log.error(
            "[PROTOCOL] Failed to complete callback via net.fetch, falling back to window load",
            { error: message },
          );
          await deps.loadCallbackFallback(callbackUrl);
        }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      deps.log.error("[PROTOCOL] Failed to handle callback:", message);
    }

    return true;
  }

  return {
    beginLogin,
    completeLogout,
    onProtocolUrl,
  };
}
