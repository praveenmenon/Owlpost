import type { Environment } from './types';

function storageKey(installId: string): string {
  return `dh:guestEnvironments:${installId}`;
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
