/** Pure helpers for datahopper:// deep-link and protocol registration (unit-testable). */

export const DATAHOPPER_SCHEME = "datahopper";

export function extractDeepLinkFromArgv(argv: string[]): string | null {
  return argv.find((arg) => arg.startsWith(`${DATAHOPPER_SCHEME}://`)) ?? null;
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
  defaultApp: boolean
): ProtocolRegistrationArgs {
  if (defaultApp) {
    return { execPath, args: argv.slice(1) };
  }
  return {};
}

export function buildProtocolClientCheckArgs(
  argv: string[],
  execPath: string,
  defaultApp: boolean
): [string, ...string[]] {
  const reg = getProtocolRegistrationArgs(argv, execPath, defaultApp);
  if (reg.execPath && reg.args) {
    return [DATAHOPPER_SCHEME, reg.execPath, ...reg.args];
  }
  return [DATAHOPPER_SCHEME];
}

export function isDesktopLogoutUrl(navigationUrl: string): boolean {
  try {
    const u = new URL(navigationUrl);
    return u.searchParams.get("desktop_logout") === "1";
  } catch {
    return false;
  }
}
