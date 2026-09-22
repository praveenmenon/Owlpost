/**
 * Decides which route the desktop window opens on, and how the stored
 * cloud/local choice evolves as the session changes.
 *
 * Kept free of Electron imports so it can be unit-tested directly.
 */

import {
  DESKTOP_LOGIN_PATH,
  DESKTOP_WORKSPACE_PATH,
} from "./deep-link-utils.js";

export { DESKTOP_LOGIN_PATH as DESKTOP_WELCOME_PATH, DESKTOP_WORKSPACE_PATH };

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
  return DESKTOP_LOGIN_PATH;
}

/**
 * One-time upgrade of installs that predate `authMode`.
 *
 * Existing guest users already have an install-id on disk before this version
 * bootstraps the sidecar. A brand-new machine does not. We record that we
 * have made the decision so a later launch — after sidecar created an
 * install-id for a user who closed the welcome screen without skipping —
 * is not mistaken for an upgrade.
 */
export function migrateUnsetAuthMode(input: {
  authMode: DesktopAuthMode | undefined;
  alreadyInitialized: boolean;
  hadPriorInstallId: boolean;
}): {
  authMode: DesktopAuthMode | undefined;
  markInitialized: boolean;
} {
  if (input.alreadyInitialized) {
    return { authMode: input.authMode, markInitialized: false };
  }
  if (!input.authMode && input.hadPriorInstallId) {
    return { authMode: "local", markInitialized: true };
  }
  return { authMode: input.authMode, markInitialized: true };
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
