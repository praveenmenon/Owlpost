import { describe, expect, it } from 'vitest';
import { uniquifyDisplayName, withImportedSuffix } from './naming';

describe('withImportedSuffix', () => {
  it('always adds imported suffix and is case-insensitive', () => {
    expect(withImportedSuffix('Dev', [])).toBe('Dev (imported)');
    expect(withImportedSuffix('Dev', ['Dev (imported)'])).toBe('Dev (imported 2)');
    expect(withImportedSuffix('Dev', ['dev (imported)'])).toBe('Dev (imported 2)');
  });
});

describe('uniquifyDisplayName', () => {
  it('keeps free names and suffixes collisions', () => {
    expect(uniquifyDisplayName('A', [])).toBe('A');
    expect(uniquifyDisplayName('A', ['A'])).toBe('A (imported)');
  });
});
