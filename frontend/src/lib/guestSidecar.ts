import { getSidecarBase, refreshSidecarBase, isGuestLocalMode } from './config';
import { sidecarFetch } from './sidecarClient';

/** Stable install-ID key for device-local UI state (§1.5). */
let cachedDeviceUserKey: string | null = null;

export function isDemoProtoMessage(fqn: unknown): boolean {
  return typeof fqn === 'string' && fqn.startsWith('demo.v1.');
}

/** Desktop demo mocks (demo.local, /api/demo) via loopback sidecar when it is running. */
export function preferSidecarForDemoMocks(collectionId?: string | null): boolean {
  if (typeof window === 'undefined' || (window as any).dh?.platform !== 'desktop') return false;
  if (!getSidecarBase()) return false;
  // Cloud collections need owner-scoped protos; sidecar only has workspace protos.
  if (!isGuestLocalMode() && collectionId) return false;
  return true;
}

/** Route encode/decode for demo (or all types in guest mode) through sidecar when available. */
export function shouldUseSidecarCodec(messageType: unknown): boolean {
  if (!preferSidecarForDemoMocks()) return false;
  if (isGuestLocalMode()) return true;
  return isDemoProtoMessage(messageType);
}

export async function getDeviceUserKey(): Promise<string> {
  if (cachedDeviceUserKey) return cachedDeviceUserKey;
  const dh = (window as any).dh;
  if (dh?.ensureGuestWorkspace) {
    const boot = await dh.ensureGuestWorkspace();
    if (boot?.installId) {
      cachedDeviceUserKey = String(boot.installId);
      return cachedDeviceUserKey;
    }
  }
  return 'anon';
}

export function filesToProtoMap(files: File[]): Promise<Record<string, string>> {
  return Promise.all(
    files.map(async (file) => {
      const rel =
        (file as any).webkitRelativePath ||
        (file as any)._relativePath ||
        file.name;
      return [String(rel).replace(/\\/g, '/'), await file.text()] as const;
    }),
  ).then((entries) => Object.fromEntries(entries));
}

function dispatchProtosUpdated(): void {
  try {
    window.dispatchEvent(new CustomEvent('dh:firstRun:protos:updated'));
  } catch {
    // ignore
  }
}

/** Load all workspace protos into the sidecar live registry (boot + post-register + sign-in). */
export async function reloadGuestSidecarProtos(protos?: Record<string, string>): Promise<void> {
  const dh = (window as any).dh;

  if (!protos && dh?.reloadSidecarProtos) {
    await refreshSidecarBase();
    const ok = await dh.reloadSidecarProtos();
    if (!ok) {
      throw new Error('Failed to load workspace protos into sidecar');
    }
    dispatchProtosUpdated();
    return;
  }

  const sidecarBase = (await refreshSidecarBase()) || getSidecarBase();
  if (!sidecarBase) {
    throw new Error('Local sidecar is not running');
  }

  let files = protos;
  if (!files) {
    if (!dh?.ensureGuestWorkspace) {
      throw new Error('Guest workspace is unavailable');
    }
    const boot = await dh.ensureGuestWorkspace();
    files = boot?.protos || {};
  }

  await sidecarFetch(sidecarBase, '/v1/protos/load', {
    method: 'POST',
    body: JSON.stringify({ files }),
  });

  dispatchProtosUpdated();
}
