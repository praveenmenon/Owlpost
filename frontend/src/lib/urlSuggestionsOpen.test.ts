import { describe, expect, it } from 'vitest';
import { shouldOpenUrlSuggestions, shouldOpenUrlSuggestionsForInput } from './urlSuggestionsOpen';
import type { UrlHistoryEntry } from './urlHistory';

describe('shouldOpenUrlSuggestions', () => {
  it('opens when history entries exist', () => {
    expect(shouldOpenUrlSuggestions(3, '', 10)).toBe(true);
  });

  it('opens when input has text and gRPC catalog exists', () => {
    expect(shouldOpenUrlSuggestions(0, 'GetUser', 5)).toBe(true);
  });

  it('stays closed for empty input with only gRPC catalog', () => {
    expect(shouldOpenUrlSuggestions(0, '', 5)).toBe(false);
    expect(shouldOpenUrlSuggestions(0, '   ', 5)).toBe(false);
  });

  it('stays closed when there is nothing to show', () => {
    expect(shouldOpenUrlSuggestions(0, '', 0)).toBe(false);
    expect(shouldOpenUrlSuggestions(0, 'query', 0)).toBe(false);
  });
});

describe('shouldOpenUrlSuggestionsForInput', () => {
  const history: UrlHistoryEntry[] = [
    { method: 'GET', url: 'https://api.example.com/users', usedAt: 1 },
  ];
  const grpc = [
    { label: 'UserService.GetUser', fullMethod: 'pkg.UserService/GetUser', url: 'http://localhost/pkg.UserService/GetUser' },
  ];

  it('stays closed when filter matches nothing despite non-empty catalog', () => {
    expect(shouldOpenUrlSuggestionsForInput(history, 'zzzznomatch', grpc)).toBe(false);
  });

  it('opens when filtered gRPC rows exist for the query', () => {
    expect(shouldOpenUrlSuggestionsForInput([], 'GetUser', grpc)).toBe(true);
  });

  it('opens on focus when history exists even with empty input', () => {
    expect(shouldOpenUrlSuggestionsForInput(history, '', grpc)).toBe(true);
  });
});
