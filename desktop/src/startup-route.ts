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
 * An install-id is not a guest signal. Signed-in sessions create the same
 * file through getDeviceUserKey() -> ensureGuestWorkspace(), so a prior
 * install whose cloud cookie has expired must not be migrated to local —
 * that would open the guest workspace forever instead of the sign-in screen.
 * Leave the choice unset. A live session cookie still self-heals to cloud
 * in the caller. markInitialized records that this decision was made, so a
 * later install-id (created after the welcome screen) is not an upgrade.
 */
export function migrateUnsetAuthMode(input: {
  authMode: DesktopAuthMode | undefined;
  alreadyInitialized: boolean;
}): {
  authMode: DesktopAuthMode | undefined;
  markInitialized: boolean;
} {
  if (input.alreadyInitialized) {
    return { authMode: input.authMode, markInitialized: false };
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
