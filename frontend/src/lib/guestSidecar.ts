import { getSidecarBase, refreshSidecarBase } from './config';
import { sidecarFetch } from './sidecarClient';

/** Stable install-ID key for device-local UI state (§1.5). */
let cachedDeviceUserKey: string | null = null;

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

/** Load all workspace protos into the sidecar live registry (boot + post-register). */
export async function reloadGuestSidecarProtos(protos?: Record<string, string>): Promise<void> {
  const sidecarBase = (await refreshSidecarBase()) || getSidecarBase();
  if (!sidecarBase) {
    throw new Error('Local sidecar is not running');
  }

  let files = protos;
  if (!files) {
    const dh = (window as any).dh;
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

  try {
    window.dispatchEvent(new CustomEvent('dh:firstRun:protos:updated'));
  } catch {
    // ignore
  }
}
