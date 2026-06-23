const DB_NAME = 'owlpost-secrets';
const DB_VERSION = 1;
const STORE_NAME = 'environmentSecrets';

type SecretsRecord = {
  ownerSub: string;
  envName: string;
  variables: Record<string, string>;
  updatedAt: string;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error ?? new Error('failed to open secrets db'));
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: ['ownerSub', 'envName'] });
      }
    };
    req.onsuccess = () => resolve(req.result);
  });
}

function recordKey(ownerSub: string, envName: string): [string, string] {
  return [String(ownerSub || '').trim(), String(envName || '').trim()];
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
      result.onerror = () => reject(result.error ?? new Error('secrets db operation failed'));
      tx.onerror = () => reject(tx.error ?? new Error('secrets db transaction failed'));
    });
  } finally {
    db.close();
  }
}

export async function getEnvironmentSecretsWeb(
  ownerSub: string,
  envName: string,
): Promise<Record<string, string>> {
  if (!ownerSub?.trim()) return {};
  const row = await withStore<SecretsRecord | undefined>('readonly', (store) =>
    store.get(recordKey(ownerSub, envName)),
  );
  return row?.variables ? { ...row.variables } : {};
}

export async function saveEnvironmentSecretsWeb(
  ownerSub: string,
  envName: string,
  variables: Record<string, string>,
): Promise<void> {
  if (!ownerSub?.trim()) throw new Error('ownerSub is required to save secrets');
  const payload: SecretsRecord = {
    ownerSub: ownerSub.trim(),
    envName: envName.trim(),
    variables: variables || {},
    updatedAt: new Date().toISOString(),
  };
  await withStore('readwrite', (store) => store.put(payload));
}

export async function listEnvironmentSecretKeysWeb(ownerSub: string, envName: string): Promise<string[]> {
  const vars = await getEnvironmentSecretsWeb(ownerSub, envName);
  return Object.keys(vars).sort();
}

export async function mergeEnvironmentSecretsWeb(
  ownerSub: string,
  envName: string,
  incoming: Record<string, string>,
): Promise<Record<string, string>> {
  const existing = await getEnvironmentSecretsWeb(ownerSub, envName);
  const merged = { ...existing, ...incoming };
  await saveEnvironmentSecretsWeb(ownerSub, envName, merged);
  return merged;
}

/** Reset IndexedDB for tests. */
export async function resetSecretsStoreForTests(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('failed to delete secrets db'));
    req.onblocked = () => resolve();
  });
}
