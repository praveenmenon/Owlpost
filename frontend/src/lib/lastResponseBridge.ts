import { isGuestLocalMode } from './config';
import { getLastResponseWeb, saveLastResponseWeb } from './lastResponseStore';

async function desktopGetLastResponse(
  ownerSub: string,
  requestId: string,
): Promise<Record<string, unknown> | null> {
  const dh = (window as any).dh;
  if (!dh?.lastResponseGet) return null;
  return (await dh.lastResponseGet(ownerSub, requestId)) || null;
}

async function desktopSaveLastResponse(
  ownerSub: string,
  requestId: string,
  response: Record<string, unknown>,
): Promise<void> {
  const dh = (window as any).dh;
  if (!dh?.lastResponseSave) throw new Error('Local last-response storage is unavailable');
  await dh.lastResponseSave(ownerSub, requestId, response);
}

/** Persist last response locally (owner + request only; collectionId is not used by storage). */
export async function saveLastResponseLocal(
  ownerSub: string,
  requestId: string,
  response: Record<string, unknown>,
): Promise<void> {
  if (isGuestLocalMode()) return;
  if (!ownerSub?.trim() || !requestId?.trim()) return;
  if (requestId.startsWith('rpc::')) return;

  if ((window as any).dh?.lastResponseSave) {
    await desktopSaveLastResponse(ownerSub, requestId, response);
    return;
  }
  await saveLastResponseWeb(ownerSub, requestId, response);
}

export async function loadLastResponse(
  ownerSub: string,
  requestId: string,
  cloudFallback?: Record<string, unknown> | null,
): Promise<Record<string, unknown> | null> {
  if (isGuestLocalMode() || !ownerSub?.trim() || !requestId?.trim()) {
    return cloudFallback ?? null;
  }

  let local: Record<string, unknown> | null = null;
  if ((window as any).dh?.lastResponseGet) {
    local = await desktopGetLastResponse(ownerSub, requestId);
  } else {
    local = await getLastResponseWeb(ownerSub, requestId);
  }

  if (local) return local;
  return cloudFallback ?? null;
}

export async function persistLastResponse(
  ownerSub: string,
  collectionId: string,
  requestId: string,
  response: Record<string, unknown>,
): Promise<void> {
  if (!collectionId?.trim()) return;
  await saveLastResponseLocal(ownerSub, requestId, response);
}

/** Optional lazy copy cloud → local on first open (additive). */
export async function migrateCloudLastResponseToLocal(
  ownerSub: string,
  requestId: string,
  cloudResponse?: Record<string, unknown> | null,
): Promise<void> {
  if (isGuestLocalMode() || !ownerSub?.trim() || !requestId?.trim() || !cloudResponse) return;

  const flagKey = `dh:lastResponseMigrated:${ownerSub}:${requestId}`;
  try {
    if (localStorage.getItem(flagKey) === '1') return;
  } catch {
    // continue
  }

  const existing = await loadLastResponse(ownerSub, requestId, null);
  if (existing) {
    try {
      localStorage.setItem(flagKey, '1');
    } catch {}
    return;
  }

  await saveLastResponseLocal(ownerSub, requestId, cloudResponse);
  const saved = await loadLastResponse(ownerSub, requestId, null);
  if (!saved) return;

  try {
    localStorage.setItem(flagKey, '1');
  } catch {}
}
