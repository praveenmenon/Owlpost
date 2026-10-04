import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __urlHistoryStorageKeyForTests,
  addUrlHistoryEntry,
  buildUrlHistorySuggestions,
  filterUrlHistory,
  getUrlHistoryDropdownEntries,
  loadUrlHistory,
} from './urlHistory';

describe('urlHistory', () => {
  const userKey = 'user-1';

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('moves duplicate method+url to top', () => {
    const key = __urlHistoryStorageKeyForTests(userKey);
    localStorage.setItem(
      key,
      JSON.stringify([
        { method: 'GET', url: 'http://localhost/a', usedAt: 10 },
        { method: 'POST', url: 'http://localhost/b', usedAt: 9 },
      ]),
    );

    vi.spyOn(Date, 'now').mockReturnValue(100);
    addUrlHistoryEntry(userKey, { method: 'get', url: 'http://localhost/a' });

    const next = loadUrlHistory(userKey);
    expect(next).toHaveLength(2);
    expect(next[0]).toEqual({ method: 'GET', url: 'http://localhost/a', usedAt: 100 });
    expect(next[1]).toEqual({ method: 'POST', url: 'http://localhost/b', usedAt: 9 });
  });

  it('caps history at 20 entries', () => {
    const key = __urlHistoryStorageKeyForTests(userKey);
    const entries = Array.from({ length: 30 }).map((_, i) => ({
      method: 'GET',
      url: `http://localhost/${i}`,
      usedAt: i,
    }));
    localStorage.setItem(key, JSON.stringify(entries));

    const loaded = loadUrlHistory(userKey);
    expect(loaded).toHaveLength(20);
    expect(loaded[0].url).toBe('http://localhost/29');
    expect(loaded[19].url).toBe('http://localhost/10');
  });

  it('filters by starts-with then contains for method or url', () => {
    const entries = [
      { method: 'POST', url: 'http://localhost/json/echo', usedAt: 3 },
      { method: 'GET', url: 'http://localhost/echo', usedAt: 2 },
      { method: 'PUT', url: 'http://api.local/items', usedAt: 1 },
    ];

    const filtered = filterUrlHistory(entries, 'po');
    expect(filtered.map((item) => item.method)).toEqual(['POST']);

    const contains = filterUrlHistory(entries, 'echo');
    expect(contains.map((item) => item.url)).toEqual([
      'http://localhost/json/echo',
      'http://localhost/echo',
    ]);
  });

  it('round-trips through localStorage and ignores invalid rows', () => {
    const key = __urlHistoryStorageKeyForTests(userKey);
    localStorage.setItem(
      key,
      JSON.stringify([
        { method: 'post', url: 'http://localhost/json/echo', usedAt: 50 },
        { method: 'GET', url: '', usedAt: 40 },
        { method: 123, url: 'x', usedAt: 20 },
      ]),
    );

    const loaded = loadUrlHistory(userKey);
    expect(loaded).toEqual([
      { method: 'POST', url: 'http://localhost/json/echo', usedAt: 50 },
    ]);
  });

  it('merges persisted history with saved request urls', () => {
    localStorage.setItem(
      __urlHistoryStorageKeyForTests(userKey),
      JSON.stringify([{ method: 'POST', url: 'http://localhost/json/echo', usedAt: 100 }]),
    );

    const suggestions = buildUrlHistorySuggestions(userKey, [
      {
        requests: [
          { method: 'GET', url: 'http://localhost/other' },
          { method: 'POST', url: 'http://localhost/json/echo', grpcFullMethod: 'svc/Method' },
          { method: 'PUT', url: 'http://localhost/items/1' },
        ],
      },
    ]);

    expect(suggestions).toHaveLength(3);
    expect(suggestions[0].url).toBe('http://localhost/json/echo');
    expect(suggestions.map((entry) => entry.url)).toEqual([
      'http://localhost/json/echo',
      'http://localhost/other',
      'http://localhost/items/1',
    ]);
  });

  it('returns top 5 entries for empty query', () => {
    const entries = Array.from({ length: 8 }).map((_, i) => ({
      method: 'GET',
      url: `http://localhost/${i}`,
      usedAt: 100 - i,
    }));
    const shown = getUrlHistoryDropdownEntries(entries, '');
    expect(shown).toHaveLength(5);
    expect(shown.map((entry) => entry.url)).toEqual([
      'http://localhost/0',
      'http://localhost/1',
      'http://localhost/2',
      'http://localhost/3',
      'http://localhost/4',
    ]);
  });

  it('caps filtered results at 10 while preserving filter order', () => {
    const entries = Array.from({ length: 12 }).map((_, i) => ({
      method: i % 2 === 0 ? 'GET' : 'POST',
      url: `http://localhost/json/${i}`,
      usedAt: 100 - i,
    }));
    const shown = getUrlHistoryDropdownEntries(entries, 'json');
    expect(shown).toHaveLength(10);
    expect(shown[0].url).toBe('http://localhost/json/0');
    expect(shown[9].url).toBe('http://localhost/json/9');
  });
});
