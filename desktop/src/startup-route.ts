/**
 * Decides which route the desktop window opens on, and how the stored
 * cloud/local choice evolves as the session changes.
 *
 * Kept free of Electron imports so it can be unit-tested directly.
 */

/** Guest-local and signed-in desktop sessions both load the workspace route. */
export const DESKTOP_WORKSPACE_PATH = "/app";
/** Welcome/login screen shown before the user has chosen cloud or local-only. */
export const DESKTOP_WELCOME_PATH = "/home";

/**
 * Which workspace the user last chose on the welcome screen. `undefined` means
 * they have never been asked, which is what makes the welcome screen appear.
 */
export type DesktopAuthMode = "cloud" | "local";

export function resolveStartupPath(input: {
  hasSessionCookie: boolean;
  authMode: DesktopAuthMode | undefined;
}): string {
  // A live session always wins, whatever was last recorded.
  if (input.hasSessionCookie) return DESKTOP_WORKSPACE_PATH;

  // Skipping is a durable choice: never re-prompt a local-only user.
  if (input.authMode === "local") return DESKTOP_WORKSPACE_PATH;

  // Never asked, or a cloud session that expired — let them sign in again.
  return DESKTOP_WELCOME_PATH;
}

/**
 * The stored mode after an authentication transition.
 *
 * Signing in records 'cloud'. Losing a session only forgets a 'cloud' choice —
 * a local-only user must not be pushed back to the welcome screen just because
 * the backend dropped a cookie.
 */
export function nextAuthMode(
  authenticated: boolean,
  current: DesktopAuthMode | undefined,
): DesktopAuthMode | undefined {
  if (authenticated) return "cloud";
  return current === "cloud" ? undefined : current;
}
