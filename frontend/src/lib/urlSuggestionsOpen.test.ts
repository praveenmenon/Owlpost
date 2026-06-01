import { describe, expect, it } from 'vitest';
import { shouldOpenUrlSuggestions } from './urlSuggestionsOpen';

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
