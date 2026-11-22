import type { Collection, Request } from './types';

type DhGuest = {
  saveGuestCollection?: (collection: Record<string, unknown>) => Promise<Record<string, unknown>>;
};

/**
 * Persist a guest collection with its full requests array in a single
 * saveGuestCollection call. Callers must assign stable UUIDs to each request
 * beforehand — do not loop saveRequest (its Date.now() id fallback collides).
 */
export async function writeGuestCollectionWithRequests(
  collection: Partial<Collection> & { name: string },
  requests: Request[],
): Promise<Collection> {
  const dh = (window as unknown as { dh?: DhGuest }).dh;
  if (!dh?.saveGuestCollection) {
    throw new Error('Guest collection save is unavailable');
  }
  const payload: Record<string, unknown> = {
    ...collection,
    name: collection.name,
    requests,
  };
  const saved = await dh.saveGuestCollection(payload);
  return saved as unknown as Collection;
}
