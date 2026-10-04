/** Pure helpers for datahopper:// deep-link and protocol registration (unit-testable). */

/** Packaged Owlpost OAuth callback scheme (electron-builder registers this). */
export const DATAHOPPER_SCHEME = "datahopper";

/** Dev `electron .` uses a separate scheme so it does not steal packaged app handlers. */
export const DATAHOPPER_DEV_SCHEME = "datahopper-dev";

export function getOAuthScheme(defaultApp: boolean): string {
  return defaultApp ? DATAHOPPER_DEV_SCHEME : DATAHOPPER_SCHEME;
}

export function isOAuthDeepLink(url: string, defaultApp: boolean): boolean {
  const scheme = getOAuthScheme(defaultApp);
  return url.startsWith(`${scheme}://`);
}

export function oauthCallbackPrefix(defaultApp: boolean): string {
  return `${getOAuthScheme(defaultApp)}://callback`;
}

export function isAnyOAuthDeepLink(url: string): boolean {
  return (
    url.startsWith(`${DATAHOPPER_SCHEME}://`) ||
    url.startsWith(`${DATAHOPPER_DEV_SCHEME}://`)
  );
}

export function extractDeepLinkFromArgv(argv: string[]): string | null {
  return (
    argv.find(
      (arg) =>
        arg.startsWith(`${DATAHOPPER_SCHEME}://`) ||
        arg.startsWith(`${DATAHOPPER_DEV_SCHEME}://`),
    ) ?? null
  );
}

export type ProtocolRegistrationArgs = {
  execPath?: string;
  args?: string[];
};

/**
 * Electron requires execPath + args when registering a custom protocol in dev
 * (process.defaultApp === true, e.g. `electron .`).
 */
export function getProtocolRegistrationArgs(
  argv: string[],
  execPath: string,
  defaultApp: boolean,
): ProtocolRegistrationArgs {
  if (defaultApp) {
    return { execPath, args: argv.slice(1) };
  }
  return {};
}

export function buildProtocolClientCheckArgs(
  argv: string[],
  execPath: string,
  defaultApp: boolean,
): [string, ...string[]] {
  const scheme = getOAuthScheme(defaultApp);
  const reg = getProtocolRegistrationArgs(argv, execPath, defaultApp);
  if (reg.execPath && reg.args) {
    return [scheme, reg.execPath, ...reg.args];
  }
  return [scheme];
}

/** Sign-in / continue-as-guest screen (DesktopHome). */
export const DESKTOP_LOGIN_PATH = "/home";

/** Guest or signed-in workspace. */
export const DESKTOP_WORKSPACE_PATH = "/app";

/** Cold-start route: workspace if a backend session cookie exists, otherwise login. */
export function initialDesktopPath(hasSessionCookie: boolean): string {
  return hasSessionCookie ? DESKTOP_WORKSPACE_PATH : DESKTOP_LOGIN_PATH;
}

export function isDesktopLogoutUrl(navigationUrl: string): boolean {
  try {
    const u = new URL(navigationUrl);
    return u.searchParams.get("desktop_logout") === "1";
  } catch {
    return false;
  }
}

/** Path suffix after desktop logout (default sign-in / welcome screen). */
export function parseDesktopLogoutReturnTo(navigationUrl: string): string {
  try {
    const rt = new URL(navigationUrl).searchParams.get("returnTo");
    if (rt && rt.startsWith("/")) {
      return rt;
    }
  } catch {
    // use default
  }
  return DESKTOP_LOGIN_PATH;
}
