import type { Environment } from './types';

function storageKey(installId: string): string {
  return `dh:guestEnvironments:${installId}`;
}

function migratedKey(installId: string): string {
  return `dh:guestEnvironmentsMigrated:${installId}`;
}

/** True once legacy localStorage envs have been migrated into env files. */
export function guestEnvironmentsMigrated(installId: string): boolean {
  if (!installId?.trim()) return false;
  try {
    return localStorage.getItem(migratedKey(installId)) === '1';
  } catch {
    return false;
  }
}

/**
 * Drop the legacy localStorage copy after a successful migration and
 * record completion, so deleting the last env file does not resurrect
 * the pre-migration environments on the next list.
 */
export function clearGuestEnvironments(installId: string): void {
  if (!installId?.trim()) return;
  try {
    localStorage.removeItem(storageKey(installId));
    localStorage.setItem(migratedKey(installId), '1');
  } catch {
    // storage unavailable; migration will simply re-run idempotently
  }
}

export function readGuestEnvironments(installId: string): Environment[] {
  if (!installId?.trim()) return [];
  try {
    const raw = localStorage.getItem(storageKey(installId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as Environment[]) : [];
  } catch {
    return [];
  }
}

export function writeGuestEnvironments(installId: string, envs: Environment[]): void {
  if (!installId?.trim()) return;
  localStorage.setItem(storageKey(installId), JSON.stringify(envs));
}
