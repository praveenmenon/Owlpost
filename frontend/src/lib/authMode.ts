// frontend/src/lib/authMode.ts
//
// Tracks which workspace the desktop user chose on the welcome screen so we only
// prompt once. Authoritative storage lives in the Electron main process
// (settings.json), because the main process picks the startup route before the
// renderer boots. localStorage is a fallback for the browser-based dev shell.

const STORAGE_KEY = 'dh:authMode';

/** `null` means the user has never made a choice, so the welcome screen applies. */
export type AuthMode = 'cloud' | 'local';

function isDesktop(): boolean {
  return Boolean(window.dh?.platform === 'desktop');
}

function readFallback(): AuthMode | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw === 'cloud' || raw === 'local' ? raw : null;
  } catch {
    return null;
  }
}

function writeFallback(mode: AuthMode | null): void {
  try {
    if (mode === null) {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, mode);
    }
  } catch {
    // Storage can be unavailable (private mode); the choice just won't persist.
  }
}

export async function getAuthMode(): Promise<AuthMode | null> {
  if (isDesktop() && window.dh?.getAuthMode) {
    try {
      const mode = await window.dh.getAuthMode();
      return mode === 'cloud' || mode === 'local' ? mode : null;
    } catch {
      return readFallback();
    }
  }
  return readFallback();
}

export async function setAuthMode(mode: AuthMode | null): Promise<void> {
  writeFallback(mode);
  if (isDesktop() && window.dh?.saveAuthMode) {
    try {
      await window.dh.saveAuthMode(mode);
    } catch (err) {
      console.error('Failed to persist auth mode:', err);
    }
  }
}
