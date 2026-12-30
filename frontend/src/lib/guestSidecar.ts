import { getSidecarBase, refreshSidecarBase, isGuestLocalMode } from './config';
import { sidecarFetch } from './sidecarClient';
import { enqueueGuestRegistryOp } from './guestRegistryQueue';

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

/** Ensure the sidecar registry has protos for encode/decode/run (guest mode only). */
export async function ensureGuestSidecarProtosBeforeCodec(collectionId: unknown): Promise<void> {
  if (!isGuestLocalMode()) return;
  const id = typeof collectionId === 'string' ? collectionId.trim() : '';
  if (!id) return;
  await loadGuestSidecarProtosForCollection(id);
}

/**
 * Load merged global+collection protos for a collection into the sidecar
 * registry, without queueing. Callers that perform a load+read pair must
 * run this inside enqueueGuestRegistryOp so the pair stays atomic.
 */
export async function loadGuestSidecarProtosForCollectionNow(collectionId: string): Promise<void> {
  const dh = (window as any).dh;
  if (dh?.loadSidecarProtosForCollection) {
    await refreshSidecarBase();
    await dh.loadSidecarProtosForCollection(collectionId);
    return;
  }
  await reloadGuestSidecarProtosNow(undefined, collectionId);
}

/** Load merged global+collection protos for a collection into the sidecar registry. */
export async function loadGuestSidecarProtosForCollection(collectionId: string): Promise<void> {
  // Serialized with load+read discovery pairs (see guestRegistryQueue):
  // an unqueued load here could replace the registry between another
  // collection's load and its read.
  return enqueueGuestRegistryOp(() => loadGuestSidecarProtosForCollectionNow(collectionId));
}

/**
 * Load workspace protos into the sidecar live registry, without queueing.
 * Callers already inside enqueueGuestRegistryOp must use this variant —
 * enqueueing from inside a queued op deadlocks the chain.
 */
export async function reloadGuestSidecarProtosNow(
  protos?: Record<string, string>,
  collectionId?: string,
): Promise<void> {
  const dh = (window as any).dh;

  if (!protos && dh?.reloadSidecarProtos) {
    await refreshSidecarBase();
    const ok = await dh.reloadSidecarProtos(collectionId);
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

/**
 * Load workspace protos into the sidecar live registry (boot +
 * post-register + sign-in). Serialized through the guest registry queue
 * like every other registry load, so it cannot replace the registry
 * between another collection's queued load+read pair.
 */
export async function reloadGuestSidecarProtos(
  protos?: Record<string, string>,
  collectionId?: string,
): Promise<void> {
  return enqueueGuestRegistryOp(() => reloadGuestSidecarProtosNow(protos, collectionId));
}

export type FixtureConvertRequest = {
  rpc: string;
  payload: string;
  expect?: string;
  fields: { path: string; value: unknown }[];
  metadata?: Record<string, string>;
  protoPaths?: string[];
  manifestText?: string;
};

export type FixtureConvertResponse = {
  json: string;
  manifestText: string;
};

/**
 * Convert an unresolved editor request to fixture JSON and updated manifest
 * text. Serialized through the guest registry queue after the collection's
 * protos load. Sidecar-only: no cloud fallback.
 */
export async function convertGuestFixture(
  collectionId: string,
  body: FixtureConvertRequest,
): Promise<FixtureConvertResponse> {
  const id = collectionId.trim();
  if (!id) {
    throw new Error('collection id is required');
  }
  return enqueueGuestRegistryOp(async () => {
    await loadGuestSidecarProtosForCollectionNow(id);
    const sidecarBase = (await refreshSidecarBase()) || getSidecarBase();
    if (!sidecarBase) {
      throw new Error('Local sidecar is not running');
    }
    return sidecarFetch<FixtureConvertResponse>(sidecarBase, '/v1/fixtures/convert', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  });
}
