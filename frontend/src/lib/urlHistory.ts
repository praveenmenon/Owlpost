export interface UrlHistoryEntry {
  method: string;
  url: string;
  usedAt: number;
}

export interface UrlHistorySeedCollection {
  requests?: Array<{
    method?: string;
    url?: string;
    grpcFullMethod?: string;
  }>;
}

const URL_HISTORY_MAX_ENTRIES = 20;
export const URL_HISTORY_DROPDOWN_EMPTY_MAX = 5;
export const URL_HISTORY_DROPDOWN_FILTER_MAX = 10;

function storageKey(userKey: string): string {
  return `urlHistory:${userKey}`;
}

function normalizeMethod(method: string): string {
  return String(method || '').trim().toUpperCase();
}

function normalizeUrl(url: string): string {
  return String(url || '').trim();
}

function isValidEntry(value: unknown): value is UrlHistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Partial<UrlHistoryEntry>;
  return (
    typeof entry.method === 'string' &&
    entry.method.trim().length > 0 &&
    typeof entry.url === 'string' &&
    entry.url.trim().length > 0 &&
    typeof entry.usedAt === 'number' &&
    Number.isFinite(entry.usedAt)
  );
}

function dedupeAndSort(entries: UrlHistoryEntry[]): UrlHistoryEntry[] {
  const seen = new Set<string>();
  const sorted = [...entries].sort((a, b) => b.usedAt - a.usedAt);
  const deduped: UrlHistoryEntry[] = [];
  for (const entry of sorted) {
    const method = normalizeMethod(entry.method);
    const url = normalizeUrl(entry.url);
    const key = `${method}\n${url.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({ method, url, usedAt: entry.usedAt });
    if (deduped.length >= URL_HISTORY_MAX_ENTRIES) break;
  }
  return deduped;
}

export function loadUrlHistory(userKey: string): UrlHistoryEntry[] {
  if (!userKey) return [];
  try {
    const raw = localStorage.getItem(storageKey(userKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return dedupeAndSort(parsed.filter(isValidEntry));
  } catch {
    return [];
  }
}

/** Merge persisted send history with saved HTTP request URLs from all collections. */
export function buildUrlHistorySuggestions(
  userKey: string,
  collections: UrlHistorySeedCollection[] = [],
): UrlHistoryEntry[] {
  const persisted = loadUrlHistory(userKey);
  const seen = new Set(
    persisted.map((entry) => `${entry.method}\n${entry.url.toLowerCase()}`),
  );
  const extras: UrlHistoryEntry[] = [];

  for (const col of collections) {
    for (const req of col.requests || []) {
      if (req.grpcFullMethod) continue;
      const method = normalizeMethod(req.method || 'GET');
      const url = normalizeUrl(req.url || '');
      if (!url) continue;
      const key = `${method}\n${url.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      extras.push({ method, url, usedAt: 0 });
    }
  }

  const room = Math.max(0, URL_HISTORY_MAX_ENTRIES - persisted.length);
  return [...persisted, ...extras.slice(0, room)];
}

export function addUrlHistoryEntry(userKey: string, entry: { method: string; url: string }): void {
  if (!userKey) return;
  const method = normalizeMethod(entry.method);
  const url = normalizeUrl(entry.url);
  if (!method || !url) return;

  const existing = loadUrlHistory(userKey);
  const next = dedupeAndSort([{ method, url, usedAt: Date.now() }, ...existing]);
  try {
    localStorage.setItem(storageKey(userKey), JSON.stringify(next));
  } catch {
    // Ignore storage write failures.
  }
}

export function filterUrlHistory(entries: UrlHistoryEntry[], query: string): UrlHistoryEntry[] {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return entries;

  const starts: UrlHistoryEntry[] = [];
  const contains: UrlHistoryEntry[] = [];

  for (const entry of entries) {
    const method = entry.method.toLowerCase();
    const url = entry.url.toLowerCase();
    const startsMatch = method.startsWith(q) || url.startsWith(q);
    const containsMatch = !startsMatch && (method.includes(q) || url.includes(q));
    if (startsMatch) starts.push(entry);
    else if (containsMatch) contains.push(entry);
  }

  return [...starts, ...contains];
}

export function getUrlHistoryDropdownEntries(entries: UrlHistoryEntry[], query: string): UrlHistoryEntry[] {
  const q = String(query || '').trim();
  if (!q) return entries.slice(0, URL_HISTORY_DROPDOWN_EMPTY_MAX);
  return filterUrlHistory(entries, q).slice(0, URL_HISTORY_DROPDOWN_FILTER_MAX);
}

export const __urlHistoryStorageKeyForTests = storageKey;
