import { describe, expect, it } from 'vitest';
import { nextSkipSeedingAfterValuesChange, shouldSkipBodyFieldSeeding } from './jsonSkinBodySeeding';

describe('jsonSkinBodySeeding', () => {
  it('skips seeding while clear-all flag is set', () => {
    expect(shouldSkipBodyFieldSeeding(true)).toBe(true);
    expect(shouldSkipBodyFieldSeeding(false)).toBe(false);
  });

  it('clears skip flag after values change following clear-all', () => {
    expect(nextSkipSeedingAfterValuesChange(true)).toBe(false);
    expect(nextSkipSeedingAfterValuesChange(false)).toBe(false);
  });
});
