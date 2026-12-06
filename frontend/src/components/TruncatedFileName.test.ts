import { describe, expect, it } from 'vitest';
import { splitFileNameEnding } from './splitFileNameEnding';

describe('splitFileNameEnding', () => {
  it('splits .owlpost.zip as the ending', () => {
    const { base, ending } = splitFileNameEnding('My Collection.owlpost.zip');
    expect(base).toBe('My Collection');
    expect(ending).toBe('.owlpost.zip');
  });

  it('is case-insensitive for .owlpost.zip', () => {
    const { base, ending } = splitFileNameEnding('export.OWLPOST.ZIP');
    expect(base).toBe('export');
    expect(ending).toBe('.OWLPOST.ZIP');
  });

  it('splits a plain .zip extension', () => {
    const { base, ending } = splitFileNameEnding('bundle.zip');
    expect(base).toBe('bundle');
    expect(ending).toBe('.zip');
  });

  it('returns empty ending for files with no extension', () => {
    const { base, ending } = splitFileNameEnding('no-extension');
    expect(base).toBe('no-extension');
    expect(ending).toBe('');
  });

  it('handles a leading dot file like .gitignore', () => {
    // dot is at position 0, no extension split expected
    const { base, ending } = splitFileNameEnding('.gitignore');
    expect(base).toBe('.gitignore');
    expect(ending).toBe('');
  });

  it('handles a file with multiple dots', () => {
    const { base, ending } = splitFileNameEnding('my.collection.v2.zip');
    expect(base).toBe('my.collection.v2');
    expect(ending).toBe('.zip');
  });

  it('handles an empty string without throwing', () => {
    const { base, ending } = splitFileNameEnding('');
    expect(base).toBe('');
    expect(ending).toBe('');
  });
});
