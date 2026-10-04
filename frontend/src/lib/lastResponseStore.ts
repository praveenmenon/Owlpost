const DB_NAME = 'owlpost-last-responses';
const DB_VERSION = 1;
const STORE_NAME = 'lastResponses';
const MAX_LAST_RESPONSE_BYTES = 1 * 1024 * 1024;

type LastResponseRecord = {
  ownerSub: string;
  requestId: string;
  response: Record<string, unknown>;
  savedAt: string;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error ?? new Error('failed to open last-response db'));
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: ['ownerSub', 'requestId'] });
      }
    };
    req.onsuccess = () => resolve(req.result);
  });
}

function recordKey(ownerSub: string, requestId: string): [string, string] {
  return [String(ownerSub || '').trim(), String(requestId || '').trim()];
}

async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T> | Promise<T>,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, mode);
      const store = tx.objectStore(STORE_NAME);
      const result = fn(store);
      if (result instanceof Promise) {
        result.then(resolve).catch(reject);
        return;
      }
      result.onsuccess = () => resolve(result.result as T);
      result.onerror = () => reject(result.error ?? new Error('last-response db operation failed'));
      tx.onerror = () => reject(tx.error ?? new Error('last-response db transaction failed'));
    });
  } finally {
    db.close();
  }
}

function capResponse(response: Record<string, unknown>): Record<string, unknown> {
  const serialized = JSON.stringify(response || {});
  if (serialized.length <= MAX_LAST_RESPONSE_BYTES) return response;
  return { ...response, raw: '[Response too large to persist]' };
}

export async function getLastResponseWeb(
  ownerSub: string,
  requestId: string,
): Promise<Record<string, unknown> | null> {
  if (!ownerSub?.trim() || !requestId?.trim()) return null;
  const row = await withStore<LastResponseRecord | undefined>('readonly', (store) =>
    store.get(recordKey(ownerSub, requestId)),
  );
  return row?.response ? { ...row.response } : null;
}

export async function saveLastResponseWeb(
  ownerSub: string,
  requestId: string,
  response: Record<string, unknown>,
): Promise<void> {
  if (!ownerSub?.trim()) throw new Error('ownerSub is required');
  const payload: LastResponseRecord = {
    ownerSub: ownerSub.trim(),
    requestId: requestId.trim(),
    response: capResponse(response || {}),
    savedAt: new Date().toISOString(),
  };
  await withStore('readwrite', (store) => store.put(payload));
}

export async function deleteLastResponseWeb(ownerSub: string, requestId: string): Promise<void> {
  if (!ownerSub?.trim() || !requestId?.trim()) return;
  await withStore('readwrite', (store) => store.delete(recordKey(ownerSub, requestId)));
}

export async function resetLastResponseStoreForTests(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('failed to delete last-response db'));
    req.onblocked = () => resolve();
  });
}
