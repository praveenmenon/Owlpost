import { describe, expect, it } from 'vitest';
import { shouldSkipBodyFieldSeeding } from './jsonSkinBodySeeding';

describe('jsonSkinBodySeeding', () => {
  it('skips seeding while clear-all flag is set', () => {
    expect(shouldSkipBodyFieldSeeding(true)).toBe(true);
    expect(shouldSkipBodyFieldSeeding(false)).toBe(false);
  });
});
